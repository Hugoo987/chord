// 由 ABC 繪製簡譜（數字不隨轉調改變，只改 1=X 與和弦）
import { COLORS, fontChord, fontLyric, fontNum } from './render.js';
import { mod12, pretty } from './theory.js';

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const LETTERS = 'CDEFGAB';
const EPS = 1e-6;

/** 把解析後的音符轉為簡譜記號 */
export function toJianpuModel(parsed) {
  const key = parsed.key;
  const majorLetter = key.majorName[0];
  const li = LETTERS.indexOf(majorLetter);
  // 選擇參考八度，讓點最少
  const notes = parsed.measures.flatMap((m) => m.notes.filter((n) => !n.rest));
  let best = 4, bestScore = Infinity;
  for (const o of [3, 4, 5]) {
    const ref = o * 7 + li;
    const score = notes.reduce((a, n) => a + Math.abs(Math.floor((n.step - ref) / 7)), 0);
    if (score < bestScore) { bestScore = score; best = o; }
  }
  const den = parsed.meter.den;
  const base = den === 2 ? 1 / 4 : 1 / den; // 一拍的時值（以全音符為 1）

  const measures = parsed.measures.map((m) => {
    let pos = 0;
    const toks = [];
    for (const n of m.notes) {
      if (n.invisible) { pos += n.dur / base; continue; }
      const q = n.dur / base;
      let digit = '0', dots = 0, acc = '';
      if (!n.rest) {
        const nk = n.key || key;
        const nli = LETTERS.indexOf(nk.majorName[0]);
        const ref = best * 7 + nli;
        const rel = n.step - ref;
        const deg = ((rel % 7) + 7) % 7;
        dots = Math.floor(rel / 7);
        digit = String(deg + 1);
        const expected = mod12(nk.majorPc + MAJOR[deg]);
        const diff = mod12(n.pc - expected);
        acc = { 1: '♯', 2: '𝄪', 11: '♭', 10: '𝄫' }[diff] || '';
      }
      const { under, dot, dashes } = splitDuration(q);
      toks.push({ kind: 'note', note: n, digit, dots, acc, under, dot, pos, beat: Math.floor(pos + EPS), chord: n.chord, lyrics: n.lyrics || [] });
      for (let d = 0; d < dashes; d++) toks.push({ kind: 'dash', pos, beat: -1 });
      pos += q;
    }
    return { m, toks };
  });
  return { measures, base, refOctave: best };
}

function splitDuration(q) {
  // 回傳 底線數、附點、延長線數
  if (q >= 1 - EPS) {
    const whole = Math.floor(q + EPS);
    const frac = q - whole;
    if (Math.abs(frac - 0.5) < EPS) return { under: 0, dot: whole === 1, dashes: whole - 1 };
    return { under: 0, dot: false, dashes: Math.max(0, Math.round(q) - 1) };
  }
  // 短於一拍
  for (let u = 1; u <= 4; u++) {
    const v = Math.pow(0.5, u);
    if (Math.abs(q - v) < EPS) return { under: u, dot: false, dashes: 0 };
    if (Math.abs(q - v * 1.5) < EPS) return { under: u, dot: true, dashes: 0 };
  }
  // 三連音等：取最接近的底線數
  const u = Math.max(1, Math.round(-Math.log2(q)));
  return { under: u, dot: false, dashes: 0 };
}

/**
 * 產生簡譜列區塊
 * opts: {scale, colW, tx: 和弦轉調函式}
 */
