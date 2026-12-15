'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const multer = require('multer');
const bcrypt = require('bcryptjs');

const config = require('./src/config');
const { db, getSettings, saveSettings, parseIssue, logEvent, ROLES } = require('./src/db');
const { cleanRich, safeUrl, escapeHtml } = require('./src/sanitize');
const { renderEmail, renderNotice, approvalBanner } = require('./src/emailTemplate');
const { startSend, sendNotice, usingSmtp } = require('./src/mailer');
const { COVER_IDS, STORY_IDS } = require('./src/templates');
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
// Signed-out visitors are sent to the login page, then back to the page they asked for
// (e.g. the review link in an approval email).
const auth = (req, res, next) => {
  if (req.user) return next();
  if (req.method === 'GET' && !req.path.startsWith('/api/')) req.session.returnTo = req.originalUrl;
  res.redirect('/login');
};
const role = (...roles) => (req, res, next) => (req.user && roles.includes(req.user.role) ? next() : res.status(403).send('You do not have permission to do that.'));

function loadIssue(id) {
  return parseIssue(db.prepare(`SELECT i.*, u.name AS published_by_name, a.name AS approved_by_name,
      sb.name AS submitted_by_name, sb.email AS submitted_by_email, cb.email AS created_by_email
    FROM issues i LEFT JOIN users u ON u.id = i.published_by LEFT JOIN users a ON a.id = i.approved_by
    LEFT JOIN users sb ON sb.id = i.submitted_by LEFT JOIN users cb ON cb.id = i.created_by WHERE i.id = ?`).get(id));
}
// Management approvers receive approval requests; if none is set up yet, administrators do.
function approvers() {
  const list = db.prepare("SELECT name, email FROM users WHERE active = 1 AND role = 'approver' ORDER BY name").all();
  return list.length ? list : db.prepare("SELECT name, email FROM users WHERE active = 1 AND role = 'admin' ORDER BY name").all();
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
  const back = req.session.returnTo;
  req.session.regenerate(() => {
    req.session.userId = u.id;
    req.session.csrf = crypto.randomBytes(24).toString('hex');
    res.redirect(typeof back === 'string' && /^\/(?!\/)/.test(back) ? back : '/');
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
  const issues = db.prepare(`SELECT i.id, i.year, i.quarter, i.title, i.status, i.updated_at, i.published_at, i.submitted_at, i.approved_at,
      u.name AS updated_by_name, sb.name AS submitted_by_name, a.name AS approved_by_name
    FROM issues i LEFT JOIN users u ON u.id = i.updated_by LEFT JOIN users sb ON sb.id = i.submitted_by
    LEFT JOIN users a ON a.id = i.approved_by ORDER BY i.year DESC, i.quarter DESC`).all();
  res.page(V.dashboard, { issues, settings: getSettings() });
});

app.post('/issues', auth, role('admin', 'editor'), (req, res, next) => pdfUpload.single('pdf')(req, res, (err) => {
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
  // Empty starter stories (hidden from the email until filled in); editors change or remove them.
  const starter = [
    { layout: 'standard', kicker: 'Business update', heading: '', body_html: '' },
    { layout: 'spotlight', kicker: 'Employee spotlight', heading: '', body_html: '' },
    { layout: 'event', kicker: 'Save the date', heading: '', body_html: '' },
    { layout: 'highlight', kicker: 'Reminder', heading: '', body_html: '' },
  ];
  const coverTemplate = COVER_IDS.includes(req.body.cover_template) ? req.body.cover_template : 'classic';
  const r = db.prepare(`INSERT INTO issues (year, quarter, slug, title, sections_json, cover_template, created_by, updated_by, pdf_url, pdf_name, pdf_size, pdf_pages_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(year, quarter, slug, title, JSON.stringify(pdf ? [] : starter), coverTemplate, req.user.id, req.user.id,
      pdf ? pdf.url : '', pdf ? pdf.name : '', pdf ? pdf.size : 0, JSON.stringify(pdf ? pdf.pages : []));
  logEvent(r.lastInsertRowid, req.user.id, 'created');
  if (pdf) flash(req, 'ok', `Content created from "${pdf.name}": its ${pdf.pages.length} page(s) will appear inside the email. Check the preview, or add more below.`);
  res.redirect(`/issues/${r.lastInsertRowid}/edit`);
});

app.get('/issues/:id', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  const sends = db.prepare(`SELECT s.*, u.name AS sent_by_name FROM sends s LEFT JOIN users u ON u.id = s.sent_by
    WHERE s.issue_id = ? ORDER BY s.id DESC LIMIT 50`).all(issue.id);
  const recipientCount = db.prepare('SELECT COUNT(*) AS n FROM recipients WHERE active = 1').get().n;
  const events = db.prepare(`SELECT e.*, u.name AS user_name FROM issue_events e LEFT JOIN users u ON u.id = e.user_id
    WHERE e.issue_id = ? ORDER BY e.id DESC`).all(issue.id);
  res.page(V.issuePage, { issue, sends, events, approvers: approvers(), settings: getSettings(), usingSmtp, recipientCount });
});

app.get('/issues/:id/edit', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  if (!V.can.edit(req.user, issue)) { flash(req, 'error', V.lockReason(req.user, issue)); return res.redirect(`/issues/${issue.id}`); }
  res.page(V.editorPage, { issue });
});

app.post('/issues/:id', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  if (!V.can.edit(req.user, issue)) { flash(req, 'error', V.lockReason(req.user, issue)); return res.redirect(`/issues/${issue.id}`); }
  let p;
  try { p = JSON.parse(req.body.payload || '{}'); } catch { return res.status(400).send('Bad payload'); }
  const str = (v, n) => String(v ?? '').trim().slice(0, n);
  const sections = (Array.isArray(p.sections) ? p.sections : []).slice(0, 30).map((s) => ({
    layout: STORY_IDS.includes(s.layout) ? s.layout : 'standard',
    kicker: str(s.kicker, 40),
    heading: str(s.heading, 200),
    subheading: str(s.subheading, 120),
    event_date: /^\d{4}-\d{2}-\d{2}$/.test(s.event_date || '') ? s.event_date : '',
    event_time: str(s.event_time, 60),
    event_location: str(s.event_location, 120),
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
  const c = p.cover || {};
  const cover = {
    leader_label: str(c.leader_label, 60), leader_name: str(c.leader_name, 100), leader_role: str(c.leader_role, 120),
    leader_photo: safeUrl(c.leader_photo), leader_message: String(c.leader_message ?? '').replace(/\r/g, '').trim().slice(0, 3000),
  };
  // Changing approved content withdraws the approval: management must approve the new version.
  const reopen = issue.status === 'approved';
  db.prepare(`UPDATE issues SET title = ?, subtitle = ?, hero_image = ?, intro_html = ?, sections_json = ?, cover_template = ?, cover_json = ?,
    pdf_url = ?, pdf_name = ?, pdf_size = ?, pdf_pages_json = ?, updated_by = ?, updated_at = datetime('now')
    ${reopen ? ", status = 'draft', approved_by = NULL, approved_at = NULL" : ''} WHERE id = ?`)
    .run(str(p.title, 200) || issue.title, str(p.subtitle, 300), safeUrl(p.hero_image), cleanRich(p.intro_html), JSON.stringify(sections),
      COVER_IDS.includes(p.cover_template) ? p.cover_template : 'classic', JSON.stringify(cover),
      pdfUrl, pdfUrl ? str(p.pdf_name, 120) || 'document.pdf' : '', pdfUrl ? Math.max(0, Number(p.pdf_size) || 0) : 0,
      JSON.stringify(pages), req.user.id, issue.id);
  if (reopen) {
    logEvent(issue.id, req.user.id, 'reopened', 'Edited after approval');
    flash(req, 'ok', 'Saved. Because the approved content changed, it is back in draft: send it for approval again.');
    return res.redirect(req.body.next === 'preview' ? `/issues/${issue.id}` : `/issues/${issue.id}/edit`);
  }
  if (req.body.next === 'preview') return res.redirect(`/issues/${issue.id}`);
  flash(req, 'ok', 'Saved.');
  res.redirect(`/issues/${issue.id}/edit`);
});

app.get('/issues/:id/preview', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  res.send(renderEmail(issue, getSettings(), { recipient: req.user.email }));
});

// ---- approval workflow ------------------------------------------------------
// Editor: send for approval (or withdraw it). Management approver: approve or request changes.
// Each step is a conditional update on the current status, so two people acting at once cannot
// both succeed, and each step is written to the issue's approval history.
const issueLabel = (issue) => `Q${issue.quarter} ${issue.year}: ${issue.title}`;
const portalUrl = (p) => `${config.publicUrl}${p}`;

function notifyApprovers(issue, submitter, comment) {
  const settings = getSettings();
  const list = approvers();
  const banner = approvalBanner(settings, {
    heading: 'Approval needed',
    lines: [
      `<strong>${escapeHtml(submitter.name)}</strong> has sent <strong>${escapeHtml(issueLabel(issue))}</strong> for your approval.`,
      'Review it, then approve it or request changes in the portal. Below is exactly what employees will receive.',
    ],
    comment, commentBy: comment ? `Note from ${submitter.name}` : '',
    buttonLabel: 'Review & approve', buttonUrl: portalUrl(`/issues/${issue.id}`),
    note: 'Preview only: not yet sent to employees',
  });
  const html = renderEmail(issue, settings, { banner });
  const text = [`Approval needed: ${issueLabel(issue)}`, '', `${submitter.name} has sent this content for your approval.`,
    comment ? `Note: ${comment}` : '', '', `Review and approve: ${portalUrl(`/issues/${issue.id}`)}`].filter((l) => l !== null).join('\n');
  sendNotice(list.map((u) => u.email), { subject: `Approval needed: ${settings.newsletter_name} ${issueLabel(issue)}`, html, text });
  return list;
}

function notifyEditor(issue, approver, decision, comment) {
  const settings = getSettings();
  const approved = decision === 'approved';
  const opts = approved ? {
    heading: 'Approved: ready to publish',
    lines: [`<strong>${escapeHtml(approver.name)}</strong> approved <strong>${escapeHtml(issueLabel(issue))}</strong>.`,
      'You can now publish it to all employees from the portal.'],
    buttonLabel: 'Open and publish', buttonUrl: portalUrl(`/issues/${issue.id}`),
  } : {
    heading: 'Changes requested',
    lines: [`<strong>${escapeHtml(approver.name)}</strong> asked for changes to <strong>${escapeHtml(issueLabel(issue))}</strong>.`,
      'Make the changes, then send it for approval again.'],
    buttonLabel: 'Open the editor', buttonUrl: portalUrl(`/issues/${issue.id}/edit`),
  };
  const html = renderNotice(settings, { ...opts, comment, commentBy: comment ? `Comment from ${approver.name}` : '' });
  const text = [opts.heading, '', `${approver.name}: ${issueLabel(issue)}`, comment ? `Comment: ${comment}` : '', '', opts.buttonUrl].join('\n');
  sendNotice([issue.submitted_by_email, issue.created_by_email], {
    subject: `${approved ? 'Approved' : 'Changes requested'}: ${settings.newsletter_name} ${issueLabel(issue)}`, html, text,
  });
}

app.post('/issues/:id/workflow', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue) return res.status(404).send('Not found');
  const action = String(req.body.action || '');
  const comment = String(req.body.comment || '').trim().slice(0, 2000);
  const back = () => res.redirect(`/issues/${issue.id}`);
  const move = (from, sql, ...args) => db.prepare(`UPDATE issues SET ${sql}, updated_at = datetime('now') WHERE id = ? AND status IN (${from.map(() => '?').join(',')})`)
    .run(...args, issue.id, ...from).changes;

  if (action === 'submit' && V.can.submit(req.user, issue)) {
    if (!move(['draft', 'changes_requested'], "status = 'in_review', submitted_by = ?, submitted_at = datetime('now')", req.user.id)) return back();
    logEvent(issue.id, req.user.id, 'submitted', comment);
    const list = notifyApprovers({ ...issue, status: 'in_review' }, req.user, comment);
    flash(req, 'ok', `Sent for approval to ${list.map((u) => u.name).join(', ') || 'management'}. They have been notified by email.`);
    return back();
  }
  if (action === 'withdraw' && V.can.withdraw(req.user, issue)) {
    if (move(['in_review'], "status = 'draft'")) { logEvent(issue.id, req.user.id, 'withdrawn', comment); flash(req, 'ok', 'Approval request withdrawn. The content is back in draft.'); }
    return back();
  }
  if (action === 'approve' && V.can.approve(req.user, issue)) {
    if (!move(['in_review'], "status = 'approved', approved_by = ?, approved_at = datetime('now')", req.user.id)) return back();
    logEvent(issue.id, req.user.id, 'approved', comment);
    notifyEditor(issue, req.user, 'approved', comment);
    flash(req, 'ok', 'Approved. The editor has been notified and can now publish it.');
    return back();
  }
  if (action === 'request_changes' && V.can.approve(req.user, issue)) {
    if (!comment) { flash(req, 'error', 'Write a comment so the editor knows what to change.'); return back(); }
    if (!move(['in_review'], "status = 'changes_requested'")) return back();
    logEvent(issue.id, req.user.id, 'changes_requested', comment);
    notifyEditor(issue, req.user, 'changes_requested', comment);
    flash(req, 'ok', 'Changes requested. The editor has been notified with your comment.');
    return back();
  }
  res.status(403).send('You cannot do that at this stage.');
});

app.post('/issues/:id/delete', auth, (req, res) => {
  const issue = loadIssue(req.params.id);
  if (!issue || !V.can.remove(req.user, issue)) return res.status(400).send('Only drafts can be deleted.');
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
    if (!V.can.publish(req.user, issue)) { flash(req, 'error', 'Only content approved by management can be published.'); return res.redirect(`/issues/${issue.id}`); }
    if (req.body.confirm !== 'yes') { flash(req, 'error', 'Tick the confirmation box to publish.'); return res.redirect(`/issues/${issue.id}`); }
    // Only approved content is published, and only one request can do it (guards against double-clicks).
    const r = db.prepare("UPDATE issues SET status = 'published', published_at = datetime('now'), published_by = ? WHERE id = ? AND status = 'approved'")
      .run(req.user.id, issue.id);
    if (!r.changes) return res.redirect(`/issues/${issue.id}`);
    logEvent(issue.id, req.user.id, 'published');
  } else {
    if (issue.status !== 'published') return res.status(400).send('Not published yet');
    logEvent(issue.id, req.user.id, 'resent');
  }
  const { total } = startSend(issue.id, 'publish', req.user.id);
  flash(req, total ? 'ok' : 'error', total
    ? `${resend ? 'Re-sending' : 'Published. Sending'} to ${total} address(es) — progress is shown in Send history.`
    : 'Published, but there are no recipients configured. Check Settings / Recipients, then use Re-send.');
  res.redirect(`/issues/${issue.id}`);
}
app.post('/issues/:id/publish', auth, role('admin', 'editor'), (req, res) => publishAndSend(req, res, false));
app.post('/issues/:id/resend', auth, role('admin', 'editor'), (req, res) => publishAndSend(req, res, true));

app.get('/issues/:id/sends.json', auth, (req, res) => {
  res.json(db.prepare('SELECT id, status, total, sent, failed FROM sends WHERE issue_id = ? ORDER BY id DESC LIMIT 50').all(req.params.id));
});

app.post('/api/upload-pdf', auth, role('admin', 'editor'), (req, res, next) => pdfUpload.single('file')(req, res, (err) => {
  if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'The PDF must be under 25 MB.' : 'Upload failed.' });
  next();
}), checkCsrf, async (req, res) => {
  const pdf = acceptPdf(req.file);
  if (!pdf) return res.status(400).json({ error: 'Upload a PDF file under 25 MB.' });
  try { pdf.pages = await convertPdf(path.join(config.uploadDir, path.basename(pdf.url)), config.uploadDir); }
  catch (err) { fs.unlink(path.join(config.uploadDir, path.basename(pdf.url)), () => {}); return res.status(400).json({ error: `Could not read the PDF: ${err.message}` }); }
  res.json(pdf);
});

app.post('/api/upload', auth, role('admin', 'editor'), upload.single('file'), checkCsrf, (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Upload a JPG, PNG, GIF or WebP image under 5 MB.' });
  res.json({ url: `/uploads/${req.file.filename}` });
});

// ---- admin -----------------------------------------------------------------
app.get('/admin/users', auth, role('admin'), (req, res) => {
  res.page(V.usersPage, { users: db.prepare('SELECT id, name, email, role, active FROM users ORDER BY name').all() });
});
app.post('/admin/users', auth, role('admin'), (req, res) => {
  const { name, email, password } = req.body;
  const r = ROLES.includes(req.body.role) ? req.body.role : 'editor';
  if (!name || !email || String(password || '').length < 8) { flash(req, 'error', 'Name, email and an 8+ character password are required.'); return res.redirect('/admin/users'); }
  try {
    db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)').run(name.trim(), email.trim(), bcrypt.hashSync(password, 10), r);
    flash(req, 'ok', `Added ${email}. Share the temporary password with them securely.`);
  } catch { flash(req, 'error', 'A user with that email already exists.'); }
  res.redirect('/admin/users');
});
app.post('/admin/users/:id', auth, role('admin'), (req, res) => {
  const id = Number(req.params.id);
  const r = ROLES.includes(req.body.role) ? req.body.role : 'editor';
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
  if (b.logo_dark_url !== undefined) b.logo_dark_url = safeUrl(b.logo_dark_url);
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
