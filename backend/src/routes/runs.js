const express = require('express');
const { requireAuth } = require('../auth/middleware');
const { runWorkflow } = require('../engine/executor');
const { defaultRegistry } = require('../engine/handlers');

function runsRouter(pool) {
  const router = express.Router();
  const registry = defaultRegistry();

  async function ownsWorkflow(workflowId, userId) {
    const { rows } = await pool.query('SELECT id FROM workflows WHERE id = $1 AND user_id = $2', [
      workflowId,
      userId,
    ]);
    return rows.length > 0;
  }

  // Trigger a new run of a workflow.
  router.post('/workflows/:workflowId/runs', requireAuth, async (req, res) => {
    const { workflowId } = req.params;
    if (!(await ownsWorkflow(workflowId, req.user.userId))) return res.status(404).json({ error: 'not found' });

    const { rows } = await pool.query(
      `INSERT INTO workflow_runs (workflow_id, status, trigger_payload) VALUES ($1, 'pending', $2) RETURNING *`,
      [workflowId, JSON.stringify(req.body || {})]
    );
    const run = rows[0];

    const result = await runWorkflow(pool, run.id, { registry });
    const { rows: finalRows } = await pool.query('SELECT * FROM workflow_runs WHERE id = $1', [run.id]);
    res.status(201).json({ run: finalRows[0], executorResult: result });
  });

  // Resume a failed run. Concurrency-safe: runWorkflow's guarded claim
  // ensures only one of two simultaneous resume requests actually executes.
  router.post('/runs/:runId/resume', requireAuth, async (req, res) => {
    const { rows: runRows } = await pool.query(
      `SELECT r.*, w.user_id FROM workflow_runs r JOIN workflows w ON w.id = r.workflow_id WHERE r.id = $1`,
      [req.params.runId]
    );
    if (runRows.length === 0 || runRows[0].user_id !== req.user.userId) {
      return res.status(404).json({ error: 'not found' });
    }

    const result = await runWorkflow(pool, req.params.runId, { registry });
    const { rows: finalRows } = await pool.query('SELECT * FROM workflow_runs WHERE id = $1', [req.params.runId]);
    res.json({ run: finalRows[0], executorResult: result });
  });

  // Run status + per-step trace.
  router.get('/runs/:runId', requireAuth, async (req, res) => {
    const { rows: runRows } = await pool.query(
      `SELECT r.*, w.user_id, w.name AS workflow_name FROM workflow_runs r
         JOIN workflows w ON w.id = r.workflow_id WHERE r.id = $1`,
      [req.params.runId]
    );
    if (runRows.length === 0 || runRows[0].user_id !== req.user.userId) {
      return res.status(404).json({ error: 'not found' });
    }
    const { rows: steps } = await pool.query(
      'SELECT step_id, status, attempts, output, error, started_at, finished_at FROM step_runs WHERE workflow_run_id = $1 ORDER BY id',
      [req.params.runId]
    );
    res.json({ run: runRows[0], steps });
  });

  router.get('/workflows/:workflowId/runs', requireAuth, async (req, res) => {
    if (!(await ownsWorkflow(req.params.workflowId, req.user.userId))) return res.status(404).json({ error: 'not found' });
    const { rows } = await pool.query(
      'SELECT * FROM workflow_runs WHERE workflow_id = $1 ORDER BY created_at DESC',
      [req.params.workflowId]
    );
    res.json(rows);
  });

  // Public webhook trigger -- demonstrates the "automation" framing: an
  // external system can kick off a run without a user JWT.
  router.post('/webhooks/:workflowId', async (req, res) => {
    const { rows } = await pool.query('SELECT id FROM workflows WHERE id = $1', [req.params.workflowId]);
    if (rows.length === 0) return res.status(404).json({ error: 'not found' });

    const { rows: runRows } = await pool.query(
      `INSERT INTO workflow_runs (workflow_id, status, trigger_payload) VALUES ($1, 'pending', $2) RETURNING *`,
      [req.params.workflowId, JSON.stringify(req.body || {})]
    );
    const run = runRows[0];
    const result = await runWorkflow(pool, run.id, { registry });
    const { rows: finalRows } = await pool.query('SELECT * FROM workflow_runs WHERE id = $1', [run.id]);
    res.status(201).json({ run: finalRows[0], executorResult: result });
  });

  return router;
}

module.exports = { runsRouter };
