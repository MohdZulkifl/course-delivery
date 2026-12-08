import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';

/** Verifies a Bearer JWT and sets req.user from the database. */
export async function requireAuth(req, res, next) {
  const authorization = req.get('authorization') || '';
  const match = authorization.match(/^Bearer\s+(\S+)$/i);
  if (!match) return res.status(401).json({ error: 'Please sign in.' });

  let payload;
  try {
    payload = jwt.verify(match[1], process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch {
    return res.status(401).json({ error: 'Session expired. Please sign in again.' });
  }

  // Read the current role on every request so role changes take effect
  // immediately, not when the token expires.
  const { rows } = await pool.query(
    'SELECT id, email, full_name AS name, role FROM users WHERE id = $1',
    [payload.sub],
  );
  if (!rows[0]) return res.status(401).json({ error: 'Account is not available.' });

  req.user = rows[0];
  next();
}

/** Allows only the listed roles. Must run after requireAuth. */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) {
      return res.status(403).json({ error: 'You do not have permission to do this.' });
    }
    next();
  };
}
