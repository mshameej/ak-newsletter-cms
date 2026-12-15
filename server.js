'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const multer = require('multer');
const bcrypt = require('bcryptjs');

const config = require('./src/config');
const { db, getSettings, saveSettings, parseIssue } = require('./src/db');
const { cleanRich, safeUrl } = require('./src/sanitize');
const { renderEmail } = require('./src/emailTemplate');
const { startSend, usingSmtp } = require('./src/mailer');
const { convertPdf, removePages } = require('./src/pdfPages');
const V = require('./src/views');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.urlencoded({ extended: false, limit: '5mb' }));
app.use(express.json({ limit: '5mb' }));
app.use(session({
  name: 'cms.sid',
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: config.publicUrl.startsWith('https://'), maxAge: 8 * 3600 * 1000 },
}));
// Pages link assets with a ?v= version, so a long cache is safe; plain URLs (email images) get a short one.
app.use('/static', express.static(path.join(__dirname, 'public'), { setHeaders: (res) => res.setHeader('Cache-Control', res.req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=600') }));
// Uploaded images are referenced from emails, so they must stay publicly readable.
app.use('/uploads', express.static(config.uploadDir, { maxAge: '30d', fallthrough: false }));

// ---- helpers ---------------------------------------------------------------
app.use((req, res, next) => {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  if (req.session.userId) {
    req.user = db.prepare('SELECT id, name, email, role, active FROM users WHERE id = ?').get(req.session.userId);
    if (!req.user || !req.user.active) { req.user = null; delete req.session.userId; }
  }
  res.locals.flash = req.session.flash; delete req.session.flash;
  res.page = (fn, data = {}) => res.send(fn({ user: req.user, csrf: req.session.csrf, flash: res.locals.flash, ...data }));
  next();
});
const flash = (req, type, msg) => { req.session.flash = { type, msg }; };

// CSRF check for all state-changing requests.
app.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  // Multipart bodies are only accepted on the upload routes, which check the token after multer parses it.
  if (req.is('multipart/form-data')) return ['/api/upload', '/api/upload-pdf', '/admin/recipients/import', '/issues'].includes(req.path) ? next() : res.status(400).send('Bad request');
  return checkCsrf(req, res, next);
});
function checkCsrf(req, res, next) {
  const t = (req.body && req.body._csrf) || req.get('x-csrf-token');
  if (t && req.session.csrf && crypto.timingSafeEqual(Buffer.from(String(t).padEnd(48).slice(0, 48)), Buffer.from(req.session.csrf))) return next();
  res.status(403).send('Invalid or expired form. Go back, reload the page and try again.');
}
const auth = (req, res, next) => (req.user ? next() : res.redirect('/login'));
const role = (...roles) => (req, res, next) => (req.user && roles.includes(req.user.role) ? next() : res.status(403).send('You do not have permission to do that.'));

function loadIssue(id) {
  return parseIssue(db.prepare(`SELECT i.*, u.name AS published_by_name FROM issues i
    LEFT JOIN users u ON u.id = i.published_by WHERE i.id = ?`).get(id));
}

const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDir,
    filename: (req, file, cb) => {
      const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp' }[file.mimetype] || '';
      cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${ext}`);
    },
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  // SVG is excluded on purpose: it can carry script and most email clients don't render it.
  fileFilter: (req, file, cb) => cb(null, ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(file.mimetype)),
});
// PDF documents are linked from the email (not attached), so they are stored with the uploads.
const pdfUpload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDir,
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.pdf`),
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, file.mimetype === 'application/pdf' || /\.pdf$/i.test(file.originalname)),
});
// Keep only real PDFs (checks the file signature, not just the name).
function acceptPdf(file) {
  if (!file) return null;
  const fd = fs.openSync(file.path, 'r'); const head = Buffer.alloc(5); fs.readSync(fd, head, 0, 5, 0); fs.closeSync(fd);
  if (head.toString() !== '%PDF-') { fs.unlinkSync(file.path); return null; }
  const name = path.basename(file.originalname).replace(/[^\w.\- ()]/g, '_').slice(0, 120) || 'document.pdf';
  return { url: `/uploads/${file.filename}`, name, size: file.size };
}
const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// ---- auth ------------------------------------------------------------------
app.get('/login', (req, res) => (req.user ? res.redirect('/') : res.page(V.loginPage)));
app.post('/login', (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(String(req.body.email || '').trim());
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) {
    return res.status(401).page(V.loginPage, { flash: { type: 'error', msg: 'Incorrect email or password.' }, email: req.body.email });
  }
  req.session.regenerate(() => {
    req.session.userId = u.id;
    req.session.csrf = crypto.randomBytes(24).toString('hex');
    res.redirect('/');
  });
});
app.post('/logout', (req, res) => req.session.destroy(() => res.redirect('/login')));