export function jianpuBlocks(model, opts) {
  const s = opts.scale;
  const numPx = Math.round(40 * s);
  const chordPx = Math.round(24 * s);
  const lyricPx = Math.round(26 * s);
  const tokMin = numPx * 0.95;
  const ctx = document.createElement('canvas').getContext('2d');
  const verses = Math.max(1, ...model.measures.flatMap((mm) => mm.toks.map((t) => (t.lyrics ? t.lyrics.length : 0))));
  const hasLyrics = model.measures.some((mm) => mm.toks.some((t) => t.lyrics && t.lyrics.some((l) => l && l.t)));
  const hasChords = model.measures.some((mm) => mm.toks.some((t) => t.chord));
  const hasEnding = model.measures.some((mm) => mm.m.ending);

  // 計算每個記號寬度
  for (const mm of model.measures) {
    mm.w = 0;
    for (const t of mm.toks) {
      let w = tokMin;
      if (t.kind === 'note') {
        if (t.dot) w += numPx * 0.3;
        if (t.acc) w += numPx * 0.35;
        ctx.font = fontLyric(lyricPx);
        for (const l of t.lyrics) if (l && l.t) w = Math.max(w, ctx.measureText(l.t).width + lyricPx * 0.35);
        if (t.chord) {
          ctx.font = fontChord(chordPx);
          t.chordW = ctx.measureText(pretty(opts.tx(t.chord))).width + chordPx * 0.4;
        }
      }
      t.w = w;
      mm.w += w;
    }
    // 和弦太寬時加寬
    let acc = 0;
    mm.toks.forEach((t, i) => {
      if (t.chordW) {
        let span = 0;
        for (let j = i; j < mm.toks.length && (j === i || !mm.toks[j].chord); j++) span += mm.toks[j].w;
        if (t.chordW > span) { t.w += t.chordW - span; mm.w += t.chordW - span; }
      }
      acc += t.w;
    });
    mm.pad = tokMin * 0.45;
    mm.w += mm.pad * 2;
  }

  // 依寬度排成列
  const rows = [];
  let row = [];
  let rw = 0;
  for (const mm of model.measures) {
    if (row.length && rw + mm.w > opts.colW) { rows.push(row); row = []; rw = 0; }
    row.push(mm);
    rw += mm.w;
  }
  if (row.length) rows.push(row);

  // 垂直配置
  const endingH = hasEnding ? Math.round(22 * s) : 0;
  const chordH = hasChords ? Math.round(chordPx * 1.35) : 0;
  const upH = Math.round(26 * s);
  const baseY = endingH + chordH + upH + numPx * 0.78;
  const underH = Math.round(36 * s);
  const lyrH = hasLyrics ? Math.round(lyricPx * 1.4) * verses : 0;
  const rowH = Math.round(baseY + underH + lyrH + 22 * s);

  // 整首所有音符的全域順序（畫連結線、圓滑線用）
  const order = [];
  model.measures.forEach((mm) => mm.toks.forEach((t) => { if (t.kind === 'note') order.push(t); }));
  order.forEach((t, i) => { t.gi = i; });

  return rows.map((r, ri) => {
    const natural = r.reduce((a, mm) => a + mm.w, 0);
    const isLast = ri === rows.length - 1;
    let stretch = (opts.colW - natural) / natural;
    if (isLast && stretch > 0.35) stretch = 0;
    const k = 1 + Math.max(0, stretch);
    return {
      h: rowH,
      draw(c, x0, y0) {
        // 先決定每個記號 x
        let x = x0;
        const placed = [];
        for (const mm of r) {
          const mx = x;
          x += mm.pad * k;
          for (const t of mm.toks) {
            t.x = x; t.cx = x + (t.acc ? numPx * 0.35 : 0) + numPx * 0.3;
            x += t.w * k;
            placed.push(t);
          }
          x += mm.pad * k;
          mm.x0 = mx; mm.x1 = x;
        }
        const by = y0 + baseY;
        const inRow = new Set(placed);
        for (const mm of r) {
          // 反覆結尾括號
          if (mm.m.ending) {
            c.strokeStyle = COLORS.ink; c.lineWidth = 1.6 * s;
            c.beginPath();
            c.moveTo(mm.x0 + 2, y0 + endingH + chordH * 0.2 + 12 * s);
            c.lineTo(mm.x0 + 2, y0 + 4 * s);
            c.lineTo(mm.x1 - 6 * s, y0 + 4 * s);
            c.stroke();
            c.font = fontNum(Math.round(16 * s)); c.fillStyle = COLORS.ink;
            c.fillText(mm.m.ending + '.', mm.x0 + 6 * s, y0 + 20 * s);
          }
          for (const t of mm.toks) drawToken(c, t, by);
          drawUnderlines(c, mm.toks, by, k);
          // 小節線
          drawBar(c, mm.m.barRight, mm.x1, by, numPx, s);
          if (mm.m.barLeft === '|:') drawBar(c, '|:', mm.x0, by, numPx, s);
        }
        // 連結線與圓滑線
        c.strokeStyle = COLORS.ink; c.lineWidth = 1.6 * s;
        const arcY = by - numPx * 0.78 - 4 * s;
        for (const t of placed) {
          if (t.kind !== 'note') continue;
          if (t.note.tieStart) {
            const nx = order[t.gi + 1];
            const x2 = nx && inRow.has(nx) ? nx.cx : x0 + opts.colW;
            arc(c, t.cx, x2, arcY - (t.dots > 0 ? t.dots * 7 * s : 0), s);
          }
          if (t.note.tieEnd) {
            const pv = order[t.gi - 1];
            if (!pv || !inRow.has(pv)) arc(c, x0, t.cx, arcY, s);
          }
          if (t.note.slurStart) {
            // 找對應結束
            let depth = 0;
            for (let j = t.gi; j < order.length; j++) {
              const u = order[j];
              depth += (u.note.slurStart || 0);
              depth -= (u.note.slurEnd || 0);
              if (depth <= 0 && j > t.gi) {
                const x2 = inRow.has(u) ? u.cx : x0 + opts.colW;
                arc(c, t.cx, x2, arcY - 10 * s, s);
                break;
              }
            }
          }
          if (t.note.tupletStart) {
            c.font = `italic ${fontNum(Math.round(15 * s))}`;
            c.fillStyle = COLORS.ink;
            c.fillText(String(t.note.tupletStart), t.cx + numPx * 0.3, arcY - 8 * s);
          }
        }
        // 和弦
        if (hasChords) {
          c.font = fontChord(chordPx); c.fillStyle = COLORS.chord;
          for (const t of placed) if (t.chord) c.fillText(pretty(opts.tx(t.chord)), t.x, y0 + endingH + chordPx);
        }
        // 歌詞
        if (hasLyrics) {
          c.font = fontLyric(lyricPx); c.fillStyle = COLORS.ink;
          c.textAlign = 'center';
          for (const t of placed) {
            if (t.kind !== 'note') continue;
            t.lyrics.forEach((l, v) => {
              if (!l || !l.t) return;
              c.fillText(l.t, t.cx, by + underH + lyricPx * 1.05 + v * Math.round(lyricPx * 1.4));
            });
          }
          c.textAlign = 'left';
        }
      },
    };
  });

  function drawToken(c, t, by) {
    c.fillStyle = COLORS.ink;
    if (t.kind === 'dash') {
      c.fillRect(t.x + numPx * 0.15, by - numPx * 0.32, numPx * 0.5, Math.max(2, 3 * s));
      return;
    }
    let x = t.x;
    if (t.acc) {
      c.font = fontNum(Math.round(numPx * 0.5));
      c.fillText(t.acc, x, by - numPx * 0.42);
      x += numPx * 0.35;
    }
    c.font = fontNum(numPx);
    c.fillText(t.digit, x, by);
    const dw = c.measureText(t.digit).width;
    const cx = x + dw / 2;
    t.cx = cx;
    if (t.dot) {
      c.beginPath(); c.arc(x + dw + numPx * 0.16, by - numPx * 0.3, numPx * 0.07, 0, Math.PI * 2); c.fill();
    }
    // 高八度點
    for (let i = 0; i < t.dots; i++) {
      c.beginPath(); c.arc(cx, by - numPx * 0.98 - i * 8 * s, numPx * 0.075, 0, Math.PI * 2); c.fill();
    }
    // 低八度點（在底線下方）
    for (let i = 0; i < -t.dots; i++) {
      const yy = by + 8 * s + t.under * 6 * s + 6 * s + i * 8 * s;
      c.beginPath(); c.arc(cx, yy, numPx * 0.075, 0, Math.PI * 2); c.fill();
    }
  }

  function drawUnderlines(c, toks, by) {
    const notes = toks.filter((t) => t.kind === 'note');
    for (let level = 1; level <= 4; level++) {
      let start = null, prev = null;
      const flush = () => {
        if (start) {
          const x1 = start.x + (start.acc ? numPx * 0.35 : 0) - 1 * s;
          const lastDigitW = numPx * 0.58;
          const x2 = prev.x + (prev.acc ? numPx * 0.35 : 0) + lastDigitW + (prev.dot ? numPx * 0.3 : 0);
          c.fillRect(x1, by + 6 * s + (level - 1) * 6 * s, x2 - x1, Math.max(1.5, 2.2 * s));
        }
        start = null;
      };
      for (const t of notes) {
        if (t.under >= level && start && t.beat === start.beat) { prev = t; continue; }
        flush();
        if (t.under >= level) { start = t; prev = t; }
      }
      flush();
    }
  }
}

