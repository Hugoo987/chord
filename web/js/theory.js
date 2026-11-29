// 樂理：音名、和弦解析與轉調、夾品建議

export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
// 12 個調按鈕的顯示名稱（大調慣用寫法）
export const KEY_BUTTONS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// 大調主音 pc 是否慣用降記號
const FLAT_MAJOR = new Set([5, 10, 3, 8, 1]); // F Bb Eb Ab Db
// Gb / F# 都可，預設用 F#（升）

export function pcOf(name) {
  const m = /^([A-Ga-g])([#b♯♭]*)/.exec(name || '');
  if (!m) return null;
  let pc = LETTER_PC[m[1].toUpperCase()];
  for (const c of m[2]) pc += (c === '#' || c === '♯') ? 1 : -1;
  return ((pc % 12) + 12) % 12;
}

export const mod12 = (n) => ((n % 12) + 12) % 12;

/** 解析調名，例：G、Bbm、F#m、Am → { pc, minor } */
export function parseKey(k) {
  if (!k) return null;
  const m = /^\s*([A-Ga-g][#b♯♭]?)\s*(m(?!aj)|min|minor|aeo)?/i.exec(k);
  if (!m) return null;
  const pc = pcOf(m[1]);
  if (pc == null) return null;
  const minor = !!m[2];
  return { pc, minor };
}

/** 該調是否慣用降記號 */
export function keyPrefersFlat(key) {
  if (!key) return false;
  const majorPc = key.minor ? mod12(key.pc + 3) : key.pc;
  return FLAT_MAJOR.has(majorPc);
}

export function keyName(key, accMode = 'auto') {
  if (!key) return '';
  const flat = accMode === 'flat' || (accMode === 'auto' && keyPrefersFlat(key));
  const names = flat ? FLAT_NAMES : SHARP_NAMES;
  let n = names[key.pc];
  // 大調在自動模式下用慣用名（Db、Eb、F#、Ab、Bb）
  if (accMode === 'auto' && !key.minor) n = KEY_BUTTONS[key.pc];
  if (accMode === 'auto' && key.minor) {
    const minorNames = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
    n = minorNames[key.pc];
  }
  return n + (key.minor ? 'm' : '');
}

export function noteName(pc, flat) {
  return (flat ? FLAT_NAMES : SHARP_NAMES)[mod12(pc)];
}

/** 把 # b 轉成 ♯ ♭ 以利顯示（含和弦延伸音，例如 m7b5 → m7♭5、7#9 → 7♯9） */
export function pretty(s) {
  return String(s)
    .replace(/([A-G])#/g, '$1♯').replace(/([A-G])b/g, '$1♭')
    .replace(/([0-9()+,])#(?=1?[0-9])/g, '$1♯').replace(/([0-9()+,])b(?=1?[0-9])/g, '$1♭');
}

// 根音允許小寫（例如 [c]），輸出一律大寫
const CHORD_RE = /^([A-Ga-g])([#b♯♭]?)([^/\s]*)(?:\/([A-Ga-g])([#b♯♭]?))?$/;
// 和弦品質字尾的合理字元
const QUALITY_RE = /^(maj|min|m|M|dim|aug|sus|add|no|alt|omit|[0-9]|\+|-|°|ø|Δ|\(|\)|#|b|♯|♭|,)*$/;

export function parseChord(str) {
  const s = String(str).trim();
  const m = CHORD_RE.exec(s);
  if (!m) return null;
  if (!QUALITY_RE.test(m[3])) return null;
  return {
    root: pcOf(m[1] + m[2]),
    quality: m[3],
    bass: m[4] ? pcOf(m[4] + (m[5] || '')) : null,
  };
}

export function isChord(str) {
  return parseChord(str) != null;
}

/**
 * 轉調一個和弦
 * @param spell 布林（是否用降記號）或拼寫函式 pc → 音名（見 makeSpeller）
 */
export function transposeChord(str, semis, spell) {
  const c = parseChord(str);
  if (!c) return str;
  const name = typeof spell === 'function' ? spell : (pc) => noteName(pc, spell);
  const root = name(mod12(c.root + semis));
  let out = root + c.quality;
  if (c.bass != null) out += '/' + bassName(str, root, mod12(c.bass + semis), name);
  return out;
}

/** 低音照原本跟根音的字母距離拼（E7/G♯ 轉成 F♯7/A♯，不會變成 F♯7/B♭） */
function bassName(orig, newRoot, bassPc, name) {
  const m = /^([A-Ga-g])[^/]*\/([A-Ga-g])/.exec(String(orig).trim());
  if (!m) return name(bassPc);
  const L = 'CDEFGAB';
  const dist = (L.indexOf(m[2].toUpperCase()) - L.indexOf(m[1].toUpperCase()) + 7) % 7;
  const letter = L[(L.indexOf(newRoot[0]) + dist) % 7];
  const acc = mod12(bassPc - LETTER_PC[letter] + 6) - 6;
  if (acc === 0) return letter;
  if (acc === 1) return letter + '#';
  if (acc === -1) return letter + 'b';
  return name(bassPc);
}

/** 對和弦格內的每個和弦套用 fn（格內可能是 "C"、"C  G"、"N.C."） */
export function mapChords(token, fn) {
  return String(token).replace(/[A-Ga-g][#b♯♭]?[^\s/]*(?:\/[A-Ga-g][#b♯♭]?)?/g, (t) => (isChord(t) ? fn(t) : t));
}

/**
 * 依調決定每個音名的升降拼法（自動模式）
 * 調內音照調號習慣；調外音看級數：大調 ♭II ♭III ♭VI ♭VII 用降、♯IV 用升；
 * 小調 ♭II 用降、導音 ♯VII 與 ♯VI、♯IV、大三度用升（例如 A 小調的 E7/G♯）
 */
export function makeSpeller(key, accMode) {
  if (accMode === 'flat') return (pc) => FLAT_NAMES[mod12(pc)];
  if (accMode === 'sharp') return (pc) => SHARP_NAMES[mod12(pc)];
  const keyFlat = key.gb ? true : keyPrefersFlat(key);
  const flatOff = key.minor ? [1] : [1, 3, 8, 10];
  const sharpOff = key.minor ? [4, 6, 9, 11] : [6];
  return (pc) => {
    const o = mod12(pc - key.pc);
    const flat = flatOff.includes(o) ? true : sharpOff.includes(o) ? false : keyFlat;
    return (flat ? FLAT_NAMES : SHARP_NAMES)[mod12(pc)];
  };
}

/** 和弦簡化成三和弦：Cmaj7→C、Am7→Am、G7sus4→G、Bm7b5→Bdim，去掉轉位低音 */
export function simplifyChord(str) {
  const c = parseChord(str);
  if (!c) return str;
  const q = c.quality.replace(/[()]/g, '');
  let nq = '';
  if (/^(m7b5|m7♭5|ø|dim|°|o)/.test(q)) nq = 'dim';
  else if (/^(maj|M|Δ)/.test(q)) nq = '';
  else if (/^(m|min|-)/.test(q)) nq = 'm';
  else if (/^(aug|\+)/.test(q)) nq = 'aug';
  const m = /^([A-Ga-g][#b♯♭]?)/.exec(String(str).trim());
  return m[1][0].toUpperCase() + m[1].slice(1) + nq;
}

const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
const LETTERS = 'CDEFGAB';
/** 依和弦實際拼法算級數，例如 C 調的 G♯ 是 ♯5、A♭ 是 ♭6 */
function degreeOf(name, tonicName) {
  const d = mod12(0) + ((LETTERS.indexOf(name[0].toUpperCase()) - LETTERS.indexOf(tonicName[0]) + 7) % 7);
  const diff = mod12(pcOf(name) - pcOf(tonicName) - MAJOR_STEPS[d] + 6) - 6;
  return ({ '-2': '𝄫', '-1': '♭', 0: '', 1: '♯', 2: '𝄪' }[diff] ?? '') + (d + 1);
}
/** 級數表示（以大調主音為 1；小調用關係大調，例如 A 小調的 Am 是 6m） */
export function degreeChord(str, key) {
  const c = parseChord(str);
  if (!c) return str;
  const tonicPc = key.minor ? mod12(key.pc + 3) : key.pc;
  const tonicName = key.gb && !key.minor ? 'Gb' : KEY_BUTTONS[tonicPc];
  const m = /^([A-Ga-g][#b♯♭]?)[^/]*(?:\/([A-Ga-g][#b♯♭]?))?/.exec(String(str).trim());
  const q = pretty('C' + c.quality).slice(1).replace(/[0-9]/g, (d) => SUP[d]);
  let out = degreeOf(m[1], tonicName) + q;
  if (m[2]) out += '/' + degreeOf(m[2], tonicName);
  return out;
}

/** 依目標調與模式決定是否用降記號 */
export function useFlat(targetKey, accMode) {
  if (accMode === 'flat') return true;
  if (accMode === 'sharp') return false;
  return keyPrefersFlat(targetKey);
}

/** 吉他夾品建議：找出用開放和弦指型彈奏的方案 */
const EASY_MAJOR = ['C', 'G', 'D', 'A', 'E'];
const EASY_MINOR = ['Am', 'Em', 'Dm'];
export function capoSuggestions(key) {
  if (!key) return [];
  const list = key.minor ? EASY_MINOR : EASY_MAJOR;
  const out = [];
  for (let capo = 0; capo <= 5; capo++) {
    const shapePc = mod12(key.pc - capo);
    for (const s of list) {
      if (pcOf(s) === shapePc) out.push({ capo, shape: s });
    }
  }
  return out.slice(0, 2);
}