app.get('/account', auth, (req, res) => res.page(V.accountPage));
app.post('/account/password', auth, (req, res) => {
  const u = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!bcrypt.compareSync(String(req.body.current || ''), u.password_hash)) { flash(req, 'error', 'Current password is incorrect.'); return res.redirect('/account'); }
  if (String(req.body.password || '').length < 8) { flash(req, 'error', 'Use at least 8 characters.'); return res.redirect('/account'); }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(req.body.password, 10), req.user.id);
  flash(req, 'ok', 'Password updated.'); res.redirect('/');
});

// ---- issues ----------------------------------------------------------------
app.get('/', auth, (req, res) => {
  const issues = db.prepare(`SELECT i.id, i.year, i.quarter, i.title, i.status, i.updated_at, i.published_at, u.name AS updated_by_name
    FROM issues i LEFT JOIN users u ON u.id = i.updated_by ORDER BY i.year DESC, i.quarter DESC`).all();
  res.page(V.dashboard, { issues, settings: getSettings() });
});

app.post('/issues', auth, (req, res, next) => pdfUpload.single('pdf')(req, res, (err) => {
  if (err) { flash(req, 'error', err.code === 'LIMIT_FILE_SIZE' ? 'The PDF must be under 25 MB.' : 'Upload failed.'); return res.redirect('/'); }
  next();
}), checkCsrf, async (req, res) => {
  const pdf = acceptPdf(req.file);
  if (req.file && !pdf) { flash(req, 'error', 'That file is not a valid PDF.'); return res.redirect('/'); }
  if (pdf) {
    try { pdf.pages = await convertPdf(path.join(config.uploadDir, path.basename(pdf.url)), config.uploadDir); }
    catch (err) { fs.unlink(path.join(config.uploadDir, path.basename(pdf.url)), () => {}); flash(req, 'error', `Could not read the PDF: ${err.message}`); return res.redirect('/'); }
  }
  const year = Number(req.body.year), quarter = Number(req.body.quarter);
  const title = String(req.body.title || '').trim().slice(0, 200);
  const dropPdf = () => { if (pdf) { fs.unlink(path.join(config.uploadDir, path.basename(pdf.url)), () => {}); removePages(pdf.pages, config.uploadDir); } };
  if (!year || !(quarter >= 1 && quarter <= 4) || !title) { dropPdf(); flash(req, 'error', 'Choose a quarter, year and title.'); return res.redirect('/'); }
  const existing = db.prepare('SELECT id FROM issues WHERE year = ? AND quarter = ?').get(year, quarter);
  if (existing) { dropPdf(); flash(req, 'error', `Q${quarter} ${year} already has content — opened it for you. Add the PDF in the editor.`); return res.redirect(`/issues/${existing.id}`); }
  const slug = `${year}-q${quarter}`;
  const starter = [
    { layout: 'standard', kicker: 'Business update', heading: '', body_html: '' },
    { layout: 'side', kicker: 'People', heading: '', body_html: '' },
    { layout: 'highlight', kicker: 'Reminder', heading: '', body_html: '' },
    { layout: 'quote', kicker: '', heading: '', body_html: '' },
  ];
  const r = db.prepare(`INSERT INTO issues (year, quarter, slug, title, sections_json, created_by, updated_by, pdf_url, pdf_name, pdf_size, pdf_pages_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(year, quarter, slug, title, JSON.stringify(pdf ? [] : starter), req.user.id, req.user.id,
      pdf ? pdf.url : '', pdf ? pdf.name : '', pdf ? pdf.size : 0, JSON.stringify(pdf ? pdf.pages : []));
  if (pdf) flash(req, 'ok', `Content created from "${pdf.name}": its ${pdf.pages.length} page(s) will appear inside the email. Check the preview, or add more below.`);
  res.redirect(`/issues/${r.lastInsertRowid}/edit`);
});

app.get('/issues/:id', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  const sends = db.prepare(`SELECT s.*, u.name AS sent_by_name FROM sends s LEFT JOIN users u ON u.id = s.sent_by
    WHERE s.issue_id = ? ORDER BY s.id DESC LIMIT 50`).all(issue.id);
  const recipientCount = db.prepare('SELECT COUNT(*) AS n FROM recipients WHERE active = 1').get().n;
  res.page(V.issuePage, { issue, sends, settings: getSettings(), usingSmtp, recipientCount });
});

app.get('/issues/:id/edit', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  if (!V.can.edit(req.user, issue)) { flash(req, 'error', 'Published issues are locked.'); return res.redirect(`/issues/${issue.id}`); }
  res.page(V.editorPage, { issue });
});

app.post('/issues/:id', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  if (!V.can.edit(req.user, issue)) return res.status(403).send('Published issues are locked.');
  let p;
  try { p = JSON.parse(req.body.payload || '{}'); } catch { return res.status(400).send('Bad payload'); }
  const str = (v, n) => String(v ?? '').trim().slice(0, n);
  const sections = (Array.isArray(p.sections) ? p.sections : []).slice(0, 30).map((s) => ({
    layout: ['standard', 'side', 'highlight', 'quote'].includes(s.layout) ? s.layout : 'standard',
    kicker: str(s.kicker, 40),
    heading: str(s.heading, 200),
    image: safeUrl(s.image),
    image_alt: str(s.image_alt, 200),
    body_html: cleanRich(s.body_html),
    cta_label: str(s.cta_label, 40),
    cta_url: safeUrl(s.cta_url),
  }));
  // The PDF and its page images must be files uploaded to this portal; anything else is dropped.
  const pdfUrl = /^\/uploads\/[\w-]+\.pdf$/.test(p.pdf_url || '') ? p.pdf_url : '';
  const pages = pdfUrl && Array.isArray(p.pdf_pages) ? p.pdf_pages.slice(0, 30)
    .filter((pg) => /^\/uploads\/[\w-]+\.jpg$/.test(pg && pg.url))
    .map((pg) => ({ url: pg.url, width: Math.max(1, Number(pg.width) || 1200), height: Math.max(1, Number(pg.height) || 1600), text: str(pg.text, 4000) })) : [];
  db.prepare(`UPDATE issues SET title = ?, subtitle = ?, hero_image = ?, intro_html = ?, sections_json = ?,
    pdf_url = ?, pdf_name = ?, pdf_size = ?, pdf_pages_json = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(str(p.title, 200) || issue.title, str(p.subtitle, 300), safeUrl(p.hero_image), cleanRich(p.intro_html), JSON.stringify(sections),
      pdfUrl, pdfUrl ? str(p.pdf_name, 120) || 'document.pdf' : '', pdfUrl ? Math.max(0, Number(p.pdf_size) || 0) : 0,
      JSON.stringify(pages), req.user.id, issue.id);
  if (req.body.next === 'preview') return res.redirect(`/issues/${issue.id}`);
  flash(req, 'ok', 'Saved.');
  res.redirect(`/issues/${issue.id}/edit`);
});

app.get('/issues/:id/preview', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  res.send(renderEmail(issue, getSettings(), { recipient: req.user.email }));
});

