'use strict';
// Renders a newsletter issue as table-based HTML with inline styles, which is what
// Outlook, Gmail and mobile mail apps render reliably. The same HTML is used for the
// email body and the "view in browser" page, so what editors preview is what staff receive.
const sanitizeHtml = require('sanitize-html');
const config = require('./config');
const { escapeHtml: e, safeUrl } = require('./sanitize');

// "Magazine card" layout: a dark cover with the issue title over the hero photo, a numbered
// contents list, and each story in its own rounded card on a soft grey page. Table-based with
// inline styles so it holds up in Outlook, Gmail, Apple Mail and on phones. Gradients and
// rounded corners degrade to solid colours / square corners in older Outlook.
const HEAD_FONT = "'Poppins', 'Segoe UI', Helvetica, Arial, sans-serif";
const FONT = "'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif";
const INK = '#141B2D';
const TEXT = '#3A4356';
const MUTED = '#6B7385';
const PAGE = '#EEF1F6';
const LINE = '#E3E7EE';

function abs(url) {
  const u = safeUrl(url);
  if (!u) return '';
  return u.startsWith('/') ? config.publicUrl + u : u;
}

// Lighten (pct > 0) or darken (pct < 0) a #rrggbb colour.
function shade(hex, pct) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (Number.isNaN(n)) return hex;
  const f = (c) => Math.round(pct < 0 ? c * (1 + pct) : c + (255 - c) * pct);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(f);
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

// Add inline styles to the rich-text tags (email clients ignore <style> blocks unevenly).
function inlineRich(html, theme, opts = {}) {
  // An empty editor box still holds "<p><br></p>": render nothing rather than a blank gap.
  if (!String(html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim()) return '';
  const color = opts.color || TEXT;
  const size = opts.size || 16;
  const body = `font-family:${FONT};font-size:${size}px;line-height:1.65;color:${color};`;
  const st = {
    p: `margin:0 0 14px 0;${body}${opts.italic ? 'font-style:italic;' : ''}`,
    li: `margin:0 0 8px 0;${body}`,
    ul: 'margin:0 0 14px 0;padding:0 0 0 22px;',
    ol: 'margin:0 0 14px 0;padding:0 0 0 22px;',
    a: `color:${opts.link || theme.brand};text-decoration:underline;font-weight:600;`,
    strong: `font-weight:700;color:${opts.strong || (opts.color ? color : INK)};`,
    h3: `margin:18px 0 8px 0;font-family:${HEAD_FONT};font-size:18px;line-height:1.35;font-weight:600;color:${opts.color || INK};`,
    h4: `margin:14px 0 6px 0;font-family:${HEAD_FONT};font-size:16px;line-height:1.35;font-weight:600;color:${opts.color || INK};`,
    blockquote: `margin:0 0 14px 0;padding:4px 0 4px 16px;border-left:3px solid ${theme.accent};font-family:${FONT};font-size:${size + 1}px;line-height:1.6;font-style:italic;color:${color};`,
  };
  return sanitizeHtml(html || '', {
    // Same allowlist as the editor sanitizer (content is already clean; this is defence in depth).
    allowedTags: ['p', 'br', 'strong', 'em', 'u', 'ul', 'ol', 'li', 'a', 'h3', 'h4', 'blockquote'],
    allowedAttributes: { '*': ['style'], a: ['href', 'target', 'style'] },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: Object.fromEntries(Object.entries(st).map(([tag, style]) => [tag, (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, ...(tag === 'a' ? { href: abs(attribs.href) || '#', target: '_blank' } : {}), style },
    })])),
  });
}

function chip(text, bg, color, center = false) {
  if (!text) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" ${center ? 'align="center" ' : ''}style="margin:${center ? '0 auto 14px auto' : '0 0 14px 0'};"><tr>
    <td bgcolor="${bg}" style="background:${bg};border-radius:999px;padding:5px 12px;font-family:${FONT};font-size:11px;line-height:14px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:${color};">${e(text)}</td>
  </tr></table>`;
}

function title(text, color, size = 24, center = false) {
  if (!text) return '';
  return `<h2 style="margin:0 0 14px 0;padding:0;font-family:${HEAD_FONT};font-size:${size}px;line-height:1.25;font-weight:700;color:${color};${center ? 'text-align:center;' : ''}">${e(text)}</h2>`;
}

function button(label, url, bg, color = '#ffffff', center = false) {
  if (!label || !abs(url)) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" ${center ? 'align="center" ' : ''}style="margin:${center ? '8px auto 0 auto' : '8px 0 0 0'};border-collapse:separate;"><tr>
    <td bgcolor="${bg}" style="background:${bg};border-radius:999px;">
      <a href="${e(abs(url))}" target="_blank" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:15px;line-height:18px;font-weight:700;color:${color};text-decoration:none;border-radius:999px;">${e(label)}&nbsp;&rarr;</a>
    </td></tr></table>`;
}

