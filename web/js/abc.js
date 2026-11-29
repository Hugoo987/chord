// ABC 解析（給簡譜繪製與檢查用）、連結線歌詞修正、拍數檢查、轉調
import { isChord, transposeChord, mod12 } from './theory.js';

const LETTERS = 'CDEFGAB';
const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
const LETTER_FIFTHS = { F: -1, C: 0, G: 1, D: 2, A: 3, E: 4, B: 5 };
const MODE_OFFSET = { '': 0, maj: 0, ion: 0, mix: -1, dor: -2, m: -3, min: -3, aeo: -3, phr: -4, loc: -5, lyd: 1 };
const CIRCLE = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];

/** 解析 K: 欄位 */
export function parseAbcKey(k) {
  const s = String(k || 'C').trim();
  if (/^none/i.test(s)) return { fifths: 0, minor: false, tonicPc: 0, tonicName: 'C', majorName: 'C', majorPc: 0, mode: '' };
  const m = /^([A-G])([#b]?)\s*([a-zA-Z]*)/.exec(s);
  if (!m) return parseAbcKey('C');
  const modeWord = (m[3] || '').toLowerCase();
  let mode = '';
  if (modeWord === 'm' || modeWord.startsWith('min')) mode = 'm';
  else if (modeWord.length >= 3) mode = modeWord.slice(0, 3);
  if (/^(clef|bass|treble|alto|tenor|transpose|middle|octave|stafflines)/.test(modeWord)) mode = '';
  if (!(mode in MODE_OFFSET)) mode = '';
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const fifths = LETTER_FIFTHS[m[1]] + 7 * acc + MODE_OFFSET[mode];
  const tonicPc = mod12(LETTER_PC[LETTERS.indexOf(m[1])] + acc);
  const majorName = CIRCLE[Math.max(0, Math.min(14, fifths + 7))];
  const majorPc = mod12(fifths * 7);
  return { fifths, minor: mode === 'm' || mode === 'aeo', mode, tonicPc, tonicName: m[1] + m[2], majorName, majorPc };
}

/** 依調號回傳每個字母的預設升降 */
function keyAccidentals(fifths) {
  const acc = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
  if (fifths > 0) for (let i = 0; i < Math.min(7, fifths); i++) acc['FCGDAEB'[i]] = 1;
  if (fifths < 0) for (let i = 0; i < Math.min(7, -fifths); i++) acc['BEADGCF'[i]] = -1;
  return acc;
}

function parseFrac(s, def) {
  const m = /^(\d+)\/(\d+)$/.exec(String(s || '').trim());
  if (m) return +m[1] / +m[2];
  if (/^C\|?$/.test(String(s).trim())) return String(s).trim() === 'C|' ? 1 : 1;
  return def;
}

function meterOf(s) {
  const t = String(s || '').trim();
  if (t === 'C') return { num: 4, den: 4, text: '4/4' };
  if (t === 'C|') return { num: 2, den: 2, text: '2/2' };
  const m = /^(\d+)\/(\d+)/.exec(t);
  if (m) return { num: +m[1], den: +m[2], text: `${m[1]}/${m[2]}` };
  return { num: 4, den: 4, text: '4/4' };
}

/** 把 ABC 拆成表頭與內文行 */
export function splitAbc(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const head = [];
  const body = [];
  let inBody = false;
  for (const line of lines) {
    if (!inBody) {
      head.push(line);
      if (/^K:/.test(line)) inBody = true;
    } else body.push(line);
  }
  return { head, body };
}

export function headerField(text, f) {
  const re = new RegExp('^' + f + ':\\s*(.*)$', 'm');
  const m = re.exec(text || '');
  return m ? m[1].trim() : '';
}

/**
 * 解析 ABC 為小節結構
 */
export function parseAbc(text) {
  const src = String(text || '').replace(/\r/g, '');
  const title = headerField(src, 'T');
  let keyStr = headerField(src, 'K') || 'C';
  let meter = meterOf(headerField(src, 'M') || '4/4');
  const Lh = headerField(src, 'L');
  let unit = Lh ? parseFrac(Lh, 1 / 8) : (meter.num / meter.den < 0.75 ? 1 / 16 : 1 / 8);
  const tempo = headerField(src, 'Q');
  const composer = headerField(src, 'C');
  let key = parseAbcKey(keyStr);
  const firstKey = key;

  const { body } = splitAbc(src);
  const measures = [];
  let cur = newMeasure();
  let musicLine = 0;
  let pendingChord = null;
  let tuplet = null; // {left, factor}
  let pendingBroken = null; // 下個音的倍率
  let lastNote = null;
  let barAcc = {};
  let keyAcc = keyAccidentals(key.fifths);
  let pendingTie = false;
  let slurDepth = 0;
  let pendingSlurStart = 0;
  let spaceBefore = false;
  // 歌詞分組：自上次 w: 以來的音
  let groupNotes = [];
  let groupHasLyrics = false;
  const lyricGroups = [];

  function newMeasure() {
    return { notes: [], barRight: '|', barLeft: '', ending: '', line: 0, meter: null };
  }
  function pushMeasure(bar) {
    cur.barRight = bar;
    cur.line = musicLine;
    cur.meter = meter;
    if (cur.notes.length || measures.length === 0 || bar !== '|') {
      if (cur.notes.length || cur.barLeft || bar.includes(':') || bar === '||' || bar === '|]') measures.push(cur);
    }
    const nm = newMeasure();
    if (bar.endsWith(':') || bar === '::') nm.barLeft = '|:';
    cur = nm;
    barAcc = {};
  }

  for (const rawLine of body) {
    const line = rawLine.replace(/%.*$/, '');
    if (!line.trim()) continue;
    const field = /^([A-Za-z]):\s*(.*)$/.exec(line);
    if (field) {
      const [, f, v] = field;
      if (f === 'w') {
        lyricGroups.push({ notes: groupNotes, text: v });
        groupHasLyrics = true;
      } else {
        if (groupHasLyrics) { groupNotes = []; groupHasLyrics = false; }
        if (f === 'K') { key = parseAbcKey(v); keyAcc = keyAccidentals(key.fifths); }
        else if (f === 'M') meter = meterOf(v);
        else if (f === 'L') unit = parseFrac(v, unit);
      }
      continue;
    }
    if (groupHasLyrics) { groupNotes = []; groupHasLyrics = false; }
    let i = 0;
    const s = line;
    while (i < s.length) {
      const ch = s[i];
      // 和弦或註解
      if (ch === '"') {
        const j = s.indexOf('"', i + 1);
        const content = j < 0 ? s.slice(i + 1) : s.slice(i + 1, j);
        i = j < 0 ? s.length : j + 1;
        if (!/^[\^_<>@]/.test(content)) pendingChord = content;
        continue;
      }
      if (ch === '!' || ch === '+') {
        const j = s.indexOf(ch, i + 1);
        if (j > i) { i = j + 1; continue; }
        i++; continue;
      }
      if (ch === '{') { const j = s.indexOf('}', i); i = j < 0 ? s.length : j + 1; continue; } // 倚音略過
      if (ch === '[' && /^\[[A-Za-z]:/.test(s.slice(i))) {
        const j = s.indexOf(']', i);
        const inner = s.slice(i + 1, j < 0 ? s.length : j);
        const [f, ...rest] = inner.split(':');
        const v = rest.join(':');
        if (f === 'K') { key = parseAbcKey(v); keyAcc = keyAccidentals(key.fifths); }
        else if (f === 'M') meter = meterOf(v);
        else if (f === 'L') unit = parseFrac(v, unit);
        i = j < 0 ? s.length : j + 1;
        continue;
      }
      if (ch === '[' && /^\[\d/.test(s.slice(i))) { // 反覆結尾 [1
        const m = /^\[(\d[\d,\-]*)/.exec(s.slice(i));
        cur.ending = m[1];
        i += m[0].length; continue;
      }
      // 小節線
      const bm = /^(\|\]|\|\||\|:|:\|\]|:\|\||:\|\d?|::|\[\||\|\d?)/.exec(s.slice(i));
      if (bm && (ch === '|' || ch === ':' || (ch === '[' && s[i + 1] === '|'))) {
        let tok = bm[1];
        let ending = '';
        const em = /(\d)$/.exec(tok);
        if (em) { ending = em[1]; tok = tok.slice(0, -1); }
        if (tok === '[|') tok = '||';
        if (tok === ':|]' || tok === ':||') tok = ':|';
        if (tok === '|:' ) {
          // 開始反覆：若目前小節為空，標記左側
          if (!cur.notes.length) { cur.barLeft = '|:'; i += bm[1].length; continue; }
          pushMeasure('|'); cur.barLeft = '|:';
        } else pushMeasure(tok);
        if (ending) cur.ending = ending;
        i += bm[1].length;
        // 小節線後的 [1 / 1
        const em2 = /^\s*\[?(\d)(?![\/\d])/.exec(s.slice(i));
        if (em2 && !ending && /^\s*\[\d/.test(s.slice(i))) { cur.ending = em2[1]; i += em2[0].length; }
        continue;
      }
      if (ch === '(') {
        const tm = /^\((\d)(?::(\d)?)?(?::(\d))?/.exec(s.slice(i));
        if (tm) {
          const p = +tm[1];
          const q = tm[2] ? +tm[2] : ({ 2: 3, 3: 2, 4: 3, 6: 2, 8: 3 }[p] || 2);
          const r = tm[3] ? +tm[3] : p;
          tuplet = { left: r, factor: q / p, total: r, label: p };
          i += tm[0].length; continue;
        }
        pendingSlurStart++; slurDepth++; i++; continue;
      }
      if (ch === ')') {
        if (lastNote) lastNote.slurEnd = (lastNote.slurEnd || 0) + 1;
        slurDepth = Math.max(0, slurDepth - 1); i++; continue;
      }
      if (ch === '-') { if (lastNote) lastNote.tieStart = true; pendingTie = true; i++; continue; }
      if (ch === '>' || ch === '<') {
        let n = 0; while (s[i] === ch) { n++; i++; }
        const big = 2 - Math.pow(0.5, n);
        const small = Math.pow(0.5, n);
        if (lastNote) {
          lastNote.dur *= ch === '>' ? big : small;
          pendingBroken = ch === '>' ? small : big;
        }
        continue;
      }
      if (ch === ' ' || ch === '\t') { spaceBefore = true; i++; continue; }
      if (ch === '\\') { i++; continue; }
      // 音符、休止符、和弦音 [CEG]
      const nm = /^((?:\^\^|__|\^|_|=)?)([A-Ga-g])([',]*)|^([zxZX])|^\[((?:(?:\^\^|__|\^|_|=)?[A-Ga-g][',]*[\d\/]*)+)\]/.exec(s.slice(i));
      if (nm) {
        i += nm[0].length;
        let len = '';
        const lm = /^(\d*)(\/*)(\d*)/.exec(s.slice(i));
        if (lm) { len = lm[0]; i += len.length; }
        // 連結線後的 '-' 也可能在時值後
        let note;
        if (nm[4]) {
          const Z = nm[4] === 'Z' || nm[4] === 'X';
          let d = lenValue(len) * unit;
          if (Z) d = (lenValue(len) || 1) * meter.num / meter.den;
          note = { rest: true, dur: d, invisible: nm[4].toLowerCase() === 'x', multi: Z };
        } else {
          let acc = nm[1], letter = nm[2], oct = nm[3];
          if (nm[5]) {
            // 取和弦最高音
            const parts = [...nm[5].matchAll(/((?:\^\^|__|\^|_|=)?)([A-Ga-g])([',]*)([\d\/]*)/g)];
            const top = parts[parts.length - 1];
            acc = top[1]; letter = top[2]; oct = top[3];
            if (!len && top[4]) len = top[4];
          }
          const L = letter.toUpperCase();
          let octave = letter === L ? 4 : 5;
          for (const c of oct) octave += c === "'" ? 1 : -1;
          const accKey = L + octave;
          let alter;
          if (acc) {
            alter = { '^': 1, '^^': 2, '_': -1, '__': -2, '=': 0 }[acc];
            barAcc[accKey] = alter;
          } else if (accKey in barAcc) alter = barAcc[accKey];
          else alter = keyAcc[L];
          const step = octave * 7 + LETTERS.indexOf(L);
          const pc = mod12(LETTER_PC[LETTERS.indexOf(L)] + alter);
          note = { rest: false, letter: L, octave, step, alter, pc, midi: (octave + 1) * 12 + LETTER_PC[LETTERS.indexOf(L)] + alter, dur: lenValue(len) * unit, explicitAcc: acc || '' };
        }
        if (pendingBroken) { note.dur *= pendingBroken; pendingBroken = null; }
        if (tuplet) {
          note.dur *= tuplet.factor;
          if (tuplet.left === tuplet.total) note.tupletStart = tuplet.label;
          tuplet.left--;
          if (tuplet.left === 0) { note.tupletEnd = true; tuplet = null; }
        }
        if (pendingChord != null) { note.chord = pendingChord; pendingChord = null; }
        if (pendingTie && !note.rest) note.tieEnd = true;
        pendingTie = false;
        if (pendingSlurStart) { note.slurStart = pendingSlurStart; pendingSlurStart = 0; }
        note.spaceBefore = spaceBefore;
        spaceBefore = false;
        note.key = key;
        note.lyrics = [];
        // '-' 緊接時值
        if (s[i] === '-') { note.tieStart = true; pendingTie = true; i++; }
        cur.notes.push(note);
        if (!note.rest) groupNotes.push(note);
        lastNote = note;
        continue;
      }
      i++; // 不認得的字元略過
    }
    // 行尾：換新的一行（音樂行）
    if (cur.notes.length) { /* 行尾未加小節線時，延續到下一行 */ }
    if (!/\\\s*$/.test(line)) {
      if (measures.length) measures[measures.length - 1].lineEnd = true;
      musicLine++;
    }
  }
  if (cur.notes.length) { pushMeasure('|]'); }
  if (measures.length) measures[measures.length - 1].lineEnd = true;

  // 套用歌詞
  const lyricIssues = [];
  let verseIdxByGroup = new Map();
  for (const g of lyricGroups) {
    const v = verseIdxByGroup.get(g.notes) || 0;
    verseIdxByGroup.set(g.notes, v + 1);
    const res = alignLyrics(g.notes, g.text, v, measures);
    if (res.syllables !== res.slots) lyricIssues.push({ notes: g.notes, ...res, verse: v });
  }

  measures.forEach((m, idx) => { m.number = idx + 1; });
  return { title, composer, tempo, key: firstKey, keyStr, meter: measures[0]?.meter || meter, unit, measures, lyricIssues };
}

function lenValue(len) {
  if (!len) return 1;
  const m = /^(\d*)(\/*)(\d*)$/.exec(len);
  if (!m) return 1;
  const num = m[1] ? +m[1] : 1;
  if (!m[2]) return num;
  const den = m[3] ? +m[3] : Math.pow(2, m[2].length);
  return num / den;
}

/** 解析一行 w: 為音節陣列（含 "|"、"_"、"*" 等控制記號） */
export function lyricTokens(text) {
  const toks = [];
  let buf = '';
  const s = String(text);
  const flush = (sep) => { if (buf) { toks.push({ t: buf, sep }); buf = ''; } };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '-') { buf += '-'; i++; continue; }
    if (c === ' ' || c === '\t') { flush(' '); continue; }
    if (c === '-') {
      if (buf) flush('-');
      else if (toks.length && toks[toks.length - 1].sep === '-' ) toks.push({ t: '', sep: '-' }); // 連續 '-' 表示跳一個音
      else if (toks.length) toks[toks.length - 1].sep = '-';
      continue;
    }
    if (c === '_' || c === '*' || c === '|') { flush(' '); toks.push({ t: c, sep: ' ' }); continue; }
    if (c === '~') { buf += ' '; continue; }
    // 中文字：每個字是一個音節（模型通常以空白分隔，這裡保險處理）
    buf += c;
  }
  flush(' ');
  return toks;
}

function alignLyrics(notes, text, verse, measures) {
  const toks = lyricTokens(text);
  let ni = 0;
  let syllables = 0;
  let lastWithText = null;
  for (const tk of toks) {
    if (tk.t === '|') {
      // 跳到下一小節的第一個音
      if (ni > 0 && ni < notes.length) {
        const curIdx = measureOf(notes[ni - 1], measures);
        while (ni < notes.length && measureOf(notes[ni], measures) === curIdx) ni++;
      }
      continue;
    }
    if (ni >= notes.length) { syllables++; continue; }
    const n = notes[ni];
    if (tk.t === '_') { n.lyrics[verse] = { t: '', hold: true }; ni++; syllables++; continue; }
    if (tk.t === '*' || tk.t === '') { n.lyrics[verse] = { t: '' }; ni++; syllables++; continue; }
    n.lyrics[verse] = { t: tk.t, hyphen: tk.sep === '-' };
    lastWithText = n;
    ni++; syllables++;
  }
  return { syllables, slots: notes.length, lastWithText };
}

function measureOf(note, measures) {
  for (let i = measures.length - 1; i >= 0; i--) if (measures[i].notes.includes(note)) return i;
  return -1;
}

/**
 * 連結線後半音符的歌詞自動補 "_"
 * 依序走過每組音樂行與其 w: 行；遇到 tieEnd 的音而該位置不是 "_" 時插入 "_"
 */
export function fixTieLyrics(text) {
  const src = String(text || '').replace(/\r/g, '');
  const { head, body } = splitAbc(src);
  const out = [];
  let group = []; // 本組音樂行
  let groupClosed = false;
  for (const line of body) {
    if (/^w:/.test(line)) {
      const flags = tieFlagsOf(group.join('\n'));
      out.push('w:' + insertHolds(line.slice(2), flags));
      groupClosed = true;
      continue;
    }
    if (/^[A-Za-z]:/.test(line) || /^%/.test(line) || !line.trim()) { out.push(line); continue; }
    if (groupClosed) { group = []; groupClosed = false; }
    group.push(line);
    out.push(line);
  }
  return [...head, ...out].join('\n');
}

/** 取得一段音樂中每個（非休止）音是否為連結線後半 */
function tieFlagsOf(music) {
  const parsed = parseAbc('X:1\nL:1/8\nK:C\n' + music);
  const flags = [];
  for (const m of parsed.measures) for (const n of m.notes) if (!n.rest) flags.push({ tieEnd: !!n.tieEnd, barStart: m.notes[0] === n });
  return flags;
}

function insertHolds(wtext, flags) {
  const toks = lyricTokens(wtext);
  const out = [];
  let ni = 0;
  for (let k = 0; k < toks.length; k++) {
    const tk = toks[k];
    if (tk.t === '|') { out.push(tk); continue; }
    // 若目前音是連結線後半，且這個記號不是 "_"，先插入 "_"
    while (ni < flags.length && flags[ni].tieEnd && tk.t !== '_') { out.push({ t: '_', sep: ' ' }); ni++; }
    out.push(tk);
    ni++;
  }
  // 結尾仍有連結線後半音
  while (ni < flags.length && flags[ni].tieEnd) { out.push({ t: '_', sep: ' ' }); ni++; }
  let s = '';
  out.forEach((tk, i) => {
    s += tk.t;
    if (i < out.length - 1) s += tk.sep === '-' ? '-' : ' ';
  });
  return ' ' + s.trim();
}

/**
 * 檢查每小節拍數與歌詞數
 * 回傳 [{measure, msg}]
 */
export function checkAbc(text) {
  const issues = [];
  let p;
  try { p = parseAbc(text); } catch (e) { return [{ measure: 0, msg: 'ABC 解析失敗：' + e.message }]; }
  if (!headerField(text, 'K')) issues.push({ measure: 0, msg: '缺少 K: 調號' });
  if (!headerField(text, 'M')) issues.push({ measure: 0, msg: '缺少 M: 拍號' });
  const ms = p.measures;
  ms.forEach((m, idx) => {
    if (!m.notes.length) return;
    if (m.notes.some((n) => n.multi)) return;
    const full = m.meter.num / m.meter.den;
    const sum = m.notes.reduce((a, n) => a + n.dur, 0);
    if (Math.abs(sum - full) < 1e-6) return;
    // 弱起小節（第一小節）與最後一小節允許不足
    const isFirst = idx === 0, isLast = idx === ms.length - 1;
    if ((isFirst || isLast) && sum < full) return;
    // 反覆結尾前後也常見不完整；仍提示
    issues.push({ measure: m.number, msg: `第 ${m.number} 小節：${beatText(sum, m.meter)} 拍，應為 ${beatText(full, m.meter)} 拍` });
  });
  for (const li of p.lyricIssues) {
    const first = li.notes[0];
    const mi = ms.findIndex((m) => m.notes.includes(first));
    const last = li.notes[li.notes.length - 1];
    const mj = ms.findIndex((m) => m.notes.includes(last));
    const verse = li.verse > 0 ? `（第 ${li.verse + 1} 段）` : '';
    issues.push({
      measure: mi + 1,
      msg: `第 ${mi + 1}–${mj + 1} 小節歌詞${verse}：音符 ${li.slots} 個、歌詞 ${li.syllables} 個`,
    });
  }
  return issues;
}

function beatText(wholes, meter) {
  const beats = wholes * meter.den;
  return Number.isInteger(beats) ? String(beats) : beats.toFixed(2).replace(/0+$/, '');
}

/** ABC 內文中的和弦標記依序取出 */
function chordMatches(body) {
  return [...body.matchAll(/"([^"]*)"/g)].filter((m) => !/^[\^_<>@]/.test(m[1]) && isChord(m[1]));
}

/**
 * 轉調 ABC 文字：音符用 abcjs strTranspose，和弦由本程式依升降偏好重拼
 */
export function transposeAbcText(text, semis, flat, ABCJS) {
  if (!semis) return reSpellChords(text, 0, flat);
  let out;
  try {
    const vis = ABCJS.renderAbc('*', text)[0];
    out = ABCJS.strTranspose(text, [vis], semis);
  } catch (e) {
    console.warn('strTranspose 失敗', e);
    return null;
  }
  // 用原文的和弦重新拼寫（確保升降一致）
  const orig = chordMatches(splitAbc(text).body.join('\n')).map((m) => transposeChord(m[1], semis, flat));
  const sp = splitAbc(out);
  let k = 0;
  const body = sp.body.join('\n').replace(/"([^"]*)"/g, (all, c) => {
    if (/^[\^_<>@]/.test(c) || !isChord(c)) return all;
    const r = orig[k++];
    return r ? `"${r}"` : all;
  });
  return [...sp.head, body].join('\n');
}

/** 對 ABC 音樂行裡每個 "和弦" 套用 fn（不動註解文字與表頭） */
export function mapAbcChords(text, fn) {
  const sp = splitAbc(text);
  const body = sp.body.map((l) => (/^[A-Za-z]:/.test(l) ? l : l.replace(/"([^"]*)"/g, (all, c) => (/^[\^_<>@]/.test(c) || !isChord(c) ? all : `"${fn(c)}"`))));
  return [...sp.head, ...body].join('\n');
}

function reSpellChords(text, semis, flat) {
  const sp = splitAbc(text);
  const body = sp.body.map((l) => (/^[A-Za-z]:/.test(l) ? l : l.replace(/"([^"]*)"/g, (all, c) => (/^[\^_<>@]/.test(c) || !isChord(c) ? all : `"${transposeChord(c, semis, flat)}"`))));
  return [...sp.head, ...body].join('\n');
}