app.post('/issues/:id/status', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  const to = req.body.status;
  if (!issue || issue.status === 'published' || !['draft', 'in_review'].includes(to)) return res.status(400).send('Not allowed');
  db.prepare("UPDATE issues SET status = ?, updated_by = ?, updated_at = datetime('now') WHERE id = ?").run(to, req.user.id, issue.id);
  flash(req, 'ok', to === 'in_review' ? 'Submitted for review. A Publisher can now publish it.' : 'Returned to draft.');
  res.redirect(`/issues/${issue.id}`);
});

app.post('/issues/:id/delete', auth, role('admin', 'publisher'), (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue || issue.status !== 'draft') return res.status(400).send('Only drafts can be deleted.');
  db.prepare('DELETE FROM issues WHERE id = ?').run(issue.id);
  flash(req, 'ok', 'Draft deleted.'); res.redirect('/');
});

app.post('/issues/:id/test', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  const to = String(req.body.to || '').split(/[,;\s]+/).map((s) => s.trim()).filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)).slice(0, 10);
  if (!to.length) { flash(req, 'error', 'Enter at least one valid email address.'); return res.redirect(`/issues/${issue.id}`); }
  startSend(issue.id, 'test', req.user.id, to);
  flash(req, 'ok', `Test email sent to ${to.join(', ')}.`);
  res.redirect(`/issues/${issue.id}`);
});