// A rounded card on the grey page. `top` is an optional full-bleed image row.
function card(inner, { bg = '#ffffff', border = LINE, top = '', pad = '28px 32px 30px 32px' } = {}) {
  return `<tr><td class="px" style="padding:0 24px 20px 24px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${bg}"
      style="background:${bg};border:1px solid ${border};border-radius:16px;border-collapse:separate;overflow:hidden;">
      ${top}
      <tr><td class="card-pad" style="padding:${pad};">${inner}</td></tr>
    </table>
  </td></tr>`;
}

function renderSection(s, theme) {
  const img = abs(s.image);
  const alt = s.image_alt || s.heading || '';

  if (s.layout === 'highlight') {
    return card(
      chip(s.kicker, theme.accent, theme.brandDark) +
      title(s.heading, '#ffffff', 24) +
      (img ? `<img src="${e(img)}" width="488" alt="${e(alt)}" style="display:block;width:100%;max-width:488px;height:auto;border:0;border-radius:10px;margin:4px 0 18px 0;">` : '') +
      inlineRich(s.body_html, theme, { color: '#F6E9E4', strong: '#ffffff', link: '#ffffff' }) +
      button(s.cta_label, s.cta_url, theme.accent, theme.brandDark),
      { bg: theme.brand, border: theme.brand });
  }

  if (s.layout === 'quote') {
    return card(
      `<div style="font-family:Georgia,serif;font-size:72px;line-height:56px;height:44px;color:${theme.brand};">&ldquo;</div>` +
      inlineRich(s.body_html, theme, { size: 20, italic: true, color: INK }) +
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        ${img ? `<td width="56" valign="middle" style="padding:0 14px 0 0;"><img src="${e(img)}" width="56" height="56" alt="${e(alt)}" style="display:block;width:56px;height:56px;border-radius:28px;border:0;object-fit:cover;"></td>` : ''}
        <td valign="middle" style="font-family:${FONT};font-size:14px;line-height:1.4;color:${MUTED};">
          ${s.heading ? `<strong style="display:block;font-size:15px;color:${INK};">${e(s.heading)}</strong>` : ''}${e(s.kicker || '')}
        </td></tr></table>` +
      button(s.cta_label, s.cta_url, theme.brand),
      { bg: theme.tint, border: theme.tint, pad: '26px 32px 30px 32px' });
  }

  if (s.layout === 'spotlight') {
    const photo = img ? `<img src="${e(img)}" width="128" height="128" alt="${e(alt)}" style="display:block;width:128px;height:128px;border-radius:64px;border:4px solid ${theme.accent};object-fit:cover;margin:0 auto 18px auto;">` : '';
    return card(`<div style="text-align:center;">
        ${photo}
        ${chip(s.kicker, theme.tint, theme.brand, true)}
        ${title(s.heading, INK, 24, true)}
        ${s.subheading ? `<div style="margin:-6px 0 18px 0;font-family:${FONT};font-size:15px;line-height:1.4;font-weight:600;color:${theme.accentText};">${e(s.subheading)}</div>` : ''}
        ${inlineRich(s.body_html, theme)}
        ${button(s.cta_label, s.cta_url, theme.brand, '#ffffff', true)}
      </div>`,
    { top: `<tr><td height="6" bgcolor="${theme.accent}" style="height:6px;line-height:6px;font-size:0;background:${theme.accent};">&nbsp;</td></tr>`, pad: '30px 32px 30px 32px' });
  }

  if (s.layout === 'event') {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s.event_date || '') ? new Date(`${s.event_date}T00:00:00Z`) : null;
    const fmt = (o) => d.toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
    const dateBlock = d && !Number.isNaN(d.getTime()) ? `<td class="stack-cover stack-gap" width="92" valign="top" style="padding:0 22px 0 0;">
        <table role="presentation" width="92" cellpadding="0" cellspacing="0" border="0" style="width:92px;border-collapse:separate;">
          <tr><td align="center" bgcolor="${theme.brand}" style="background:${theme.brand};border-radius:14px 14px 0 0;padding:8px 0;font-family:${FONT};font-size:12px;line-height:14px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#ffffff;">${e(fmt({ month: 'short' }))}</td></tr>
          <tr><td align="center" style="border:1px solid ${LINE};border-top:0;border-radius:0 0 14px 14px;padding:6px 0 10px 0;">
            <div style="font-family:${HEAD_FONT};font-size:34px;line-height:40px;font-weight:800;color:${INK};">${e(fmt({ day: 'numeric' }))}</div>
            <div style="font-family:${FONT};font-size:12px;line-height:14px;font-weight:600;color:${MUTED};">${e(fmt({ weekday: 'short' }))}</div>
          </td></tr>
        </table></td>` : '';
    const metaRow = (label, value) => value ? `<tr><td style="padding:0 0 6px 0;font-family:${FONT};font-size:15px;line-height:1.5;color:${TEXT};">
        <strong style="display:inline-block;min-width:74px;color:${theme.brand};font-size:12px;letter-spacing:1px;text-transform:uppercase;">${label}</strong>${e(value)}</td></tr>` : '';
    const meta = [
      metaRow('Date', d && !Number.isNaN(d.getTime()) ? fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''),
      metaRow('Time', s.event_time), metaRow('Where', s.event_location),
    ].join('');
    const text = chip(s.kicker, theme.tint, theme.brand) + title(s.heading, INK) +
      (meta ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px 0;">${meta}</table>` : '') +
      inlineRich(s.body_html, theme) + button(s.cta_label, s.cta_url, theme.brand);
    const top = img ? `<tr><td style="padding:0;font-size:0;line-height:0;"><img src="${e(img)}" width="552" alt="${e(alt)}" style="display:block;width:100%;max-width:552px;height:auto;border:0;"></td></tr>` : '';
    return card(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${dateBlock}<td class="stack-cover" valign="top">${text}</td></tr></table>`, { top });
  }

  const textBlock =
    chip(s.kicker, theme.tint, theme.brand) +
    title(s.heading, INK) +
    inlineRich(s.body_html, theme) +
    button(s.cta_label, s.cta_url, theme.brand);

  if (s.layout === 'side' && img) {
    // Image beside the text; stacks on mobile (class used by the media query in <head>).
    return card(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td class="stack" width="190" valign="top" style="padding:0 24px 0 0;">
          <img src="${e(img)}" width="190" alt="${e(alt)}" style="display:block;width:100%;max-width:190px;height:auto;border:0;border-radius:12px;">
        </td>
        <td class="stack" valign="top">${textBlock}</td>
      </tr></table>`);
  }

  const top = img
    ? `<tr><td style="padding:0;font-size:0;line-height:0;"><img src="${e(img)}" width="552" alt="${e(alt)}" style="display:block;width:100%;max-width:552px;height:auto;border:0;"></td></tr>`
    : '';
  return card(textBlock, { top });
}

