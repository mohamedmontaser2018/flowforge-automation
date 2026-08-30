const { Pool } = require('pg');

function makePool(connectionString) {
  return new Pool({
    connectionString: connectionString || process.env.DATABASE_URL,
  });
}

const pool = makePool();

module.exports = { pool, makePool };
