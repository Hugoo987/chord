// 整頁排版：A4 直式 1240×1754；預覽與 JPG 使用同一張畫布
import { pretty } from './theory.js';

export const PAGE_W = 1240;
export const PAGE_H = 1754;
export const MARGIN_X = 84;
const MARGIN_TOP = 80;
const MARGIN_BOTTOM = 80;
const COL_GAP = 48;

export const COLORS = {
  paper: '#ffffff',
  ink: '#111111',
  chord: '#1f45ff',
  muted: '#6b6b6b',
  rule: '#d9d9d9',
};

export const FONT_LATIN = 'Archivo';
export const FONT_CJK = '"Noto Sans TC"';
export const fontChord = (px) => `600 ${px}px ${FONT_LATIN}, ${FONT_CJK}, sans-serif`;
export const fontLyric = (px, w = 500) => `${w} ${px}px ${FONT_CJK}, ${FONT_LATIN}, sans-serif`;
export const fontNum = (px) => `600 ${px}px ${FONT_LATIN}, sans-serif`;

/** 確保網頁字型已載入（畫布用字前必須先載入） */
export async function ensureFonts(text) {
  if (!document.fonts) return;
  const sample = (text || '') + 'ABCDEFG#b♯♭0123456789';
  // 中文字型依 unicode-range 分段下載，帶上實際文字才會載到需要的分段
  const chars = [...new Set(sample)].join('').slice(0, 4000);
  const specs = [fontChord(20), fontLyric(20), fontLyric(20, 700), fontNum(20), `800 20px ${FONT_LATIN}`, `400 20px ${FONT_LATIN}`];
  try {
    await Promise.all(specs.map((f) => document.fonts.load(f, chars)));
  } catch (e) { /* 字型載入失敗時退回系統字型 */ }
}

const HEADER_H = 150;

function drawHeader(ctx, header, compact) {
  ctx.fillStyle = COLORS.ink;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  if (compact) {
    ctx.font = fontLyric(26, 700);
    ctx.fillText(header.title || '', PAGE_W / 2, MARGIN_TOP + 18);
    ctx.textAlign = 'left';
    return 52;
  }
  ctx.font = `800 52px ${FONT_LATIN}, ${FONT_CJK}, sans-serif`;
  fitText(ctx, header.title || '未命名', PAGE_W / 2, MARGIN_TOP + 44, PAGE_W - MARGIN_X * 2);
  ctx.font = fontLyric(23, 500);
  ctx.fillStyle = COLORS.muted;
  const parts = header.meta || [];
  fitText(ctx, parts.join('　·　'), PAGE_W / 2, MARGIN_TOP + 88, PAGE_W - MARGIN_X * 2);
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(MARGIN_X, MARGIN_TOP + 112);
  ctx.lineTo(PAGE_W - MARGIN_X, MARGIN_TOP + 112);
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.ink;
  return HEADER_H;
}