function publishAndSend(req, res, resend) {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  if (!resend) {
    if (issue.status === 'published') { flash(req, 'error', 'Already published.'); return res.redirect(`/issues/${issue.id}`); }
    if (req.body.confirm !== 'yes') { flash(req, 'error', 'Tick the confirmation box to publish.'); return res.redirect(`/issues/${issue.id}`); }
    // Guard against double-clicks: only one request can move the issue to published.
    const r = db.prepare("UPDATE issues SET status = 'published', published_at = datetime('now'), published_by = ? WHERE id = ? AND status != 'published'")
      .run(req.user.id, issue.id);
    if (!r.changes) return res.redirect(`/issues/${issue.id}`);
  } else if (issue.status !== 'published') return res.status(400).send('Not published yet');
  const { total } = startSend(issue.id, 'publish', req.user.id);
  flash(req, total ? 'ok' : 'error', total
    ? `${resend ? 'Re-sending' : 'Published. Sending'} to ${total} address(es) — progress is shown in Send history.`
    : 'Published, but there are no recipients configured. Check Settings / Recipients, then use Re-send.');
  res.redirect(`/issues/${issue.id}`);
}
app.post('/issues/:id/publish', auth, role('admin', 'publisher'), (req, res) => publishAndSend(req, res, false));
app.post('/issues/:id/resend', auth, role('admin', 'publisher'), (req, res) => publishAndSend(req, res, true));

app.get('/issues/:id/sends.json', auth, (req, res) => {
  res.json(db.prepare('SELECT id, status, total, sent, failed FROM sends WHERE issue_id = ? ORDER BY id DESC LIMIT 50').all(req.params.id));
});

app.post('/api/upload-pdf', auth, (req, res, next) => pdfUpload.single('file')(req, res, (err) => {
  if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The PDF must be under 25 MB.' : 'Upload failed.' });
  next();
}), checkCsrf, async (req, res) => {
  const pdf = acceptPdf(req.file);
  if (!pdf) return res.status(400).json({ error: 'Upload a PDF file under 25 MB.' });
  try { pdf.pages = await convertPdf(path.join(config.uploadDir, path.basename(pdf.url)), config.uploadDir); }
  catch (err) { fs.unlink(path.join(config.uploadDir, path.basename(pdf.url)), () => {}); return res.status(400).json({ error: `Could not read the PDF: ${err.message}` }); }
  res.json(pdf);
});

app.post('/api/upload', auth, upload.single('file'), checkCsrf, (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Upload a JPG, PNG, GIF or WebP image under 5 MB.' });
  res.json({ url: `/uploads/${req.file.filename}` });
});

// ---- admin -----------------------------------------------------------------
app.get('/admin/users', auth, role('admin'), (req, res) => {
  res.page(V.usersPage, { users: db.prepare('SELECT id, name, email, role, active FROM users ORDER BY name').all() });
});
app.post('/admin/users', auth, role('admin'), (req, res) => {
  const { name, email, password } = req.body;
  const r = ['admin', 'publisher', 'editor'].includes(req.body.role) ? req.body.role : 'editor';
  if (!name || !email || String(password || '').length < 8) { flash(req, 'error', 'Name, email and an 8+ character password are required.'); return res.redirect('/admin/users'); }
  try {
    db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)').run(name.trim(), email.trim(), bcrypt.hashSync(password, 10), r);
    flash(req, 'ok', `Added ${email}. Share the temporary password with them securely.`);
  } catch { flash(req, 'error', 'A user with that email already exists.'); }
  res.redirect('/admin/users');
});
app.post('/admin/users/:id', auth, role('admin'), (req, res) => {
  const id = Number(req.params.id);
  const r = ['admin', 'publisher', 'editor'].includes(req.body.role) ? req.body.role : 'editor';
  const active = req.body.active === '1' ? 1 : 0;
  if (id === req.user.id && (r !== 'admin' || !active)) { flash(req, 'error', 'You cannot remove your own admin access.'); return res.redirect('/admin/users'); }
  db.prepare('UPDATE users SET role = ?, active = ? WHERE id = ?').run(r, active, id);
  if (req.body.password) {
    if (req.body.password.length < 8) { flash(req, 'error', 'Password must be 8+ characters.'); return res.redirect('/admin/users'); }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(req.body.password, 10), id);
  }
  flash(req, 'ok', 'User updated.'); res.redirect('/admin/users');
});

