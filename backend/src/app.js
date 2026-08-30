const express = require('express');
const cors = require('cors');
const { authRouter } = require('./auth/routes');
const { workflowsRouter } = require('./routes/workflows');
const { runsRouter } = require('./routes/runs');

function createApp(pool) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/health', (req, res) => res.json({ ok: true }));

  app.use('/api/auth', authRouter(pool));
  app.use('/api/workflows', workflowsRouter(pool));
  app.use('/api', runsRouter(pool));

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'internal server error' });
  });

  return app;
}

module.exports = { createApp };
