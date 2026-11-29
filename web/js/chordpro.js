// ChordPro 解析、轉調、純文字輸出
import { parseKey, transposeChord, isChord, pretty, mapChords } from './theory.js';

/**
 * 解析 ChordPro
 * 回傳 { meta:{title,subtitle,artist,key,capo,tempo,time}, items:[...] }
 * item: {type:'line', segs:[{chord,text}]} | {type:'comment', text} | {type:'blank'} | {type:'section', name, start:boolean}
 */
export function parseChordPro(src) {
  const meta = {};
  const items = [];
  const lines = String(src || '').replace(/\r/g, '').split('\n');
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const d = /^\s*\{\s*([a-zA-Z_]+)\s*(?::\s*(.*?))?\s*\}\s*$/.exec(line);
    if (d) {
      const name = d[1].toLowerCase();
      const val = (d[2] || '').trim();
      if (name === 'title' || name === 't') meta.title = val;
      else if (name === 'subtitle' || name === 'st') meta.subtitle = val;
      else if (name === 'artist') meta.artist = val;
      else if (name === 'key') meta.key = val;
      else if (name === 'capo') meta.capo = val;
      else if (name === 'tempo') meta.tempo = val;
      else if (name === 'time') meta.time = val;
      else if (name === 'comment' || name === 'c' || name === 'comment_italic' || name === 'ci')
        items.push({ type: 'comment', text: val });
      else if (/^(start_of_|so)(chorus|verse|bridge|tab|c|v|b)$/.test(name))
        items.push({ type: 'section', start: true, name: sectionName(name, val) });
      else if (/^(end_of_|eo)(chorus|verse|bridge|tab|c|v|b)$/.test(name))
        items.push({ type: 'section', start: false });
      continue;
    }
    if (/^\s*#/.test(line)) continue; // ChordPro 註解
    if (!line.trim()) { items.push({ type: 'blank' }); continue; }
    items.push({ type: 'line', segs: parseLine(line) });
  }
  // 收斂連續空行
  const out = [];
  for (const it of items) {
    if (it.type === 'blank' && (out.length === 0 || out[out.length - 1].type === 'blank')) continue;
    out.push(it);
  }
  while (out.length && out[out.length - 1].type === 'blank') out.pop();
  return { meta, items: out };
}

function sectionName(name, val) {
  if (val) return val;
  if (/chorus|c$/.test(name)) return '副歌';
  if (/bridge|b$/.test(name)) return '橋段';
  if (/verse|v$/.test(name)) return '主歌';
  return '';
}

function parseLine(line) {
  const segs = [];
  const re = /\[([^\]]*)\]/g;
  let last = 0;
  let chord = null;
  let m;
  while ((m = re.exec(line))) {
    const text = line.slice(last, m.index);
    if (text || chord !== null) segs.push({ chord, text });
    chord = m[1];
    last = re.lastIndex;
  }
  const tail = line.slice(last);
  if (tail || chord !== null) segs.push({ chord, text: tail });
  return segs;
}

/** 把整份 ChordPro 文字轉調（保留原格式），回傳新文字 */
export function transposeChordProText(src, semis, flat, newKeyName) {
  return String(src || '')
    .split('\n')
    .map((line) => {
      if (/^\s*\{\s*key\s*:/i.test(line) && newKeyName) return `{key: ${newKeyName}}`;
      if (/^\s*\{/.test(line)) return line;
      return line.replace(/\[([^\]]*)\]/g, (all, c) => '[' + transposeChordToken(c, semis, flat) + ']');
    })
    .join('\n');
}

/** 和弦格內可能是 "C" 或 "C  G"（多個）或 "N.C." */
export function transposeChordToken(c, semis, spell) {
  return mapChords(c, (t) => transposeChord(t, semis, spell));
}

/** 對 ChordPro 文字裡每個 [和弦] 套用 fn */
export function mapChordProChords(src, fn) {
  return String(src || '').split('\n')
    .map((line) => (/^\s*\{/.test(line) ? line : line.replace(/\[([^\]]*)\]/g, (all, c) => '[' + fn(c) + ']')))
    .join('\n');
}

/** 文字寬度：中日韓全形字算 2 */
export function textWidth(s) {
  let w = 0;
  for (const ch of s) w += /[\u0300-\u036f]/.test(ch) ? 0 : /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch) ? 2 : 1;
  return w;
}

/** 純文字譜：和弦對齊歌詞 */
export function toPlainText(doc, keyLabel, capoLabel) {
  const out = [];
  if (doc.meta.title) out.push(doc.meta.title);
  const info = [doc.meta.artist, keyLabel ? `調：${keyLabel}` : '', capoLabel].filter(Boolean).join('　');
  if (info) out.push(info);
  if (out.length) out.push('');
  for (const it of doc.items) {
    if (it.type === 'blank') out.push('');
    else if (it.type === 'comment') out.push(`(${it.text})`);
    else if (it.type === 'section') { if (it.start && it.name) out.push(`【${it.name}】`); }
    else if (it.type === 'line') {
      let chordLine = '';
      let lyricLine = '';
      for (const s of it.segs) {
        if (s.chord != null) {
          const c = pretty(s.chord);
          // 若和弦會撞到前一個，補空白
          let lw = textWidth(lyricLine);
          const cw = textWidth(chordLine);
          if (cw > lw) { lyricLine += ' '.repeat(cw - lw); lw = cw; }
          chordLine += ' '.repeat(Math.max(0, lw - cw)) + c + ' ';
        }
        lyricLine += s.text;
      }
      const hasChord = it.segs.some((s) => s.chord != null);
      const hasLyric = it.segs.some((s) => s.text.trim());
      if (hasChord) out.push(chordLine.replace(/\s+$/, ''));
      if (hasLyric) out.push(lyricLine.replace(/\s+$/, ''));
    }
  }
  return out.join('\n');
}

export function chordProKey(doc) {
  return parseKey(doc.meta.key);
}

/** 檢查 ChordPro：列出無法辨認的和弦 */
export function checkChordPro(src) {
  const issues = [];
  const lines = String(src || '').split('\n');
  lines.forEach((line, i) => {
    if (/^\s*\{/.test(line)) return;
    const re = /\[([^\]]*)\]/g;
    let m;
    while ((m = re.exec(line))) {
      const toks = m[1].trim().split(/\s+/).filter(Boolean);
      for (const t of toks) {
        if (/^(N\.?C\.?|x|%|\||-|\(|\))$/i.test(t)) continue;
        if (!isChord(t.replace(/[()]/g, ''))) issues.push({ line: i + 1, msg: `第 ${i + 1} 行：和弦「${t}」無法辨認` });
      }
    }
  });
  if (!/\{\s*key\s*:/i.test(src)) issues.push({ line: 0, msg: '缺少 {key: } 調號，轉調將以第一個和弦推測' });
  return issues;
}

/** 推測調：有 {key} 用之，否則取第一個和弦 */
export function guessKey(doc) {
  const k = parseKey(doc.meta.key);
  if (k) return k;
  for (const it of doc.items) {
    if (it.type !== 'line') continue;
    for (const s of it.segs) {
      if (s.chord) {
        const k2 = parseKey(s.chord.trim().split(/\s+/)[0]);
        if (k2) return k2;
      }
    }
  }
  return { pc: 0, minor: false };
}
