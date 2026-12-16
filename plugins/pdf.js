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
  1: { name: "OBSIDIAN LUXURY", style: "obsidian", bg: "#090A0C", shade: "#202125", text: "#F4EFE5", accent: "#C9A66B", border: "#655338", font: "Times-Roman", fontSize: 14, lineGap: 6, margin: 66 },
  2: { name: "ROYAL GOLD", style: "royal", bg: "#17130E", shade: "#302519", text: "#FFF2D3", accent: "#D6B66D", border: "#81663C", font: "Times-Roman", fontSize: 14, lineGap: 6, margin: 70 },
  3: { name: "PLATINUM CRYSTAL", style: "platinum", bg: "#F9FAFC", shade: "#D4DDE8", text: "#202A38", accent: "#A1B3C8", border: "#B8C5D4", font: "Times-Roman", fontSize: 14, lineGap: 7, margin: 70, top: 108, bottom: 108 },
  4: { name: "AURORA", style: "aurora", bg: "#110D20", shade: "#261A3E", text: "#F4EFFF", accent: "#B8A0FF", border: "#68548C", font: "Helvetica", fontSize: 13, lineGap: 6, margin: 64 },
  5: { name: "MINIMAL ELITE", style: "minimal", bg: "#FBFAF7", shade: "#EFEDE7", text: "#252525", accent: "#282B2D", border: "#D0CCC3", font: "Helvetica", fontSize: 13, lineGap: 7, margin: 64 },
  6: { name: "CRIMSON NOIR", style: "crimson", bg: "#11090D", shade: "#32151F", text: "#F9EDEF", accent: "#C45B6D", border: "#63303D", font: "Times-Roman", fontSize: 14, lineGap: 6, margin: 66 },
  7: { name: "ONYX 3D LUXE", style: "onyx3d", bg: "#08090C", shade: "#22242B", text: "#F6ECD9", accent: "#D6AF70", border: "#80643D", font: "Times-Roman", fontSize: 14, lineGap: 7, margin: 70, top: 108, bottom: 108 },
  8: { name: "IVORY EDITORIAL", style: "editorial", bg: "#F7F2E7", shade: "#EDE4D4", text: "#302A25", accent: "#96754D", border: "#CBBBA3", font: "Times-Roman", fontSize: 14, lineGap: 7, margin: 68 },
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

