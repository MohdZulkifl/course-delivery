import { Router } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be set (32+ chars).');
}

const router = Router();
const SESSION_MS = 8 * 60 * 60 * 1000;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DUMMY_HASH = bcrypt.hashSync('no-such-user', 12);

const makeLimiter = (limit) => rateLimit({
  windowMs: 15 * 60 * 1000,
  limit,
  skipSuccessfulRequests: true,
  message: { error: 'Too many attempts. Try again in a few minutes.' },
});
const loginLimiter = makeLimiter(20);
const registerLimiter = makeLimiter(10);

const createToken = (user) =>
  jwt.sign({ sub: user.id }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: SESSION_MS / 1000,
  });

const publicUser = ({ id, email, name, role }) => ({ id, email, name, role });
const text = (v) => (typeof v === 'string' ? v : '');

// Validates input and inserts. Returns { error } or { user }.
async function createUser(body, role) {
  const name = text(body?.name).trim();
  const email = text(body?.email).trim().toLowerCase();
  const password = text(body?.password);

  if (!name) return { status: 400, error: 'Name is required.' };
  if (!EMAIL_RE.test(email)) return { status: 400, error: 'Enter a valid email.' };
  if (password.length < 8 || Buffer.byteLength(password) > 72) {
    return { status: 400, error: 'Password must be 8 to 72 characters.' };
  }

  const hash = await bcrypt.hash(password, 12);
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, name, role`,
      [email, hash, name, role],
    );
    return { user: publicUser(rows[0]) };
  } catch (err) {
    if (err.code === '23505') {
      return { status: 409, error: 'An account with this email already exists.' };
    }
    throw err;
  }
}

// Public signup: ALWAYS learner. Role client se kabhi nahi liya jaata.
router.post('/register', registerLimiter, async (req, res) => {
  const result = await createUser(req.body, 'learner');
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.status(201).json({ user: result.user, token: createToken(result.user) });
});

// Instructor accounts sirf ek logged-in instructor bana sakta hai.
router.post('/instructors', requireAuth, requireRole('instructor'), async (req, res) => {
  const result = await createUser(req.body, 'instructor');
  if (result.error) return res.status(result.status).json({ error: result.error });
  res.status(201).json({ user: result.user });
});

router.post('/login', loginLimiter, async (req, res) => {
  const email = text(req.body?.email).trim();
  const password = text(req.body?.password);
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const { rows } = await pool.query(
    `SELECT id, email, name, role, password_hash, is_active
     FROM users WHERE email = $1`,
    [email],
  );
  const user = rows[0];
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok || !user.is_active) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const account = publicUser(user);
  res.json({ user: account, token: createToken(account) });
});

router.post('/logout', (_req, res) => res.status(204).end());

router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

export default router;