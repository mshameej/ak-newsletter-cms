'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { escapeHtml: e } = require('./sanitize');
const { COVER_TEMPLATES, STORY_TEMPLATES } = require('./templates');

// Cache-busting: asset URLs change whenever the files change, so browsers never show an old version.
const assetVersion = crypto.createHash('md5').update(['css/app.css', 'js/app.js', 'js/editor.js']
  .map((f) => fs.readFileSync(path.join(__dirname, '..', 'public', f))).join('')).digest('hex').slice(0, 10);
const asset = (p) => `/static/${p}?v=${assetVersion}`;
const LOGO = '/static/img/ak-logo-crimson.png';

const ROLE_LABEL = { editor: 'Editor', approver: 'Management (Approver)', admin: 'Administrator' };
const STATUS_LABEL = { draft: 'Draft', in_review: 'Awaiting approval', changes_requested: 'Changes requested', approved: 'Approved', published: 'Published' };
// Who may do what at each stage of the workflow.
const writer = (u) => ['admin', 'editor'].includes(u.role);
const can = {
  create: (u) => writer(u),
  edit: (u, i) => writer(u) && ['draft', 'changes_requested', 'approved'].includes(i.status),
  submit: (u, i) => writer(u) && ['draft', 'changes_requested'].includes(i.status),
  withdraw: (u, i) => writer(u) && i.status === 'in_review',
  approve: (u, i) => ['admin', 'approver'].includes(u.role) && i.status === 'in_review',
  publish: (u, i) => writer(u) && i.status === 'approved',
  resend: (u, i) => writer(u) && i.status === 'published',
  remove: (u, i) => writer(u) && ['draft', 'changes_requested'].includes(i.status),
  admin: (u) => u.role === 'admin',
};
function lockReason(u, i) {
  if (!writer(u)) return 'Only editors can change content. Review it here and approve it or request changes.';
  if (i.status === 'in_review') return 'This content is waiting for approval. Withdraw the approval request to make changes.';
  return 'Published content is locked.';
}
const EVENT_LABEL = {
  created: 'Created', submitted: 'Sent for approval', withdrawn: 'Withdrew the approval request', approved: 'Approved',
  changes_requested: 'Requested changes', reopened: 'Edited after approval: approval cleared', published: 'Published to all employees',
  resent: 'Re-sent to all employees',
};
// Draft -> Awaiting approval -> Approved -> Published, with the current step highlighted.
function stepper(status) {
  const steps = [['draft', 'Draft'], ['in_review', 'Management approval'], ['approved', 'Approved'], ['published', 'Published']];
  const at = { draft: 0, changes_requested: 0, in_review: 1, approved: 2, published: 3 }[status];
  return `<ol class="stepper">${steps.map(([, label], i) => `<li class="${i < at ? 'done' : i === at ? 'current' : ''}">
    <span class="dot">${i < at ? '✓' : i + 1}</span><span>${i === 0 && status === 'changes_requested' ? 'Changes requested' : label}</span></li>`).join('')}</ol>`;
}

