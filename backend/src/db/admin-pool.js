import 'dotenv/config'
import pg from 'pg'

if (!process.env.DATABASE_URL) {
  throw new Error('Missing DATABASE_URL. Set the owner connection in backend/.env for migrations and database tools.')
}

const { Pool } = pg

// Schema administration always uses the owner URL, never the restricted API role.
export const adminPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
})