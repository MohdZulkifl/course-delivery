import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';

export async function requireAuth(req, res, next) {
  try {
    const [scheme, token] = (req.get('authorization') ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    let payload;
    try {
      payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
    const { rows } = await pool.query(
      'SELECT id, email, name, role FROM users WHERE id = $1 AND is_active',
      [payload.sub],
    );
    if (!rows[0]) return res.status(401).json({ error: 'Account not found or disabled.' });
    req.user = rows[0];
    next();
  } catch (err) {
    next(err);
  }
}

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role)
    ? next()
    : res.status(403).json({ error: 'You do not have permission to do this.' });