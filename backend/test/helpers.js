require('dotenv').config();
const { makePool } = require('../src/db');
const { migrate } = require('../src/migrate');

function testPool() {
  return makePool(process.env.DATABASE_URL_TEST);
}

async function resetDb(pool) {
  await pool.query('TRUNCATE TABLE step_runs, workflow_runs, workflows, users RESTART IDENTITY CASCADE');
}

async function migrateTestDb() {
  await migrate(process.env.DATABASE_URL_TEST);
}

async function createUserAndWorkflow(pool, definition, name = 'test-workflow') {
  const { rows: userRows } = await pool.query(
    "INSERT INTO users (email, password_hash) VALUES ($1, 'x') RETURNING id",
    [`user-${Date.now()}-${Math.random()}@test.local`]
  );
  const userId = userRows[0].id;
  const { rows: wfRows } = await pool.query(
    'INSERT INTO workflows (user_id, name, definition) VALUES ($1, $2, $3) RETURNING *',
    [userId, name, JSON.stringify(definition)]
  );
  return { userId, workflow: wfRows[0] };
}

async function createRun(pool, workflowId, payload = {}) {
  const { rows } = await pool.query(
    `INSERT INTO workflow_runs (workflow_id, status, trigger_payload) VALUES ($1, 'pending', $2) RETURNING *`,
    [workflowId, JSON.stringify(payload)]
  );
  return rows[0];
}

module.exports = { testPool, resetDb, migrateTestDb, createUserAndWorkflow, createRun };
