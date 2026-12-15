const { Sparky, isPublic } = require("../lib");
const config = require("../config.js");
const PDFDocument = require("pdfkit");

// PDF Studio: all queues are isolated by chat and sender.
// pdf-lib is loaded only for merge/split/edit commands.
const sessions = new Map();
const TTL = 30 * 60 * 1000;
const MAX_BYTES = 40 * 1024 * 1024;
const MAX_ITEMS = 30;
const MAX_PAGES = 200;
const MAX_TEXT = 30000;
const category = "pdf converters";

const PDF_THEMES = {
  1: { name: "OBSIDIAN LUXURY", bg: "#0B0B0D", text: "#F5F1E8", secondary: "#A9A39A", accent: "#C9A86A", border: "#4A4030" },
  2: { name: "ROYAL GOLD", bg: "#11100D", text: "#F4E8C1", secondary: "#B8A985", accent: "#D4AF37", border: "#725C20" },
  3: { name: "MIDNIGHT GLASS", bg: "#080D16", text: "#EAF2FF", secondary: "#91A4BD", accent: "#6EA8FF", border: "#263A5A" },
  4: { name: "AURORA", bg: "#10091A", text: "#F4EFFF", secondary: "#B7A8D1", accent: "#A56CFF", border: "#4D3270" },
  5: { name: "MINIMAL ELITE", bg: "#F7F5F0", text: "#171717", secondary: "#666666", accent: "#111111", border: "#D8D4CC" },
  6: { name: "CRIMSON NOIR", bg: "#0D0809", text: "#F5EAEA", secondary: "#B9A1A1", accent: "#B51F32", border: "#562029" },
  7: { name: "CYBER LUXE", bg: "#05080A", text: "#E8FBFF", secondary: "#83A9B2", accent: "#00D9FF", border: "#174D59" },
  8: { name: "IVORY EDITORIAL", bg: "#F4F0E8", text: "#171717", secondary: "#716D65", accent: "#292929", border: "#C9C1B4" },
};

const themeMenu = () => `╭━━━〔 ✦ 𝙋𝘿𝙁 𝙎𝙏𝙐𝘿𝙄𝙊 ✦ 〕━━━╮\n┃ Choose your visual theme\n┃\n${Object.entries(PDF_THEMES).map(([id, t]) => `┃ ${id}. ${t.name}`).join("\n")}\n┃\n┃ Reply to this message with 1–8\n┃ or cancel to abort.\n╰━━━━━━━━━━━━━━━━━━━━━━━━`;