function arc(c, x1, x2, y, s) {
  const w = x2 - x1;
  if (w < 4) return;
  c.beginPath();
  c.moveTo(x1, y);
  c.quadraticCurveTo((x1 + x2) / 2, y - Math.min(16 * s, 6 * s + w * 0.12), x2, y);
  c.stroke();
}

function drawBar(c, kind, x, by, numPx, s) {
  const top = by - numPx * 0.85;
  const h = numPx * 1.05;
  c.fillStyle = COLORS.ink;
  const thin = Math.max(1.5, 2 * s);
  const thick = Math.max(4, 5 * s);
  const dots = (xx) => {
    c.beginPath(); c.arc(xx, top + h * 0.35, 3 * s, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(xx, top + h * 0.65, 3 * s, 0, Math.PI * 2); c.fill();
  };
  switch (kind) {
    case '||': c.fillRect(x - 6 * s, top, thin, h); c.fillRect(x, top, thin, h); break;
    case '|]': c.fillRect(x - 8 * s, top, thin, h); c.fillRect(x - 3 * s, top, thick, h); break;
    case ':|': c.fillRect(x - 8 * s, top, thin, h); c.fillRect(x - 3 * s, top, thick, h); dots(x - 15 * s); break;
    case '::': c.fillRect(x - 2 * s, top, thick, h); dots(x - 9 * s); dots(x + 9 * s); break;
    case '|:': c.fillRect(x, top, thick, h); c.fillRect(x + 7 * s, top, thin, h); dots(x + 15 * s); break;
    default: c.fillRect(x - 1, top, thin, h);
  }
}