// Pure vector artwork. No injected headings, labels, page numbers or watermarks.
// All decoration is outside the content rectangle or behind it at low contrast.
function paintTheme(doc, theme) {
  const { width: w, height: h } = doc.page;
  const { bg, shade, accent, border } = theme;
  const gradient = (x1, y1, x2, y2, a, b) =>
    doc.linearGradient(x1, y1, x2, y2).stop(0, a).stop(1, b);
  const rect = (x, y, width, height, color, opacity = 1) => {
    doc.save().fillOpacity(opacity).rect(x, y, width, height).fill(color).restore();
  };
  const line = (points, color, weight = 0.7, opacity = 1) => {
    doc.save().strokeOpacity(opacity).lineWidth(weight).moveTo(points[0][0], points[0][1]);
    for (const [x, y] of points.slice(1)) doc.lineTo(x, y);
    doc.stroke(color).restore();
  };
  const frame = (inset, color, weight = 0.6, opacity = 1) => {
    doc.save().strokeOpacity(opacity).lineWidth(weight).rect(inset, inset, w - 2 * inset, h - 2 * inset).stroke(color).restore();
  };
  const poly = (points, color, opacity = 1) => {
    doc.save().fillOpacity(opacity).moveTo(points[0][0], points[0][1]);
    for (const [x, y] of points.slice(1)) doc.lineTo(x, y);
    doc.closePath().fill(color).restore();
  };
  const diamond = (x, y, r, color) => poly([[x, y-r], [x+r,y], [x,y+r], [x-r,y]], color);
  const corners = (inset, length, color, weight = 1) => {
    for (const [x,y,sx,sy] of [[inset,inset,1,1],[w-inset,inset,-1,1],[inset,h-inset,1,-1],[w-inset,h-inset,-1,-1]]) {
      line([[x,y+sy*length],[x,y],[x+sx*length,y]],color,weight);
    }
  };
  doc.save();
  doc.rect(0, 0, w, h).clip();
  rect(0, 0, w, h, gradient(0, 0, w, h, shade, bg));
  switch (theme.style) {
    case "obsidian": {
      // Brushed champagne metal, bevelled corners, sparse architectural lines.
      const metal = gradient(0, 0, w, 0, "#68502D", "#E7CD97");
      rect(0, 0, w, 7, metal);
      rect(0, h-7, w, 7, metal);
      frame(25, border, 0.5); frame(30, accent, 0.35, 0.6);
      corners(25, 29, accent, 1.5);
      for (let i=0;i<5;i++) {
        line([[0,18+i*7],[18+i*7,0]],accent,0.55,0.5);
        line([[w-18-i*7,h],[w,h-18-i*7]],accent,0.55,0.5);
      }
      diamond(w/2, 27, 4, accent); diamond(w/2,h-27,4,accent);
      break;
    }
    case "royal": {
      // Fine Art Deco double frame and fan-shaped corner ornaments.
      frame(17,border,0.6); frame(23,accent,1.1); frame(32,border,0.65);
      for (const [x,y,sx,sy] of [[23,23,1,1],[w-23,23,-1,1],[23,h-23,1,-1],[w-23,h-23,-1,-1]]) {
        for(let i=0;i<5;i++) line([[x,y+sy*(10+i*6)],[x+sx*(10+i*6),y]],accent,0.6,0.72);
        diamond(x+sx*12,y+sy*12,3.5,accent);
      }
      for (const y of [26,h-26]) {
        line([[w/2-50,y],[w/2-13,y]],accent,0.65);
        line([[w/2+13,y],[w/2+50,y]],accent,0.65);
        diamond(w/2,y,5,accent);
        diamond(w/2-10,y,2,accent); diamond(w/2+10,y,2,accent);
      }
      break;
    }
    case "platinum": {
      // Brushed platinum, sculpted crystal and porcelain. All objects stay
      // in the decorative bands; the body remains neutral and high contrast.
      const silver = (x1, y1, x2, y2) => doc.linearGradient(x1,y1,x2,y2)
        .stop(0,"#728197").stop(0.22,"#D4DEE9").stop(0.43,"#FFFFFF")
        .stop(0.62,"#A5B5C8").stop(0.83,"#EAF1F7").stop(1,"#8393A8");
      rect(0,0,w,h,gradient(0,0,w,h,"#CAD5E2","#F9FAFC"));
      // Layered, gently bevelled white stationery.
      doc.save().fillOpacity(0.12).roundedRect(22,20,w-40,h-40,17).fill("#526781").restore();
      doc.roundedRect(18,16,w-36,h-36,16).fill("#F8FAFC");
      doc.roundedRect(18,16,w-36,h-36,16).lineWidth(1).stroke("#FFFFFF");
      doc.roundedRect(23,21,w-46,h-46,12).lineWidth(0.55).stroke(border);
      // Low-contrast metallic edge channels.
      rect(31,104,1,h-208,"#C5D0DD");
      rect(w-32,104,1,h-208,"#C5D0DD");
      rect(34,106,0.5,h-212,"#FFFFFF");
      rect(w-35,106,0.5,h-212,"#FFFFFF");
      poly([[24,24],[w-24,24],[w-24,49],[24,80]],"#DCE5EF",0.72);
      poly([[24,h-24],[w-24,h-24],[w-24,h-80],[24,h-49]],"#DCE5EF",0.72);
      // An inset body panel is intentionally unornamented.
      rect(51,101,w-102,h-202,"#F9FAFC");
      line([[70,97],[w-70,97]],border,0.55);
      line([[70,h-97],[w-70,h-97]],border,0.55);
      rect(72,94,78,2,silver(72,94,150,96));
      rect(w-150,h-96,78,2,silver(w-150,h-96,w-72,h-94));

      // Faceted crystal sculpture; gradients are created in page coordinates.
      const crystal = (cx,cy,r) => {
        for (let i=8;i>=1;i--) {
          doc.save().fillOpacity(0.018).ellipse(cx+5,cy+r*0.83,r*0.9+i,r*0.12+i*0.55).fill("#52647B").restore();
        }
        const a=[cx-r*0.48,cy-r], b=[cx+r*0.48,cy-r],
              c=[cx+r,cy-r*0.34], d=[cx+r*0.72,cy+r*0.35],
              e=[cx,cy+r], f=[cx-r*0.72,cy+r*0.35],
              g=[cx-r,cy-r*0.34], p=[cx-r*0.15,cy-r*0.16],
              q=[cx+r*0.48,cy-r*0.17];
        poly([a,b,q,p],gradient(cx-r,cy-r,cx+r,cy,"#FFFFFF","#9DB0C7"));
        poly([a,p,g],"#F7FBFF");
        poly([b,c,q],"#E7EFF8");
        poly([g,p,f],gradient(cx-r,cy-r*0.4,cx,cy+r*0.5,"#B1C3D7","#F4F9FF"));
        poly([p,q,e],gradient(cx-r*0.2,cy-r*0.2,cx+r*0.2,cy+r,"#FDFEFF","#899EB7"));
        poly([q,c,d],gradient(cx,cy-r*0.3,cx+r,cy+r*0.5,"#D6E4F1","#798EA8"));
        poly([q,d,e],"#A8BBD0");
        poly([p,e,f],"#D6E4F1");
        line([a,b,c,d,e,f,g,a],"#91A6BE",0.55,0.9);
        line([g,p,q,c],"#FFFFFF",0.8,0.95);
        line([a,p,e],"#FFFFFF",0.6,0.8);
        line([b,q,e],"#7189A4",0.45,0.6);
        poly([[cx-r*0.53,cy-r*0.7],[cx-r*0.31,cy-r*0.45],[cx-r*0.78,cy-r*0.34]],"#FFFFFF",0.85);
      };
      const display = (cx,cy,mirror) => {
        // A small reflective plinth beneath the jewel arrangement.
        doc.save().fillOpacity(0.12).ellipse(cx+4,cy+33,70,9).fill("#61748D").restore();
        doc.ellipse(cx,cy+29,66,8).fill(silver(cx-66,cy+23,cx+66,cy+34));
        doc.ellipse(cx,cy+26,66,6).fill("#F4F8FC");
        doc.ellipse(cx,cy+26,66,6).lineWidth(0.5).stroke("#B1C0D1");
        crystal(cx-mirror*35,cy+4,19);
        crystal(cx+mirror*39,cy+5,17);
        crystal(cx,cy-3,31);
        diamond(cx+mirror*78,cy-14,3,"#FFFFFF");
      };
      display(w-131,53,1);
      display(131,h-57,-1);
      // A clean silver filament balances each asymmetrical sculpture.
      rect(48,38,w*0.39,2,silver(48,38,w*0.39+48,40));
      rect(w*0.61-48,h-40,w*0.39,2,silver(w*0.61-48,h-40,w-48,h-38));
      break;
    }
    case "aurora": {
      // Layered translucent ribbons, framed away from content.
      const ribbon = (bottom, offset, color, opacity) => {
        const y = bottom ? h : 0, sign = bottom ? -1 : 1;
        doc.save().fillOpacity(opacity).moveTo(0,y)
          .bezierCurveTo(w*0.22,y+sign*(58+offset),w*0.7,y-sign*offset,w,y+sign*(48+offset))
          .lineTo(w,y).closePath().fill(color).restore();
      };
      ribbon(false,6,"#7955D2",0.36); ribbon(false,0,"#59BDB4",0.19);
      ribbon(true,8,"#995FE1",0.28); ribbon(true,0,"#6A91DD",0.22);
      frame(27,border,0.5,0.75); corners(27,22,accent,0.9);
      break;
    }
    case "minimal": {
      // Warm paper with restrained Swiss-style geometry.
      rect(0,0,w,h,bg);
      rect(0,0,12,h,shade); rect(12,0,1,h,border);
      rect(38,39,35,4,accent); rect(78,39,16,4,border);
      line([[38,51],[w-38,51]],border,0.65);
      line([[38,h-48],[w-38,h-48]],border,0.65);
      rect(w-48,h-43,10,3,accent);
      break;
    }
    case "crimson": {
      // Oxblood lacquer and a narrow diagonal satin accent.
      poly([[0,0],[110,0],[0,110]],"#84283D",0.45);
      poly([[0,0],[66,0],[0,66]],accent,0.55);
      poly([[w,h],[w-110,h],[w,h-110]],"#84283D",0.45);
      poly([[w,h],[w-66,h],[w,h-66]],accent,0.55);
      frame(28,border,0.7); corners(28,30,accent,1.1);
      line([[47,39],[w-47,39]],border,0.6);
      line([[47,h-39],[w-47,h-39]],border,0.6);
      rect(36,120,2,h-240,accent,0.68);
      break;
    }
    case "onyx3d": {
      // Sculpted gold orbits and polished onyx, without any text decoration.
      const gold = (x1,y1,x2,y2) => doc.linearGradient(x1,y1,x2,y2)
        .stop(0,"#60401D").stop(0.18,"#BF9051").stop(0.37,"#F8E3AC")
        .stop(0.52,"#A67637").stop(0.73,"#E3BC78").stop(1,"#62411F");
      const base = doc.radialGradient(w*0.25,h*0.14,0,w*0.5,h*0.5,h*0.85)
        .stop(0,"#30333B").stop(0.43,"#15171C").stop(1,"#07080B");
      rect(0,0,w,h,base);
      frame(17,"#4E3B24",0.65); frame(23,"#B18A51",0.7,0.8); frame(28,"#423423",0.45);
      poly([[0,0],[w,0],[w,15],[0,88]],"#AA8050",0.10);
      poly([[0,h],[w,h],[w,h-88],[0,h-15]],"#AA8050",0.10);
      // The dark reading surface is separated from the sculptural bands.
      rect(50,101,w-100,h-202,"#0D0F13");
      line([[70,97],[w-70,97]],border,0.55,0.85);
      line([[70,h-97],[w-70,h-97]],border,0.55,0.85);
      rect(38,110,1,h-220,"#8E6C3D",0.65);
      rect(w-39,110,1,h-220,"#8E6C3D",0.65);
      // Projected ellipse halves: each point is in page coordinates, avoiding
      // gradient transforms and preserving the highlights on all PDF viewers.
      const orbit = (cx,cy,rx,ry,angle,front,offset=0) => {
        const c=Math.cos(angle), s=Math.sin(angle), k=0.5522847498;
        const pt=(x,y)=>[cx+x*c-y*s,cy+x*s+y*c+offset];
        const side=front?1:-1;
        doc.moveTo(...pt(-rx,0))
          .bezierCurveTo(...pt(-rx,side*k*ry),...pt(-k*rx,side*ry),...pt(0,side*ry))
          .bezierCurveTo(...pt(k*rx,side*ry),...pt(rx,side*k*ry),...pt(rx,0));
      };
      const ring = (cx,cy,r,angle,front) => {
        const rx=r*1.95, ry=r*0.62, thick=r*0.32;
        for(let i=4;i>=1;i--) {
          doc.save().lineWidth(thick).lineCap("round");
          orbit(cx,cy,rx,ry,angle,front,i);
          doc.stroke("#5C3D20").restore();
        }
        doc.save().lineWidth(thick).lineCap("round");
        orbit(cx,cy,rx,ry,angle,front);
        doc.stroke(gold(cx-rx,cy-ry,cx+rx,cy+ry)).restore();
        doc.save().lineWidth(0.65).strokeOpacity(0.7).lineCap("round");
        orbit(cx,cy-1.4,rx,ry,angle,front);
        doc.stroke("#F8E4B5").restore();
      };
      const sculpture = (cx,cy,r,angle) => {
        for(let i=9;i>=1;i--) {
          doc.save().fillOpacity(0.035).ellipse(cx+4,cy+r+10,r*2.15+i,r*0.16+i*0.55).fill("#000000").restore();
        }
        ring(cx,cy,r,angle,false);
        const ball=doc.radialGradient(cx-r*0.32,cy-r*0.37,0,cx,cy,r)
          .stop(0,"#FFF6D7").stop(0.21,"#F0CD8C").stop(0.48,"#C0924F")
          .stop(0.77,"#7A5126").stop(1,"#302013");
        doc.circle(cx,cy,r).fill(ball);
        doc.save().fillOpacity(0.24).ellipse(cx-r*0.29,cy-r*0.43,r*0.23,r*0.09).fill("#FFFFFF").restore();
        doc.save().strokeOpacity(0.48).lineWidth(0.6).circle(cx,cy,r).stroke("#D0A66A").restore();
        ring(cx,cy,r,angle,true);
      };
      const group = (cx,cy,dir) => {
        // Three layered pieces create depth rather than a flat corner icon.
        sculpture(cx-dir*55,cy+3,14,dir*0.34);
        sculpture(cx+dir*57,cy+1,11,-dir*0.40);
        sculpture(cx,cy-2,24,-dir*0.27);
        diamond(cx+dir*84,cy-18,4,gold(cx+dir*84-4,cy-22,cx+dir*84+4,cy-14));
      };
      group(w-147,52,1);
      group(147,h-55,-1);
      rect(48,35,w*0.36,2.5,gold(48,35,48+w*0.36,38));
      rect(w-48-w*0.36,h-38,w*0.36,2.5,gold(w-48-w*0.36,h-38,w-48,h-35));
      break;
    }
    case "editorial": {
      // Ivory stock, warm bronze rules, fine bookbinding details.
      rect(0,0,w,h,bg); rect(0,0,28,h,shade);
      line([[29,0],[29,h]],border,0.75);
      frame(37,border,0.5);
      line([[47,45],[w-47,45]],accent,0.8);
      line([[47,49],[w-47,49]],border,0.5);
      line([[47,h-45],[w-47,h-45]],accent,0.8);
      line([[47,h-49],[w-47,h-49]],border,0.5);
      for (const y of [45,h-45]) diamond(w/2,y,3.2,accent);
      break;
    }
  }
  doc.restore();
}