function fitText(ctx, text, x, y, maxW) {
  const w = ctx.measureText(text).width;
  if (w <= maxW) { ctx.fillText(text, x, y); return; }
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(maxW / w, 1);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function newPage() {
  const c = document.createElement('canvas');
  c.width = PAGE_W;
  c.height = PAGE_H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = COLORS.paper;
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  return { canvas: c, ctx };
}

const sum = (bs) => bs.reduce((a, b) => a + b.h, 0);

/** 依欄寬排入欄位，回傳每欄的區塊；超過 maxCols 回傳 null */
function packColumns(blocks, avail, maxCols) {
  const cols = [[]];
  let h = 0;
  for (const b of blocks) {
    if (h + b.h > avail && cols[cols.length - 1].length) {
      if (cols.length >= maxCols) return null;
      cols.push([]);
      h = 0;
      if (b.spacer) continue; // 欄首不放空白
    }
    cols[cols.length - 1].push(b);
    h += b.h;
  }
  return cols;
}

/**
 * 產生頁面
 * header: {title, meta:[...]}
 * variants: [{cols:1|2, make: async (colW) => blocks}]，依序嘗試，第一個能放進一頁的就用
 * fallback: {cols, make}：分多頁
 */
export async function renderPages(header, variants, fallback) {
  const contentW = PAGE_W - MARGIN_X * 2;
  const avail1 = PAGE_H - MARGIN_TOP - HEADER_H - MARGIN_BOTTOM;
  for (const v of variants) {
    const colW = v.cols === 2 ? (contentW - COL_GAP) / 2 : contentW;
    const blocks = await v.make(colW);
    if (v.cols === 1 && sum(blocks) <= avail1) return [drawSingle(header, [blocks], colW)];
    if (v.cols === 2) {
      const cols = packColumns(blocks, avail1, 2);
      if (cols) return [drawSingle(header, cols, colW)];
    }
  }
  // 分頁
  const colW = fallback.cols === 2 ? (contentW - COL_GAP) / 2 : contentW;
  const blocks = await fallback.make(colW);
  const pages = [];
  let rest = blocks.slice();
  let first = true;
  while (rest.length) {
    const headH = first ? HEADER_H : 52;
    const avail = PAGE_H - MARGIN_TOP - headH - MARGIN_BOTTOM - 20;
    const cols = [];
    for (let c = 0; c < fallback.cols && rest.length; c++) {
      const col = [];
      let h = 0;
      while (rest.length && (h + rest[0].h <= avail || col.length === 0)) {
        const b = rest.shift();
        if (b.spacer && col.length === 0) continue;
        col.push(b);
        h += b.h;
      }
      cols.push(col);
    }
    pages.push({ cols, first });
    first = false;
  }
  return pages.map((p, i) => {
    const { canvas, ctx } = newPage();
    const headH = drawHeader(ctx, header, !p.first);
    drawCols(ctx, p.cols, colW, MARGIN_TOP + headH + (p.first ? 0 : 20));
    ctx.font = fontNum(22);
    ctx.fillStyle = COLORS.muted;
    ctx.textAlign = 'center';
    ctx.fillText(`${i + 1} / ${pages.length}`, PAGE_W / 2, PAGE_H - 40);
    ctx.textAlign = 'left';
    return canvas;
  });
}

function drawSingle(header, cols, colW) {
  const { canvas, ctx } = newPage();
  const headH = drawHeader(ctx, header, false);
  drawCols(ctx, cols, colW, MARGIN_TOP + headH);
  return canvas;
}

function drawCols(ctx, cols, colW, top) {
  cols.forEach((col, ci) => {
    const x = MARGIN_X + ci * (colW + COL_GAP);
    let y = top;
    for (const b of col) {
      ctx.save();
      b.draw(ctx, x, y);
      ctx.restore();
      y += b.h;
    }
  });
}

/* ---------------- ChordPro 區塊 ---------------- */

/**
 * 產生 ChordPro 區塊
 * doc: parseChordPro 結果；tx(chord) 轉調函式
 */
export function chordProBlocks(doc, tx, colW, scale) {
  const lyricPx = Math.round(30 * scale);
  const chordPx = Math.round(26 * scale);
  const ctx = document.createElement('canvas').getContext('2d');
  const blocks = [];
  let inChorus = false;
  const indentChorus = Math.round(22 * scale);

  const measure = (font, t) => { ctx.font = font; return ctx.measureText(t).width; };

  for (const it of doc.items) {
    if (it.type === 'blank') {
      blocks.push({ h: Math.round(lyricPx * 0.7), spacer: true, draw() {} });
      continue;
    }
    if (it.type === 'section') {
      if (it.start) {
        inChorus = /副歌|chorus/i.test(it.name) || it.name === '副歌';
        const name = it.name;
        if (name) {
          const h = Math.round(lyricPx * 1.5);
          blocks.push({
            h,
            draw(c, x, y) {
              c.font = fontLyric(Math.round(lyricPx * 0.72), 700);
              c.fillStyle = COLORS.chord;
              c.fillText(name, x, y + h * 0.72);
            },
          });
        }
      } else inChorus = false;
      continue;
    }
    if (it.type === 'comment') {
      const h = Math.round(lyricPx * 1.45);
      const text = it.text;
      blocks.push({
        h,
        draw(c, x, y) {
          c.font = fontLyric(Math.round(lyricPx * 0.8), 500);
          const w = c.measureText(text).width + lyricPx * 0.8;
          c.fillStyle = '#f1f1f1';
          roundRect(c, x, y + h * 0.12, w, h * 0.72, 8);
          c.fill();
          c.fillStyle = COLORS.muted;
          c.fillText(text, x + lyricPx * 0.4, y + h * 0.65);
        },
      });
      continue;
    }
    // 歌詞行：切成段，計算位置，必要時換行
    const indent = inChorus ? indentChorus : 0;
    const maxW = colW - indent;
    const segs = it.segs.map((s) => {
      const chord = s.chord != null ? pretty(tx(s.chord)) : null;
      const cw = chord ? measure(fontChord(chordPx), chord) + chordPx * 0.45 : 0;
      const tw = measure(fontLyric(lyricPx), s.text);
      return { chord, text: s.text, cw, tw, w: Math.max(tw, cw) };
    });
    const rows = [];
    let row = [];
    let rw = 0;
    for (const s of segs) {
      if (rw + s.w > maxW && row.length) { rows.push(row); row = []; rw = 0; }
      // 單一段過長：逐字切
      if (s.w > maxW) {
        let buf = '';
        let first = true;
        for (const ch of s.text) {
          const tw = measure(fontLyric(lyricPx), buf + ch);
          if (tw > maxW && buf) {
            row.push({ chord: first ? s.chord : null, text: buf, cw: first ? s.cw : 0, tw: measure(fontLyric(lyricPx), buf), w: tw });
            rows.push(row); row = []; rw = 0; buf = ''; first = false;
          }
          buf += ch;
        }
        const tw = measure(fontLyric(lyricPx), buf);
        const part = { chord: first ? s.chord : null, text: buf, cw: first ? s.cw : 0, tw, w: Math.max(tw, first ? s.cw : 0) };
        row.push(part); rw += part.w;
        continue;
      }
      row.push(s); rw += s.w;
    }
    if (row.length) rows.push(row);
    rows.forEach((r, ri) => {
      const hasChord = r.some((s) => s.chord);
      const hasLyric = r.some((s) => s.text.trim());
      const chordH = hasChord ? Math.round(chordPx * 1.2) : 0;
      const lyricH = hasLyric ? Math.round(lyricPx * 1.4) : Math.round(lyricPx * 0.3);
      const h = chordH + lyricH;
      const chorus = inChorus;
      const ind = indent + (ri > 0 ? Math.round(lyricPx * 0.6) : 0);
      blocks.push({
        h,
        draw(c, x, y) {
          if (chorus) {
            c.fillStyle = COLORS.chord;
            c.globalAlpha = 0.35;
            c.fillRect(x, y, Math.max(3, Math.round(4 * scale)), h);
            c.globalAlpha = 1;
          }
          let cx = x + ind;
          for (const s of r) {
            if (s.chord) {
              c.font = fontChord(chordPx);
              c.fillStyle = COLORS.chord;
              c.fillText(s.chord, cx, y + chordPx);
            }
            if (s.text) {
              c.font = fontLyric(lyricPx);
              c.fillStyle = COLORS.ink;
              c.fillText(s.text, cx, y + chordH + lyricPx * 1.02);
            }
            cx += s.w;
          }
        },
      });
    });
  }
  return blocks;
}

export function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** 畫布轉 JPEG Blob */
export function canvasToJpeg(canvas, q = 0.92) {
  return new Promise((res) => canvas.toBlob((b) => res(b), 'image/jpeg', q));
}
