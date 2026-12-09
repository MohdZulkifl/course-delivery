import 'dotenv/config'
import pg from 'pg'

const { Pool } = pg
const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL

if (!connectionString) {
  throw new Error('Missing APP_DATABASE_URL or DATABASE_URL. Set the database connection in backend/.env.')
}

export const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
})

export async function withActor(actorId, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // SET LOCAL parameters accept nahi karta; set_config(..., true) transaction-scoped hai.
    await client.query("SELECT set_config('app.actor_id', $1, true)", [actorId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
