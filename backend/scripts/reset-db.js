import 'dotenv/config'
import { adminPool } from '../src/db/admin-pool.js'

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to reset the database when NODE_ENV=production.')
  process.exit(1)
}
if (!process.argv.slice(2).includes('--yes')) {
  console.error('Refusing to reset without --yes. Usage: npm run db:reset -- --yes')
  process.exit(1)
}

const functions = [
  'current_actor(uuid)',
  'users_before_update()',
  'courses_before_write()',
  'courses_log_events()',
  'lessons_before_update()',
  'lessons_before_delete()',
  'lessons_after_delete_recalc()',
  'lessons_log_change()',
  'lessons_log_reorder()',
  'enrollments_before_insert()',
  'enrollments_before_update()',
  'enrollments_log_event()',
  'lesson_progress_before_insert()',
  'lesson_progress_after_insert()',
  'course_events_before_insert()',
  'alert_dismissals_before_insert()',
  'forbid_mutation()',
]

const client = await adminPool.connect()
try {
  await client.query('BEGIN')
  await client.query('DROP VIEW IF EXISTS public.active_inactivity_alerts CASCADE')
  for (const table of [
    'alert_dismissals', 'course_events', 'lesson_progress', 'enrollments',
    'lessons', 'courses', 'categories', 'users',
  ]) {
    await client.query(`DROP TABLE IF EXISTS public.${table} CASCADE`)
  }
  for (const signature of functions) {
    await client.query(`DROP FUNCTION IF EXISTS public.${signature} CASCADE`)
  }
  for (const type of ['course_event_type', 'progress_status', 'course_status', 'user_role']) {
    await client.query(`DROP TYPE IF EXISTS public.${type} CASCADE`)
  }
  await client.query(
    'DELETE FROM public.schema_migrations WHERE filename = ANY($1::text[])',
    [['001_schema.sql', '001_init.sql']],
  )
  await client.query('COMMIT')
  console.log('Schema objects reset. Extensions, app_backend role, and schema_migrations table were kept.')
} catch (error) {
  await client.query('ROLLBACK')
  console.error('Database reset failed:', error.message)
  process.exitCode = 1
} finally {
  client.release()
  await adminPool.end()
}