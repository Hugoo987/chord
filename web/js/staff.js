// 五線譜：用 abcjs 6.5.2 繪製成 SVG，再轉成畫布並切成每一行譜（方便分頁）
import { COLORS } from './render.js';
import { beamAbc } from './beam.js';

const SVG_STYLE = `
  svg { background: transparent; }
  .abcjs-chord { fill: ${COLORS.chord} !important; font-weight: 700; }
  .abcjs-lyric { fill: ${COLORS.ink}; }
  path, text { color: ${COLORS.ink}; }
`;

/** 移除畫面已另外繪製的表頭欄位，並設定字型 */
function prepAbc(abc) {
  // 依拍子連符槓（只影響繪製，不改原文）
  const lines = beamAbc(String(abc)).split('\n').filter((l) => !/^(T|C|Q|Z|S|N|H|A|O|R|B|D|F|G|I|W):/.test(l));
  const xIdx = lines.findIndex((l) => /^X:/.test(l));
  const fmt = ['%%gchordfont Helvetica 16 bold', '%%vocalfont Helvetica 16', '%%annotationfont Helvetica 14'];
  if (xIdx >= 0) lines.splice(xIdx + 1, 0, ...fmt);
  else lines.unshift('X:1', ...fmt);
  return lines.join('\n');
}

function loadImage(src) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = rej;
    img.src = src;
  });
}

/**
 * 繪製五線譜為區塊
 * @param {string} abc 已轉調的 ABC
 * @param {number} colW 欄寬（撐滿頁寬）
 * @param {{mpl:number, staffwidth:number, visualTranspose?:number}} v 版面參數
 */
export async function staffBlocks(abc, colW, v) {
  const ABCJS = window.ABCJS;
  const holder = document.createElement('div');
  holder.style.cssText = `position:absolute;left:-20000px;top:0;width:${v.staffwidth + 40}px;visibility:hidden;`;
  document.body.appendChild(holder);
  try {
    ABCJS.renderAbc(holder, prepAbc(abc), {
      add_classes: true,
      staffwidth: v.staffwidth,
      wrap: { minSpacing: 1.6, maxSpacing: 2.6, preferredMeasuresPerLine: balancedMpl(v.mpl, v.count) },
      paddingtop: 0,
      paddingbottom: 12,
      paddingleft: 0,
      paddingright: 6,
      visualTranspose: v.visualTranspose || 0,
      foregroundColor: COLORS.ink,
    });
    const svg = holder.querySelector('svg');
    if (!svg) return [];
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const vb = (svg.getAttribute('viewBox') || '').split(/\s+/).map(Number);
    const sw = vb.length === 4 ? vb[2] : parseFloat(svg.getAttribute('width'));
    const sh = vb.length === 4 ? vb[3] : parseFloat(svg.getAttribute('height'));
    clone.setAttribute('width', sw);
    clone.setAttribute('height', sh);
    clone.removeAttribute('style');
    const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    style.textContent = SVG_STYLE;
    clone.insertBefore(style, clone.firstChild);
    const xml = new XMLSerializer().serializeToString(clone);
    const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml));
    const scale = colW / sw;
    const cw = Math.round(colW);
    const ch = Math.round(sh * scale);
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, cw, ch);
    return sliceRows(canvas);
  } finally {
    holder.remove();
  }
}

/** 依空白列把圖切成每一行譜 */
function sliceRows(canvas) {
  const { width, height } = canvas;
  const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const filled = new Uint8Array(height);
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x += 2) {
      if (data[row + x * 4 + 3] > 24) { filled[y] = 1; break; }
    }
  }
  // 找出內容段
  const segs = [];
  let y = 0;
  while (y < height) {
    while (y < height && !filled[y]) y++;
    if (y >= height) break;
    const s = y;
    while (y < height && filled[y]) y++;
    segs.push({ s, e: y });
  }
  if (!segs.length) return [];
  // 合併間距太小的段
  const MIN_GAP = 14;
  let groups = [{ s: segs[0].s, e: segs[0].e }];
  for (let i = 1; i < segs.length; i++) {
    const g = groups[groups.length - 1];
    if (segs[i].s - g.e < MIN_GAP) g.e = segs[i].e;
    else groups.push({ s: segs[i].s, e: segs[i].e });
  }
  // 太矮的段（和弦列、歌詞列）併到較近的鄰段
  const tallest = Math.max(...groups.map((g) => g.e - g.s));
  let changed = true;
  while (changed && groups.length > 1) {
    changed = false;
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      if (g.e - g.s >= tallest * 0.45) continue;
      const prev = groups[i - 1], next = groups[i + 1];
      const gp = prev ? g.s - prev.e : Infinity;
      const gn = next ? next.s - g.e : Infinity;
      if (gp <= gn && prev) { prev.e = g.e; groups.splice(i, 1); }
      else if (next) { next.s = g.s; groups.splice(i, 1); }
      changed = true;
      break;
    }
  }
  // 切點放在間距中央
  const cuts = [0];
  for (let i = 1; i < groups.length; i++) cuts.push(Math.round((groups[i - 1].e + groups[i].s) / 2));
  cuts.push(Math.min(height, groups[groups.length - 1].e + 16));
  const blocks = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const y0 = cuts[i], h = cuts[i + 1] - cuts[i];
    if (h <= 0) continue;
    blocks.push({ h, draw(c, x, yy) { c.drawImage(canvas, 0, y0, width, h, x, yy, width, h); } });
  }
  return blocks;
}

/** 調整每行小節數，避免最後一行只剩一兩小節（例如 17 小節每行 4 → 最後一行 1 小節） */
export function balancedMpl(mpl, count) {
  if (!count || count <= mpl) return mpl;
  // 每行至少 3 小節，否則短歌會被拆得很稀疏（10 小節變成每行 2 小節、還有單獨一小節的行）
  for (const c of [mpl, mpl + 1, mpl - 1, mpl + 2, mpl - 2]) {
    if (c < 3) continue;
    const r = count % c;
    if (r === 0 || r >= Math.ceil(c / 2)) return c;
  }
  return mpl;
}

/** 五線譜的幾種版面：每行小節數越多，譜越小 */
export const STAFF_VARIANTS = [
  { mpl: 3, staffwidth: 560 },
  { mpl: 4, staffwidth: 700 },
  { mpl: 4, staffwidth: 820 },
  { mpl: 5, staffwidth: 960 },
  { mpl: 6, staffwidth: 1120 },
  { mpl: 7, staffwidth: 1300 },
];
