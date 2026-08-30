require('dotenv').config();
const { createApp } = require('./app');
const { pool } = require('./db');

const app = createApp(pool);
const port = process.env.PORT || 4000;

app.listen(port, () => {
  console.log(`FlowForge backend listening on :${port}`);
});
