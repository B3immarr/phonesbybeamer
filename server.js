'use strict';

const express = require('express');
const session = require('express-session');
const SQLiteStore = require('connect-sqlite3')(session);
const bcrypt = require('bcrypt');
const Database = require('better-sqlite3');
const multer = require('multer');
const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// ─── Config ───────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme';
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-secret-change-in-production';
const DB_PATH = path.join(__dirname, 'db', 'phones.db');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
const PUBLIC_DIR = path.join(__dirname, 'public');

// Ensure dirs exist
[path.dirname(DB_PATH), UPLOADS_DIR].forEach(d => fs.mkdirSync(d, { recursive: true }));

// ─── Database ─────────────────────────────────────────────────────────────────
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS phones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    brand TEXT NOT NULL,
    model TEXT,
    storage TEXT,
    condition TEXT NOT NULL,
    color TEXT,
    price INTEGER NOT NULL,
    battery_health INTEGER,
    description TEXT,
    features TEXT DEFAULT '[]',
    source TEXT DEFAULT 'Dubai Stock',
    warranty TEXT DEFAULT 'No warranty',
    sold INTEGER DEFAULT 0,
    featured INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS phone_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone_id INTEGER NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    is_primary INTEGER DEFAULT 0,
    sort_order INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );
`);

// Default settings
const defaultSettings = {
  whatsapp_number: '254700000000',
  business_name: 'phonesbybeamer',
  tagline: 'Premium phones. Dubai sourced. Kenya delivered.',
  location: 'Nairobi, Kenya'
};
for (const [key, value] of Object.entries(defaultSettings)) {
  db.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)`).run(key, value);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const getSetting = key => {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
};

const getPhone = id => {
  const phone = db.prepare('SELECT * FROM phones WHERE id = ?').get(id);
  if (!phone) return null;
  phone.features = JSON.parse(phone.features || '[]');
  phone.images = db.prepare('SELECT * FROM phone_images WHERE phone_id = ? ORDER BY is_primary DESC, sort_order ASC').all(id);
  return phone;
};

// ─── App Setup ────────────────────────────────────────────────────────────────
const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(session({
  store: new SQLiteStore({ db: 'sessions.db', dir: path.dirname(DB_PATH) }),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 7 * 24 * 60 * 60 * 1000, httpOnly: true }
}));

// Static files
app.use('/uploads', express.static(UPLOADS_DIR));
app.use(express.static(PUBLIC_DIR));

// ─── Multer ───────────────────────────────────────────────────────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024, files: 15 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Images only'));
  }
});

const processImage = async (buffer, filename) => {
  const webpFilename = filename.replace(/\.[^.]+$/, '') + '.webp';
  const outPath = path.join(UPLOADS_DIR, webpFilename);
  await sharp(buffer)
    .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85 })
    .toFile(outPath);
  return webpFilename;
};

// ─── Auth Middleware ───────────────────────────────────────────────────────────
const requireAdmin = (req, res, next) => {
  if (req.session.isAdmin) return next();
  res.status(401).json({ error: 'Unauthorized' });
};

// ─── Public API ───────────────────────────────────────────────────────────────
app.get('/api/phones', (req, res) => {
  const { search, brand, storage, condition, featured, sort } = req.query;
  let query = 'SELECT p.*, (SELECT filename FROM phone_images WHERE phone_id = p.id AND is_primary = 1 LIMIT 1) as primary_image FROM phones p WHERE 1=1';
  const params = [];

  if (search) { query += ' AND (p.title LIKE ? OR p.brand LIKE ? OR p.model LIKE ?)'; const s = `%${search}%`; params.push(s, s, s); }
  if (brand) { query += ' AND p.brand = ?'; params.push(brand); }
  if (storage) { query += ' AND p.storage = ?'; params.push(storage); }
  if (condition) { query += ' AND p.condition = ?'; params.push(condition); }
  if (featured === '1') { query += ' AND p.featured = 1'; }

  const sortMap = {
    'newest': 'p.created_at DESC',
    'price_asc': 'p.price ASC',
    'price_desc': 'p.price DESC',
  };
  query += ` ORDER BY ${sortMap[sort] || 'p.created_at DESC'}`;

  const phones = db.prepare(query).all(...params);
  phones.forEach(p => { p.features = JSON.parse(p.features || '[]'); });

  const total = db.prepare('SELECT COUNT(*) as c FROM phones').get().c;
  const available = db.prepare('SELECT COUNT(*) as c FROM phones WHERE sold = 0').get().c;
  const brands = db.prepare('SELECT DISTINCT brand FROM phones ORDER BY brand').all().map(r => r.brand);

  res.json({ phones, meta: { total, available, brands } });
});

