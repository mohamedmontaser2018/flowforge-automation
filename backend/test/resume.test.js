const { runWorkflow } = require('../src/engine/executor');
const { testPool, resetDb, migrateTestDb, createUserAndWorkflow, createRun } = require('./helpers');

let pool;

beforeAll(async () => {
  await migrateTestDb();
  pool = testPool();
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb(pool);
});

describe('safe re-execution on resume (the core correctness property)', () => {
  test('fixing the failing condition and resuming re-runs only the failed step + downstream, not earlier steps', async () => {
    const calls = { step1: 0, step2: 0, step3: 0 };
    // step2 is engineered to fail until `shouldFail` is flipped off -- simulates
    // "an external issue that gets fixed" between the initial run and the resume.
    let shouldFail = true;

    const registry = {
      sideEffect: async (config) => {
        calls[config.name] += 1;
        return { name: config.name, callNumber: calls[config.name] };
      },
      flakyExternal: async (config) => {
        calls[config.name] += 1;
        if (shouldFail) throw new Error('external system is down');
        return { name: config.name, callNumber: calls[config.name] };
      },
    };

    const definition = {
      steps: [
        { id: 'step1', type: 'sideEffect', config: { name: 'step1' }, dependsOn: [] },
        { id: 'step2', type: 'flakyExternal', config: { name: 'step2' }, dependsOn: ['step1'] },
        { id: 'step3', type: 'sideEffect', config: { name: 'step3' }, dependsOn: ['step2'] },
      ],
    };
    const { workflow } = await createUserAndWorkflow(pool, definition);
    const run = await createRun(pool, workflow.id);

    // First attempt: step1 succeeds (side effect applied once), step2 exhausts
    // retries and fails, step3 (downstream of the failure) never runs.
    const first = await runWorkflow(pool, run.id, { registry, maxRetries: 2, retryBaseMs: 1 });
    expect(first.status).toBe('failed');
    expect(first.failedStepId).toBe('step2');
    expect(calls.step1).toBe(1);
    expect(calls.step2).toBe(2); // exhausted both retry attempts
    expect(calls.step3).toBe(0);

    const { rows: midRun } = await pool.query('SELECT status, failed_step_id FROM workflow_runs WHERE id = $1', [
      run.id,
    ]);
    expect(midRun[0].status).toBe('failed');
    expect(midRun[0].failed_step_id).toBe('step2');

    // "Fix" the external issue, then resume the SAME run.
    shouldFail = false;
    const second = await runWorkflow(pool, run.id, { registry, maxRetries: 2, retryBaseMs: 1 });

    expect(second.status).toBe('completed');
    // step1 was already completed -- its handler must NOT be invoked again.
    expect(calls.step1).toBe(1);
    // step2 (the fixed, previously-failed step) runs again exactly once more.
    expect(calls.step2).toBe(3);
    // step3, downstream of step2, runs now for the first time.
    expect(calls.step3).toBe(1);

    const { rows: finalRun } = await pool.query('SELECT status FROM workflow_runs WHERE id = $1', [run.id]);
    expect(finalRun[0].status).toBe('completed');

    const { rows: stepRows } = await pool.query(
      'SELECT step_id, status FROM step_runs WHERE workflow_run_id = $1 ORDER BY step_id',
      [run.id]
    );
    const byId = Object.fromEntries(stepRows.map((r) => [r.step_id, r.status]));
    expect(byId.step1).toBe('completed');
    expect(byId.step2).toBe('completed');
    expect(byId.step3).toBe('completed');
  });

  test('resuming an already-completed run is a no-op (nothing re-executes)', async () => {
    let calls = 0;
    const registry = { work: async () => { calls += 1; return { ok: true }; } };
    const definition = { steps: [{ id: 'a', type: 'work', config: {}, dependsOn: [] }] };
    const { workflow } = await createUserAndWorkflow(pool, definition);
    const run = await createRun(pool, workflow.id);

    await runWorkflow(pool, run.id, { registry, maxRetries: 1, retryBaseMs: 1 });
    expect(calls).toBe(1);

    const again = await runWorkflow(pool, run.id, { registry, maxRetries: 1, retryBaseMs: 1 });
    expect(again.claimed).toBe(false);
    expect(calls).toBe(1);
  });
});

describe('concurrency safety on resume', () => {
  test('two simultaneous resume requests for the same failed run: exactly one proceeds', async () => {
    let boomCalls = 0;
    let shouldFail = true;
    const registry = {
      maybeFail: async () => {
        boomCalls += 1;
        if (shouldFail) throw new Error('down');
        return { ok: true };
      },
    };
    const definition = { steps: [{ id: 'only', type: 'maybeFail', config: {}, dependsOn: [] }] };
    const { workflow } = await createUserAndWorkflow(pool, definition);
    const run = await createRun(pool, workflow.id);

    await runWorkflow(pool, run.id, { registry, maxRetries: 1, retryBaseMs: 1 });
    expect(boomCalls).toBe(1);

    shouldFail = false;
    // Fire two "resume" calls concurrently against the same failed run.
    const [r1, r2] = await Promise.all([
      runWorkflow(pool, run.id, { registry, maxRetries: 1, retryBaseMs: 1 }),
      runWorkflow(pool, run.id, { registry, maxRetries: 1, retryBaseMs: 1 }),
    ]);

    const claimedResults = [r1, r2].filter((r) => r.claimed);
    const unclaimedResults = [r1, r2].filter((r) => !r.claimed);
    expect(claimedResults).toHaveLength(1);
    expect(unclaimedResults).toHaveLength(1);
    expect(claimedResults[0].status).toBe('completed');
    // Only one resume actually invoked the handler again.
    expect(boomCalls).toBe(2);
  });
});
