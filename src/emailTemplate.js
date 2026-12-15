'use strict';
// Renders a newsletter issue as table-based HTML with inline styles, which is what
// Outlook, Gmail and mobile mail apps render reliably. The same HTML is used for the
// email body and the "view in browser" page, so what editors preview is what staff receive.
const sanitizeHtml = require('sanitize-html');
const config = require('./config');
const { escapeHtml: e, safeUrl } = require('./sanitize');

// Layout modelled on a classic single-column corporate newsletter: white page, logo between
// two brand-colour rules, centred headings in the brand colour, full-width images, generous
// body text, rounded buttons and light-grey dividers between stories.
const FONT = "'Source Sans Pro', 'Helvetica Neue', Helvetica, Arial, sans-serif";
const TEXT = '#202020';
const MUTED = '#656565';
const RULE = '#EAEAEA';

function abs(url) {
  const u = safeUrl(url);
  if (!u) return '';
  return u.startsWith('/') ? config.publicUrl + u : u;
}

// Add inline styles to the rich-text tags (email clients ignore <style> blocks unevenly).
function inlineRich(html, theme) {
  const body = `font-family:${FONT};font-size:18px;line-height:150%;color:${TEXT};`;
  const st = {
    p: `margin:0 0 18px 0;${body}`,
    li: `margin:0 0 8px 0;${body}`,
    ul: 'margin:0 0 18px 0;padding:0 0 0 24px;',
    ol: 'margin:0 0 18px 0;padding:0 0 0 24px;',
    a: `color:${theme.link};text-decoration:underline;`,
    strong: 'font-weight:700;',
    h3: `margin:8px 0 10px 0;font-family:${FONT};font-size:20px;line-height:125%;font-weight:700;color:${TEXT};`,
    h4: `margin:8px 0 8px 0;font-family:${FONT};font-size:18px;line-height:125%;font-weight:700;color:${TEXT};`,
    blockquote: `margin:0 0 18px 0;padding:0;font-family:${FONT};font-size:18px;line-height:150%;font-style:italic;color:${TEXT};`,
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

const row = (inner, pad = '9px 18px', cls = 'px') =>
  `<tr><td class="${cls}" style="padding:${pad};">${inner}</td></tr>`;

function divider() {
  return row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
    <td style="border-top:2px solid ${RULE};font-size:0;line-height:0;">&nbsp;</td></tr></table>`, '18px 18px');
}

function heading(text, theme, size = 28) {
  if (!text) return '';
  return `<h2 style="margin:0;padding:0;text-align:center;font-family:${FONT};font-size:${size}px;line-height:125%;font-weight:700;color:${theme.brand};">${e(text)}</h2>`;
}

function kicker(text, theme) {
  if (!text) return '';
  return `<div style="margin:0 0 6px 0;text-align:center;font-family:${FONT};font-size:13px;line-height:150%;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${theme.accent};">${e(text)}</div>`;
}

function button(label, url, theme) {
  if (!label || !abs(url)) return '';
  return row(`<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;border-collapse:separate;"><tr>
    <td bgcolor="${theme.brand}" style="border-radius:9px;background:${theme.brand};">
      <a href="${e(abs(url))}" target="_blank" style="display:inline-block;padding:16px 22px;font-family:${FONT};font-size:22px;line-height:125%;font-weight:700;color:#ffffff;text-decoration:none;border-radius:9px;">${e(label)}</a>
    </td></tr></table>`, '18px 18px');
}

function fullImage(url, alt) {
  if (!url) return '';
  return row(`<img src="${e(url)}" width="564" alt="${e(alt)}" style="display:block;width:100%;max-width:564px;height:auto;border:0;">`);
}

function renderSection(s, idx, theme) {
  const img = abs(s.image);
  const alt = s.image_alt || s.heading || '';
  const body = inlineRich(s.body_html, theme);
  const parts = [];
  if (idx > 0) parts.push(divider());
  else parts.push('<tr><td style="font-size:0;line-height:0;height:9px;">&nbsp;</td></tr>');

  if (s.layout === 'highlight') {
    parts.push(row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${theme.tint}" style="background:${theme.tint};border-radius:9px;">
      <tr><td style="padding:24px 24px 6px 24px;">${kicker(s.kicker, theme)}${heading(s.heading, theme, 24)}</td></tr>
      ${img ? `<tr><td style="padding:16px 24px 0 24px;"><img src="${e(img)}" width="516" alt="${e(alt)}" style="display:block;width:100%;max-width:516px;height:auto;border:0;"></td></tr>` : ''}
      <tr><td style="padding:18px 24px 6px 24px;">${body}</td></tr>
    </table>`));
    parts.push(button(s.cta_label, s.cta_url, theme));
    return parts.join('\n');
  }

  parts.push(row(kicker(s.kicker, theme) + heading(s.heading, theme), '9px 18px 18px 18px'));
  if (s.layout === 'side' && img) {
    // Two columns that stack on mobile (class used by the media query in <head>).
    parts.push(row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td class="stack" width="230" valign="top" style="padding:0 18px 0 0;">
          <img src="${e(img)}" width="230" alt="${e(alt)}" style="display:block;width:100%;max-width:230px;height:auto;border:0;">
        </td>
        <td class="stack" valign="top">${body}</td>
      </tr></table>`));
  } else {
    parts.push(fullImage(img, alt));
    parts.push(row(body, '18px 18px 0 18px'));
  }
  parts.push(button(s.cta_label, s.cta_url, theme));
  return parts.join('\n');
}

/**
 * @param issue    parsed issue (with .sections)
 * @param settings site settings
 * @param opts     { forWeb: bool }  web version omits the "view in browser" bar
 */
function renderEmail(issue, settings, opts = {}) {
  const theme = {
    brand: settings.brand_color || '#003057',
    accent: settings.accent_color || '#007C89',
    link: settings.accent_color || '#007C89',
    tint: '#F2F5F8',
  };
  const webUrl = `${config.publicUrl}/newsletter/${encodeURIComponent(issue.slug)}`;
  const quarterLabel = `Q${issue.quarter} ${issue.year}`;
  const logo = abs(settings.logo_url);
  const hero = abs(issue.hero_image);
  // Like the reference newsletter, the top bar lists the stories in this issue.
  const topics = issue.sections.map((s) => s.heading).filter(Boolean);
  const preheader = issue.subtitle || topics.join(' | ') || `${settings.newsletter_name} – ${quarterLabel}`;

  const masthead = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr><td style="border-top:2px solid ${theme.brand};font-size:0;line-height:0;">&nbsp;</td></tr>
      <tr><td align="center" style="padding:14px 0 12px 0;">
        ${logo
          ? `<img src="${e(logo)}" width="320" alt="${e(settings.newsletter_name)}" style="display:block;width:320px;max-width:100%;height:auto;border:0;margin:0 auto;">`
          : `<div style="font-family:${FONT};font-size:44px;line-height:110%;font-weight:700;color:${theme.brand};">${e(settings.newsletter_name)}</div>`}
        <div style="margin:8px 0 0 0;font-family:${FONT};font-size:14px;line-height:150%;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${MUTED};">
          ${e(quarterLabel)}${settings.tagline ? ` &nbsp;·&nbsp; ${e(settings.tagline)}` : ''}</div>
      </td></tr>
      <tr><td style="border-top:2px solid ${theme.brand};font-size:0;line-height:0;">&nbsp;</td></tr>
    </table>`;

  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<title>${e(settings.newsletter_name)} – ${e(quarterLabel)}: ${e(issue.title)}</title>
<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css?family=Source+Sans+Pro:400,400i,700,700i" rel="stylesheet"><!--<![endif]-->
<!--[if mso]><style>table,td,div,h1,h2,p,a,span{font-family:Arial,Helvetica,sans-serif !important;}</style><![endif]-->
<style>
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
  img{border:0;outline:none;text-decoration:none;}
  a[x-apple-data-detectors]{color:inherit !important;text-decoration:none !important;}
  @media screen and (max-width:620px){
    .container{width:100% !important;}
    .stack{display:block !important;width:100% !important;padding:0 0 18px 0 !important;}
    .stack img{max-width:100% !important;}
    .pre-l,.pre-r{display:block !important;width:100% !important;text-align:center !important;padding:4px 0 !important;}
    h1{font-size:24px !important;} h2{font-size:24px !important;}
  }
</style>
</head>
<body style="margin:0;padding:0;background:#ffffff;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${e(preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="background:#ffffff;">
<tr><td align="center" style="padding:10px 10px 0 10px;">
  <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">
    ${opts.forWeb ? '' : `
    <!-- Pre-header -->
    <tr><td bgcolor="#FAFAFA" style="background:#FAFAFA;padding:9px 18px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td class="pre-l" valign="top" style="font-family:${FONT};font-size:12px;line-height:150%;color:${MUTED};">${e(topics.slice(0, 5).join(' | '))}</td>
        <td class="pre-r" valign="top" align="right" width="200" style="font-family:${FONT};font-size:14px;line-height:150%;">
          <a href="${e(webUrl)}" target="_blank" style="color:${theme.link};text-decoration:underline;">View this email in your browser</a></td>
      </tr></table>
    </td></tr>`}
    <!-- Header -->
    ${row(masthead, '18px 18px 9px 18px')}
    <!-- Issue title -->
    ${row(`<h1 style="margin:0;padding:0;text-align:center;font-family:${FONT};font-size:28px;line-height:125%;font-weight:700;color:${theme.brand};">${e(issue.title)}</h1>`, '18px 18px 18px 18px')}
    ${fullImage(hero, issue.title)}
    ${issue.subtitle ? row(`<p style="margin:0;font-family:${FONT};font-size:18px;line-height:150%;font-style:italic;color:${TEXT};">${e(issue.subtitle)}</p>`, '9px 18px') : ''}
    ${issue.intro_html ? row(inlineRich(issue.intro_html, theme), '9px 18px 0 18px') : ''}
    <!-- Stories -->
    ${issue.sections.map((s, i) => renderSection(s, i, theme)).join('\n')}
    <!-- Footer -->
    <tr><td style="padding:27px 0 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="border-top:2px solid ${RULE};font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>
    <tr><td align="center" class="px" style="padding:18px 18px 36px 18px;font-family:${FONT};font-size:12px;line-height:150%;color:${MUTED};text-align:center;">
      ${e(settings.footer_text)}<br>
      <a href="${e(config.publicUrl)}/newsletter" target="_blank" style="color:${MUTED};text-decoration:underline;">Past issues</a>
      ${opts.forWeb ? '' : ` &nbsp;&nbsp; <a href="${e(webUrl)}" target="_blank" style="color:${MUTED};text-decoration:underline;">View online</a>`}
    </td></tr>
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
  for (const s of issue.sections) {
    parts.push('', '----------------------------------------', s.heading || '', '', strip(s.body_html));
    if (s.cta_label && s.cta_url) parts.push(`${s.cta_label}: ${abs(s.cta_url)}`);
  }
  parts.push('', '----------------------------------------', `Read online: ${config.publicUrl}/newsletter/${issue.slug}`, settings.footer_text);
  return parts.join('\n');
}

module.exports = { renderEmail, renderText };
