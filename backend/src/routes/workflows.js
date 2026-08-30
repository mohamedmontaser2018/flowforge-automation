const express = require('express');
const { requireAuth } = require('../auth/middleware');
const { validateAndSort, DagValidationError } = require('../engine/dag');

function workflowsRouter(pool) {
  const router = express.Router();
  router.use(requireAuth);

  router.post('/', async (req, res) => {
    const { name, definition } = req.body || {};
    if (!name || !definition) return res.status(400).json({ error: 'name and definition are required' });
    try {
      validateAndSort(definition);
    } catch (err) {
      if (err instanceof DagValidationError) return res.status(400).json({ error: err.message });
      throw err;
    }
    const { rows } = await pool.query(
      'INSERT INTO workflows (user_id, name, definition) VALUES ($1, $2, $3) RETURNING *',
      [req.user.userId, name, JSON.stringify(definition)]
    );
    res.status(201).json(rows[0]);
  });

  router.get('/', async (req, res) => {
    const { rows } = await pool.query(
      'SELECT * FROM workflows WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.userId]
    );
    res.json(rows);
  });

  router.get('/:id', async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM workflows WHERE id = $1 AND user_id = $2', [
      req.params.id,
      req.user.userId,
    ]);
    if (rows.length === 0) return res.status(404).json({ error: 'not found' });
    res.json(rows[0]);
  });

  return router;
}

module.exports = { workflowsRouter };
