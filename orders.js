// server/routes/orders.js
const express = require('express');
const { run, get, all, lastInsertId } = require('./database');
const { requireAdmin } = require('./auth');

const router = express.Router();

function rowToOrder(row) {
  return {
    orderId: row.order_ref,
    watchId: row.watch_id || null,
    watchName: row.watch_name || null,
    watchImage: row.watch_image || null,
    category: row.category,
    model: row.model,
    proposedPrice: row.proposed_price !== null && row.proposed_price !== undefined ? row.proposed_price : null,
    firstName: row.first_name,
    surname: row.surname,
    email: row.email,
    phone: row.phone,
    message: row.message,
    status: row.status,
    date: row.created_at
  };
}

// --- Public: submit a new order/request ------------------------------------
router.post('/', (req, res) => {
  const { category, model, watchId, proposedPrice, firstName, surname, email, phone, message } = req.body;

  if (!firstName || !surname || !email || !phone) {
    return res.status(400).json({ error: 'First name, surname, email and phone are required.' });
  }

  let parsedProposedPrice = null;
  if (proposedPrice !== undefined && proposedPrice !== null && proposedPrice !== '') {
    const num = Number(proposedPrice);
    if (Number.isNaN(num) || num < 0) {
      return res.status(400).json({ error: 'Proposed price must be a valid positive number.' });
    }
    parsedProposedPrice = num;
  }

  let parsedWatchId = null;
  if (watchId !== undefined && watchId !== null && watchId !== '') {
    const num = parseInt(watchId, 10);
    if (!Number.isNaN(num)) parsedWatchId = num;
  }

  const orderRef = 'ORD-' + Date.now();

  run(
    `INSERT INTO orders (order_ref, watch_id, category, model, proposed_price, first_name, surname, email, phone, message, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'New')`,
    [orderRef, parsedWatchId, category || '', model || '', parsedProposedPrice, firstName, surname, email, phone, message || '']
  );

  const row = get('SELECT * FROM orders WHERE order_ref = ?', [orderRef]);
  res.status(201).json(rowToOrder(row));
});

// --- Admin only: list all orders, joined with watch details for full context ---
router.get('/', requireAdmin, (req, res) => {
  const rows = all(`
    SELECT orders.*, watches.name AS watch_name, watches.main_image AS watch_image
    FROM orders
    LEFT JOIN watches ON watches.id = orders.watch_id
    ORDER BY orders.created_at DESC
  `);
  res.json(rows.map(rowToOrder));
});

// --- Admin only: update order status -----------------------------------------
router.patch('/:orderId/status', requireAdmin, (req, res) => {
  const { status } = req.body;
  const allowed = ['New', 'Pending', 'Completed'];
  if (!allowed.includes(status)) {
    return res.status(400).json({ error: `Status must be one of: ${allowed.join(', ')}` });
  }

  const existing = get('SELECT * FROM orders WHERE order_ref = ?', [req.params.orderId]);
  if (!existing) return res.status(404).json({ error: 'Order not found' });

  run('UPDATE orders SET status = ? WHERE order_ref = ?', [status, req.params.orderId]);
  const updated = get('SELECT * FROM orders WHERE order_ref = ?', [req.params.orderId]);
  res.json(rowToOrder(updated));
});

// --- Admin only: delete order ------------------------------------------------
router.delete('/:orderId', requireAdmin, (req, res) => {
  const existing = get('SELECT * FROM orders WHERE order_ref = ?', [req.params.orderId]);
  if (!existing) return res.status(404).json({ error: 'Order not found' });

  run('DELETE FROM orders WHERE order_ref = ?', [req.params.orderId]);
  res.json({ success: true });
});

module.exports = router;
