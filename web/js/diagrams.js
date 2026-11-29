// 和弦按法圖（吉他／烏克麗麗）：以開放和弦指型為基礎，平移到目標根音，取把位最低的指型
import { COLORS, fontChord, fontNum } from './render.js';
import { parseChord, pcOf, pretty } from './theory.js';

// 指型：低音弦→高音弦，x＝不彈。每種和弦列出幾個不同根音的開放指型，平移後挑最好按的
const GUITAR = {
  '': ['C x32010', 'A x02220', 'G 320003', 'E 022100', 'D xx0232'],
  m: ['A x02210', 'E 022000', 'D xx0231'],
  7: ['C x32310', 'A x02020', 'G 320001', 'E 020100', 'D xx0212'],
  m7: ['A x02010', 'E 020000', 'D xx0211'],
  maj7: ['C x32000', 'A x02120', 'G 320002', 'E 021100', 'D xx0222'],
  sus4: ['A x02230', 'E 022200', 'D xx0233', 'C x33011'],
  sus2: ['A x02200', 'D xx0230', 'E 024400'],
  '7sus4': ['A x02030', 'E 020200', 'D xx0213'],
  dim: ['A x0121x', 'E 0120xx', 'D xx0131'],
  dim7: ['A x01212', 'D xx0101', 'E 012020'],
  aug: ['A x03221', 'C x32110', 'E 032110'],
  6: ['A x02222', 'C x32210', 'E 022120', 'D xx0202', 'G 320000'],
  m6: ['A x02212', 'E 022020', 'D xx0201'],
  9: ['A x02423', 'C x32333', 'E 020102'],
  add9: ['C x32030', 'A x02420', 'G 320203', 'E 022102'],
  m7b5: ['A x0101x', 'E 012030', 'D xx0111'],
};
// 烏克麗麗：G C E A
const UKULELE = {
  '': ['C 0003', 'A 2100', 'G 0232', 'F 2010', 'D 2220'],
  m: ['A 2000', 'E 0432', 'D 2210', 'C 0333', 'G 0231'],
  7: ['C 0001', 'A 0100', 'G 0212', 'E 1202', 'D 2223'],
  m7: ['A 0000', 'E 0202', 'D 2213', 'G 0211', 'C 3333'],
  maj7: ['C 0002', 'A 1100', 'G 0222', 'F 5500', 'D 2224'],
  sus4: ['C 0013', 'A 2200', 'G 0233', 'D 0230'],
  sus2: ['C 0233', 'D 2200', 'G 0230'],
  '7sus4': ['C 0011', 'A 0200'],
  dim: ['B 4212', 'C 5323'],
  dim7: ['C 2323'],
  aug: ['C 1003', 'A 2110'],
  6: ['C 0000', 'G 0202', 'D 2222'],
  m6: ['A 2423', 'D 2212'],
  9: ['C 0201'],
  add9: ['C 0203'],
  m7b5: ['C 3323', 'A 2333'],
};

/** 和弦品質歸類到有指型的種類；認不得的退回三和弦 */
function family(q) {
  q = q.replace(/[()]/g, '').replace(/♭/g, 'b').replace(/♯/g, '#');
  if (/^(m7b5|ø)/.test(q)) return 'm7b5';
  if (/^(dim7|°7|o7)/.test(q)) return 'dim7';
  if (/^(dim|°|o)/.test(q)) return 'dim';
  if (/^(aug|\+)/.test(q)) return 'aug';
  if (/^(maj|M|Δ)/.test(q)) return 'maj7';
  if (/^(m|min|-)/.test(q)) {
    const r = q.replace(/^(min|m|-)/, '');
    if (/^6/.test(r)) return 'm6';
    if (/^(7|9|11|13)/.test(r)) return 'm7';
    return 'm';
  }
  if (/^7sus/.test(q)) return '7sus4';
  if (/^sus2/.test(q)) return 'sus2';
  if (/^sus/.test(q)) return 'sus4';
  if (/^(add9|add2|2$)/.test(q)) return 'add9';
  if (/^6/.test(q)) return '6';
  if (/^9/.test(q)) return '9';
  if (/^(7|11|13)/.test(q)) return '7';
  return '';
}

/** 找出最好按的指型：回傳 frets 陣列（-1＝不彈） */
export function voicing(chordName, inst) {
  const c = parseChord(chordName);
  if (!c) return null;
  const table = inst === 'ukulele' ? UKULELE : GUITAR;
  const fam = family(c.quality);
  const shapes = table[fam] || table[fam.startsWith('m') ? 'm' : ''];
  let best = null;
  for (const sh of shapes) {
    const [rootName, pat] = sh.split(' ');
    // 減七與增三和弦是對稱的，每 3／4 格重複一次，可以移回低把位
    const period = fam === 'dim7' ? 3 : fam === 'aug' ? 4 : 12;
    const n = ((c.root - pcOf(rootName) + 12) % 12) % period;
    const frets = [...pat].map((ch) => (ch === 'x' ? -1 : +ch + n));
    const played = frets.filter((f) => f >= 0);
    const hi = Math.max(...played);
    // 越低把位越好；同把位時偏好有空弦的開放指型
    const score = hi * 10 + (n === 0 ? 0 : 3);
    if (!best || score < best.score) best = { frets, score };
  }
  if (best && inst === 'ukulele' && Math.max(...best.frets) > 5) {
    const alt = searchUke(c.root, fam);
    if (alt && Math.max(...alt) < Math.max(...best.frets)) return alt;
  }
  return best && best.frets;
}

