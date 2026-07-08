require('dotenv').config();
const path = require('path');
const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');

const { initDb, get, persistNow } = require('./database');
const authRoutes    = require('./authRoutes');
const watchesRoutes = require('./watches');
const ordersRoutes  = require('./orders');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(cookieParser());

app.use('/api/auth',    authRoutes);
app.use('/api/watches', watchesRoutes);
app.use('/api/orders',  ordersRoutes);

app.get('/api/admin-exists', (req, res) => {
  const admin = get('SELECT id FROM admins LIMIT 1');
  res.json({ exists: !!admin });
});

// Serve everything from the same flat folder
app.use(express.static(__dirname));
app.use(express.static(path.join(__dirname, 'uploads')));

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

async function start() {
  await initDb();
  const server = app.listen(PORT, () => {
    console.log(`\nGWATCH server running at http://localhost:${PORT}\n`);
  });

  function shutdown(signal) {
    console.log(`\nReceived ${signal}, saving database and shutting down...`);
    persistNow();
    server.close(() => process.exit(0));
  }
  process.on('SIGINT',  () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch(err => { console.error('Failed to start server:', err); process.exit(1); });