function layout({ title, user, csrf, flash, body, wide = false }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)} · AK Newsletter CMS</title>
<link rel="icon" href="${LOGO}">
<link rel="stylesheet" href="${asset('css/app.css')}">
<meta name="csrf-token" content="${e(csrf || '')}">
<script src="${asset('js/app.js')}"></script>
</head><body>
${user ? `<header class="topbar"><div class="topbar-inner">
  <a class="brand" href="/"><img src="${LOGO}" alt="AK" class="brand-logo"><span>Newsletter CMS</span></a>
  <nav>
    <a href="/">Content</a>
    <a href="/newsletter" target="_blank">Archive ↗</a>
    ${can.admin(user) ? '<a href="/admin/recipients">Recipients</a><a href="/admin/users">Users</a><a href="/admin/settings">Settings</a>' : ''}
  </nav>
  <div class="me"><a href="/account">${e(user.name)}</a> <span class="pill">${ROLE_LABEL[user.role]}</span>
    <form method="post" action="/logout" class="inline"><input type="hidden" name="_csrf" value="${e(csrf)}"><button class="link">Sign out</button></form></div>
</div></header>` : ''}
<main class="${wide ? 'wide' : ''}">
${flash ? `<div class="flash ${e(flash.type)}">${e(flash.msg)}</div>` : ''}
${body}
</main>
</body></html>`;
}

// "2026-12-15 07:01:17" (UTC) -> "15 Dec, 07:01"
const shortDate = (d) => {
  const t = new Date(String(d).replace(' ', 'T') + 'Z');
  return Number.isNaN(t.getTime()) ? d : t.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
};
const hidden = (csrf) => `<input type="hidden" name="_csrf" value="${e(csrf)}">`;
const statusPill = (s) => `<span class="status ${s}">${STATUS_LABEL[s]}</span>`;

function loginPage({ csrf, flash, email = '' }) {
  return layout({ title: 'Sign in', csrf, flash, body: `
  <div class="login-wrap">
    <div class="card login-card">
      <img src="${LOGO}" alt="Al Abdul Karim" class="login-logo">
      <div class="login-accent"></div>
      <h1>AK Newsletter CMS</h1>
      <p class="muted">Sign in to create and publish the quarterly employee newsletter.</p>
      <form method="post" action="/login">${hidden(csrf)}
        <label>Email<input type="email" name="email" value="${e(email)}" required autofocus></label>
        <label>Password<input type="password" name="password" required></label>
        <button class="btn primary block">Sign in</button>
      </form>
    </div>
  </div>` });
}

function dashboard({ user, csrf, flash, issues, settings }) {
  const now = new Date();
  const curQ = Math.floor(now.getMonth() / 3) + 1;
  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];
  const rows = issues.map((i) => `<tr>
    <td><strong>Q${i.quarter} ${i.year}</strong></td>
    <td><a href="/issues/${i.id}">${e(i.title)}</a></td>
    <td>${statusPill(i.status)}</td>
    <td class="nowrap">${e(shortDate(i.updated_at))}<br><span class="muted">${e(i.updated_by_name || '')}</span></td>
    <td class="nowrap">${i.published_at ? e(shortDate(i.published_at)) : '—'}</td>
    <td class="right">${can.edit(user, i) ? `<a class="btn small" href="/issues/${i.id}/edit">Edit</a>` : ''} <a class="btn small" href="/issues/${i.id}">Open</a></td>
  </tr>`).join('');

  // What needs this person's attention now.
  const todo = [];
  for (const i of issues) {
    if (can.approve(user, i)) todo.push([i, `Sent by ${i.submitted_by_name || 'an editor'} on ${shortDate(i.submitted_at)}`, 'Review &amp; approve', 'primary']);
    else if (can.publish(user, i)) todo.push([i, `Approved by ${i.approved_by_name || 'management'} on ${shortDate(i.approved_at)}`, 'Publish', 'primary']);
    else if (writer(user) && i.status === 'changes_requested') todo.push([i, 'Management asked for changes', 'See comments', '']);
  }
  const todoCard = todo.length ? `<div class="card attention">
    <h2>Needs your attention <span class="count">${todo.length}</span></h2>
    ${todo.map(([i, note, label, cls]) => `<div class="todo">
      <div>${statusPill(i.status)} <strong>Q${i.quarter} ${i.year}: ${e(i.title)}</strong><div class="muted small">${e(note)}</div></div>
      <a class="btn ${cls}" href="/issues/${i.id}">${label}</a></div>`).join('')}
  </div>` : '';

  return layout({ title: 'Content', user, csrf, flash, body: `
  <div class="page-head"><h1>${e(settings.newsletter_name)} — quarterly content</h1></div>
  ${todoCard}
  ${can.create(user) ? `<div class="card">
    <h2>Create quarterly content</h2>
    <form method="post" action="/issues" enctype="multipart/form-data" class="row">${hidden(csrf)}
      <label>Quarter<select name="quarter">${[1, 2, 3, 4].map((q) => `<option value="${q}" ${q === curQ ? 'selected' : ''}>Q${q}</option>`).join('')}</select></label>
      <label>Year<select name="year">${years.map((y) => `<option ${y === now.getFullYear() ? 'selected' : ''}>${y}</option>`).join('')}</select></label>
      <label class="grow">Working title<input name="title" placeholder="e.g. A record quarter for our teams" required></label>
      <label>Cover template<select name="cover_template">${COVER_TEMPLATES.map((t) => `<option value="${t.id}">${e(t.name)}</option>`).join('')}</select></label>
      <label>Or upload a PDF <span class="muted">(optional, max 25 MB)</span><input type="file" name="pdf" accept="application/pdf,.pdf" class="file-input"></label>
      <button class="btn primary">Create content</button>
    </form>
    <p class="muted small flow-note">Workflow: the editor creates the content → sends it for approval → management previews and approves (or asks for changes) → the editor publishes it to all employees.</p>
  </div>` : ''}
  <div class="card">
    <table class="table"><thead><tr><th>Quarter</th><th>Title</th><th>Status</th><th>Last updated</th><th>Published</th><th></th></tr></thead>
    <tbody>${rows || `<tr><td colspan="6" class="muted">No content yet.${can.create(user) ? ' Create the first one above.' : ''}</td></tr>`}</tbody></table>
  </div>` });
}

const tplImg = (kind, id) => `/static/img/templates/${kind}-${id}.jpg`;

function editorPage({ user, csrf, flash, issue }) {
  const data = {
    title: issue.title, subtitle: issue.subtitle, hero_image: issue.hero_image,
    intro_html: issue.intro_html, sections: issue.sections,
    cover_template: issue.cover_template || 'classic', cover: issue.cover || {},
    pdf_url: issue.pdf_url, pdf_name: issue.pdf_name, pdf_size: issue.pdf_size, pdf_pages: issue.pdf_pages,
    story_templates: STORY_TEMPLATES.map(({ id, name, fields }) => ({ id, name, fields, thumb: tplImg('story', id) })),
  };
  return layout({ title: `Edit Q${issue.quarter} ${issue.year}`, user, csrf, flash, wide: true, body: `
  <div class="page-head">
    <h1>Q${issue.quarter} ${issue.year} ${statusPill(issue.status)}</h1>
    <div><a class="btn" href="/issues/${issue.id}">Back to content page</a></div>
  </div>
  ${stepper(issue.status)}
  ${issue.status === 'approved' ? '<div class="flash warn-flash">This content is approved. If you save changes, the approval is cleared and it must be sent for approval again.</div>' : ''}
  <form id="issue-form" method="post" action="/issues/${issue.id}">${hidden(csrf)}
    <input type="hidden" name="payload" id="payload">
    <div class="editor-grid">
      <div>
        <div class="card">
          <h2>Cover</h2>
          <p class="muted small">Choose a cover template, then fill in the details.</p>
          <div class="tpl-grid" id="cover-tpls">
            ${COVER_TEMPLATES.map((t) => `<label class="tpl">
              <input type="radio" name="cover_tpl" value="${t.id}">
              <img src="${tplImg('cover', t.id)}" alt="" loading="lazy">
              <span class="tpl-name">${e(t.name)}</span><span class="tpl-desc">${e(t.desc)}</span>
            </label>`).join('')}
          </div>
          <label>Headline<input id="f-title" required maxlength="200"></label>
          <label>Sub-headline <span class="muted">(also used as the inbox preview text)</span><input id="f-subtitle" maxlength="300"></label>
          <div class="image-field" data-target="f-hero">
            <label>Cover image <span class="muted" id="hero-hint">(recommended 1200×500)</span><input id="f-hero" placeholder="Upload or paste an image URL"></label>
            <input type="file" accept="image/*" class="uploader"> <img class="thumb" alt="">
          </div>
          <div id="leader-fields" class="sub-card" hidden>
            <h3>Leadership message</h3>
            <div class="row">
              <label class="grow">Name<input id="f-leader-name" maxlength="100" placeholder="e.g. Mohammed Al Abdul Karim"></label>
              <label class="grow">Title<input id="f-leader-role" maxlength="120" placeholder="e.g. Chief Executive Officer"></label>
            </div>
            <div class="image-field" data-target="f-leader-photo">
              <label>Photo <span class="muted">(square headshot)</span><input id="f-leader-photo" placeholder="Upload or paste an image URL"></label>
              <input type="file" accept="image/*" class="uploader"> <img class="thumb" alt="">
            </div>
            <label>Heading above the message<input id="f-leader-label" maxlength="60" placeholder="A message from leadership"></label>
            <label>Message <span class="muted">(leave an empty line between paragraphs)</span><textarea id="f-leader-message" rows="6" maxlength="3000"></textarea></label>
          </div>
          <label>Introduction <span class="muted">(optional, shown under the cover)</span></label>
          <div class="rte" id="f-intro"></div>
        </div>
        <div class="card">
          <h2>PDF content <span class="muted small">(optional)</span></h2>
          <p class="muted small">Upload a designed PDF (e.g. the announcement or newsletter) and each page is shown <strong>inside the email body</strong>, one after another. Nothing is attached. You can combine it with the stories below or use the PDF alone.</p>
          <div id="pdf-current" class="pdf-current"></div>
          <label>Upload or replace PDF<input type="file" id="pdf-file" accept="application/pdf,.pdf" class="file-input"></label>
          <div id="pdf-pages" class="pdf-pages"></div>
        </div>
        <div class="card">
          <div class="page-head"><h2>Stories</h2>
            <button type="button" class="btn" id="add-section">+ Add story</button></div>
          <div id="story-picker" class="story-picker" hidden>
            <p class="muted small">Choose a template for the new story:</p>
            <div class="tpl-grid">
              ${STORY_TEMPLATES.map((t) => `<button type="button" class="tpl" data-layout="${t.id}">
                <img src="${tplImg('story', t.id)}" alt="" loading="lazy">
                <span class="tpl-name">${e(t.name)}</span><span class="tpl-desc">${e(t.desc)}</span></button>`).join('')}
            </div>
          </div>
          <div id="sections"></div>
        </div>
      </div>
      <aside class="sticky">
        <div class="card">
          <button class="btn primary block" name="next" value="stay">Save draft</button>
          <button class="btn block" name="next" value="preview">Save &amp; preview email</button>
          <p class="muted small">Saving does not send anything. When the content is ready, open the preview and <strong>send it for approval</strong>. Management approves it, then you publish it.</p>
        </div>
        <div class="card small">
          <h3>Story templates</h3>
          ${STORY_TEMPLATES.map((t) => `<p><strong>${e(t.name)}</strong>: ${e(t.desc)}</p>`).join('')}
          <p>Stories with a heading are listed automatically under "In this issue". Empty stories are not shown.</p>
        </div>
      </aside>
    </div>
  </form>
  <template id="section-tpl">
    <div class="section-card">
      <div class="section-tools">
        <img class="s-tpl-thumb" alt="">
        <span class="handle">Story <span class="num"></span></span>
        <select class="s-layout" title="Story template">${STORY_TEMPLATES.map((t) => `<option value="${t.id}">${e(t.name)}</option>`).join('')}</select>
        <button type="button" class="btn small s-up" title="Move up">↑</button>
        <button type="button" class="btn small s-down" title="Move down">↓</button>
        <button type="button" class="btn small danger s-del">Remove</button>
      </div>
      <div class="row">
        <label data-field="kicker"><span class="f-label">Label</span><input class="s-kicker" maxlength="40"></label>
        <label class="grow" data-field="heading"><span class="f-label">Heading</span><input class="s-heading" maxlength="200"></label>
      </div>
      <label data-field="subheading"><span class="f-label">Role &amp; department</span><input class="s-subheading" maxlength="120"></label>
      <div class="row" data-field="event">
        <label>Date<input type="date" class="s-event-date"></label>
        <label>Time<input class="s-event-time" maxlength="60" placeholder="e.g. 10:00 – 12:00"></label>
        <label class="grow">Location<input class="s-event-location" maxlength="120" placeholder="e.g. Head office, Jeddah"></label>
      </div>
      <div class="image-field" data-field="image">
        <label><span class="f-label">Image</span><input class="s-image" placeholder="Upload or paste an image URL"></label>
        <input type="file" accept="image/*" class="uploader"> <img class="thumb" alt="">
        <label>Image description (alt text)<input class="s-image-alt" maxlength="200"></label>
      </div>
      <div data-field="body"><label class="f-label">Text</label><div class="rte s-body"></div></div>
      <div class="row" data-field="cta"><label>Button label <span class="muted">(optional)</span><input class="s-cta-label" maxlength="40" placeholder="Read more"></label>
      <label class="grow">Button link<input class="s-cta-url" placeholder="https://intranet.example.com/..."></label></div>
    </div>
  </template>
  <script id="issue-data" type="application/json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
  <script src="${asset('js/editor.js')}"></script>` });
}

function issuePage({ user, csrf, flash, issue, sends, events, approvers, settings, usingSmtp, recipientCount }) {
  const editable = can.edit(user, issue);
  const audience = settings.distribution_mode === 'recipients'
    ? `${recipientCount} active recipient(s) from the recipient list, one email each`
    : `the distribution list <strong>${e(settings.distribution_list)}</strong>`;
  const sendRows = sends.map((s) => `<tr data-send="${s.id}" data-status="${s.status}">
    <td class="nowrap">${e(shortDate(s.created_at))}</td><td>${s.kind === 'test' ? 'Test' : '<strong>Publish</strong>'}</td>
    <td>${e(s.sent_by_name || '')}</td><td class="s-status">${e(s.status)}</td>
    <td class="s-count">${s.sent}/${s.total}${s.failed ? ` <span class="err">(${s.failed} failed)</span>` : ''}</td>
    <td>${s.error ? `<details><summary>Errors</summary><pre>${e(s.error)}</pre></details>` : ''}</td></tr>`).join('');
  const approverNames = approvers.map((a) => a.name).join(', ') || 'management';
  const lastChanges = events.find((ev) => ev.action === 'changes_requested');
  const wf = (action, label, cls = '', extra = '') => `<button class="btn ${cls}" name="action" value="${action}" ${extra}>${label}</button>`;
  const wfForm = (inner) => `<form method="post" action="/issues/${issue.id}/workflow">${hidden(csrf)}${inner}</form>`;

  // The workflow card: what happens next, for this person, at this stage.
  let workflow = '';
  if (issue.status === 'draft' || issue.status === 'changes_requested') {
    workflow = `<div class="card wf ${issue.status === 'changes_requested' ? 'wf-warn' : ''}">
      ${issue.status === 'changes_requested' && lastChanges ? `<h2>Changes requested</h2>
        <blockquote class="comment"><span class="muted small">${e(lastChanges.user_name || '')} · ${e(shortDate(lastChanges.created_at))}</span><br>${e(lastChanges.comment).replace(/\n/g, '<br>')}</blockquote>` : '<h2>Send for approval</h2>'}
      ${can.submit(user, issue) ? wfForm(`
        <p class="small">When the content is ready, send it to <strong>${e(approverNames)}</strong> to preview and approve. They get an email with the full preview.</p>
        <label>Note for the approver <span class="muted">(optional)</span><textarea name="comment" rows="2" maxlength="2000"></textarea></label>
        ${wf('submit', issue.status === 'changes_requested' ? 'Send for approval again' : 'Send for approval', 'primary')}`)
        : '<p class="muted small">An editor is preparing this content. It will be sent to management for approval.</p>'}
    </div>`;
  } else if (issue.status === 'in_review') {
    workflow = can.approve(user, issue) ? `<div class="card wf wf-action">
      <h2>Your approval</h2>
      <p class="small">Sent by <strong>${e(issue.submitted_by_name || 'an editor')}</strong> on ${e(shortDate(issue.submitted_at))}. Review the email preview, then decide.</p>
      ${wfForm(`<label>Comment <span class="muted">(required when requesting changes)</span><textarea name="comment" rows="3" maxlength="2000"></textarea></label>
        <div class="actions">${wf('approve', '✓ Approve', 'primary approve')} ${wf('request_changes', 'Request changes', 'danger')}</div>`)}
      ${can.withdraw(user, issue) ? wfForm(`<p class="muted small">As an editor you can also withdraw the request.</p>${wf('withdraw', 'Withdraw', 'small')}`) : ''}
    </div>` : `<div class="card wf">
      <h2>Awaiting approval</h2>
      <p class="small">Sent to <strong>${e(approverNames)}</strong> by ${e(issue.submitted_by_name || '')} on ${e(shortDate(issue.submitted_at))}. You'll get an email when they decide.</p>
      ${can.withdraw(user, issue) ? wfForm(`<p class="muted small">Need to change something? Withdraw the request, edit, then send it again.</p>${wf('withdraw', 'Withdraw to make changes')}`) : ''}
    </div>`;
  } else if (issue.status === 'approved') {
    workflow = can.publish(user, issue) ? `<div class="card wf wf-ok">
      <h2>Approved: publish &amp; send to all employees</h2>
      <p class="small">Approved by <strong>${e(issue.approved_by_name || '')}</strong> on ${e(shortDate(issue.approved_at))}.</p>
      <p class="small">Publishing locks the content, adds it to the archive and emails it to ${audience}.</p>
      ${!usingSmtp ? '<p class="warn small">SMTP is not configured: emails will be written to the <code>outbox/</code> folder instead of being sent.</p>' : ''}
      <form method="post" action="/issues/${issue.id}/publish" onsubmit="return window.confirm('Publish and email this to all employees now?')">${hidden(csrf)}
        <label class="check"><input type="checkbox" name="confirm" value="yes" required> I have checked the approved version and want to send it to all employees.</label>
        <button class="btn primary">Publish now</button>
      </form></div>` : `<div class="card wf wf-ok"><h2>Approved</h2>
      <p class="small">Approved by <strong>${e(issue.approved_by_name || '')}</strong> on ${e(shortDate(issue.approved_at))}. The editor will publish it to all employees.</p></div>`;
  } else {
    workflow = `<div class="card ok"><h2>Published</h2><p class="small">Published ${e(shortDate(issue.published_at))} by ${e(issue.published_by_name || '')}${issue.approved_by_name ? `, approved by ${e(issue.approved_by_name)}` : ''}.
       Web version: <a href="/newsletter/${e(issue.slug)}" target="_blank">/newsletter/${e(issue.slug)}</a></p>
       ${can.resend(user, issue) ? `<form method="post" action="/issues/${issue.id}/resend" onsubmit="return window.confirm('Send this issue to all employees again?')">${hidden(csrf)}
         <button class="btn small">Re-send to all employees</button></form>` : ''}</div>`;
  }

  const history = events.map((ev) => `<li class="ev ev-${e(ev.action)}"><div><strong>${e(EVENT_LABEL[ev.action] || ev.action)}</strong>
      <span class="muted">· ${e(ev.user_name || '')} · ${e(shortDate(ev.created_at))}</span></div>
      ${ev.comment ? `<div class="ev-comment">${e(ev.comment).replace(/\n/g, '<br>')}</div>` : ''}</li>`).join('');

  return layout({ title: `Q${issue.quarter} ${issue.year}`, user, csrf, flash, wide: true, body: `
  <div class="page-head">
    <h1>Q${issue.quarter} ${issue.year}: ${e(issue.title)} ${statusPill(issue.status)}</h1>
    <div class="actions">${editable ? `<a class="btn primary" href="/issues/${issue.id}/edit">Edit content</a>` : ''}
      ${can.remove(user, issue) ? `<form method="post" action="/issues/${issue.id}/delete" onsubmit="return window.confirm('Delete this draft?')">${hidden(csrf)}<button class="btn danger">Delete</button></form>` : ''}</div>
  </div>
  ${stepper(issue.status)}
  <div class="editor-grid">
    <div class="card preview-card">
      <div class="page-head"><h2>Email preview</h2><a class="btn small" target="_blank" href="/issues/${issue.id}/preview">Open full size ↗</a></div>
      <iframe class="preview" src="/issues/${issue.id}/preview" title="Email preview"></iframe>
    </div>
    <aside>
      ${workflow}
      <div class="card">
        <h2>Send a test email</h2>
        <form method="post" action="/issues/${issue.id}/test">${hidden(csrf)}
          <label>To (comma-separated)<input name="to" value="${e(user.email)}" required></label>
          <button class="btn">Send test</button>
        </form>
      </div>
      <div class="card">
        <h2>Approval history</h2>
        ${history ? `<ul class="history">${history}</ul>` : '<p class="muted small">No activity yet.</p>'}
      </div>
      <div class="card">
        <h2>Send history</h2>
        <table class="table small" id="sends"><thead><tr><th>When</th><th>Type</th><th>By</th><th>Status</th><th>Sent</th><th></th></tr></thead>
        <tbody>${sendRows || '<tr><td colspan="6" class="muted">Nothing sent yet.</td></tr>'}</tbody></table>
      </div>
    </aside>
  </div>
  <script>window.ISSUE_ID=${issue.id};</script>` });
}

function usersPage({ user, csrf, flash, users }) {
  const roleSel = (name, cur) => `<select name="${name}">${Object.entries(ROLE_LABEL).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
  return layout({ title: 'Users', user, csrf, flash, body: `
  <h1>CMS users</h1>
  <div class="card small">
    <p><strong>Editor</strong>: creates and edits content, sends it to management for approval, and publishes it to all employees once approved.</p>
    <p><strong>Management (Approver)</strong>: receives an email when content is sent for approval, previews it, and approves it or requests changes with a comment. Cannot edit or publish.</p>
    <p><strong>Administrator</strong>: everything, including approving, plus users, recipients and settings.</p>
    <p class="muted">Approval requests go to every active Management (Approver) user. If there are none, they go to Administrators.</p>
  </div>
  <div class="card"><h2>Add user</h2>
    <form method="post" action="/admin/users" class="row">${hidden(csrf)}
      <label>Name<input name="name" required></label><label>Email<input type="email" name="email" required></label>
      <label>Role${roleSel('role', 'editor')}</label><label>Temporary password<input name="password" minlength="8" required></label>
      <button class="btn primary">Add</button></form></div>
  <div class="card"><table class="table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Active</th><th>Reset password</th><th></th></tr></thead><tbody>
  ${users.map((u) => `<tr>
    <td>${e(u.name)}</td><td>${e(u.email)}</td><td>${roleSel('role', u.role).replace('<select', `<select form="u${u.id}"`)}</td>
    <td><input form="u${u.id}" type="checkbox" name="active" value="1" ${u.active ? 'checked' : ''}></td>
    <td><input form="u${u.id}" name="password" minlength="8" placeholder="leave blank"></td>
    <td><form id="u${u.id}" method="post" action="/admin/users/${u.id}">${hidden(csrf)}<button class="btn small">Save</button></form></td></tr>`).join('')}
  </tbody></table></div>` });
}

