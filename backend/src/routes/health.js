import { Router } from 'express'
import { pool } from '../db/pool.js'

const router = Router()

router.get('/', async (_request, response) => {
  try {
    await pool.query('SELECT 1')
    response.json({ status: 'ok', db: 'connected' })
  } catch (error) {
    console.error('Health check database query failed:', error.message)
    response.status(503).json({ status: 'error', db: 'error' })
  }
})

export default router
