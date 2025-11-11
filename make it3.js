const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const User = require('./models/User');
const Article = require('./models/Article');
const Contact = require('./models/Contact');

const SECRET = 'makeit_newshub_2025_SECRET_KEY_CHANGE_IN_PROD'; // 🔒 Change in prod!

const app = express();
app.use(cors());
app.use(express.json());

// Initialize DB
const dbPath = path.join(__dirname, 'db', 'database.sqlite');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) throw err;
  console.log('✅ Connected to SQLite DB');
});

// Create tables (run once)
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS articles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      excerpt TEXT NOT NULL,
      content TEXT,
      category TEXT NOT NULL,
      image_url TEXT,
      published_at DATETIME,
      status TEXT DEFAULT 'published' CHECK(status IN ('draft', 'published'))
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT,
      message TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Seed 1 admin user (email: admin@example.com, pass: admin123)
  const adminEmail = 'admin@example.com';
  db.get('SELECT 1 FROM users WHERE email = ?', [adminEmail], (err, row) => {
    if (!row) {
      User.create(db, {
        name: 'Admin User',
        email: adminEmail,
        password: 'admin123'
      }).then(() => console.log('✅ Seeded admin user'));
    }
  });
});

// Middleware: Authenticate JWT
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Access token required' });

  jwt.verify(token, SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token' });
    req.user = user;
    next();
  });
}

// === API ROUTES ===

// 🔐 Auth
app.post('/api/auth/signup', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email, and password required' });
  }

  try {
    const existing = await User.findByEmail(db, email);
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    const user = await User.create(db, { name, email, password });
    const token = jwt.sign({ id: user.id, email: user.email, name: user.name }, SECRET, { expiresIn: '7d' });

    res.status(201).json({ user: { id: user.id, name: user.name, email: user.email }, token });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Signup failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password required' });
  }

  try {
    const user = await User.findByEmail(db, email);
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });

    const valid = await User.verifyPassword(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    const token = jwt.sign({ id: user.id, email: user.email, name: user.name }, SECRET, { expiresIn: '7d' });
    res.json({ user: { id: user.id, name: user.name, email: user.email }, token });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Login failed' });
  }
});

// 📰 Articles
app.get('/api/articles', async (req, res) => {
  try {
    const articles = await Article.getAll(db);
    // Group by category
    const grouped = {
      entertainment: [],
      africa: [],
      military: []
    };
    articles.forEach(a => {
      if (grouped[a.category]) grouped[a.category].push(a);
    });
    res.json(grouped);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch articles' });
  }
});

app.get('/api/articles/:id', async (req, res) => {
  const { id } = req.params;
  try {
    const article = await Article.getById(db, id);
    if (!article) return res.status(404).json({ error: 'Article not found' });
    res.json(article);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch article' });
  }
});

// 🔒 Protected routes (Dashboard)
app.post('/api/articles', authenticateToken, async (req, res) => {
  const { title, excerpt, content, category, image_url, status } = req.body;
  try {
    const article = await Article.create(db, { title, excerpt, content, category, image_url, status });
    res.status(201).json(article);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create article' });
  }
});

app.put('/api/articles/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  try {
    await Article.update(db, id, req.body);
    res.json({ id, ...req.body });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update article' });
  }
});

app.delete('/api/articles/:id', authenticateToken, async (req, res) => {
  const { id } = req.params;
  try {
    await Article.delete(db, id);
    res.json({ message: 'Article deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete article' });
  }
});

// 📬 Contact
app.post('/api/contact', async (req, res) => {
  const { name, email, subject, message } = req.body;
  if (!name || !email || !message) {
    return res.status(400).json({ error: 'Name, email, and message required' });
  }

  try {
    await Contact.create(db, { name, email, subject, message });
    res.json({ message: 'Message received. Thank you!' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to send message' });
  }
});

// 📊 Dashboard
app.get('/api/dashboard/stats', authenticateToken, (req, res) => {
  try {
    const articles = db.prepare('SELECT COUNT(*) as count FROM articles WHERE status = "published"').get();
    const comments = { count: 128 }; // placeholder — add real table later
    const views = { count: 234200 }; // placeholder
    const admins = db.prepare('SELECT COUNT(*) as count FROM users').get();

    res.json({
      articles: articles.count,
      admins: admins.count,
      comments: comments.count,
      views: views.count
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

app.get('/api/dashboard/articles', authenticateToken, async (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT id, title, category, published_at, status
      FROM articles
      ORDER BY published_at DESC
      LIMIT 10
    `).all();
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch dashboard articles' });
  }
});

// 🚀 Start Server
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Backend running on http://localhost:${PORT}`);
});