function recipientsPage({ user, csrf, flash, recipients, settings }) {
  return layout({ title: 'Recipients', user, csrf, flash, body: `
  <h1>Recipients</h1>
  <div class="card small">
    <p>Current delivery mode: <strong>${settings.distribution_mode === 'recipients'
      ? 'individual emails to the active recipients below'
      : `one email to the distribution list ${e(settings.distribution_list)}`}</strong> (change in <a href="/admin/settings">Settings</a>).</p>
    <p>A distribution list (e.g. an Exchange / Google group for all staff) is the simplest option: membership stays in sync with HR/IT automatically.
    Use the recipient list when you need to send to a list you maintain here.</p>
  </div>
  <div class="card"><h2>Import</h2>
    <form method="post" action="/admin/recipients/import" enctype="multipart/form-data">${hidden(csrf)}
      <p class="muted">CSV with columns <code>email,name,department</code> (header row optional). Existing emails are updated, not duplicated.</p>
      <div class="row"><label>CSV file<input type="file" name="file" accept=".csv,text/csv"></label>
      <label class="grow">…or paste rows<textarea name="text" rows="4" placeholder="jane.doe@example.com,Jane Doe,Finance"></textarea></label></div>
      <label class="check"><input type="checkbox" name="replace" value="1"> Deactivate everyone not in this import (full refresh from HR export)</label>
      <button class="btn primary">Import</button></form></div>
  <div class="card"><h2>${recipients.filter((r) => r.active).length} active / ${recipients.length} total</h2>
  <table class="table small"><thead><tr><th>Email</th><th>Name</th><th>Department</th><th>Active</th><th></th></tr></thead><tbody>
  ${recipients.map((r) => `<tr><td>${e(r.email)}</td><td>${e(r.name)}</td><td>${e(r.department)}</td><td>${r.active ? 'Yes' : 'No'}</td>
    <td><form method="post" action="/admin/recipients/${r.id}/toggle" class="inline">${hidden(csrf)}<button class="btn small">${r.active ? 'Deactivate' : 'Activate'}</button></form></td></tr>`).join('')}
  </tbody></table></div>` });
}

