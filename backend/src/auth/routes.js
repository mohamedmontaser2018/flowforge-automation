const express = require('express');
const bcrypt = require('bcryptjs');
const { sign } = require('./jwt');

function authRouter(pool) {
  const router = express.Router();

  router.post('/signup', async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'email and password are required' });
    try {
      const passwordHash = await bcrypt.hash(password, 10);
      const { rows } = await pool.query(
        'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
        [email, passwordHash]
      );
      const user = rows[0];
      const token = sign({ userId: user.id, email: user.email });
      res.status(201).json({ token, user });
    } catch (err) {
      if (err.code === '23505') return res.status(409).json({ error: 'email already registered' });
      res.status(500).json({ error: 'signup failed' });
    }
  });

  router.post('/login', async (req, res) => {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'email and password are required' });
    const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
    const user = rows[0];
    if (!user) return res.status(401).json({ error: 'invalid credentials' });
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'invalid credentials' });
    const token = sign({ userId: user.id, email: user.email });
    res.json({ token, user: { id: user.id, email: user.email } });
  });

  return router;
}

module.exports = { authRouter };