const SOCIAL = [
  ['website_url', 'website', 'Website'],
  ['facebook_url', 'facebook', 'Facebook'],
  ['linkedin_url', 'linkedin', 'LinkedIn'],
  ['instagram_url', 'instagram', 'Instagram'],
  ['x_url', 'x', 'X'],
];
// Placeholder the mailer swaps for each recipient's address.
const RECIPIENT_TOKEN = '%%RECIPIENT_EMAIL%%';

function footerBlock(settings, theme, { webUrl, forWeb, recipient, year }) {
  const rule = `<tr><td class="px" style="padding:0 24px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
    <td style="border-top:2px solid ${LINE};font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>`;
  const parts = [];
  const site = abs(settings.website_url);

  if (site && settings.website_label) {
    parts.push(rule, `<tr><td class="px" align="center" style="padding:28px 24px;">
      <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;border-collapse:separate;"><tr>
        <td bgcolor="${theme.brand}" style="background:${theme.brand};border-radius:12px;">
          <a href="${e(site)}" target="_blank" style="display:inline-block;padding:18px 30px;font-family:${HEAD_FONT};font-size:20px;line-height:1.3;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px;text-align:center;">${e(settings.website_label)}</a>
        </td></tr></table>
    </td></tr>`);
  }

  const icons = SOCIAL.filter(([key]) => abs(settings[key])).map(([key, icon, label]) =>
    `<td style="padding:0 6px;"><a href="${e(abs(settings[key]))}" target="_blank" title="${label}"><img src="${config.publicUrl}/static/img/social-${icon}.png" width="44" height="44" alt="${label}" style="display:block;width:44px;height:44px;border:0;"></a></td>`);
  if (icons.length) {
    parts.push(rule, `<tr><td align="center" style="padding:30px 24px;">
      <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;"><tr>${icons.join('')}</tr></table>
    </td></tr>`);
  }
  if (parts.length) parts.push(rule);

  const small = `font-family:${FONT};font-size:13px;line-height:1.7;color:${MUTED};`;
  const link = `color:${MUTED};text-decoration:underline;`;
  const links = [
    forWeb ? '' : `<a href="${e(webUrl)}" target="_blank" style="${link}">View online</a>`,
    `<a href="${e(config.publicUrl)}/newsletter" target="_blank" style="${link}">Past issues</a>`,
    settings.contact_email ? `<a href="mailto:${e(settings.contact_email)}" style="${link}">Contact ${e(settings.from_name || 'us')}</a>` : '',
  ].filter(Boolean).join('&nbsp;&nbsp;&nbsp;');
  const company = [settings.company_name ? `&copy; ${e(year)} ${e(settings.company_name)}` : '', e(settings.company_address || '')]
    .filter(Boolean).join(' &middot; ');
  const sentTo = forWeb ? '' : (recipient === undefined ? RECIPIENT_TOKEN : e(recipient));

  parts.push(`<tr><td style="padding:${parts.length ? '40px' : '8px'} 0 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="border-top:1px solid ${LINE};font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>
    <tr><td class="px" align="center" style="padding:22px 24px 8px 24px;text-align:center;${small}">
      ${sentTo ? `<div>This email was sent to <span style="color:${INK};text-decoration:underline;">${sentTo}</span></div>` : ''}
      ${settings.footer_text ? `<div>${e(settings.footer_text)}</div>` : ''}
      <div>${links}</div>
      ${company ? `<div>${company}</div>` : ''}
    </td></tr>`);
  return parts.join('\n');
}

