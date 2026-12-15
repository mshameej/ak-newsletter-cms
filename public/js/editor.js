// Issue editor: cover fields, ordered list of stories, a small rich-text toolbar.
(function () {
  const data = JSON.parse(document.getElementById('issue-data').textContent);
  const $ = (sel, el = document) => el.querySelector(sel);
  let dirty = false;

  function makeRte(el, html) {
    const bar = document.createElement('div');
    bar.className = 'rte-bar';
    bar.innerHTML = [
      ['bold', '<b>B</b>'], ['italic', '<i>I</i>'], ['insertUnorderedList', '• List'], ['insertOrderedList', '1. List'],
      ['h3', 'Subheading'], ['blockquote', '“Quote”'], ['link', 'Link'], ['removeFormat', 'Clear'],
    ].map(([c, l]) => `<button type="button" data-cmd="${c}">${l}</button>`).join('');
    const area = document.createElement('div');
    area.className = 'rte-area';
    area.contentEditable = 'true';
    area.innerHTML = html || '<p><br></p>';
    el.append(bar, area);
    bar.addEventListener('mousedown', (ev) => ev.preventDefault()); // keep selection
    bar.addEventListener('click', (ev) => {
      const cmd = ev.target.closest('button')?.dataset.cmd;
      if (!cmd) return;
      area.focus();
      if (cmd === 'link') {
        const url = prompt('Link address (https://…)');
        if (url) document.execCommand('createLink', false, url);
      } else if (cmd === 'h3' || cmd === 'blockquote') {
        document.execCommand('formatBlock', false, cmd);
      } else document.execCommand(cmd);
      dirty = true;
    });
    // Paste as plain text so Word/Outlook formatting doesn't leak in.
    area.addEventListener('paste', (ev) => {
      ev.preventDefault();
      const text = (ev.clipboardData || window.clipboardData).getData('text/plain');
      const html = text.split(/\n{2,}/).map((p) => `<p>${p.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/\n/g, '<br>')}</p>`).join('');
      document.execCommand('insertHTML', false, html);
    });
    area.addEventListener('input', () => { dirty = true; });
    document.execCommand('defaultParagraphSeparator', false, 'p');
    return { get: () => area.innerHTML };
  }

  // Cover
  $('#f-title').value = data.title || '';
  $('#f-subtitle').value = data.subtitle || '';
  $('#f-hero').value = data.hero_image || '';
  window.CMS.bindImageField($('.image-field[data-target="f-hero"]'));
  const intro = makeRte($('#f-intro'), data.intro_html);

  // Cover template: picking one highlights it and shows the fields that template uses.
  const cover = data.cover || {};
  $('#f-leader-name').value = cover.leader_name || '';
  $('#f-leader-role').value = cover.leader_role || '';
  $('#f-leader-photo').value = cover.leader_photo || '';
  $('#f-leader-label').value = cover.leader_label || '';
  $('#f-leader-message').value = cover.leader_message || '';
  window.CMS.bindImageField($('.image-field[data-target="f-leader-photo"]'));
  const coverRadios = [...document.querySelectorAll('input[name="cover_tpl"]')];
  function applyCover() {
    const v = (coverRadios.find((r) => r.checked) || {}).value || 'classic';
    coverRadios.forEach((r) => r.closest('.tpl').classList.toggle('selected', r.checked));
    $('#leader-fields').hidden = v !== 'leader';
    $('#hero-hint').textContent = v === 'split' ? '(required for this template; a portrait or square photo works best)'
      : v === 'leader' ? '(optional)' : '(recommended 1200×500)';
    return v;
  }
  (coverRadios.find((r) => r.value === data.cover_template) || coverRadios[0]).checked = true;
  coverRadios.forEach((r) => r.addEventListener('change', () => { applyCover(); dirty = true; }));
  applyCover();

  // PDF document
  const pdf = { url: data.pdf_url || '', name: data.pdf_name || '', size: data.pdf_size || 0, pages: data.pdf_pages || [] };
  const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
  function showPdf() {
    const box = $('#pdf-current');
    box.innerHTML = '';
    const thumbs = $('#pdf-pages'); thumbs.innerHTML = '';
    if (!pdf.url) { box.innerHTML = '<span class="muted">No PDF uploaded.</span>'; return; }
    pdf.pages.forEach((pg, i) => {
      const fig = document.createElement('figure');
      const im = document.createElement('img'); im.src = pg.url; im.alt = `Page ${i + 1}`;
      const cap = document.createElement('figcaption'); cap.textContent = `Page ${i + 1}`;
      fig.append(im, cap); thumbs.append(fig);
    });
    const a = document.createElement('a'); a.href = pdf.url; a.target = '_blank'; a.textContent = pdf.name;
    const meta = document.createElement('span'); meta.className = 'muted'; meta.textContent = ` (${fmtSize(pdf.size)}, ${pdf.pages.length} page${pdf.pages.length === 1 ? '' : 's'} shown in the email) `;
    const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'btn small danger'; rm.textContent = 'Remove';
    rm.onclick = () => { pdf.url = ''; pdf.name = ''; pdf.size = 0; pdf.pages = []; dirty = true; showPdf(); };
    box.append('📄 ', a, meta, rm);
  }
  showPdf();
  $('#pdf-file').addEventListener('change', async (ev) => {
    const f = ev.target.files[0]; if (!f) return;
    const fd = new FormData(); fd.append('file', f);
    ev.target.disabled = true;
    $('#pdf-current').innerHTML = '<span class="muted">Converting the PDF pages…</span>';
    try {
      const r = await fetch('/api/upload-pdf', { method: 'POST', body: fd, headers: { 'X-CSRF-Token': document.querySelector('meta[name="csrf-token"]').content } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Upload failed');
      Object.assign(pdf, j); dirty = true; showPdf();
    } catch (e) { alert(e.message); showPdf(); } finally { ev.target.disabled = false; ev.target.value = ''; }
  });

  // Stories
  const list = $('#sections');
  const tpl = $('#section-tpl');
  const editors = new WeakMap();
  const storyTpls = Object.fromEntries((data.story_templates || []).map((t) => [t.id, t]));

  // Show only the inputs the story's template uses, with that template's labels.
  function applyLayout(node) {
    const t = storyTpls[$('.s-layout', node).value] || storyTpls.standard;
    $('.s-tpl-thumb', node).src = t.thumb;
    node.querySelectorAll('[data-field]').forEach((el) => {
      const label = t.fields[el.dataset.field];
      el.hidden = !label;
      const span = $('.f-label', el);
      if (span && typeof label === 'string') span.textContent = label;
    });
  }

  function addSection(s = {}) {
    const node = tpl.content.firstElementChild.cloneNode(true);
    $('.s-layout', node).value = storyTpls[s.layout] ? s.layout : 'standard';
    $('.s-kicker', node).value = s.kicker || '';
    $('.s-heading', node).value = s.heading || '';
    $('.s-subheading', node).value = s.subheading || '';
    $('.s-event-date', node).value = s.event_date || '';
    $('.s-event-time', node).value = s.event_time || '';
    $('.s-event-location', node).value = s.event_location || '';
    $('.s-layout', node).addEventListener('change', () => applyLayout(node));
    applyLayout(node);
    $('.s-image', node).value = s.image || '';
    $('.s-image-alt', node).value = s.image_alt || '';
    $('.s-cta-label', node).value = s.cta_label || '';
    $('.s-cta-url', node).value = s.cta_url || '';
    editors.set(node, makeRte($('.s-body', node), s.body_html));
    window.CMS.bindImageField($('.image-field', node));
    $('.s-del', node).onclick = () => { if (confirm('Remove this story?')) { node.remove(); renumber(); dirty = true; } };
    $('.s-up', node).onclick = () => { node.previousElementSibling && list.insertBefore(node, node.previousElementSibling); renumber(); dirty = true; };
    $('.s-down', node).onclick = () => { node.nextElementSibling && list.insertBefore(node.nextElementSibling, node); renumber(); dirty = true; };
    list.appendChild(node);
    renumber();
  }
  function renumber() { [...list.children].forEach((n, i) => { $('.num', n).textContent = i + 1; }); }

  (data.sections || []).forEach(addSection);
  // "+ Add story" opens the template picker; choosing a template adds the story.
  const picker = $('#story-picker');
  $('#add-section').onclick = () => { picker.hidden = !picker.hidden; };
  picker.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-layout]'); if (!b) return;
    const k = { spotlight: 'Employee spotlight', event: 'Save the date', highlight: 'Reminder' }[b.dataset.layout] || '';
    addSection({ layout: b.dataset.layout, kicker: k }); dirty = true; picker.hidden = true;
    list.lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('.s-heading', list.lastElementChild).focus({ preventScroll: true });
  });

  document.addEventListener('input', () => { dirty = true; });
  window.addEventListener('beforeunload', (ev) => { if (dirty) { ev.preventDefault(); ev.returnValue = ''; } });

  $('#issue-form').addEventListener('submit', () => {
    $('#payload').value = JSON.stringify({
      title: $('#f-title').value,
      subtitle: $('#f-subtitle').value,
      hero_image: $('#f-hero').value,
      intro_html: intro.get(),
      cover_template: applyCover(),
      cover: {
        leader_name: $('#f-leader-name').value, leader_role: $('#f-leader-role').value, leader_photo: $('#f-leader-photo').value,
        leader_label: $('#f-leader-label').value, leader_message: $('#f-leader-message').value,
      },
      pdf_url: pdf.url, pdf_name: pdf.name, pdf_size: pdf.size, pdf_pages: pdf.pages,
      sections: [...list.children].map((n) => ({
        layout: $('.s-layout', n).value,
        kicker: $('.s-kicker', n).value,
        heading: $('.s-heading', n).value,
        subheading: $('.s-subheading', n).value,
        event_date: $('.s-event-date', n).value,
        event_time: $('.s-event-time', n).value,
        event_location: $('.s-event-location', n).value,
        image: $('.s-image', n).value,
        image_alt: $('.s-image-alt', n).value,
        body_html: editors.get(n).get(),
        cta_label: $('.s-cta-label', n).value,
        cta_url: $('.s-cta-url', n).value,
      })),
    });
    dirty = false;
  });
})();
