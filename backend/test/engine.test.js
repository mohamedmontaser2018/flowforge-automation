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

describe('DAG-respecting execution order (diamond: A -> B, A -> C, B+C -> D)', () => {
  test('D only executes after both B and C have completed', async () => {
    const executionOrder = [];
    const registry = {
      track: async (config) => {
        executionOrder.push(config.stepId);
        return { ran: config.stepId };
      },
    };

    const definition = {
      steps: [
        { id: 'A', type: 'track', config: { stepId: 'A' }, dependsOn: [] },
        { id: 'B', type: 'track', config: { stepId: 'B' }, dependsOn: ['A'] },
        { id: 'C', type: 'track', config: { stepId: 'C' }, dependsOn: ['A'] },
        { id: 'D', type: 'track', config: { stepId: 'D' }, dependsOn: ['B', 'C'] },
      ],
    };

    const { workflow } = await createUserAndWorkflow(pool, definition);
    const run = await createRun(pool, workflow.id);

    const result = await runWorkflow(pool, run.id, { registry, maxRetries: 1, retryBaseMs: 1 });

    expect(result.status).toBe('completed');
    expect(executionOrder[0]).toBe('A');
    expect(executionOrder[executionOrder.length - 1]).toBe('D');
    expect(executionOrder.indexOf('D')).toBeGreaterThan(executionOrder.indexOf('B'));
    expect(executionOrder.indexOf('D')).toBeGreaterThan(executionOrder.indexOf('C'));
    expect(executionOrder).toHaveLength(4);
  });
});

describe('per-step retry with backoff', () => {
  test('a step that fails twice then succeeds is retried and the run still completes', async () => {
    let calls = 0;
    const registry = {
      flaky: async () => {
        calls += 1;
        if (calls < 3) throw new Error('transient failure');
        return { ok: true, calls };
      },
    };
    const definition = { steps: [{ id: 'only', type: 'flaky', config: {}, dependsOn: [] }] };
    const { workflow } = await createUserAndWorkflow(pool, definition);
    const run = await createRun(pool, workflow.id);

    const start = Date.now();
    const result = await runWorkflow(pool, run.id, { registry, maxRetries: 5, retryBaseMs: 5 });
    const elapsed = Date.now() - start;

    expect(result.status).toBe('completed');
    expect(calls).toBe(3);
    expect(elapsed).toBeGreaterThanOrEqual(5 + 10); // backoff: 5ms then 10ms between attempts

    const { rows } = await pool.query('SELECT * FROM step_runs WHERE workflow_run_id = $1', [run.id]);
    expect(rows[0].status).toBe('completed');
    expect(rows[0].attempts).toBe(3);
  });

  test('a step that exhausts retries marks the run failed at that step, and downstream steps never run', async () => {
    let alwaysFailCalls = 0;
    let okCalls = 0;
    let downstreamCalls = 0;
    const registry = {
      alwaysFail: async () => {
        alwaysFailCalls += 1;
        throw new Error('permanent failure');
      },
      trackOk: async () => {
        okCalls += 1;
        return { ok: true };
      },
      trackDownstream: async () => {
        downstreamCalls += 1;
        return { ok: true };
      },
    };
    const definition = {
      steps: [
        { id: 'ok', type: 'trackOk', config: {}, dependsOn: [] },
        { id: 'boom', type: 'alwaysFail', config: {}, dependsOn: ['ok'] },
        { id: 'downstream', type: 'trackDownstream', config: {}, dependsOn: ['boom'] },
      ],
    };
    const { workflow } = await createUserAndWorkflow(pool, definition);
    const run = await createRun(pool, workflow.id);

    const result = await runWorkflow(pool, run.id, { registry, maxRetries: 3, retryBaseMs: 1 });

    expect(result.status).toBe('failed');
    expect(result.failedStepId).toBe('boom');
    expect(alwaysFailCalls).toBe(3); // exhausted maxRetries
    expect(downstreamCalls).toBe(0); // downstream of failed step never ran

    const { rows: runRows } = await pool.query('SELECT * FROM workflow_runs WHERE id = $1', [run.id]);
    expect(runRows[0].status).toBe('failed');
    expect(runRows[0].failed_step_id).toBe('boom');

    const { rows: stepRows } = await pool.query(
      'SELECT step_id, status FROM step_runs WHERE workflow_run_id = $1 ORDER BY id',
      [run.id]
    );
    const byId = Object.fromEntries(stepRows.map((r) => [r.step_id, r.status]));
    expect(byId.ok).toBe('completed');
    expect(byId.boom).toBe('failed');
    expect(byId.downstream).toBeUndefined(); // never even attempted
  });
});