function sessionKey(m) {
  const actor = m.sender || m.key?.participant || (m.key?.fromMe || m.fromMe ? "self" : m.jid);
  return `${m.jid}:${String(actor)}`;
}
function prune() {
  for (const [key, s] of sessions) {
    if (!s.busy && Date.now() - s.touched > TTL) sessions.delete(key);
  }
}
const timer = setInterval(prune, 60 * 1000);
timer.unref?.();
function stateFor(m) {
  prune();
  const key = sessionKey(m);
  if (!sessions.has(key)) sessions.set(key, { items: [], files: [], edit: null, theme: null, busy: false, touched: Date.now() });
  const s = sessions.get(key);
  s.touched = Date.now();
  return s;
}
const textArg = (args) => String(args || "").trim();
const prefix = (m) => m.prefix || ".";
const react = async (m, emoji) => { try { await m.react(emoji); } catch {} };
const editor = () => {
  try { return require("pdf-lib"); }
  catch (e) { if (e.code === "MODULE_NOT_FOUND") throw new Error("PDF editing requires npm install pdf-lib"); throw e; }
};
function fileName(args, fallback) {
  const name = textArg(args).replace(/^"|"$/g, "").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 120) || fallback;
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`;
}
async function sendPdf(client, m, bytes, name) {
  await client.sendMessage(m.jid, { document: Buffer.from(bytes), mimetype: "application/pdf", fileName: name }, { quoted: m });
}
async function download(m) {
  const b = await m.quoted.download();
  if (!Buffer.isBuffer(b) || !b.length) throw new Error("Empty media.");
  if (b.length > MAX_BYTES) throw new Error("File exceeds 40 MB.");
  return b;
}
function requirePdf(m) {
  const doc = m.quoted?.message?.documentMessage;
  if (!doc || !(/pdf/i.test(doc.mimetype || "") || /\.pdf$/i.test(doc.fileName || ""))) throw new Error("Reply to a PDF document.");
}
function requireImage(m) {
  if (!m.quoted?.message?.imageMessage) throw new Error("Reply to an image.");
}
function enqueue(queue, value, bytes) {
  const size = (v) => Buffer.isBuffer(v) ? v.length : Buffer.byteLength(v.content || "");
  if (queue.length >= MAX_ITEMS || queue.reduce((n, v) => n + size(v), 0) + bytes > MAX_BYTES) throw new Error("Queue limit: 30 items or 40 MB. Clear or export it first.");
  queue.push(value);
}
function checkPages(doc) {
  if (doc.getPageCount() > MAX_PAGES) throw new Error(`Maximum ${MAX_PAGES} PDF pages per session.`);
}
function getEdit(s) {
  if (!s.edit) throw new Error("Reply to a PDF with pdfstart first.");
  return s.edit;
}
function range(args) {
  const match = textArg(args).match(/^(\d+)\s*[;,]\s*(\d+)$/);
  if (!match) throw new Error("Use a page range, e.g. 1;5.");
  const a = Number(match[1]), b = Number(match[2]);
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 1 || b < a) throw new Error("Invalid page range.");
  return [a, b];
}
async function guarded(m, s, fn) {
  if (s.busy) return m.reply("A PDF operation is already running in your session.");
  s.busy = true;
  try { return await fn(); }
  catch (err) {
    console.error("[PDF Studio]", err?.message || err);
    await react(m, "❌");
    return m.reply(`PDF Studio: ${err?.message || "Operation failed."}`);
  } finally { s.busy = false; s.touched = Date.now(); }
}
function command(name, desc, fn, alias) {
  Sparky({ name, fromMe: isPublic, category, desc, ...(alias ? { alias } : {}) }, async (ctx) => {
    const s = stateFor(ctx.m);
    return guarded(ctx.m, s, () => fn(ctx, s));
  });
}

// CREATE PDF: render in memory, no shared temp files.
function renderPdf(items, theme) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ autoFirstPage: false, size: "A4", margins: { top: 88, bottom: 66, left: 48, right: 48 }, info: { Title: "X-BOT-MD PDF Studio" } });
    const chunks = [];
    let number = 0;
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.on("pageAdded", () => {
      number++;
      if (number > MAX_PAGES) throw new Error(`Maximum ${MAX_PAGES} output pages.`);
      const { width: w, height: h } = doc.page;
      if (theme) {
        doc.save();
        doc.rect(0, 0, w, h).fill(theme.bg);
        doc.lineWidth(0.7).rect(22, 22, w - 44, h - 44).stroke(theme.border);
        doc.rect(48, 49, 26, 3).fill(theme.accent);
        doc.font("Helvetica-Bold").fontSize(10).fillColor(theme.accent).text("X-BOT-MD / PDF STUDIO", 82, 45, { lineBreak: false });
        doc.moveTo(48, 67).lineTo(w - 48, 67).stroke(theme.border);
        doc.moveTo(48, h - 53).lineTo(w - 48, h - 53).stroke(theme.border);
        doc.font("Helvetica").fontSize(8).fillColor(theme.secondary).text(theme.name, 48, h - 44, { lineBreak: false });
        doc.text(String(number).padStart(2, "0"), w - 66, h - 44, { lineBreak: false });
        doc.restore();
      }
      doc.font("Helvetica").fontSize(14).fillColor(theme?.text || "#171717");
      doc.x = 48; doc.y = 88;
    });
    try {
      for (const item of items) {
        doc.addPage();
        const { width, height } = doc.page;
        if (item.type === "image") {
          doc.image(item.content, 48, 88, { fit: [width - 96, height - 154], align: "center", valign: "center" });
        } else {
          doc.text(item.content, { width: width - 96, lineGap: 5 });
        }
      }
      doc.end();
    } catch (err) { doc.destroy(); reject(err); }
  });
}
async function exportCreation({ m, client }, s, theme, name = "xbotmd.pdf") {
  await react(m, "⏳");
  const bytes = await renderPdf(s.items, theme);
  await sendPdf(client, m, bytes, name);
  s.items = []; s.theme = null;
  await react(m, "✅");
}
command("addimg", "Add image to PDF list", async ({ m }, s) => {
  requireImage(m);
  const b = await download(m);
  enqueue(s.items, { type: "image", content: b }, b.length);
  await react(m, "✅");
  return m.reply(`➤ Image added (${s.items.length})`);
});
command("addtext", "Add text to PDF", async ({ m, args }, s) => {
  const text = textArg(m.quoted?.text || args);
  if (!text) throw new Error("Provide or reply to text.");
  if (text.length > MAX_TEXT) throw new Error("Text exceeds 30,000 characters.");
  enqueue(s.items, { type: "text", content: text }, Buffer.byteLength(text));
  return m.reply(`➤ Text added (${s.items.length})`);
});
command("pdf", "Create a styled PDF from stored content", async ({ m, client, args }, s) => {
  if (!s.items.length) return m.reply(`No content stored. Use ${prefix(m)}addimg or ${prefix(m)}addtext first.`);
  const option = textArg(args).toLowerCase();
  if (option === "plain" || option === "0") return exportCreation({ m, client }, s, null);
  if (Object.hasOwn(PDF_THEMES, option)) return exportCreation({ m, client }, s, PDF_THEMES[option]);
  if (option) return m.reply(`Use ${prefix(m)}pdf, ${prefix(m)}pdf 1–8 or ${prefix(m)}pdf plain.`);
  const sent = await client.sendMessage(m.jid, { text: themeMenu() }, { quoted: m });
  if (!sent?.key?.id) throw new Error("Could not start selection. Use pdf 1–8 directly.");
  s.theme = { id: sent.key.id, expires: Date.now() + 5 * 60 * 1000 };
  await react(m, "🎨");
});
Sparky({ on: "text", dontAddCommandList: true }, async ({ m, client }) => {
  if (!m || !client || typeof m.body !== "string") return;
  if (String(config.WORK_TYPE || "public").toLowerCase() === "private" && !m.sudo && !m.fromMe && !m.key?.fromMe) return;
  const s = sessions.get(sessionKey(m));
  if (!s?.theme || s.theme.expires < Date.now()) return;
  const quotedId = m.quoted?.stanzaId || m.quoted?.key?.id || m.quoted?.id;
  if (quotedId !== s.theme.id) return;
  const choice = m.body.trim().toLowerCase();
  if (choice === "cancel") return guarded(m, s, async () => { s.theme = null; return m.reply("Theme selection cancelled. Content kept."); });
  if (!Object.hasOwn(PDF_THEMES, choice)) return;
  return guarded(m, s, () => exportCreation({ m, client }, s, PDF_THEMES[choice]));
});
command("clearpdf", "Clear all queued PDF creation content", async ({ m }, s) => {
  s.items = []; s.theme = null; return m.reply("➤ Cleared all PDF content.");
}, ["pdfclear", "cleartext"]);
command("clearimg", "Clear only queued PDF images", async ({ m }, s) => {
  s.items = s.items.filter((item) => item.type !== "image"); s.theme = null;
  return m.reply("➤ Cleared stored images. Text retained.");
});

// MERGE AND SPLIT
command("add", "Add PDF to merge list", async ({ m }, s) => {
  requirePdf(m);
  const b = await download(m);
  enqueue(s.files, b, b.length);
  await react(m, "✅");
  return m.reply(`➤ PDF added (${s.files.length})`);
});
command("merge", "Merge queued PDFs", async ({ m, client, args }, s) => {
  if (s.files.length < 2) throw new Error("Need at least 2 PDFs.");
  await react(m, "⏳");
  const { PDFDocument: PDF } = editor();
  const out = await PDF.create();
  for (const b of s.files) {
    const src = await PDF.load(b);
    if (out.getPageCount() + src.getPageCount() > MAX_PAGES) throw new Error(`Maximum ${MAX_PAGES} merged pages.`);
    const pages = await out.copyPages(src, src.getPageIndices());
    pages.forEach(p => out.addPage(p));
  }
  await sendPdf(client, m, await out.save(), fileName(args, "xbotmdmerged.pdf"));
  s.files = []; await react(m, "✅");
});
command("split", "Split PDF by page range", async ({ m, client, args }) => {
  requirePdf(m);
  const [start, end] = range(args);
  const { PDFDocument: PDF } = editor();
  const src = await PDF.load(await download(m));
  if (end > src.getPageCount() || end - start + 1 > MAX_PAGES) throw new Error("Range exceeds available pages or page limit.");
  const out = await PDF.create();
  const pages = await out.copyPages(src, Array.from({ length: end - start + 1 }, (_, i) => start - 1 + i));
  pages.forEach(p => out.addPage(p));
  await sendPdf(client, m, await out.save(), "xbotmdsplitted.pdf");
  await react(m, "✅");
});
command("clear", "Clear PDF merge queue", async ({ m }, s) => {
  s.files = []; return m.reply("➤ Cleared stored PDFs.");
}, ["clearmerge"]);

// PDF EDITOR
command("pdfstart", "Start PDF editing session", async ({ m }, s) => {
  requirePdf(m);
  const { PDFDocument: PDF } = editor();
  const doc = await PDF.load(await download(m));
  checkPages(doc);
  s.edit = { doc, cursors: new Map(), deleted: new Set(), extract: null };
  return m.reply(`╭━━━〔 𝙋𝘿𝙁 𝙀𝘿𝙄𝙏𝙊𝙍 〕━━━╮\n┃ STATUS: ACTIVE\n┃ PAGES: ${doc.getPageCount()}\n┃\n┃ write 1 "Your text"\n┃ pdfimg 1 [width] [height]\n┃ pdfimg 1 center [width] [height]\n┃ pdfimg 1 at x y [width] [height]\n┃ delpage 2\n┃ delrange 2;4\n┃ extract 1;5\n┃ returnpdf "filename"\n┃ cancelpdf\n╰━━━━━━━━━━━━━━━━━━━━╯\n\nImage positions: center, left-center, right-center, top-left, top-right, bottom-left, bottom-right, top-center, bottom-center, full.`);
});
function ensurePage(doc, n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_PAGES) throw new Error(`Page must be between 1 and ${MAX_PAGES}.`);
  while (doc.getPageCount() < n) doc.addPage();
  return doc.getPages()[n - 1];
}
function wrapText(text, font, size, width) {
  const lines = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const trial = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(trial, size) <= width) { line = trial; continue; }
      if (line) { lines.push(line); line = ""; }
      for (const char of word) {
        if (line && font.widthOfTextAtSize(line + char, size) > width) { lines.push(line); line = ""; }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}
command("write", "Write text on PDF pages", async ({ m, args }, s) => {
  const e = getEdit(s);
  const match = textArg(args).match(/^(\d+)\s+"([\s\S]+)"$/);
  if (!match) throw new Error('Usage: write 1 "Your text"');
  if (match[2].length > MAX_TEXT) throw new Error("Text exceeds 30,000 characters.");
  const { StandardFonts, rgb } = editor();
  const font = await e.doc.embedFont(StandardFonts.Helvetica);
  // Check encoding before modifying any pages.
  font.encodeText(match[2].replace(/\r?\n/g, " ").replace(/\s/g, " "));
  let index = Number(match[1]);
  let page = ensurePage(e.doc, index);
  const margin = 50, size = 16, step = 22;
  const width = page.getWidth() - margin * 2;
  if (width < 40 || page.getHeight() < 120) throw new Error("Page is too small for text.");
  const lines = wrapText(match[2], font, size, width);
  let y = e.cursors.get(index) ?? page.getHeight() - margin - size;
  for (const line of lines) {
    if (y < margin) {
      index = e.doc.getPageCount() + 1;
      page = ensurePage(e.doc, index);
      y = page.getHeight() - margin - size;
    }
    if (line) page.drawText(line, { x: margin, y, size, font, color: rgb(0, 0, 0) });
    y -= step;
    e.cursors.set(index, y);
  }
  return m.reply("➤ Text added.");
});
const positions = new Set(["center", "left-center", "right-center", "top-left", "top-right", "bottom-left", "bottom-right", "top-center", "bottom-center", "full"]);
function positive(value) { const n = Number(value); if (!Number.isFinite(n) || n <= 0) throw new Error("Width and height must be positive numbers."); return n; }
command("pdfimg", "Insert an image into a PDF page", async ({ m, args }, s) => {
  const e = getEdit(s); requireImage(m);
  const [rawPage, ...tokens] = textArg(args).split(/\s+/);
  const n = Number(rawPage);
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_PAGES) throw new Error("Usage: pdfimg 1 [width] [height] or pdfimg 1 center");
  const option = (tokens[0] || "").toLowerCase();
  let position = "flow", xy = null, dims = tokens;
  if (positions.has(option)) { position = option; dims = tokens.slice(1); }
  else if (option === "at" || tokens.length === 4) {
    const coords = option === "at" ? tokens.slice(1) : tokens;
    if (coords.length < 2 || coords.length > 4) throw new Error("Usage: pdfimg 1 at x y [width] [height]");
    xy = coords.slice(0, 2).map(Number); dims = coords.slice(2); position = "at";
    if (xy.some(v => !Number.isFinite(v) || v < 0)) throw new Error("Invalid coordinates.");
  }
  if (dims.length > 2) throw new Error("Invalid image dimensions.");
  const buffer = await download(m);
  let image;
  try { image = await e.doc.embedJpg(buffer); } catch { image = await e.doc.embedPng(buffer); }
  let index = n, page = ensurePage(e.doc, index);
  let w = page.getWidth(), h = page.getHeight();
  const margin = 40;
  const ratio = image.width / image.height;
  let iw = dims[0] ? positive(dims[0]) : (dims[1] ? positive(dims[1]) * ratio : image.width);
  let ih = dims[1] ? positive(dims[1]) : iw / ratio;
  let x, y;
  if (position === "full") { x = 0; y = 0; iw = w; ih = h; }
  else if (position === "at") {
    [x, y] = xy;
    const scale = Math.min(1, (w - x) / iw, (h - y) / ih);
    if (scale <= 0) throw new Error("Coordinates are outside the page.");
    iw *= scale; ih *= scale;
  } else {
    const scale = Math.min(1, (w - 2 * margin) / iw, (h - 2 * margin) / ih);
    if (scale <= 0) throw new Error("Page is too small for the image.");
    iw *= scale; ih *= scale;
    if (position === "flow") {
      let top = e.cursors.get(index) ?? h - margin;
      if (top - ih < margin) {
        index = e.doc.getPageCount() + 1; page = ensurePage(e.doc, index);
        w = page.getWidth(); h = page.getHeight();
        const fit = Math.min(1, (w - 2 * margin) / iw, (h - 2 * margin) / ih);
        iw *= fit; ih *= fit; top = h - margin;
      }
      x = margin; y = top - ih;
      e.cursors.set(index, y - 20);
    } else {
      x = position.includes("left") ? margin : position.includes("right") ? w - margin - iw : (w - iw) / 2;
      y = position.includes("top") ? h - margin - ih : position.includes("bottom") ? margin : (h - ih) / 2;
    }
  }
  page.drawImage(image, { x, y, width: iw, height: ih });
  return m.reply(`➤ Image added to page ${index}.`);
});
command("delpage", "Queue one page for deletion", async ({ m, args }, s) => {
  const e = getEdit(s);
  const raw = textArg(args), n = Number(raw);
  if (!/^\d+$/.test(raw) || n < 1 || n > e.doc.getPageCount()) throw new Error("Page not found. Example: delpage 2");
  e.deleted.add(n); return m.reply(`➤ Page ${n} marked for deletion.`);
});
command("delrange", "Queue a page range for deletion", async ({ m, args }, s) => {
  const e = getEdit(s); const [start, end] = range(args);
  if (end > e.doc.getPageCount()) throw new Error("Range exceeds pages.");
  for (let i = start; i <= end; i++) e.deleted.add(i);
  return m.reply(`➤ Pages ${start}–${end} marked for deletion.`);
});
command("extract", "Extract page range on save", async ({ m, args }, s) => {
  const e = getEdit(s); const [start, end] = range(args);
  if (end > e.doc.getPageCount()) throw new Error("Range exceeds pages.");
  e.extract = [start, end]; return m.reply(`➤ Extract range ${start}–${end} set.`);
});
command("returnpdf", "Save edited PDF", async ({ m, client, args }, s) => {
  const e = getEdit(s); const { PDFDocument: PDF } = editor();
  const indexes = e.doc.getPageIndices().filter(i => !e.deleted.has(i + 1) && (!e.extract || (i + 1 >= e.extract[0] && i + 1 <= e.extract[1])));
  if (!indexes.length) throw new Error("No pages remain. Cancel or adjust the editing session.");
  let out = e.doc;
  if (indexes.length !== e.doc.getPageCount()) {
    out = await PDF.create(); const pages = await out.copyPages(e.doc, indexes); pages.forEach(p => out.addPage(p));
  }
  await react(m, "⏳");
  await sendPdf(client, m, await out.save(), fileName(args, "xbotmdedited.pdf"));
  s.edit = null; await react(m, "✅");
});
command("cancelpdf", "Cancel PDF editing or theme selection", async ({ m }, s) => {
  s.edit = null; s.theme = null; return m.reply("➤ PDF session cancelled. Creation and merge queues retained.");
}, ["cancel"]);
