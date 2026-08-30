const { validateAndSort } = require('./dag');
const { resolveValue } = require('./template');

const DEFAULT_MAX_RETRIES = parseInt(process.env.STEP_MAX_RETRIES || '3', 10);
const DEFAULT_RETRY_BASE_MS = parseInt(process.env.STEP_RETRY_BASE_MS || '200', 10);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function upsertStepRun(pool, { runId, stepId, status, attempts, output, error, startedAt, finishedAt }) {
  await pool.query(
    `INSERT INTO step_runs (workflow_run_id, step_id, status, attempts, output, error, started_at, finished_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (workflow_run_id, step_id) DO UPDATE SET
       status = EXCLUDED.status,
       attempts = EXCLUDED.attempts,
       output = EXCLUDED.output,
       error = EXCLUDED.error,
       started_at = COALESCE(step_runs.started_at, EXCLUDED.started_at),
       finished_at = EXCLUDED.finished_at`,
    [
      runId,
      stepId,
      status,
      attempts,
      output !== undefined ? JSON.stringify(output) : null,
      error || null,
      startedAt || null,
      finishedAt || null,
    ]
  );
}

async function loadExistingStepRuns(pool, runId) {
  const { rows } = await pool.query('SELECT * FROM step_runs WHERE workflow_run_id = $1', [runId]);
  const map = new Map();
  for (const row of rows) {
    map.set(row.step_id, row);
  }
  return map;
}

/**
 * Attempt to claim a run for execution. Only succeeds (rowCount === 1) if the
 * run is currently 'pending' (fresh trigger) or 'failed' (resume). This is
 * the guard that makes concurrent resume requests safe: two callers racing
 * on the same failed run will only have one succeed here -- the other sees
 * rowCount === 0 and returns immediately without touching any step.
 */
async function claimRun(pool, runId) {
  const { rows } = await pool.query(
    `UPDATE workflow_runs
       SET status = 'running', started_at = COALESCE(started_at, now()), failed_step_id = NULL
     WHERE id = $1 AND status IN ('pending', 'failed')
     RETURNING *`,
    [runId]
  );
  return rows[0] || null;
}

async function loadWorkflowForRun(pool, runId) {
  const { rows } = await pool.query(
    `SELECT w.definition, r.id AS run_id
       FROM workflow_runs r
       JOIN workflows w ON w.id = r.workflow_id
      WHERE r.id = $1`,
    [runId]
  );
  if (rows.length === 0) throw new Error(`workflow_run ${runId} not found`);
  return rows[0].definition;
}

/**
 * Execute (or resume) a workflow run to completion or terminal failure.
 *
 * Safe re-execution: any step already recorded as 'completed' in step_runs
 * is skipped entirely (its handler is never invoked again, so side effects
 * are never re-applied) and its previously-persisted output is reused as
 * context for downstream steps. Execution proceeds in topological order and
 * halts on the first step that exhausts its retries, so nothing downstream
 * of a failed step runs until that step is fixed and the run is resumed.
 *
 * @returns {Promise<{claimed: boolean, status?: string, failedStepId?: string, reason?: string}>}
 */
async function runWorkflow(pool, runId, options = {}) {
  const registry = options.registry;
  if (!registry) throw new Error('runWorkflow requires a step handler registry');
  const defaultMaxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const retryBaseMs = options.retryBaseMs ?? DEFAULT_RETRY_BASE_MS;

  const claimed = await claimRun(pool, runId);
  if (!claimed) {
    const { rows } = await pool.query('SELECT status FROM workflow_runs WHERE id = $1', [runId]);
    return { claimed: false, reason: rows[0] ? `run is currently "${rows[0].status}"` : 'run not found' };
  }

  const definition = await loadWorkflowForRun(pool, runId);
  const orderedSteps = validateAndSort(definition);
  const existing = await loadExistingStepRuns(pool, runId);

  // context.steps.<id> = { status, output } -- used both for template
  // resolution in later steps' config and for runIf branch checks.
  const context = { steps: {} };
  for (const [stepId, row] of existing.entries()) {
    if (row.status === 'completed' || row.status === 'skipped') {
      context.steps[stepId] = { status: row.status, output: row.output };
    }
  }

  for (const step of orderedSteps) {
    const priorRow = existing.get(step.id);
    if (priorRow && priorRow.status === 'completed') {
      // Already done in a previous execution leg -- do NOT re-run the handler.
      continue;
    }

    // Conditional branch skip: config.runIf = { step: "<condStepId>", branch: "true"|"false" }
    const runIf = step.config && step.config.runIf;
    if (runIf) {
      const condResult = context.steps[runIf.step];
      const matches = condResult && condResult.output && condResult.output.branch === runIf.branch;
      if (!matches) {
        await upsertStepRun(pool, {
          runId,
          stepId: step.id,
          status: 'skipped',
          attempts: 0,
          output: null,
          startedAt: new Date(),
          finishedAt: new Date(),
        });
        context.steps[step.id] = { status: 'skipped', output: null };
        continue;
      }
    }

    const handler = registry[step.type];
    if (!handler) throw new Error(`no handler registered for step type "${step.type}"`);

    const maxRetries = step.config?.maxRetries ?? defaultMaxRetries;
    const resolvedConfig = resolveValue(step.config || {}, context);

    let lastError = null;
    let succeeded = false;
    let output;
    let succeededOnAttempt = 0;
    const startedAt = new Date();

    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      await upsertStepRun(pool, {
        runId,
        stepId: step.id,
        status: 'running',
        attempts: attempt,
        startedAt,
      });
      try {
        output = await handler(resolvedConfig, context);
        succeeded = true;
        succeededOnAttempt = attempt;
        break;
      } catch (err) {
        lastError = err;
        if (attempt < maxRetries) {
          await sleep(retryBaseMs * 2 ** (attempt - 1));
        }
      }
    }

    if (!succeeded) {
      await upsertStepRun(pool, {
        runId,
        stepId: step.id,
        status: 'failed',
        attempts: maxRetries,
        error: lastError ? lastError.message : 'unknown error',
        startedAt,
        finishedAt: new Date(),
      });
      await pool.query(
        `UPDATE workflow_runs SET status = 'failed', failed_step_id = $2, finished_at = now() WHERE id = $1`,
        [runId, step.id]
      );
      return { claimed: true, status: 'failed', failedStepId: step.id };
    }

    await upsertStepRun(pool, {
      runId,
      stepId: step.id,
      status: 'completed',
      attempts: succeededOnAttempt,
      output,
      startedAt,
      finishedAt: new Date(),
    });
    context.steps[step.id] = { status: 'completed', output };
  }

  await pool.query(`UPDATE workflow_runs SET status = 'completed', finished_at = now() WHERE id = $1`, [runId]);
  return { claimed: true, status: 'completed' };
}

module.exports = { runWorkflow, claimRun };
