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

/** 把 # b 轉成 ♯ ♭ 以利顯示 */
export function pretty(s) {
  return String(s).replace(/([A-G])#/g, '$1♯').replace(/([A-G])b/g, '$1♭');
}

const CHORD_RE = /^([A-G])([#b♯♭]?)([^/\s]*)(?:\/([A-G])([#b♯♭]?))?$/;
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
 * @param flat 是否用降記號拼寫
 */
export function transposeChord(str, semis, flat) {
  const c = parseChord(str);
  if (!c) return str;
  let out = noteName(c.root + semis, flat) + c.quality;
  if (c.bass != null) out += '/' + noteName(c.bass + semis, flat);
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
  for (let capo = 0; capo <= 7; capo++) {
    const shapePc = mod12(key.pc - capo);
    for (const s of list) {
      if (pcOf(s) === shapePc) out.push({ capo, shape: s });
    }
  }
  return out.slice(0, 2);
}
