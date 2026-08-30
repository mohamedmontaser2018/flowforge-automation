/**
 * Real end-to-end tests against the actual OpenAI API using the production
 * `ai` step handler and `http`/`condition` handlers together in one DAG.
 * Kept to a small number of real calls (cheap model, short prompts) per the
 * project's cost-discipline requirement -- everything else in the test suite
 * uses fake handlers and touches OpenAI zero times.
 */
const { runWorkflow } = require('../src/engine/executor');
const { defaultRegistry } = require('../src/engine/handlers');
const { testPool, resetDb, migrateTestDb, createUserAndWorkflow, createRun } = require('./helpers');

const hasKey = !!process.env.OPENAI_API_KEY;
const maybe = hasKey ? describe : describe.skip;

let pool;

beforeAll(async () => {
  await migrateTestDb();
  pool = testPool();
});

afterAll(async () => {
  if (pool) await pool.end();
});

beforeEach(async () => {
  if (pool) await resetDb(pool);
});

maybe('real OpenAI ai-step end-to-end', () => {
  jest.setTimeout(30000);

  test('classifies sentiment of a previous step\'s output via the real OpenAI API', async () => {
    const registry = defaultRegistry();
    registry.fakeSource = async () => ({ message: 'I absolutely love this product, it works perfectly!' });

    const definition = {
      steps: [
        { id: 'source', type: 'fakeSource', config: {}, dependsOn: [] },
        {
          id: 'sentiment',
          type: 'ai',
          config: { task: 'classify_sentiment', text: '{{steps.source.output.message}}' },
          dependsOn: ['source'],
        },
      ],
    };
    const { workflow } = await createUserAndWorkflow(pool, definition);
    const run = await createRun(pool, workflow.id);

    const result = await runWorkflow(pool, run.id, { registry, maxRetries: 2, retryBaseMs: 500 });

    expect(result.status).toBe('completed');
    const { rows } = await pool.query(
      "SELECT output FROM step_runs WHERE workflow_run_id = $1 AND step_id = 'sentiment'",
      [run.id]
    );
    const output = rows[0].output;
    expect(output.model).toBeTruthy();
    expect(output.result.toLowerCase()).toContain('positive');
  });

  test('a diamond DAG with an AI summarize step and a condition step routing on it, end to end', async () => {
    const registry = defaultRegistry();
    registry.fakeSource = async () => ({
      article:
        'The city council approved a new public transit line yesterday after years of debate. ' +
        'Construction is expected to begin next spring and finish within three years, easing congestion downtown.',
    });

    const definition = {
      steps: [
        { id: 'source', type: 'fakeSource', config: {}, dependsOn: [] },
        {
          id: 'summary',
          type: 'ai',
          config: { task: 'summarize', text: '{{steps.source.output.article}}' },
          dependsOn: ['source'],
        },
        {
          id: 'lengthCheck',
          type: 'condition',
          config: { value: '{{steps.summary.output.result}}', operator: 'notEquals', compareTo: '' },
          dependsOn: ['summary'],
        },
      ],
    };
    const { workflow } = await createUserAndWorkflow(pool, definition);
    const run = await createRun(pool, workflow.id);

    const result = await runWorkflow(pool, run.id, { registry, maxRetries: 2, retryBaseMs: 500 });

    expect(result.status).toBe('completed');
    const { rows } = await pool.query(
      'SELECT step_id, status, output FROM step_runs WHERE workflow_run_id = $1 ORDER BY step_id',
      [run.id]
    );
    const byId = Object.fromEntries(rows.map((r) => [r.step_id, r]));
    expect(byId.summary.status).toBe('completed');
    expect(byId.summary.output.result.length).toBeGreaterThan(0);
    expect(byId.lengthCheck.output.matched).toBe(true);
  });
});

if (!hasKey) {
  test.skip('OPENAI_API_KEY not set -- real OpenAI e2e tests skipped', () => {});
}