app.get('/api/phones/:id', (req, res) => {
  const phone = getPhone(req.params.id);
  if (!phone) return res.status(404).json({ error: 'Not found' });
  res.json(phone);
});

app.get('/api/settings/public', (req, res) => {
  const keys = ['whatsapp_number', 'business_name', 'tagline', 'location'];
  const result = {};
  keys.forEach(k => result[k] = getSetting(k));
  res.json(result);
});

app.get('/api/brands', (req, res) => {
  const brands = db.prepare('SELECT DISTINCT brand FROM phones ORDER BY brand').all().map(r => r.brand);
  res.json(brands);
});

// ─── Admin Auth ───────────────────────────────────────────────────────────────
app.post('/api/admin/login', async (req, res) => {
  const { password } = req.body;
  const isValid = await bcrypt.compare(password, await bcrypt.hash(ADMIN_PASSWORD, 10).then(() => bcrypt.hash(ADMIN_PASSWORD, 10)));
  // Simple direct compare since password is stored as plaintext env var
  if (password === ADMIN_PASSWORD) {
    req.session.isAdmin = true;
    res.json({ success: true });
  } else {
    res.status(401).json({ error: 'Invalid password' });
  }
});

app.post('/api/admin/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

app.get('/api/admin/check', (req, res) => {
  res.json({ isAdmin: !!req.session.isAdmin });
});

// ─── Admin Phones CRUD ────────────────────────────────────────────────────────
app.get('/api/admin/phones', requireAdmin, (req, res) => {
  const phones = db.prepare(`
    SELECT p.*, (SELECT filename FROM phone_images WHERE phone_id = p.id AND is_primary = 1 LIMIT 1) as primary_image,
    (SELECT COUNT(*) FROM phone_images WHERE phone_id = p.id) as image_count
    FROM phones p ORDER BY p.created_at DESC
  `).all();
  phones.forEach(p => { p.features = JSON.parse(p.features || '[]'); });
  res.json(phones);
});

app.get('/api/admin/phones/:id', requireAdmin, (req, res) => {
  const phone = getPhone(req.params.id);
  if (!phone) return res.status(404).json({ error: 'Not found' });
  res.json(phone);
});

app.post('/api/admin/phones', requireAdmin, (req, res) => {
  const { title, brand, model, storage, condition, color, price, battery_health, description, features, source, warranty, sold, featured } = req.body;
  const result = db.prepare(`
    INSERT INTO phones (title, brand, model, storage, condition, color, price, battery_health, description, features, source, warranty, sold, featured)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(title, brand, model || null, storage || null, condition, color || null, parseInt(price), battery_health ? parseInt(battery_health) : null, description || null, JSON.stringify(features || []), source || 'Dubai Stock', warranty || 'No warranty', sold ? 1 : 0, featured ? 1 : 0);
  res.json({ id: result.lastInsertRowid });
});

app.put('/api/admin/phones/:id', requireAdmin, (req, res) => {
  const { title, brand, model, storage, condition, color, price, battery_health, description, features, source, warranty, sold, featured } = req.body;
  db.prepare(`
    UPDATE phones SET title=?, brand=?, model=?, storage=?, condition=?, color=?, price=?, battery_health=?, description=?, features=?, source=?, warranty=?, sold=?, featured=? WHERE id=?
  `).run(title, brand, model || null, storage || null, condition, color || null, parseInt(price), battery_health ? parseInt(battery_health) : null, description || null, JSON.stringify(features || []), source || 'Dubai Stock', warranty || 'No warranty', sold ? 1 : 0, featured ? 1 : 0, req.params.id);
  res.json({ success: true });
});

app.delete('/api/admin/phones/:id', requireAdmin, (req, res) => {
  // Delete images from disk
  const images = db.prepare('SELECT filename FROM phone_images WHERE phone_id = ?').all(req.params.id);
  images.forEach(img => {
    const fp = path.join(UPLOADS_DIR, img.filename);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
  });
  db.prepare('DELETE FROM phones WHERE id = ?').run(req.params.id);
  res.json({ success: true });
});

app.patch('/api/admin/phones/:id/toggle', requireAdmin, (req, res) => {
  const { field } = req.body;
  if (!['sold', 'featured'].includes(field)) return res.status(400).json({ error: 'Invalid field' });
  const phone = db.prepare('SELECT * FROM phones WHERE id = ?').get(req.params.id);
  if (!phone) return res.status(404).json({ error: 'Not found' });
  db.prepare(`UPDATE phones SET ${field} = ? WHERE id = ?`).run(phone[field] ? 0 : 1, req.params.id);
  res.json({ success: true, value: !phone[field] });
});

// ─── Admin Images ─────────────────────────────────────────────────────────────
app.post('/api/admin/phones/:id/images', requireAdmin, upload.array('images', 15), async (req, res) => {
  const phoneId = req.params.id;
  const phone = db.prepare('SELECT id FROM phones WHERE id = ?').get(phoneId);
  if (!phone) return res.status(404).json({ error: 'Not found' });

  const existing = db.prepare('SELECT COUNT(*) as c FROM phone_images WHERE phone_id = ?').get(phoneId).c;
  const hasPrimary = db.prepare('SELECT COUNT(*) as c FROM phone_images WHERE phone_id = ? AND is_primary = 1').get(phoneId).c > 0;

  const results = [];
  for (let i = 0; i < req.files.length; i++) {
    const file = req.files[i];
    const filename = `${phoneId}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    try {
      const webpFilename = await processImage(file.buffer, filename);
      const isPrimary = (!hasPrimary && i === 0) ? 1 : 0;
      const result = db.prepare('INSERT INTO phone_images (phone_id, filename, is_primary, sort_order) VALUES (?, ?, ?, ?)').run(phoneId, webpFilename, isPrimary, existing + i);
      results.push({ id: result.lastInsertRowid, filename: webpFilename, is_primary: isPrimary });
    } catch (err) {
      console.error('Image processing error:', err);
    }
  }
  res.json(results);
});

app.delete('/api/admin/images/:imageId', requireAdmin, (req, res) => {
  const img = db.prepare('SELECT * FROM phone_images WHERE id = ?').get(req.params.imageId);
  if (!img) return res.status(404).json({ error: 'Not found' });
  const fp = path.join(UPLOADS_DIR, img.filename);
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
  db.prepare('DELETE FROM phone_images WHERE id = ?').run(req.params.imageId);
  // If was primary, promote next image
  if (img.is_primary) {
    const next = db.prepare('SELECT id FROM phone_images WHERE phone_id = ? LIMIT 1').get(img.phone_id);
    if (next) db.prepare('UPDATE phone_images SET is_primary = 1 WHERE id = ?').run(next.id);
  }
  res.json({ success: true });
});

app.put('/api/admin/images/:imageId/primary', requireAdmin, (req, res) => {
  const img = db.prepare('SELECT * FROM phone_images WHERE id = ?').get(req.params.imageId);
  if (!img) return res.status(404).json({ error: 'Not found' });
  db.prepare('UPDATE phone_images SET is_primary = 0 WHERE phone_id = ?').run(img.phone_id);
  db.prepare('UPDATE phone_images SET is_primary = 1 WHERE id = ?').run(req.params.imageId);
  res.json({ success: true });
});

// ─── Admin Settings ───────────────────────────────────────────────────────────
app.get('/api/admin/settings', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT * FROM settings').all();
  const result = {};
  rows.forEach(r => result[r.key] = r.value);
  res.json(result);
});

