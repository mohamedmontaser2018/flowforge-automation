require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { makePool } = require('./db');

async function migrate(connectionString) {
  const pool = makePool(connectionString);
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  try {
    await pool.query(sql);
    console.log('Migration applied to', connectionString || process.env.DATABASE_URL);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  const target = process.argv[2]; // optional explicit connection string
  migrate(target).catch((err) => {
    console.error('Migration failed:', err.message);
    process.exit(1);
  });
}

module.exports = { migrate };
