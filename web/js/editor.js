// 「修改辨識結果」編輯區：上色與格式說明
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const SECTION = /^\s*\{\s*(start_of_|end_of_|so|eo)(chorus|verse|bridge|tab|c|v|b)\b/i;

function hlChordPro(line) {
  if (/^\s*#/.test(line)) return `<span class="cmt">${esc(line)}</span>`;
  if (SECTION.test(line)) return `<span class="sec">${esc(line)}</span>`;
  if (/^\s*\{/.test(line)) return `<span class="dir">${esc(line)}</span>`;
  return esc(line).replace(/\[([^\]]*)\]/g, '<span class="ch">[$1]</span>');
}

function hlAbc(line) {
  if (/^\s*%/.test(line)) return `<span class="cmt">${esc(line)}</span>`;
  if (/^K:/.test(line)) return `<span class="key">${esc(line)}</span>`;
  if (/^[wW]:/.test(line)) return `<span class="lyr">${esc(line)}</span>`;
  if (/^[A-Za-z]:/.test(line)) return `<span class="head">${esc(line)}</span>`;
  // 音樂行：和弦藍色、小節線灰色粗體
  return line.split(/("[^"]*")/).map((part) => {
    if (/^"[^"]*"$/.test(part)) return `<span class="ch">${esc(part)}</span>`;
    return esc(part).replace(/(\|\]|\|\||\[\||:\||\|:|::|\||\[[12])/g, '<span class="bl">$1</span>');
  }).join('');
}

export function highlight(text, type) {
  const fn = type === 'chordpro' ? hlChordPro : hlAbc;
  // 結尾補一個空白，避免最後一行是空行時 pre 比 textarea 矮
  return String(text).split('\n').map(fn).join('\n') + '\n ';
}

export function legendHtml(type) {
  if (type === 'chordpro') {
    return [
      '<span><code class="ch">[C]</code> 和弦，放在要換和弦的那個字前面</span>',
      '<span><code class="dir">{title: 歌名}</code> <code class="dir">{key: C}</code> 原調</span>',
      '<span><code class="sec">{start_of_chorus}</code>…<code class="sec">{end_of_chorus}</code> 副歌（verse＝主歌）</span>',
      '<span><code class="dir">{comment: ×2}</code> 備註</span>',
      '<span><code class="dir">{capo: 2}</code> 原譜有夾 Capo</span>',
    ].join('');
  }
  return [
    '<span><code class="head">T:</code> 歌名 <code class="key">K:</code> 調 <code class="head">M:</code> 拍號 <code class="head">L:</code> 基本音長</span>',
    '<span>音符：<code>C D E</code> 中音、<code>c d e</code> 高八度、<code>C,</code> 低八度；後面的數字＝長度（<code>C2</code> 兩倍長）</span>',
    '<span><code>^</code> 升 <code>_</code> 降 <code>z</code> 休止 <code>-</code> 連結線</span>',
    '<span><code class="ch">"G"</code> 和弦 <code class="bl">|</code> 小節線</span>',
    '<span><code class="lyr">w:</code> 上一行的歌詞，每個音一個字，<code>_</code> 延續上一個字</span>',
  ].join('');
}