// Stories left completely empty (e.g. the starter placeholders) are not shown.
function hasContent(s) {
  const text = String(s.body_html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
  return Boolean((s.heading || '').trim() || text || s.image);
}

// The uploaded PDF's pages, shown one after another inside the email body (nothing attached).
function pdfPagesBlock(issue) {
  const pages = (issue.pdf_pages || []).filter((pg) => abs(pg.url));
  if (!pages.length) return '';
  return `<tr><td class="px" style="padding:0 24px 20px 24px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff"
      style="background:#ffffff;border:1px solid ${LINE};border-radius:16px;border-collapse:separate;overflow:hidden;">
      ${pages.map((pg, i) => `<tr><td style="padding:0;font-size:0;line-height:0;${i ? `border-top:1px solid ${LINE};` : ''}">
        <img src="${e(abs(pg.url))}" width="552" alt="${e((pg.text || `Page ${i + 1}`).replace(/\s+/g, ' ').slice(0, 300))}"
          style="display:block;width:100%;max-width:552px;height:auto;border:0;">
      </td></tr>`).join('')}
    </table>
  </td></tr>`;
}

// ---- Cover templates ---------------------------------------------------------
// Each cover is one rounded block at the top of the email. Shared pieces first.
function coverWrap(rows, { bg = '#ffffff', style = '' } = {}) {
  return `<tr><td class="px" style="padding:0 24px 20px 24px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${bg}"
        style="background:${bg};border-radius:20px;border-collapse:separate;overflow:hidden;${style}">
        ${rows}
      </table>
    </td></tr>`;
}
const gradientBg = (theme) => `background:${theme.brandDark};background-image:linear-gradient(150deg, ${theme.brand} 0%, ${theme.brandDark} 100%);`;
function coverLogo(src, settings, { h = 56, center = false, color = '#ffffff' } = {}) {
  if (!src) {
    return `<div style="font-family:${HEAD_FONT};font-size:28px;line-height:34px;font-weight:800;letter-spacing:-0.5px;color:${color};${center ? 'text-align:center;' : ''}">${e(settings.newsletter_name)}</div>`;
  }
  return `<img src="${e(src)}" height="${h}" alt="${e(settings.company_name || settings.newsletter_name)}" class="cover-logo"
    style="display:block;height:${h}px;width:auto;max-width:260px;border:0;${center ? 'margin:0 auto;' : ''}">`;
}
function pill(text, bg, color, center = false) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" ${center ? 'align="center" style="margin:0 auto;"' : 'align="right"'}><tr>
    <td bgcolor="${bg}" style="background:${bg};border-radius:999px;padding:7px 14px;font-family:${FONT};font-size:12px;line-height:14px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${color};white-space:nowrap;">${e(text)}</td>
  </tr></table>`;
}
function hr(color, { width = '100%', center = false, margin = '24px 0 0 0', weight = 1 } = {}) {
  return `<table role="presentation" width="${width}" cellpadding="0" cellspacing="0" border="0" ${center ? 'align="center"' : ''} style="margin:${margin};${center ? 'margin-left:auto;margin-right:auto;' : ''}"><tr>
    <td style="border-top:${weight}px solid ${color};font-size:0;line-height:0;">&nbsp;</td></tr></table>`;
}
const taglineDiv = (text, color, center) => (text
  ? `<div style="margin:0 0 16px 0;font-family:${FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${color};${center ? 'text-align:center;' : ''}">${e(text)}</div>` : '');
const h1 = (text, color, { center = false, size = 34 } = {}) =>
  `<h1 class="cover-title" style="margin:0 0 12px 0;font-family:${HEAD_FONT};font-size:${size}px;line-height:1.18;font-weight:800;letter-spacing:-0.5px;color:${color};${center ? 'text-align:center;' : ''}">${e(text)}</h1>`;
const subDiv = (text, color, center) => (text
  ? `<p style="margin:0 0 26px 0;font-family:${FONT};font-size:17px;line-height:1.55;color:${color};${center ? 'text-align:center;' : ''}">${e(text)}</p>`
  : '<div style="height:14px;line-height:14px;font-size:0;">&nbsp;</div>');
const logoAndBadge = (logo, badge) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
    <td valign="middle">${logo}</td><td valign="middle" align="right">${badge}</td></tr></table>`;
const roundedHero = (hero, alt, pad = '0 32px 32px 32px', extra = '') => (hero
  ? `<tr><td class="cover" style="padding:${pad};"><img src="${e(hero)}" width="488" alt="${e(alt)}" style="display:block;width:100%;max-width:488px;height:auto;border:0;border-radius:12px;${extra}"></td></tr>`
  : '<tr><td style="height:18px;line-height:18px;font-size:0;">&nbsp;</td></tr>');
// Plain text typed in the editor -> paragraphs.
const paragraphs = (text, style) => String(text || '').trim().split(/\n\s*\n/).filter(Boolean)
  .map((p) => `<p style="${style}">${e(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');

function renderCover(issue, settings, theme, quarterLabel) {
  const logoW = abs(settings.logo_url);
  const logoD = abs(settings.logo_dark_url) || logoW;
  const hero = abs(issue.hero_image);
  const tpl = issue.cover_template || 'classic';
  const { brand, accent, brandDark } = theme;

  if (tpl === 'photo') {
    return coverWrap(`
      <tr><td class="cover" bgcolor="${brand}" style="${gradientBg(theme)}padding:20px 32px;">
        ${logoAndBadge(coverLogo(logoW, settings, { h: 44 }), pill(quarterLabel, accent, brandDark))}
      </td></tr>
      ${hero ? `<tr><td style="padding:0;font-size:0;line-height:0;"><img src="${e(hero)}" width="552" alt="${e(issue.title)}" style="display:block;width:100%;max-width:552px;height:auto;border:0;"></td></tr>` : ''}
      <tr><td class="cover" style="padding:30px 32px 8px 32px;">
        ${taglineDiv(settings.tagline, theme.accentText)}
        ${h1(issue.title, INK)}
        ${subDiv(issue.subtitle, TEXT)}
        ${hr(accent, { width: '64', margin: '0 0 26px 0', weight: 4 })}
      </td></tr>`, { style: `border:1px solid ${LINE};` });
  }

  if (tpl === 'minimal') {
    return coverWrap(`
      <tr><td class="cover" align="center" style="padding:36px 32px 0 32px;text-align:center;">
        ${coverLogo(logoD, settings, { h: 60, center: true, color: brand })}
        ${hr(accent, { width: '64', center: true, margin: '22px auto 22px auto', weight: 3 })}
        ${pill(quarterLabel, theme.tint, brand, true)}
        <div style="height:18px;line-height:18px;font-size:0;">&nbsp;</div>
        ${taglineDiv(settings.tagline, theme.accentText, true)}
        ${h1(issue.title, brand, { center: true })}
        ${subDiv(issue.subtitle, MUTED, true)}
      </td></tr>
      ${roundedHero(hero, issue.title)}`, { style: `border:1px solid ${LINE};border-top:6px solid ${brand};` });
  }

  if (tpl === 'split' && hero) {
    return coverWrap(`<tr>
      <td class="stack-cover cover" width="56%" valign="middle" style="${gradientBg(theme)}padding:30px 26px 30px 30px;">
        ${coverLogo(logoW, settings, { h: 44 })}
        <div style="height:26px;line-height:26px;font-size:0;">&nbsp;</div>
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td bgcolor="${accent}" style="background:${accent};border-radius:999px;padding:6px 12px;font-family:${FONT};font-size:11px;line-height:14px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${brandDark};white-space:nowrap;">${e(quarterLabel)}</td>
        </tr></table>
        <div style="height:18px;line-height:18px;font-size:0;">&nbsp;</div>
        ${taglineDiv(settings.tagline, accent)}
        ${h1(issue.title, '#ffffff', { size: 28 })}
        ${issue.subtitle ? `<p style="margin:0;font-family:${FONT};font-size:15px;line-height:1.55;color:#F3E3DC;">${e(issue.subtitle)}</p>` : ''}
      </td>
      <td class="stack-cover split-img" width="44%" valign="top" bgcolor="${brandDark}" background="${e(hero)}"
        style="background:${brandDark} url('${e(hero)}') center / cover no-repeat;font-size:0;line-height:0;">&nbsp;</td>
    </tr>`, { bg: brandDark });
  }

  if (tpl === 'celebration') {
    const light = shade(accent, 0.72);
    return coverWrap(`
      <tr><td class="cover" align="center" style="padding:34px 32px 0 32px;text-align:center;">
        ${coverLogo(logoD, settings, { h: 56, center: true, color: brand })}
        <div style="height:22px;line-height:22px;font-size:0;">&nbsp;</div>
        ${pill(quarterLabel, brand, '#ffffff', true)}
        <div style="margin:20px 0 14px 0;font-family:Georgia,serif;font-size:16px;line-height:16px;letter-spacing:12px;color:${brand};text-align:center;">&#9670;&#9670;&#9670;</div>
        ${taglineDiv(settings.tagline, brand, true)}
        ${h1(issue.title, brandDark, { center: true, size: 36 })}
        ${subDiv(issue.subtitle, shade(brandDark, -0.1), true)}
      </td></tr>
      ${roundedHero(hero, issue.title, '0 32px 32px 32px', 'border:5px solid #ffffff;')}`,
    { bg: light, style: `background-image:linear-gradient(165deg, #FFFBF4 0%, ${light} 100%);border:2px solid ${accent};` });
  }

  const classicTop = `
      <tr><td class="cover" style="padding:28px 32px 0 32px;">
        ${logoAndBadge(coverLogo(logoW, settings), pill(quarterLabel, accent, brandDark))}
        ${hr('rgba(255,255,255,0.28)')}
      </td></tr>
      <tr><td class="cover" style="padding:24px 32px 0 32px;">
        ${taglineDiv(settings.tagline, accent)}
        ${h1(issue.title, '#ffffff')}
        ${subDiv(issue.subtitle, '#F3E3DC')}
      </td></tr>`;

  if (tpl === 'leader') {
    const c = issue.cover || {};
    const photo = abs(c.leader_photo);
    const message = paragraphs(c.leader_message, `margin:0 0 14px 0;font-family:${FONT};font-size:18px;line-height:1.6;font-style:italic;color:${INK};`);
    return coverWrap(`
      <tr><td style="${gradientBg(theme)}padding:0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        ${classicTop}
        ${hero ? roundedHero(hero, issue.title, '0 32px 32px 32px') : ''}
      </table></td></tr>
      ${message || c.leader_name ? `<tr><td class="cover" style="padding:30px 32px 30px 32px;">
        <div style="margin:0 0 14px 0;font-family:${FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${brand};">${e(c.leader_label || 'A message from leadership')}</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          ${photo ? `<td class="stack-cover stack-gap" width="112" valign="top" style="padding:0 22px 0 0;">
            <img src="${e(photo)}" width="112" height="112" alt="${e(c.leader_name || '')}" style="display:block;width:112px;height:112px;border-radius:56px;border:4px solid ${accent};object-fit:cover;"></td>` : ''}
          <td class="stack-cover" valign="top">
            <div style="font-family:Georgia,serif;font-size:64px;line-height:48px;height:36px;color:${accent};">&ldquo;</div>
            ${message}
            ${c.leader_name ? `<div style="font-family:${HEAD_FONT};font-size:16px;line-height:1.4;font-weight:700;color:${INK};">${e(c.leader_name)}</div>` : ''}
            ${c.leader_role ? `<div style="font-family:${FONT};font-size:14px;line-height:1.4;color:${MUTED};">${e(c.leader_role)}</div>` : ''}
          </td>
        </tr></table>
      </td></tr>` : ''}`, { style: `border:1px solid ${LINE};` });
  }

  // classic (also the fallback, e.g. "split" without a photo)
  return coverWrap(`${classicTop}${roundedHero(hero, issue.title)}`, { bg: brand, style: gradientBg(theme) });
}

/**
 * @param issue    parsed issue (with .sections)
 * @param settings site settings
 * @param opts     { forWeb: bool, recipient?: string }  web version omits the "view in browser" bar
 *                 and the "sent to" line; without recipient the email keeps a placeholder for the mailer
 */
function renderEmail(issueIn, settings, opts = {}) {
  const issue = { ...issueIn, sections: (issueIn.sections || []).filter(hasContent) };
  const brand = settings.brand_color || '#A0201F';
  const accent = settings.accent_color || '#C9A46B';
  // brand: buttons, links, labels, dark cards. accent: decorative gold details.
  // accentText: a deeper accent that stays readable on white. brandDark: end of the cover gradient.
  const theme = {
    brand, accent,
    brandDark: shade(brand, -0.42),
    accentText: shade(accent, -0.32),
    tint: shade(accent, 0.86),
  };
  const webUrl = `${config.publicUrl}/newsletter/${encodeURIComponent(issue.slug)}`;
  const quarterLabel = `Q${issue.quarter} ${issue.year}`;
  const logo = abs(settings.logo_url);
  const hero = abs(issue.hero_image);
  const topics = issue.sections.filter((s) => s.layout !== 'quote').map((s) => s.heading).filter(Boolean);
  const preheader = issue.subtitle || topics.join(' · ') || `${settings.newsletter_name} – ${quarterLabel}`;

  const toc = topics.length >= 2 ? card(`
      <div style="margin:0 0 8px 0;font-family:${FONT};font-size:12px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${MUTED};">In this issue</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        ${topics.map((t, i) => `<tr>
          <td width="44" valign="top" style="padding:12px 0;${i ? `border-top:1px solid ${LINE};` : ''}font-family:${HEAD_FONT};font-size:20px;line-height:24px;font-weight:700;color:${theme.brand};">${String(i + 1).padStart(2, '0')}</td>
          <td valign="top" style="padding:12px 0;${i ? `border-top:1px solid ${LINE};` : ''}font-family:${FONT};font-size:16px;line-height:24px;font-weight:600;color:${INK};">${e(t)}</td>
        </tr>`).join('')}
      </table>`, { pad: '22px 28px 12px 28px' }) : '';

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${e(settings.newsletter_name)} – ${e(quarterLabel)}: ${e(issue.title)}</title>
<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Poppins:wght@600;700;800&display=swap" rel="stylesheet"><!--<![endif]-->
<!--[if mso]><style>table,td,div,h1,h2,p,a,span{font-family:'Segoe UI',Arial,sans-serif !important;}</style><![endif]-->
<style>
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
  img{border:0;outline:none;text-decoration:none;}
  a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;}
  @media screen and (max-width:620px){
    .container{width:100% !important;}
    .px{padding-left:12px !important;padding-right:12px !important;}
    .cover{padding-left:22px !important;padding-right:22px !important;}
    .cover-logo{height:42px !important;max-width:190px !important;}
    .card-pad{padding:22px 20px 24px 20px !important;}
    .stack{display:block !important;width:100% !important;padding:0 0 18px 0 !important;}
    .stack img{max-width:100% !important;}
    .hide-sm{display:none !important;}
    .stack-cover{display:block !important;width:100% !important;}
    .split-img{height:220px !important;}
    .stack-gap{padding:0 0 16px 0 !important;}
    .cover-title{font-size:28px !important;}
    h1{font-size:28px !important;}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${PAGE};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${e(preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}" style="background:${PAGE};">
<tr><td align="center" style="padding:16px 0 32px 0;">
  <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">
    ${opts.banner || ''}
    ${opts.forWeb || opts.banner ? '' : `
    <tr><td class="px" align="right" style="padding:0 24px 12px 24px;font-family:${FONT};font-size:12px;line-height:16px;color:${MUTED};">
      <a href="${e(webUrl)}" target="_blank" style="color:${MUTED};text-decoration:underline;">View in browser</a>
    </td></tr>`}
    <!-- Cover -->
    ${renderCover(issue, settings, theme, quarterLabel)}
    <!-- Introduction -->
    ${hasContent({ body_html: issue.intro_html }) ? card(inlineRich(issue.intro_html, theme, { size: 17 }), { pad: '26px 32px 14px 32px' }) : ''}
    ${pdfPagesBlock(issue)}
    ${toc}
    <!-- Stories -->
    ${issue.sections.map((s) => renderSection(s, theme)).join('\n')}
    <!-- Footer: website button, social icons, small print -->
    ${footerBlock(settings, theme, { webUrl, forWeb: opts.forWeb, recipient: opts.recipient, year: issue.year })}
  </table>
</td></tr>
</table>
</body>
</html>`;
}

function renderText(issue, settings) {
  const strip = (h) => sanitizeHtml(String(h || '').replace(/<\/(p|li|h3|h4)>/g, '\n').replace(/<br\s*\/?>/g, '\n'), { allowedTags: [], allowedAttributes: {} })
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const parts = [
    `${settings.newsletter_name} – Q${issue.quarter} ${issue.year}`,
    '',
    issue.title,
    issue.subtitle,
    '',
    strip(issue.intro_html),
  ];
  const c = issue.cover || {};
  if (issue.cover_template === 'leader' && (c.leader_message || c.leader_name)) {
    parts.push('', c.leader_label || 'A message from leadership', '', c.leader_message || '', '', [c.leader_name, c.leader_role].filter(Boolean).join(', '));
  }
  for (const pg of issue.pdf_pages || []) if (pg.text) parts.push('', pg.text);
  for (const s of (issue.sections || []).filter(hasContent)) {
    parts.push('', '----------------------------------------', s.heading || '');
    if (s.subheading) parts.push(s.subheading);
    if (s.layout === 'event') for (const [k, v] of [['Date', s.event_date], ['Time', s.event_time], ['Where', s.event_location]]) if (v) parts.push(`${k}: ${v}`);
    parts.push('', strip(s.body_html));
    if (s.cta_label && s.cta_url) parts.push(`${s.cta_label}: ${abs(s.cta_url)}`);
  }
  if (settings.website_url) parts.push('', `${settings.website_label || 'Website'}: ${abs(settings.website_url)}`);
  parts.push('', '----------------------------------------', `Read online: ${config.publicUrl}/newsletter/${issue.slug}`);
  if (settings.footer_text) parts.push(settings.footer_text);
  parts.push(`This email was sent to ${RECIPIENT_TOKEN}`);
  if (settings.company_name) parts.push(`© ${issue.year} ${settings.company_name}${settings.company_address ? ' · ' + settings.company_address : ''}`);
  return parts.join('\n');
}


// ---- Workflow emails to CMS users (approval requests and decisions) ------------
// lines: HTML strings the caller has already escaped.
function approvalBanner(settings, { heading, lines = [], comment = '', commentBy = '', buttonLabel, buttonUrl, note = '' }) {
  const brand = settings.brand_color || '#A0201F';
  const accent = settings.accent_color || '#C9A46B';
  const theme = { brand, accent };
  return `<tr><td class="px" style="padding:0 24px 20px 24px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff"
      style="background:#ffffff;border:2px solid ${accent};border-radius:16px;border-collapse:separate;">
      <tr><td class="card-pad" style="padding:24px 28px 26px 28px;">
        <div style="margin:0 0 8px 0;font-family:${FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${brand};">AK Newsletter CMS</div>
        ${title(heading, INK, 22)}
        ${lines.map((l) => `<p style="margin:0 0 10px 0;font-family:${FONT};font-size:15px;line-height:1.6;color:${TEXT};">${l}</p>`).join('')}
        ${comment ? `<div style="margin:6px 0 14px 0;padding:12px 16px;border-left:3px solid ${accent};background:#FBF6EE;font-family:${FONT};font-size:15px;line-height:1.6;color:${INK};">
          ${commentBy ? `<div style="font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:${MUTED};margin:0 0 4px 0;">${e(commentBy)}</div>` : ''}${e(comment).replace(/\n/g, '<br>')}</div>` : ''}
        ${button(buttonLabel, buttonUrl, theme.brand)}
      </td></tr>
    </table>
  </td></tr>
  ${note ? `<tr><td class="px" align="center" style="padding:0 24px 16px 24px;font-family:${FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${MUTED};">${e(note)}</td></tr>` : ''}`;
}

function renderNotice(settings, opts) {
  const logo = abs(settings.logo_dark_url);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(opts.heading)}</title>
<style>@media screen and (max-width:620px){.container{width:100% !important;}.px{padding-left:12px !important;padding-right:12px !important;}.card-pad{padding:20px !important;}}</style>
</head><body style="margin:0;padding:0;background:${PAGE};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}" style="background:${PAGE};">
<tr><td align="center" style="padding:24px 0 32px 0;">
  <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">
    ${logo ? `<tr><td class="px" style="padding:0 24px 18px 24px;"><img src="${e(logo)}" height="40" alt="${e(settings.company_name || '')}" style="display:block;height:40px;width:auto;border:0;"></td></tr>` : ''}
    ${approvalBanner(settings, opts)}
  </table>
</td></tr></table></body></html>`;
}

module.exports = { renderEmail, renderText, renderNotice, approvalBanner, RECIPIENT_TOKEN };