function settingsPage({ user, csrf, flash, settings, usingSmtp, config }) {
  const f = (k, label, extra = '') => `<label>${label}<input name="${k}" value="${e(settings[k])}" ${extra}></label>`;
  return layout({ title: 'Settings', user, csrf, flash, body: `
  <h1>Settings</h1>
  <form method="post" action="/admin/settings">${hidden(csrf)}
  <div class="card"><h2>Branding</h2>
    ${f('newsletter_name', 'Newsletter name', 'required')}
    ${f('tagline', 'Tagline')}
    <div class="row">${f('brand_color', 'Main colour (buttons, cover, highlights)', 'type="color"')}${f('accent_color', 'Accent colour (gold details)', 'type="color"')}</div>
    <div class="image-field" data-target="logo_url">${f('logo_url', 'Logo on the email cover (sits on the crimson cover, so use a white logo; default: /static/img/ak-logo-white.png)', 'id="logo_url"')}
      <input type="file" accept="image/*" class="uploader"> <img class="thumb" alt=""></div>
    <div class="image-field" data-target="logo_dark_url">${f('logo_dark_url', 'Logo for light covers ("Clean white", "Celebration") and workflow emails; default: /static/img/ak-logo-crimson.png', 'id="logo_dark_url"')}
      <input type="file" accept="image/*" class="uploader"> <img class="thumb" alt=""></div>
  </div>
  <div class="card"><h2>Footer</h2>
    <div class="row">${f('website_label', 'Website button text')}<span class="grow">${f('website_url', 'Website address', 'placeholder="https://…"')}</span></div>
    <p class="muted small">Social icons appear only for the links you fill in.</p>
    <div class="row">${f('facebook_url', 'Facebook', 'placeholder="https://facebook.com/…"')}${f('linkedin_url', 'LinkedIn', 'placeholder="https://linkedin.com/company/…"')}</div>
    <div class="row">${f('instagram_url', 'Instagram', 'placeholder="https://instagram.com/…"')}${f('x_url', 'X (Twitter)', 'placeholder="https://x.com/…"')}</div>
    <div class="row">${f('contact_email', 'Contact email (adds a "Contact" link)', 'type="email"')}${f('company_name', 'Company name (shown as © year name)')}</div>
    ${f('company_address', 'Company address (optional)')}
    <label>Extra footer note (optional)<textarea name="footer_text" rows="2">${e(settings.footer_text)}</textarea></label>
  </div>
  <div class="card"><h2>Delivery</h2>
    ${f('from_name', 'Sender name')}
    ${f('reply_to', 'Reply-to address (optional)', 'type="email"')}
    <label>Send to
      <select name="distribution_mode">
        <option value="list" ${settings.distribution_mode === 'list' ? 'selected' : ''}>A single all-employees distribution list</option>
        <option value="recipients" ${settings.distribution_mode === 'recipients' ? 'selected' : ''}>Each active person in the Recipients list</option>
      </select></label>
    ${f('distribution_list', 'Distribution list address', 'type="email"')}
    <p class="muted small">Server settings (from environment): SMTP ${usingSmtp ? `<strong>${e(config.smtp.host)}:${config.smtp.port}</strong>` : '<strong>not configured – writing to outbox/</strong>'},
    From address <strong>${e(config.mailFrom)}</strong>, public URL <strong>${e(config.publicUrl)}</strong>, embed images ${config.embedImages ? 'on' : 'off'}.</p>
  </div>
  <button class="btn primary">Save settings</button></form>` });
}

