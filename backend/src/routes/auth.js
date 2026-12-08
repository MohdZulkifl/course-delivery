import { Router } from 'express';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

const SESSION_MS = 8 * 60 * 60 * 1000;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/; // same rule as users_email_format
// Compared against when the email is unknown, so both failures take similar time.
const DUMMY_HASH = bcrypt.hashSync('no-such-user', 12);

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true, // only failed attempts count
  message: { error: 'Too many attempts. Try again in a few minutes.' },
});

function createToken(user) {
  return jwt.sign({ sub: user.id }, process.env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: SESSION_MS / 1000,
  });
}

const publicUser = ({ id, email, name, role }) => ({ id, email, name, role });
const text = (value) => (typeof value === 'string' ? value : '');

router.post('/register', limiter, async (req, res) => {
  const name = text(req.body?.name).trim();
  const email = text(req.body?.email).trim().toLowerCase();
  const password = text(req.body?.password);
  const requestedRole = text(req.body?.role).trim().toLowerCase();
  const role = requestedRole;

  if (!name) return res.status(400).json({ error: 'Name is required.' });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email.' });
  if (!['learner', 'instructor'].includes(role)) {
    return res.status(400).json({ error: 'Choose learner or instructor.' });
  }
  // bcrypt silently ignores everything after 72 bytes.
  if (password.length < 8 || Buffer.byteLength(password) > 72) {
    return res.status(400).json({ error: 'Password must be 8 to 72 characters.' });
  }

  const hash = await bcrypt.hash(password, 12);
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, full_name, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, full_name AS name, role`,
      [email, hash, name, role],
    );
    const user = publicUser(rows[0]);
    const token = createToken(user);
    res.status(201).json({ user, token });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    throw err;
  }
});

router.post('/login', limiter, async (req, res) => {
  const email = text(req.body?.email).trim();
  const password = text(req.body?.password);
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  const { rows } = await pool.query(
    `SELECT id, email, full_name AS name, role, password_hash
     FROM users WHERE email = $1`,
    [email], // users.email is citext, so the match ignores case
  );
  const user = rows[0];
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  // One message for both cases, so login does not reveal which emails exist.
  if (!user || !ok) return res.status(401).json({ error: 'Invalid email or password.' });

  const publicAccount = publicUser(user);
  const token = createToken(publicAccount);
  res.json({ user: publicAccount, token });
});

// JWTs are stateless; the client logs out by removing its localStorage token.
router.post('/logout', (_req, res) => {
  res.status(204).end();
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

export default router;
