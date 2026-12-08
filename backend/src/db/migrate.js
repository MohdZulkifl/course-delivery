import 'dotenv/config'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { adminPool } from './admin-pool.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const migrationsDirectory = path.resolve(here, '../../migrations')

try {
  await adminPool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `)

  const files = (await readdir(migrationsDirectory))
    .filter((file) => file.endsWith('.sql'))
    .sort()

  for (const filename of files) {
    const alreadyApplied = await adminPool.query(
      'SELECT 1 FROM schema_migrations WHERE filename = $1',
      [filename],
    )
    if (alreadyApplied.rowCount > 0) continue

    const sql = await readFile(path.join(migrationsDirectory, filename), 'utf8')
    const client = await adminPool.connect()
    try {
      await client.query('BEGIN')
      await client.query(sql)
      await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename])
      await client.query('COMMIT')
      console.log(`Applied ${filename}`)
    } catch (error) {
      await client.query('ROLLBACK')
      console.error(`Migration ${filename} failed:`, error.message)
      throw error
    } finally {
      client.release()
    }
  }

  console.log('Migrations complete')
} catch (error) {
  if (!error.message.startsWith('Migration ')) {
    console.error('Migration runner failed:', error.message)
  }
  process.exitCode = 1
} finally {
  await adminPool.end()
}