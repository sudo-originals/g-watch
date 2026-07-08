// server/routes/watches.js
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { run, get, all, lastInsertId } = require('./database');
const { requireAdmin } = require('./auth');

const router = express.Router();

// --- Image upload setup -----------------------------------------------------
const UPLOADS_DIR = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    const unique = crypto.randomBytes(12).toString('hex');
    cb(null, `watch-${Date.now()}-${unique}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
      return cb(new Error('Only JPEG, PNG, WEBP or GIF images are allowed.'));
    }
    cb(null, true);
  }
});

const uploadFields = upload.fields([
  { name: 'mainImageFile', maxCount: 1 },
  { name: 'sideImageFile1', maxCount: 1 },
  { name: 'sideImageFile2', maxCount: 1 },
  { name: 'sideImageFile3', maxCount: 1 }
]);

function fileUrl(file) {
  if (!file) return null;
  return `/uploads/${file.filename}`;
}

function resolveImage(uploadedFile, urlValue) {
  const uploaded = fileUrl(uploadedFile);
  if (uploaded) return uploaded;
  if (urlValue && String(urlValue).trim()) return String(urlValue).trim();
  return null;
}

function rowToWatch(row) {
  const discount = parseInt(row.discount, 10) || 0;
  const price = row.price;
  const discountedPrice = discount > 0
    ? Math.round(price * (1 - discount / 100) * 100) / 100
    : null;

  return {
    id: row.id,
    brand: row.brand || '',
    name: row.name || '',
    condition: row.condition || 'New',
    discount,
    discountedPrice,
    mainImage: row.main_image,
    sideImages: [row.side_image_1, row.side_image_2, row.side_image_3].filter(Boolean),
    description: row.description,
    category: row.category,
    price,
    quantity: row.quantity,
    dateAdded: row.created_at
  };
}

// --- Public: list watches ---------------------------------------------------
// ?category=Male&search=rolex
router.get('/', (req, res) => {
  const { category, search } = req.query;
  const conditions = [];
  const params = [];

  if (category) {
    conditions.push('category = ?');
    params.push(category);
  }
  if (search && search.trim()) {
    conditions.push('(name LIKE ? OR brand LIKE ? OR description LIKE ?)');
    const term = `%${search.trim()}%`;
    params.push(term, term, term);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = all(`SELECT * FROM watches ${where} ORDER BY created_at DESC`, params);
  res.json(rows.map(rowToWatch));
});

// --- Public: single watch ---------------------------------------------------
router.get('/:id', (req, res) => {
  const row = get('SELECT * FROM watches WHERE id = ?', [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Watch not found' });
  res.json(rowToWatch(row));
});

// --- Admin only: create watch -----------------------------------------------
router.post('/', requireAdmin, uploadFields, (req, res, next) => {
  try {
    const { brand, name, condition, description, category, price, quantity,
            mainImage, sideImage1, sideImage2, sideImage3 } = req.body;

    const files = req.files || {};
    const resolvedMain = resolveImage(files.mainImageFile?.[0], mainImage);
    const resolvedS1   = resolveImage(files.sideImageFile1?.[0], sideImage1);
    const resolvedS2   = resolveImage(files.sideImageFile2?.[0], sideImage2);
    const resolvedS3   = resolveImage(files.sideImageFile3?.[0], sideImage3);

    if (!brand || !brand.trim()) {
      return res.status(400).json({ error: 'Watch brand is required.' });
    }
    if (!resolvedMain) {
      return res.status(400).json({ error: 'A main image (upload or URL) is required.' });
    }
    if (!category || price === undefined || quantity === undefined) {
      return res.status(400).json({ error: 'category, price and quantity are required.' });
    }

    const watchCondition = condition === 'Used' ? 'Used' : 'New';
    const watchName = (name && name.trim()) ? name.trim() : '';

    run(
      `INSERT INTO watches (brand, name, condition, discount, main_image, side_image_1, side_image_2, side_image_3, description, category, price, quantity)
       VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [brand.trim(), watchName, watchCondition, resolvedMain, resolvedS1, resolvedS2, resolvedS3,
       description || '', category, price, quantity]
    );

    const id = lastInsertId();
    const row = get('SELECT * FROM watches WHERE id = ?', [id]);
    res.status(201).json(rowToWatch(row));
  } catch (err) {
    next(err);
  }
});

// --- Admin only: update watch -----------------------------------------------
router.put('/:id', requireAdmin, uploadFields, (req, res, next) => {
  try {
    const existing = get('SELECT * FROM watches WHERE id = ?', [req.params.id]);
    if (!existing) return res.status(404).json({ error: 'Watch not found' });

    const {
      brand = existing.brand,
      name = existing.name,
      condition = existing.condition,
      description = existing.description,
      category = existing.category,
      price = existing.price,
      quantity = existing.quantity,
      mainImage, sideImage1, sideImage2, sideImage3
    } = req.body;

    const files = req.files || {};
    const resolvedMain = resolveImage(files.mainImageFile?.[0], mainImage) || existing.main_image;
    const resolvedS1   = resolveImage(files.sideImageFile1?.[0], sideImage1) || existing.side_image_1;
    const resolvedS2   = resolveImage(files.sideImageFile2?.[0], sideImage2) || existing.side_image_2;
    const resolvedS3   = resolveImage(files.sideImageFile3?.[0], sideImage3) || existing.side_image_3;
    const watchCondition = condition === 'Used' ? 'Used' : 'New';

    run(
      `UPDATE watches SET brand = ?, name = ?, condition = ?, main_image = ?,
       side_image_1 = ?, side_image_2 = ?, side_image_3 = ?,
       description = ?, category = ?, price = ?, quantity = ? WHERE id = ?`,
      [brand, name, watchCondition, resolvedMain, resolvedS1, resolvedS2, resolvedS3,
       description, category, price, quantity, req.params.id]
    );

    const updated = get('SELECT * FROM watches WHERE id = ?', [req.params.id]);
    res.json(rowToWatch(updated));
  } catch (err) {
    next(err);
  }
});

// --- Admin only: set discount on a watch ------------------------------------
router.patch('/:id/discount', requireAdmin, (req, res) => {
  const existing = get('SELECT * FROM watches WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Watch not found' });

  let discount = parseInt(req.body.discount, 10);
  if (isNaN(discount) || discount < 0 || discount > 100) {
    return res.status(400).json({ error: 'Discount must be a number between 0 and 100.' });
  }

  run('UPDATE watches SET discount = ? WHERE id = ?', [discount, req.params.id]);
  const updated = get('SELECT * FROM watches WHERE id = ?', [req.params.id]);
  res.json(rowToWatch(updated));
});

// --- Admin only: delete watch -----------------------------------------------
router.delete('/:id', requireAdmin, (req, res) => {
  const existing = get('SELECT * FROM watches WHERE id = ?', [req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Watch not found' });

  run('DELETE FROM watches WHERE id = ?', [req.params.id]);

  [existing.main_image, existing.side_image_1, existing.side_image_2, existing.side_image_3]
    .filter(Boolean)
    .filter((img) => img.startsWith('/uploads/'))
    .forEach((img) => {
      const filePath = path.join(UPLOADS_DIR, path.basename(img));
      fs.unlink(filePath, () => {});
    });

  res.json({ success: true });
});

// Multer error handler
router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.message });
  }
  if (err && err.message) {
    return res.status(400).json({ error: err.message });
  }
  next(err);
});

module.exports = router;
