// server/routes/auth.js
const express = require('express');
const bcrypt = require('bcryptjs');
const { run, get, lastInsertId } = require('./database');
const { signToken, authenticate } = require('./auth');

const router = express.Router();

const COOKIE_OPTS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  maxAge: 8 * 60 * 60 * 1000 // 8 hours
};

// --- Customer sign up (username + password, no email needed) ---------------
router.post('/signup', (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }
  if (username.trim().length < 3) {
    return res.status(400).json({ error: 'Username must be at least 3 characters.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }
  if (username.includes('@')) {
    return res.status(400).json({ error: 'Username cannot contain @. Use a plain name.' });
  }

  const existing = get('SELECT id FROM customers WHERE username = ?', [username.trim()]);
  if (existing) {
    return res.status(409).json({ error: 'This username is already taken.' });
  }

  // Also make sure the username doesn't clash with the admin name
  const adminClash = get('SELECT id FROM admins WHERE name = ?', [username.trim()]);
  if (adminClash) {
    return res.status(409).json({ error: 'This username is already taken.' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  run('INSERT INTO customers (username, password_hash) VALUES (?, ?)', [
    username.trim(),
    passwordHash
  ]);

  res.json({ success: true, message: 'Account created. Please sign in.' });
});

// --- Unified sign in -------------------------------------------------------
// One field for everyone: customers sign in with their username, the single
// admin signs in with their admin name. No email needed for anyone.
// The server first checks customers, then checks the admin account.
router.post('/signin', (req, res) => {
  const { identifier, password } = req.body;
  if (!identifier || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  if (identifier.includes('@')) {
    return res.status(400).json({ error: 'Use your username, not an email address.' });
  }

  // Check customers first
  const user = get('SELECT * FROM customers WHERE username = ?', [identifier.trim()]);
  if (user && bcrypt.compareSync(password, user.password_hash)) {
    const token = signToken({ id: user.id, username: user.username, role: 'customer' });
    res.cookie('token', token, COOKIE_OPTS);
    return res.json({ success: true, user: { id: user.id, username: user.username, role: 'customer' } });
  }

  // Then check the admin account
  const admin = get('SELECT * FROM admins WHERE name = ?', [identifier.trim()]);
  if (admin && bcrypt.compareSync(password, admin.password_hash)) {
    const token = signToken({ id: admin.id, name: admin.name, role: 'admin' });
    res.cookie('token', token, COOKIE_OPTS);
    return res.json({ success: true, user: { id: admin.id, name: admin.name, role: 'admin' } });
  }

  return res.status(401).json({ error: 'Invalid username or password.' });
});

// --- Current session info --------------------------------------------------
router.get('/me', authenticate, (req, res) => {
  res.json({ user: req.user });
});

// --- Admin: update own name/password (the only "staff management" left
//     now that there is a single master admin account) ---------------------
router.put('/admin-account', authenticate, (req, res) => {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }

  const { currentPassword, newName, newPassword } = req.body;
  if (!currentPassword) {
    return res.status(400).json({ error: 'Current password is required to make changes.' });
  }

  const admin = get('SELECT * FROM admins WHERE id = ?', [req.user.id]);
  if (!admin || !bcrypt.compareSync(currentPassword, admin.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }

  const name = (newName && newName.trim()) || admin.name;
  let passwordHash = admin.password_hash;

  if (newPassword) {
    if (newPassword.length < 8) {
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    }
    passwordHash = bcrypt.hashSync(newPassword, 12);
  }

  if (name !== admin.name) {
    const clash = get('SELECT id FROM admins WHERE name = ? AND id != ?', [name, admin.id]);
    if (clash) {
      return res.status(409).json({ error: 'That name is already taken.' });
    }
  }

  run('UPDATE admins SET name = ?, password_hash = ? WHERE id = ?', [name, passwordHash, admin.id]);

  // Issue a fresh token in case the name changed
  const token = signToken({ id: admin.id, name, role: 'admin' });
  res.cookie('token', token, COOKIE_OPTS);
  res.json({ success: true, user: { id: admin.id, name, role: 'admin' } });
});

// --- Sign out ---------------------------------------------------------------
router.post('/signout', (req, res) => {
  res.clearCookie('token', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
  res.json({ success: true });
});

module.exports = router;