// 各種和弦的組成音（相對根音的半音數）
const TONES = { '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], sus4: [0, 5, 7], sus2: [0, 2, 7],
  '7sus4': [0, 5, 7, 10], dim: [0, 3, 6], dim7: [0, 3, 6, 9], aug: [0, 4, 8], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], 9: [0, 4, 7, 10, 2],
  add9: [0, 4, 7, 2], m7b5: [0, 3, 6, 10] };
const UKE_TUNING = [7, 0, 4, 9];

/** 烏克麗麗：表裡的指型太高把位時，直接搜尋 4 格內按得到的組合 */
function searchUke(root, fam) {
  const tones = TONES[fam] || TONES[''];
  const allowed = new Set(tones.map((t) => (t + root) % 12));
  // 5 個音以上時省略五度
  const need = new Set((tones.length > 4 ? tones.filter((t) => t !== 7) : tones).map((t) => (t + root) % 12));
  let best = null;
  for (let p = 1; p <= 12 && !best; p++) {
    const opts = [0, p, p + 1, p + 2, p + 3];
    for (const a of opts) for (const b of opts) for (const c2 of opts) for (const d of opts) {
      const f = [a, b, c2, d];
      const pcs = f.map((v, i) => (UKE_TUNING[i] + v) % 12);
      if (pcs.some((x) => !allowed.has(x))) continue;
      if ([...need].some((x) => !pcs.includes(x))) continue;
      const score = f.reduce((s, v) => s + v, 0);
      if (!best || score < best.score) best = { f, score };
    }
  }
  return best && best.f;
}

/**
 * 和弦圖區塊（接在譜的最後面）
 * names：已轉好調、要顯示的和弦（字母）；inst：guitar | ukulele
 */
export function diagramBlocks(names, inst, colW, scale = 1) {
  const list = [...new Set(names)].filter((n) => voicing(n, inst)).slice(0, 24);
  if (!list.length) return [];
  const strings = inst === 'ukulele' ? 4 : 6;
  const gap = Math.round(17 * scale);
  const fretH = Math.round(22 * scale);
  const frets = 5;
  const gridW = gap * (strings - 1);
  const cellW = gridW + Math.round(56 * scale);
  const perRow = Math.max(1, Math.floor(colW / cellW));
  const nameH = Math.round(34 * scale);
  const markH = Math.round(18 * scale);
  const rowH = nameH + markH + fretH * frets + Math.round(26 * scale);
  const blocks = [];
  const titleH = Math.round(54 * scale);
  blocks.push({
    h: titleH,
    draw(c, x, y) {
      c.strokeStyle = COLORS.rule;
      c.lineWidth = 2;
      c.beginPath(); c.moveTo(x, y + 14 * scale); c.lineTo(x + colW, y + 14 * scale); c.stroke();
      c.font = fontChord(Math.round(20 * scale));
      c.fillStyle = COLORS.muted;
      c.fillText(inst === 'ukulele' ? '烏克麗麗和弦' : '吉他和弦', x, y + 44 * scale);
    },
  });
  for (let i = 0; i < list.length; i += perRow) {
    const row = list.slice(i, i + perRow);
    blocks.push({
      h: rowH,
      draw(c, x, y) {
        row.forEach((name, k) => {
          const f = voicing(name, inst);
          const played = f.filter((v) => v > 0);
          const hi = played.length ? Math.max(...played) : 0;
          const lo = played.length ? Math.min(...played) : 1;
          const start = hi <= frets ? 1 : lo;
          const gx = x + k * cellW + Math.round(22 * scale);
          const gy = y + nameH + markH;
          // 名稱
          c.font = fontChord(Math.round(24 * scale));
          c.fillStyle = COLORS.chord;
          c.textAlign = 'center';
          c.fillText(pretty(name), gx + gridW / 2, y + Math.round(26 * scale));
          // 格線
          c.strokeStyle = COLORS.ink;
          c.lineWidth = Math.max(1, 1.4 * scale);
          for (let s = 0; s < strings; s++) { c.beginPath(); c.moveTo(gx + s * gap, gy); c.lineTo(gx + s * gap, gy + fretH * frets); c.stroke(); }
          for (let r = 0; r <= frets; r++) { c.beginPath(); c.moveTo(gx, gy + r * fretH); c.lineTo(gx + gridW, gy + r * fretH); c.stroke(); }
          if (start === 1) { c.lineWidth = 5 * scale; c.beginPath(); c.moveTo(gx - 1, gy); c.lineTo(gx + gridW + 1, gy); c.stroke(); }
          else {
            c.font = fontNum(Math.round(15 * scale));
            c.fillStyle = COLORS.muted;
            c.textAlign = 'right';
            c.fillText(`${start}fr`, gx - 5 * scale, gy + fretH * 0.7);
          }
          // 空弦 o、不彈 x、按弦點
          c.textAlign = 'center';
          f.forEach((v, s) => {
            const sx = gx + s * gap;
            if (v < 0 || v === 0) {
              c.font = fontNum(Math.round(14 * scale));
              c.fillStyle = COLORS.ink;
              c.fillText(v < 0 ? '×' : '○', sx, gy - 5 * scale);
              return;
            }
            const r = v - start;
            c.fillStyle = COLORS.ink;
            c.beginPath();
            c.arc(sx, gy + (r + 0.5) * fretH, Math.min(gap, fretH) * 0.36, 0, Math.PI * 2);
            c.fill();
          });
          c.textAlign = 'left';
        });
      },
    });
  }
  return blocks;
}
