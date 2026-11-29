// 八分音符以下依拍子連成符槓：ABC 裡音符之間有空白就不連槓，AI 轉寫常常每個音都隔開
// 這裡只在繪製前處理（不改使用者看到的原文）：同一拍內、都短於一拍的相鄰音符，拿掉中間的空白

function frac(s, def) {
  const m = /^(\d+)\/(\d+)$/.exec(String(s || '').trim());
  return m ? +m[1] / +m[2] : def;
}

function durOf(num, slashes) {
  let d = num ? +num : 1;
  if (slashes) {
    const m = /^(\/+)(\d*)$/.exec(slashes);
    if (m) d /= m[2] ? +m[2] : Math.pow(2, m[1].length);
  }
  return d;
}

const TOKEN = /("[^"]*")|(![^!]*!)|(\{[^}]*\})|(\[[A-Za-z]:[^\]]*\])|(\|\]|\|\||\[\||:\||\|:|::|\||\[[12])|(\(\d(?::\d*){0,2})|(\[(?:[=^_]*[A-Ga-g][,']*\d*\/*\d*)+\](\d*)(\/*\d*))|([=^_]{0,2}[A-Ga-g][,']*)(\d*)(\/*\d*)|([zx])(\d*)(\/*\d*)|(\s+)|([<>]+)|(.)/g;

function beamLine(line, unit, beat) {
  const toks = [];
  let m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(line))) {
    const t = { s: m[0] };
    if (m[5]) t.bar = true;
    else if (m[6]) t.tuplet = +m[6][1];
    else if (m[7]) { t.note = true; t.dur = durOf(m[8], m[9]); }
    else if (m[10]) { t.note = true; t.dur = durOf(m[11], m[12]); }
    else if (m[13]) { t.rest = true; t.dur = durOf(m[14], m[15]); }
    else if (m[16]) t.space = true;
    else if (m[17]) t.broken = m[17];
    toks.push(t);
  }
  // 計算每個音的起點與時值（以 L 為單位），處理三連音與附點節奏 > <
  let pos = 0, tup = 0, tupF = 1, lastNote = null;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.bar) { pos = 0; continue; }
    if (t.tuplet) { tup = t.tuplet; tupF = t.tuplet === 3 ? 2 / 3 : t.tuplet === 2 ? 3 / 2 : (t.tuplet - 1) / t.tuplet; continue; }
    if (t.broken && lastNote) {
      const k = t.broken.length === 1 ? 0.5 : 0.75;
      const big = 1 + k, small = 1 - k;
      const next = toks.slice(i + 1).find((x) => x.note || x.rest);
      if (next) {
        pos -= lastNote.dur;
        lastNote.dur *= t.broken[0] === '>' ? big : small;
        pos += lastNote.dur;
        next.mul = t.broken[0] === '>' ? small : big;
      }
      continue;
    }
    if (t.note || t.rest) {
      if (t.mul) t.dur *= t.mul;
      if (tup > 0) { t.dur *= tupF; tup--; }
      t.start = pos;
      pos += t.dur;
      lastNote = t;
    }
  }
  const b = beat / unit; // 一拍有幾個 L
  const EPS = 1e-6;
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.space) {
      let p = i - 1;
      while (p >= 0 && !toks[p].note && !toks[p].rest && !toks[p].bar && !toks[p].space && !toks[p].tuplet) p--;
      let n = i + 1;
      while (n < toks.length && /^("|!)/.test(toks[n].s)) n++;
      const prev = toks[p], next = toks[n];
      if (prev && next && prev.note && next.note && prev.dur < b - EPS && next.dur < b - EPS) {
        const sameBeat = Math.floor(prev.start / b + EPS) === Math.floor(next.start / b + EPS);
        const prevEndsBeat = Math.abs((prev.start + prev.dur) / b - Math.round((prev.start + prev.dur) / b)) < EPS;
        if (sameBeat && !prevEndsBeat) continue; // 拿掉空白＝連槓
      }
    }
    out.push(t.s);
  }
  return out.join('');
}

export function beamAbc(text) {
  const lines = String(text).split('\n');
  let unit = 1 / 8, meter = '4/4', inBody = false, unitSet = false;
  return lines.map((line) => {
    const f = /^([A-Za-z]):\s*(.*)$/.exec(line);
    if (f) {
      if (f[1] === 'L') { unit = frac(f[2], unit); unitSet = true; }
      if (f[1] === 'M') { meter = f[2].trim(); if (!unitSet) unit = frac(meter, 1) < 0.75 ? 1 / 16 : 1 / 8; }
      if (f[1] === 'K') inBody = true;
      return line;
    }
    if (!inBody || /^\s*%/.test(line) || !line.trim()) return line;
    const mm = /^(\d+)\/(\d+)$/.exec(meter === 'C' ? '4/4' : meter === 'C|' ? '2/2' : meter);
    let beat = 1 / 4;
    if (mm) beat = +mm[2] === 8 && +mm[1] % 3 === 0 ? 3 / 8 : 1 / +mm[2];
    try { return beamLine(line, unit, beat); } catch { return line; }
  }).join('\n');
}
