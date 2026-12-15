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

function chip(text, bg, color) {
  if (!text) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 14px 0;"><tr>
    <td bgcolor="${bg}" style="background:${bg};border-radius:999px;padding:5px 12px;font-family:${FONT};font-size:11px;line-height:14px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:${color};">${e(text)}</td>
  </tr></table>`;
}

function title(text, color, size = 24) {
  if (!text) return '';
  return `<h2 style="margin:0 0 14px 0;padding:0;font-family:${HEAD_FONT};font-size:${size}px;line-height:1.25;font-weight:700;color:${color};">${e(text)}</h2>`;
}

function button(label, url, bg, color = '#ffffff') {
  if (!label || !abs(url)) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 0 0;border-collapse:separate;"><tr>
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

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (!n) return '';
  return n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

// The uploaded PDF, shown as a card with a button that opens it (linked, never attached).
function pdfCard(issue, theme) {
  const url = abs(issue.pdf_url);
  if (!url) return '';
  const meta = ['PDF', formatSize(issue.pdf_size)].filter(Boolean).join(' · ');
  return card(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td width="52" valign="middle" style="padding:0 18px 0 0;">
        <img src="${config.publicUrl}/static/img/pdf-icon.png" width="48" height="56" alt="PDF" style="display:block;width:48px;height:56px;border:0;">
      </td>
      <td valign="middle">
        <div style="font-family:${FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:${theme.brand};">Document</div>
        <div style="margin:2px 0 2px 0;font-family:${HEAD_FONT};font-size:17px;line-height:1.35;font-weight:700;color:${INK};word-break:break-word;">${e(issue.pdf_name || 'Document.pdf')}</div>
        <div style="font-family:${FONT};font-size:13px;line-height:18px;color:${MUTED};">${e(meta)}</div>
      </td>
    </tr></table>
    ${button(issue.pdf_label || 'View the full document', url, theme.brand)}`,
  { pad: '24px 28px 26px 28px', border: theme.accent });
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
    .cover{padding:26px 22px 0 22px !important;}
    .cover-top{padding:14px 18px !important;}
    .cover-top img{height:54px !important;max-width:230px !important;}
    .card-pad{padding:22px 20px 24px 20px !important;}
    .stack{display:block !important;width:100% !important;padding:0 0 18px 0 !important;}
    .stack img{max-width:100% !important;}
    .hide-sm{display:none !important;}
    h1{font-size:28px !important;}
  }
</style>
</head>
<body style="margin:0;padding:0;background:${PAGE};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${e(preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}" style="background:${PAGE};">
<tr><td align="center" style="padding:16px 0 32px 0;">
  <table role="presentation" class="container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">
    ${opts.forWeb ? '' : `
    <tr><td class="px" align="right" style="padding:0 24px 12px 24px;font-family:${FONT};font-size:12px;line-height:16px;color:${MUTED};">
      <a href="${e(webUrl)}" target="_blank" style="color:${MUTED};text-decoration:underline;">View in browser</a>
    </td></tr>`}
    <!-- Cover -->
    <tr><td class="px" style="padding:0 24px 20px 24px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${brand}"
        style="background:${theme.brandDark};background-image:linear-gradient(150deg, ${brand} 0%, ${theme.brandDark} 100%);border-radius:20px;border-collapse:separate;overflow:hidden;">
        <!-- Logo strip (white, so a full-colour logo stays legible) -->
        <tr><td bgcolor="#ffffff" class="cover-top" style="background:#ffffff;padding:20px 28px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td valign="middle">
              ${logo
                ? `<img src="${e(logo)}" height="68" alt="${e(settings.newsletter_name)}" style="display:block;height:68px;width:auto;max-width:300px;border:0;">`
                : `<span style="font-family:${HEAD_FONT};font-size:28px;line-height:34px;font-weight:800;letter-spacing:-0.5px;color:${brand};">${e(settings.newsletter_name)}</span>`}
            </td>
            <td valign="middle" align="right">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="right"><tr>
                <td bgcolor="${brand}" style="background:${brand};border-radius:999px;padding:7px 14px;font-family:${FONT};font-size:12px;line-height:14px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#ffffff;white-space:nowrap;">${e(quarterLabel)}</td>
              </tr></table>
            </td>
          </tr></table>
        </td></tr>
        <tr><td bgcolor="${accent}" style="background:${accent};height:4px;line-height:4px;font-size:0;">&nbsp;</td></tr>
        <tr><td class="cover" style="padding:30px 32px 0 32px;">
          ${settings.tagline ? `<div style="margin:0 0 18px 0;font-family:${FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:${accent};">${e(settings.tagline)}</div>` : ''}
                    <h1 style="margin:0 0 12px 0;font-family:${HEAD_FONT};font-size:34px;line-height:1.18;font-weight:800;letter-spacing:-0.5px;color:#ffffff;">${e(issue.title)}</h1>
          ${issue.subtitle ? `<p style="margin:0 0 26px 0;font-family:${FONT};font-size:17px;line-height:1.55;color:#F3E3DC;">${e(issue.subtitle)}</p>` : '<div style="height:14px;line-height:14px;font-size:0;">&nbsp;</div>'}
        </td></tr>
        ${hero ? `<tr><td class="cover" style="padding:0 32px 32px 32px;">
          <img src="${e(hero)}" width="488" alt="${e(issue.title)}" style="display:block;width:100%;max-width:488px;height:auto;border:0;border-radius:12px;">
        </td></tr>` : '<tr><td style="height:18px;line-height:18px;font-size:0;">&nbsp;</td></tr>'}
      </table>
    </td></tr>
    <!-- Introduction -->
    ${hasContent({ body_html: issue.intro_html }) ? card(inlineRich(issue.intro_html, theme, { size: 17 }), { pad: '26px 32px 14px 32px' }) : ''}
    ${pdfCard(issue, theme)}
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
  if (issue.pdf_url) parts.push('', `${issue.pdf_label || 'View the full document'} (PDF): ${abs(issue.pdf_url)}`);
  for (const s of (issue.sections || []).filter(hasContent)) {
    parts.push('', '----------------------------------------', s.heading || '', '', strip(s.body_html));
    if (s.cta_label && s.cta_url) parts.push(`${s.cta_label}: ${abs(s.cta_url)}`);
  }
  if (settings.website_url) parts.push('', `${settings.website_label || 'Website'}: ${abs(settings.website_url)}`);
  parts.push('', '----------------------------------------', `Read online: ${config.publicUrl}/newsletter/${issue.slug}`);
  if (settings.footer_text) parts.push(settings.footer_text);
  parts.push(`This email was sent to ${RECIPIENT_TOKEN}`);
  if (settings.company_name) parts.push(`© ${issue.year} ${settings.company_name}${settings.company_address ? ' · ' + settings.company_address : ''}`);
  return parts.join('\n');
}

module.exports = { renderEmail, renderText, RECIPIENT_TOKEN };
