/**
 * A tiny real HTTP server used ONLY for the manual smoke test, to give the
 * engine's `http` step something real to call that can be "broken" and then
 * "fixed" on demand -- simulating the "external issue gets fixed, then the
 * run is resumed" scenario described in the project spec, without depending
 * on a third-party service's uptime.
 */
const express = require('express');
const app = express();

let broken = true;

app.get('/flaky', (req, res) => {
  if (broken) {
    return res.status(500).json({ error: 'simulated external outage' });
  }
  res.json({ status: 'ok', message: 'external system is healthy' });
});

app.post('/fix', (req, res) => {
  broken = false;
  res.json({ fixed: true });
});

app.get('/ok', (req, res) => res.json({ status: 'ok', message: 'downstream call succeeded' }));

const port = process.env.FLAKY_PORT || 4001;
app.listen(port, () => console.log(`flaky-server listening on :${port} (starts broken)`));