app.put('/api/admin/settings', requireAdmin, (req, res) => {
  const allowed = ['whatsapp_number', 'business_name', 'tagline', 'location'];
  const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const key of allowed) {
    if (req.body[key] !== undefined) stmt.run(key, req.body[key]);
  }
  res.json({ success: true });
});

// ─── Admin Stats ──────────────────────────────────────────────────────────────
app.get('/api/admin/stats', requireAdmin, (req, res) => {
  const total = db.prepare('SELECT COUNT(*) as c FROM phones').get().c;
  const available = db.prepare('SELECT COUNT(*) as c FROM phones WHERE sold = 0').get().c;
  const sold = db.prepare('SELECT COUNT(*) as c FROM phones WHERE sold = 1').get().c;
  const featured = db.prepare('SELECT COUNT(*) as c FROM phones WHERE featured = 1').get().c;
  const brands = db.prepare('SELECT COUNT(DISTINCT brand) as c FROM phones').get().c;
  res.json({ total, available, sold, featured, brands });
});

// ─── SPA Fallback ─────────────────────────────────────────────────────────────
app.get('/admin', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));
app.get('/', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

// ─── Start ────────────────────────────────────────────────────────────────────
app.listen(PORT, () => console.log(`phonesbybeamer running on port ${PORT}`));
