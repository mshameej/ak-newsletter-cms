'use strict';
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const config = require('./config');
const { db, getSettings, parseIssue } = require('./db');
const { renderEmail, renderText, RECIPIENT_TOKEN } = require('./emailTemplate');
const { escapeHtml } = require('./sanitize');

const usingSmtp = Boolean(config.smtp.host);

const transport = usingSmtp
  ? nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
      pool: true,
      maxConnections: config.sendConcurrency,
    })
  // No SMTP configured: build real MIME messages and save them to ./outbox so they can be
  // opened in Outlook/Apple Mail for review during development.
  : nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });

async function deliver(message) {
  const info = await transport.sendMail(message);
  if (!usingSmtp) {
    const to = String(message.to.address || message.to).replace(/[^a-z0-9@._-]/gi, '_');
    const file = path.join(config.outboxDir, `${Date.now()}-${to}.eml`);
    fs.writeFileSync(file, info.message);
  }
  return info;
}

// Optionally embed images uploaded to this portal as inline (CID) attachments, so they show
// even when the reader cannot reach PUBLIC_URL (e.g. off-VPN). Larger email, but self-contained.
function embedLocalImages(html) {
  const attachments = [];
  const roots = [
    [`${config.publicUrl}/uploads/`, config.uploadDir],
    [`${config.publicUrl}/static/img/`, path.join(__dirname, '..', 'public', 'img')],
  ];
  const out = html.replace(/src="([^"]+)"/g, (m, src) => {
    const root = roots.find(([prefix]) => src.startsWith(prefix));
    if (!root) return m;
    const name = path.basename(decodeURIComponent(src.slice(root[0].length)));
    const file = path.join(root[1], name);
    if (!fs.existsSync(file)) return m;
    let att = attachments.find((a) => a.path === file);
    if (!att) {
      att = { filename: name, path: file, cid: `img${attachments.length}@newsletter` };
      attachments.push(att);
    }
    return `src="cid:${att.cid}"`;
  });
  return { html: out, attachments };
}

const fromHeader = (settings) => {
  const fromAddr = (config.mailFrom.match(/<([^>]+)>/) || [null, config.mailFrom])[1];
  return settings.from_name ? { name: settings.from_name, address: fromAddr } : config.mailFrom;
};

// Workflow emails to CMS users (approval requests and decisions). Runs in the background:
// a failure is logged and never blocks the action that triggered it.
function sendNotice(addresses, { subject, html, text }) {
  const settings = getSettings();
  const list = [...new Set(addresses.filter(Boolean).map((a) => a.toLowerCase()))];
  return Promise.all(list.map((addr) => deliver({
    from: fromHeader(settings), to: addr, subject,
    html: html.split(RECIPIENT_TOKEN).join(escapeHtml(addr)),
    text: text.split(RECIPIENT_TOKEN).join(addr),
  }).catch((err) => console.error(`[notice] ${addr}: ${err.message}`))));
}

function buildMessage(issue, settings) {
  let html = renderEmail(issue, settings);
  let attachments = [];
  if (config.embedImages) ({ html, attachments } = embedLocalImages(html));
  return {
    from: fromHeader(settings),
    replyTo: settings.reply_to || undefined,
    subject: `${settings.newsletter_name} | Q${issue.quarter} ${issue.year}: ${issue.title}`,
    html,
    text: renderText(issue, settings),
    attachments,
    headers: { 'X-Auto-Response-Suppress': 'OOF, AutoReply', Precedence: 'bulk' },
  };
}

function resolveRecipients(settings) {
  if (settings.distribution_mode === 'recipients') {
    return db.prepare('SELECT email, name FROM recipients WHERE active = 1 ORDER BY email').all()
      .map((r) => (r.name ? { name: r.name, address: r.email } : r.email));
  }
  return settings.distribution_list ? [settings.distribution_list] : [];
}

/**
 * Queue a send and process it in the background. Returns the send id immediately.
 * kind 'test' sends to the given addresses; kind 'publish' sends to all employees.
 */
function startSend(issueId, kind, userId, testAddresses = []) {
  const settings = getSettings();
  const issue = parseIssue(db.prepare('SELECT * FROM issues WHERE id = ?').get(issueId));
  const recipients = kind === 'test' ? testAddresses : resolveRecipients(settings);
  const { lastInsertRowid } = db.prepare(
    'INSERT INTO sends (issue_id, kind, status, total, sent_by) VALUES (?, ?, ?, ?, ?)'
  ).run(issueId, kind, 'sending', recipients.length, userId);
  const sendId = Number(lastInsertRowid);

  (async () => {
    const base = buildMessage(issue, settings);
    if (kind === 'test') base.subject = `[TEST] ${base.subject}`;
    const upd = db.prepare('UPDATE sends SET sent = ?, failed = ?, error = ? WHERE id = ?');
    let sent = 0, failed = 0; const errors = [];
    const queue = [...recipients];
    const worker = async () => {
      while (queue.length) {
        const to = queue.shift();
        const addr = typeof to === 'string' ? to : to.address;
        try {
          await deliver({
            ...base, to,
            html: base.html.split(RECIPIENT_TOKEN).join(escapeHtml(addr)),
            text: base.text.split(RECIPIENT_TOKEN).join(addr),
          });
          sent++;
        } catch (err) {
          failed++;
          if (errors.length < 20) errors.push(`${addr}: ${err.message}`);
        }
        upd.run(sent, failed, errors.join('\n') || null, sendId);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, config.sendConcurrency) }, worker));
    db.prepare("UPDATE sends SET status = ?, finished_at = datetime('now') WHERE id = ?")
      .run(failed && !sent ? 'failed' : 'done', sendId);
  })().catch((err) => {
    db.prepare("UPDATE sends SET status = 'failed', error = ?, finished_at = datetime('now') WHERE id = ?").run(err.message, sendId);
  });

  return { sendId, total: recipients.length };
}

module.exports = { startSend, sendNotice, usingSmtp, buildMessage };