app.get('/admin/recipients', auth, role('admin'), (req, res) => {
  res.page(V.recipientsPage, { recipients: db.prepare('SELECT * FROM recipients ORDER BY active DESC, email').all(), settings: getSettings() });
});
function parseCsv(text) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === ',' || c === ';' || c === '\t') { cells.push(cur); cur = ''; } else cur += c;
    }
    cells.push(cur); rows.push(cells.map((s) => s.trim()));
  }
  return rows;
}
app.post('/admin/recipients/import', auth, role('admin'), csvUpload.single('file'), checkCsrf, (req, res) => {
  const text = (req.file ? req.file.buffer.toString('utf8').replace(/^﻿/, '') + '\n' : '') + (req.body.text || '');
  const rows = parseCsv(text).filter((r) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r[0] || ''));
  const up = db.prepare(`INSERT INTO recipients (email, name, department, active) VALUES (?, ?, ?, 1)
    ON CONFLICT(email) DO UPDATE SET name = excluded.name, department = excluded.department, active = 1`);
  db.exec('BEGIN');
  try {
    if (req.body.replace === '1' && rows.length) db.exec('UPDATE recipients SET active = 0');
    for (const r of rows) up.run(r[0].toLowerCase(), r[1] || '', r[2] || '');
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  flash(req, rows.length ? 'ok' : 'error', rows.length ? `Imported ${rows.length} recipient(s).` : 'No valid email addresses found.');
  res.redirect('/admin/recipients');
});
app.post('/admin/recipients/:id/toggle', auth, role('admin'), (req, res) => {
  db.prepare('UPDATE recipients SET active = 1 - active WHERE id = ?').run(req.params.id);
  res.redirect('/admin/recipients');
});

app.get('/admin/settings', auth, role('admin'), (req, res) => res.page(V.settingsPage, { settings: getSettings(), usingSmtp, config }));
app.post('/admin/settings', auth, role('admin'), (req, res) => {
  const b = { ...req.body };
  delete b._csrf;
  b.logo_url = safeUrl(b.logo_url);
  for (const k of ['website_url', 'facebook_url', 'linkedin_url', 'instagram_url', 'x_url']) if (b[k] !== undefined) b[k] = safeUrl(b[k]);
  if (b.contact_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.contact_email)) delete b.contact_email;
  if (!/^#[0-9a-f]{6}$/i.test(b.brand_color || '')) delete b.brand_color;
  if (!/^#[0-9a-f]{6}$/i.test(b.accent_color || '')) delete b.accent_color;
  if (!['list', 'recipients'].includes(b.distribution_mode)) delete b.distribution_mode;
  saveSettings(b);
  flash(req, 'ok', 'Settings saved.'); res.redirect('/admin/settings');
});

// ---- employee-facing archive ("view in browser") ---------------------------
const archiveGate = (req, res, next) => (config.archivePublic || req.user ? next() : res.redirect('/login'));
app.get('/newsletter', archiveGate, (req, res) => {
  const issues = db.prepare("SELECT id, year, quarter, slug, title, hero_image FROM issues WHERE status = 'published' ORDER BY year DESC, quarter DESC").all();
  res.send(V.archivePage({ issues, settings: getSettings() }));
});
app.get('/newsletter/:slug', archiveGate, (req, res) => {
  const row = db.prepare("SELECT * FROM issues WHERE slug = ? AND status = 'published'").get(req.params.slug);
  if (!row) return res.status(404).send('Not found');
  res.send(renderEmail(parseIssue(row), getSettings(), { forWeb: true }));
});

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).send('Something went wrong. Please try again.');
});

if (require.main === module) {
  app.listen(config.port, () => {
    console.log(`AK Newsletter CMS running at ${config.publicUrl} (port ${config.port})`);
    if (!usingSmtp) console.log('SMTP not configured: emails will be saved to ./outbox as .eml files.');
  });
}
module.exports = app;
