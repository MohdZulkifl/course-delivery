import 'dotenv/config'
import pg from 'pg'

const connectionString = process.env.APP_DATABASE_URL || process.env.DATABASE_URL

if (!connectionString) {
  throw new Error('Missing APP_DATABASE_URL and DATABASE_URL. Configure a database connection in backend/.env.')
}
if (!process.env.APP_DATABASE_URL) {
  console.warn('APP_DATABASE_URL is empty; backend is falling back to DATABASE_URL (owner connection). Configure APP_DATABASE_URL for least privilege.')
}
if (!process.env.JWT_SECRET) {
  throw new Error('Missing JWT_SECRET. Set it in backend/.env before starting the server.')
}

const { Pool } = pg

// Supabase PostgreSQL connections use TLS.
export const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
})