'use strict';
const sanitizeHtml = require('sanitize-html');

// Rich text from the editor: keep simple, email-safe formatting only.
function cleanRich(html) {
  return sanitizeHtml(String(html || ''), {
    allowedTags: ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'a', 'h3', 'h4', 'blockquote'],
    allowedAttributes: { a: ['href'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: { div: 'p', b: 'strong', i: 'em', h1: 'h3', h2: 'h3' },
  }).trim();
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function safeUrl(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  if (/^(https?:|mailto:)/i.test(s) || s.startsWith('/')) return s;
  return '';
}

module.exports = { cleanRich, escapeHtml, safeUrl };
