'use strict';
// Turns an uploaded PDF into page images (JPEG) that are shown inside the newsletter email,
// so the announcement is read in the email body instead of as a PDF attachment.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_PAGES = 30;
const TARGET_WIDTH = 1200; // ~2x the 600px email width, sharp on phones and retina screens

async function convertPdf(pdfPath, outDir) {
  const { pdf } = await import('pdf-to-img');
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const doc = await pdf(pdfPath, { scale: 2 });
  if (doc.length > MAX_PAGES) throw new Error(`The PDF has ${doc.length} pages; the limit is ${MAX_PAGES}.`);
  const texts = await extractText(pdfPath).catch(() => []);
  const stem = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const pages = [];
  let n = 0;
  for await (const png of doc) {
    n++;
    const img = await loadImage(png);
    const scale = Math.min(1, TARGET_WIDTH / img.width);
    const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
    const c = createCanvas(w, h); const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    // Trim blank space at the bottom of the page (keeps a small margin).
    const bottom = lastInkRow(ctx, w, h);
    const keep = Math.min(h, bottom + Math.round(w * 0.05));
    const out = createCanvas(w, keep); out.getContext('2d').drawImage(c, 0, 0);
    const file = `${stem}-p${n}.jpg`;
    fs.writeFileSync(path.join(outDir, file), await out.encode('jpeg', 84));
    pages.push({ url: `/uploads/${file}`, width: w, height: keep, text: (texts[n - 1] || '').slice(0, 4000) });
  }
  if (!pages.length) throw new Error('The PDF has no pages.');
  return pages;
}

function lastInkRow(ctx, w, h) {
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let y = h - 1; y >= 0; y--) {
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) return y;
    }
  }
  return h - 1;
}

async function extractText(pdfPath) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(pdfPath)), isEvalSupported: false }).promise;
  const out = [];
  for (let i = 1; i <= Math.min(doc.numPages, MAX_PAGES); i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(tc.items.map((t) => t.str + (t.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' ').trim());
  }
  return out;
}

function removePages(pages, uploadDir) {
  for (const p of pages || []) fs.unlink(path.join(uploadDir, path.basename(p.url)), () => {});
}

module.exports = { convertPdf, removePages, MAX_PAGES };
