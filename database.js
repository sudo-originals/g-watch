// server/db/database.js
// SQLite database wrapper using sql.js (pure WASM, no native compilation needed).
// The DB lives in memory while the process runs and is flushed to disk on every
// write so data survives restarts, just like a normal SQLite file on disk.

const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');

const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.cwd(), process.env.DB_PATH)
  : path.join(__dirname, 'gwatch.sqlite');

let SQL = null;
let db = null;
let saveTimer = null;

function persistNow() {
  if (!db) return;
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, buffer);
}

// Debounce disk writes slightly so rapid successive writes don't thrash the disk,
// while still guaranteeing persistence almost immediately.
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    persistNow();
    saveTimer = null;
  }, 50);
}

async function initDb() {
  if (db) return db;

  SQL = await initSqlJs({
    // Locate the wasm file that ships inside the sql.js package
    locateFile: (file) => path.join(require.resolve('sql.js'), '..', file)
  });

  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  createSchema();
  persistNow();
  return db;
}

function createSchema() {
  db.run(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS watches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      brand TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      condition TEXT NOT NULL DEFAULT 'New',
      discount INTEGER NOT NULL DEFAULT 0,
      main_image TEXT NOT NULL,
      side_image_1 TEXT,
      side_image_2 TEXT,
      side_image_3 TEXT,
      description TEXT,
      category TEXT NOT NULL,
      price REAL NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_ref TEXT NOT NULL UNIQUE,
      watch_id INTEGER,
      category TEXT,
      model TEXT,
      proposed_price REAL,
      first_name TEXT NOT NULL,
      surname TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL,
      message TEXT,
      status TEXT NOT NULL DEFAULT 'New',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  migrateSchema();
}

// Adds columns that may be missing on databases created by earlier versions
// of this app, without touching any existing data.
function migrateSchema() {
  addColumnIfMissing('watches', 'name', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('watches', 'brand', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('watches', 'condition', "TEXT NOT NULL DEFAULT 'New'");
  addColumnIfMissing('watches', 'discount', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('orders', 'watch_id', 'INTEGER');
  addColumnIfMissing('orders', 'proposed_price', 'REAL');
  // Customers table: add username column if migrating from email-based schema
  addColumnIfMissing('customers', 'username', "TEXT NOT NULL DEFAULT ''");
}

function addColumnIfMissing(table, column, definition) {
  const stmt = db.prepare(`PRAGMA table_info(${table})`);
  const existing = [];
  while (stmt.step()) {
    existing.push(stmt.getAsObject().name);
  }
  stmt.free();

  if (!existing.includes(column)) {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

// --- Query helpers -------------------------------------------------------

function run(sql, params = []) {
  db.run(sql, params);
  scheduleSave();
}

function get(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  let result = null;
  if (stmt.step()) {
    result = stmt.getAsObject();
  }
  stmt.free();
  return result;
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

// Returns the id of the last inserted row
function lastInsertId() {
  const row = get('SELECT last_insert_rowid() AS id');
  return row ? row.id : null;
}

module.exports = {
  initDb,
  run,
  get,
  all,
  lastInsertId,
  persistNow,
  getRawDb: () => db
};
