const request = require('supertest');
const { createApp } = require('../src/app');
const { testPool, resetDb, migrateTestDb } = require('./helpers');

let pool;
let app;

beforeAll(async () => {
  await migrateTestDb();
  pool = testPool();
  app = createApp(pool);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await resetDb(pool);
});

describe('HTTP API wiring: auth, workflow CRUD, run trigger + trace + resume', () => {
  test('signup, create a workflow, trigger a run, fetch its trace', async () => {
    const email = `api-${Date.now()}@test.local`;
    const signup = await request(app).post('/api/auth/signup').send({ email, password: 'secret123' });
    expect(signup.status).toBe(201);
    const token = signup.body.token;
    expect(token).toBeTruthy();

    const definition = {
      steps: [
        { id: 'check1', type: 'condition', config: { value: 1, operator: 'equals', compareTo: 1 }, dependsOn: [] },
        {
          id: 'check2',
          type: 'condition',
          config: { value: '{{steps.check1.output.branch}}', operator: 'equals', compareTo: 'true' },
          dependsOn: ['check1'],
        },
      ],
    };

    const createWf = await request(app)
      .post('/api/workflows')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'api-test-workflow', definition });
    expect(createWf.status).toBe(201);
    const workflowId = createWf.body.id;

    const trigger = await request(app)
      .post(`/api/workflows/${workflowId}/runs`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    expect(trigger.status).toBe(201);
    expect(trigger.body.run.status).toBe('completed');
    const runId = trigger.body.run.id;

    const trace = await request(app).get(`/api/runs/${runId}`).set('Authorization', `Bearer ${token}`);
    expect(trace.status).toBe(200);
    expect(trace.body.steps).toHaveLength(2);
    expect(trace.body.steps.every((s) => s.status === 'completed')).toBe(true);
  });

  test('rejects a workflow definition containing a cycle', async () => {
    const email = `api-cycle-${Date.now()}@test.local`;
    const signup = await request(app).post('/api/auth/signup').send({ email, password: 'secret123' });
    const token = signup.body.token;

    const definition = {
      steps: [
        { id: 'a', type: 'condition', config: {}, dependsOn: ['b'] },
        { id: 'b', type: 'condition', config: {}, dependsOn: ['a'] },
      ],
    };
    const res = await request(app)
      .post('/api/workflows')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'bad', definition });
    expect(res.status).toBe(400);
  });

  test('rejects requests without a valid token', async () => {
    const res = await request(app).get('/api/workflows');
    expect(res.status).toBe(401);
  });

  test('resume endpoint on an already-completed run is a no-op', async () => {
    const email = `api-resume-${Date.now()}@test.local`;
    const signup = await request(app).post('/api/auth/signup').send({ email, password: 'secret123' });
    const token = signup.body.token;

    const definition = { steps: [{ id: 'a', type: 'condition', config: { value: 1, compareTo: 1 }, dependsOn: [] }] };
    const createWf = await request(app)
      .post('/api/workflows')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'resume-test', definition });
    const workflowId = createWf.body.id;

    const trigger = await request(app)
      .post(`/api/workflows/${workflowId}/runs`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
    const runId = trigger.body.run.id;

    const resume = await request(app).post(`/api/runs/${runId}/resume`).set('Authorization', `Bearer ${token}`);
    expect(resume.status).toBe(200);
    expect(resume.body.executorResult.claimed).toBe(false);
  });
});
