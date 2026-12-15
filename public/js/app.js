// Shared behaviour: image uploads and live send-progress on the issue page.
(function () {

  async function uploadImage(file) {
    const fd = new FormData();
    fd.append('file', file);
    const csrf = document.querySelector('meta[name="csrf-token"]')?.content;
    const r = await fetch('/api/upload', { method: 'POST', body: fd, headers: { 'X-CSRF-Token': csrf } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Upload failed');
    return j.url;
  }
  window.CMS = { uploadImage };

  // Wire any .image-field: file chooser uploads, URL input updates the thumbnail.
  window.CMS.bindImageField = function (field) {
    const input = field.querySelector('input:not([type=file]):not([class*=alt])');
    const fileInput = field.querySelector('.uploader');
    const thumb = field.querySelector('.thumb');
    const sync = () => { thumb.src = input.value || ''; thumb.style.display = input.value ? 'block' : 'none'; };
    input.addEventListener('input', sync); sync();
    fileInput.addEventListener('change', async () => {
      if (!fileInput.files[0]) return;
      fileInput.disabled = true;
      try { input.value = await uploadImage(fileInput.files[0]); sync(); input.dispatchEvent(new Event('input', { bubbles: true })); }
      catch (e) { alert(e.message); }
      finally { fileInput.disabled = false; fileInput.value = ''; }
    });
  };
  document.addEventListener('DOMContentLoaded', () => {
  document.querySelectorAll('form:not(#issue-form) .image-field').forEach(window.CMS.bindImageField);

  // Poll send progress while any send is in flight.
  if (window.ISSUE_ID && document.querySelector('#sends tr[data-status="sending"], #sends tr[data-status="queued"]')) {
    const timer = setInterval(async () => {
      const rows = await fetch(`/issues/${window.ISSUE_ID}/sends.json`).then((r) => r.json()).catch(() => null);
      if (!rows) return;
      let busy = false;
      for (const s of rows) {
        const tr = document.querySelector(`#sends tr[data-send="${s.id}"]`);
        if (!tr) continue;
        tr.querySelector('.s-status').textContent = s.status;
        tr.querySelector('.s-count').textContent = `${s.sent}/${s.total}${s.failed ? ` (${s.failed} failed)` : ''}`;
        if (s.status === 'sending' || s.status === 'queued') busy = true;
      }
      if (!busy) { clearInterval(timer); location.reload(); }
    }, 2000);
  }
  });
})();
