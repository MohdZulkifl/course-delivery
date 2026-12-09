export class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const text = (value) => (typeof value === 'string' ? value : '')

export function parsePositiveInt(raw, fallback, max = Number.MAX_SAFE_INTEGER) {
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 1) return null
  return Math.min(value, max)
}

export const handle = (fn) => (req, res, next) =>
  Promise.resolve()
    .then(() => fn(req, res))
    .catch((error) => {
      if (res.headersSent) return next(error)
      if (error instanceof HttpError) {
        return res.status(error.status).json({ error: error.message })
      }
      if (error?.code === '23514') {
        return res.status(409).json({ error: error.message })
      }
      if (error?.code === '23503') {
        return res.status(400).json({ error: 'A referenced record does not exist.' })
      }
      if (error?.code === '23505') {
        return res.status(409).json({ error: 'This record already exists.' })
      }
      if (error?.code === '42501') {
        return res.status(403).json({ error: 'You do not have permission to do this.' })
      }
      console.error(error)
      return res.status(500).json({ error: 'An unexpected server error occurred.' })
    })