function accountPage({ user, csrf, flash }) {
  return layout({ title: 'Account', user, csrf, flash, body: `
  <div class="card narrow"><h1>Change password</h1>
  <form method="post" action="/account/password">${hidden(csrf)}
    <label>Current password<input type="password" name="current" required></label>
    <label>New password<input type="password" name="password" minlength="8" required></label>
    <button class="btn primary">Update</button></form></div>` });
}

function archivePage({ issues, settings }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(settings.newsletter_name)} – archive</title><link rel="stylesheet" href="${asset('css/app.css')}"></head>
<body><main><img src="${LOGO}" alt="Al Abdul Karim" style="height:64px;margin:8px 0 12px"><h1>${e(settings.newsletter_name)} newsletter archive</h1><p class="muted">${e(settings.tagline)}</p>
<div class="archive">${issues.map((i) => `<a class="card archive-item" href="/newsletter/${e(i.slug)}">
  ${i.hero_image ? `<img src="${e(i.hero_image)}" alt="">` : `<div class="ph" style="background:${e(settings.brand_color)}"></div>`}
  <div><div class="muted">Q${i.quarter} ${i.year}</div><strong>${e(i.title)}</strong></div></a>`).join('') || '<p class="muted">No issues published yet.</p>'}
</div></main></body></html>`;
}

module.exports = { layout, loginPage, dashboard, editorPage, issuePage, usersPage, recipientsPage, settingsPage, accountPage, archivePage, can, lockReason };