// CREATE PDF: render in memory, no shared temp files.
function renderPdf(items, theme) {
  return new Promise((resolve, reject) => {
    const margin = theme?.margin || 48;
    const margins = theme ? { top: theme.top ?? 72, bottom: theme.bottom ?? 72, left: margin, right: margin } : { top: 88, bottom: 66, left: 48, right: 48 };
    const doc = new PDFDocument({ autoFirstPage: false, size: "A4", margins, info: { Title: "Document" } });
    const chunks = [];
    let number = 0;
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.on("pageAdded", () => {
      if (++number > MAX_PAGES) throw new Error(`Maximum ${MAX_PAGES} output pages.`);
      if (theme) paintTheme(doc, theme);
      doc.font(theme?.font || "Helvetica").fontSize(theme?.fontSize || 14).fillColor(theme?.text || "#171717");
      doc.x = margins.left;
      doc.y = margins.top;
    });
    try {
      for (const item of items) {
        doc.addPage();
        const { width, height } = doc.page;
        const bodyWidth = width - margins.left - margins.right;
        const bodyHeight = height - margins.top - margins.bottom;
        if (item.type === "image") {
          doc.image(item.content, margins.left, margins.top, { fit: [bodyWidth, bodyHeight], align: "center", valign: "center" });
        } else {
          doc.text(item.content, { width: bodyWidth, lineGap: theme?.lineGap || 5 });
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
