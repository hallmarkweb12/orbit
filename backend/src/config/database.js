const { Pool } = require("pg");
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: true } : false,
  max: 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});
pool.on("error", (err) => console.error("Unexpected PostgreSQL pool error:", err));
async function checkDatabaseConnection() {
  const result = await pool.query("SELECT NOW() AS database_time");
  return result.rows[0];
}
module.exports = { pool, checkDatabaseConnection };
