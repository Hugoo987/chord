// 主程式：介面狀態、轉調、繪製預覽與輸出
import { KEY_BUTTONS, mod12, pretty, useFlat, transposeChord, capoSuggestions, noteName, keyName, makeSpeller, mapChords, simplifyChord, degreeChord } from './theory.js';
import { parseChordPro, mapChordProChords, toPlainText, guessKey, textWidth } from './chordpro.js';
import { parseAbc, parseAbcKey, transposeAbcText, headerField, fixTieLyrics, mapAbcChords } from './abc.js';
import { renderPages, ensureFonts, chordProBlocks, canvasToJpeg } from './render.js';
import { staffBlocks, STAFF_VARIANTS } from './staff.js';
import { toJianpuModel, jianpuBlocks } from './jianpu.js';
import { prepareImage, recognize, MAX_IMAGES, checkSource } from './recognize.js';
import { diagramBlocks, pianoBlocks } from './diagrams.js';
import { saveSong, listSongs, deleteSong, shrink } from './store.js';
import { highlight, legendHtml } from './editor.js';
import { beamAbc } from './beam.js';
import './gate.js';

const $ = (id) => document.getElementById(id);
const MINOR_NAMES = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];

const state = {
  images: [],
  type: null, // chordpro | staff | jianpu
  view: null, // staff | jianpu（ABC 才有）
  src: '',
  semis: 0,
  acc: 'auto',
  issues: [],
  unsure: [],
  urls: [],
  renderId: 0,
  abort: null,
  songId: null,
  refImages: [], // 對照原圖（存檔用的小圖）
  prefs: loadPrefs(), // {inst: none|guitar|piano, simple, degree}
};

function loadPrefs() {
  try {
    const p = { inst: 'none', simple: false, degree: false, ...JSON.parse(localStorage.getItem('chord-prefs') || '{}') };
    if (!['none', 'guitar', 'piano'].includes(p.inst)) p.inst = 'none';
    return p;
  }
  catch { return { inst: 'none', simple: false, degree: false }; }
}
function savePrefs() {
  try { localStorage.setItem('chord-prefs', JSON.stringify(state.prefs)); } catch { /* 忽略 */ }
}

/* ---------------- 畫面切換 ---------------- */
function showOnly(name) {
  for (const id of ['upload', 'progress', 'result']) $(id).classList.toggle('hidden', id !== name);
  $('bar').classList.toggle('hidden', name !== 'result');
  $('btnNew').classList.toggle('hidden', name === 'upload');
  if (name !== 'upload') $('error').classList.add('hidden');
}
function showError(msg) {
  const e = $('error');
  e.textContent = msg;
  e.classList.remove('hidden');
}
let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1800);
}

/* ---------------- 上傳 ---------------- */
$('file').addEventListener('change', (e) => addFiles(e.target.files));
const drop = $('drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); });

async function addFiles(list) {
  $('error').classList.add('hidden');
  const files = [...list].filter((f) => f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name));
  for (const f of files) {
    if (state.images.length >= MAX_IMAGES) { showError(`最多只能上傳 ${MAX_IMAGES} 張圖片`); break; }
    try { state.images.push(await prepareImage(f)); }
    catch (err) { showError(err.message || '無法讀取圖片'); }
  }
  $('file').value = '';
  drawThumbs();
}
function drawThumbs() {
  const box = $('thumbs');
  box.innerHTML = '';
  state.images.forEach((img, i) => {
    const d = document.createElement('div');
    d.className = 'thumb';
    d.innerHTML = `<img alt="第 ${i + 1} 張譜圖"><button type="button" aria-label="移除第 ${i + 1} 張">×</button>`;
    d.querySelector('img').src = img.preview;
    d.querySelector('button').onclick = () => { state.images.splice(i, 1); drawThumbs(); };
    box.appendChild(d);
  });
  $('btnGo').classList.toggle('hidden', !state.images.length);
  $('btnGo').textContent = `開始辨識（${state.images.length} 張）`;
}

$('btnGo').addEventListener('click', async () => {
  if (!state.images.length) return;
  showOnly('progress');
  $('progressText').textContent = '準備中…';
  state.abort = new AbortController();
  try {
    const r = await recognize(state.images, (m) => { $('progressText').textContent = m; }, state.abort.signal);
    state.songId = 's' + Date.now();
    state.refImages = [];
    try { state.refImages = await Promise.all(state.images.map((i) => shrink(i.preview))); } catch { /* 存不了原圖也沒關係 */ }
    loadSource(r.type, r.body, r.issues, r.unsure);
  } catch (e) {
    showOnly('upload');
    if (e.name !== 'AbortError') showError(e.message || '辨識失敗，請再試一次');
  } finally {
    state.abort = null;
  }
});
$('btnCancel').addEventListener('click', () => { state.abort?.abort(); });

$('btnPaste').addEventListener('click', () => {
  state.songId = 's' + Date.now();
  state.refImages = [];
  loadSource('chordpro', '', [], []);
  $('editor').open = true;
  $('src').placeholder = '貼上 ChordPro（例如 [C]一閃一閃[F]亮晶[C]晶）或 ABC（含 K: 調號）';
  $('src').focus();
});

$('btnNew').addEventListener('click', () => {
  state.abort?.abort();
  state.images = [];
  drawThumbs();
  revokeUrls();
  $('pages').innerHTML = '';
  showOnly('upload');
  drawRecent();
});

/* ---------------- 載入辨識結果 ---------------- */
function detectType(text, prev) {
  const isAbc = /^\s*K:/m.test(text) && /^\s*(X|T|M|L):/m.test(text);
  if (isAbc) return prev === 'jianpu' || prev === 'staff' ? prev : (/%%jianpu/.test(text) ? 'jianpu' : 'staff');
  return 'chordpro';
}

function loadSource(type, body, issues, unsure) {
  state.type = type;
  state.src = body;
  state.view = type === 'chordpro' ? null : type;
  state.semis = 0;
  state.issues = issues || [];
  state.unsure = unsure || [];
  $('src').value = body;
  drawEditor();
  showOnly('result');
  drawIssues();
  render();
}

function drawIssues() {
  const box = $('issues');
  const items = [...state.issues.map((i) => i.msg), ...state.unsure.map((u) => 'AI 不確定：' + u)];
  if (!items.length) { box.classList.add('hidden'); return; }
  box.innerHTML = '<h2>以下小節請人工確認</h2><ul></ul><p class="hint">可在下方「修改辨識結果」修正。</p>';
  const ul = box.querySelector('ul');
  for (const t of items) { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); }
  box.classList.remove('hidden');
}

/* ---------------- 轉調控制 ---------------- */
function normSemis(s) { s = mod12(s); return s > 6 ? s - 12 : s; }

$('btnUp').addEventListener('click', () => { state.semis = normSemis(state.semis + 1); render(); });
$('btnDown').addEventListener('click', () => { state.semis = normSemis(state.semis - 1); render(); });
$('btnReset').addEventListener('click', () => { state.semis = 0; render(); });
document.querySelectorAll('[data-acc]').forEach((b) => b.addEventListener('click', () => {
  state.acc = b.dataset.acc;
  document.querySelectorAll('[data-acc]').forEach((x) => x.classList.toggle('on', x === b));
  render();
}));
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
  state.view = b.dataset.view;
  render();
}));
function drawPrefs() {
  document.querySelectorAll('[data-cv]').forEach((x) => x.classList.toggle('on', (x.dataset.cv === 'degree') === state.prefs.degree));
  document.querySelectorAll('[data-inst]').forEach((x) => x.classList.toggle('on', x.dataset.inst === state.prefs.inst));
  $('btnSimple').setAttribute('aria-pressed', String(state.prefs.simple));
}
document.querySelectorAll('[data-cv]').forEach((b) => b.addEventListener('click', () => {
  state.prefs.degree = b.dataset.cv === 'degree'; savePrefs(); drawPrefs(); render();
}));
document.querySelectorAll('[data-inst]').forEach((b) => b.addEventListener('click', () => {
  state.prefs.inst = b.dataset.inst; savePrefs(); drawPrefs(); render();
}));
$('btnSimple').addEventListener('click', () => {
  state.prefs.simple = !state.prefs.simple; savePrefs(); drawPrefs(); render();
});
drawPrefs();

function drawEditor() {
  const t = state.type || 'chordpro';
  $('srcHl').innerHTML = highlight($('src').value, t);
  $('srcHl').scrollTop = $('src').scrollTop;
  if ($('legend').dataset.type !== t) { $('legend').innerHTML = legendHtml(t); $('legend').dataset.type = t; }
}
$('src').addEventListener('scroll', () => { $('srcHl').scrollTop = $('src').scrollTop; });
// textarea 被拉高時上色層跟著變高
if (window.ResizeObserver) new ResizeObserver(() => { $('srcHl').scrollTop = $('src').scrollTop; }).observe($('src'));

let editTimer;
$('src').addEventListener('input', () => {
  drawEditor();
  clearTimeout(editTimer);
  editTimer = setTimeout(() => {
    const text = $('src').value;
    const t = detectType(text, state.type);
    if (t !== state.type) { state.type = t; state.view = t === 'chordpro' ? null : t; drawEditor(); }
    state.src = text;
    state.issues = text.trim() ? checkSource(state.type, text) : [];
    state.unsure = [];
    drawIssues();
    render();
  }, 350);
});

/* ---------------- 調的資訊 ---------------- */
function currentInfo() {
  let orig, doc = null, abcKey = null, capo = 0;
  if (state.type === 'chordpro') {
    doc = parseChordPro(state.src);
    // 原譜標 {capo: N}：和弦是指型，實際音高要再加 N 個半音
    capo = Math.max(0, Math.min(11, parseInt(doc.meta.capo, 10) || 0));
    const g = guessKey(doc);
    orig = { pc: mod12(g.pc + capo), minor: g.minor };
  } else {
    abcKey = parseAbcKey(headerField(state.src, 'K') || 'C');
    orig = { pc: abcKey.tonicPc, minor: abcKey.minor };
  }
  const target = { pc: mod12(orig.pc + state.semis), minor: orig.minor };
  // abcjs 轉到大調 pc 6 時調號一律用 G♭（6 個降記號），五線譜自動模式下和弦與調名跟著用 G♭ 才一致
  if (state.type !== 'chordpro' && state.view !== 'jianpu' && state.semis !== 0 && state.acc === 'auto' && !target.minor && target.pc === 6) target.gb = true;
  const flat = target.gb ? true : useFlat(target, state.acc);
  return { orig, target, flat, spell: makeSpeller(target, state.acc), doc, abcKey, capo };
}

/** 和弦轉換：letter＝轉好調的和弦名；view＝畫面顯示（可能簡化或改成級數） */
function chordFns(info) {
  const shift = state.semis + (info.capo || 0);
  const same = shift === 0 && state.acc === 'auto';
  const letter = (tok) => (same ? tok : mapChords(tok, (c) => transposeChord(c, shift, info.spell)));
  const disp = (c) => {
    let x = c;
    if (state.prefs.simple) x = simplifyChord(x);
    if (state.prefs.degree) x = degreeChord(x, info.target);
    return x;
  };
  const changed = state.prefs.simple || state.prefs.degree;
  const view = (tok) => (changed ? mapChords(letter(tok), disp) : letter(tok));
  return { letter, view, disp, changed };
}

/** 按法圖要畫的和弦（字母，照出現順序） */
function diagramNames(info, fns) {
  const out = [];
  const add = (tok) => mapChords(tok, (c) => { out.push(state.prefs.simple ? simplifyChord(c) : c.replace(/^[a-g]/, (m) => m.toUpperCase())); return c; });
  if (state.type === 'chordpro') {
    for (const it of info.doc.items) if (it.type === 'line') for (const sg of it.segs) if (sg.chord) add(fns.letter(sg.chord));
  } else {
    const abc = state.view === 'jianpu' ? null : transposedAbc(info);
    if (abc) mapAbcChords(abc, (c) => { add(c); return c; });
    else for (const m of parseAbc(state.src).measures) for (const n of m.notes) if (n.chord) add(fns.letter(n.chord));
  }
  // 鋼琴保留轉位低音（左手），吉他只看和弦本身
  return state.prefs.inst === 'piano' ? out : out.map((n) => n.split('/')[0]);
}

function keyLabel(k, accMode) {
  if (k.gb) return pretty('Gb');
  if (accMode === 'auto') return pretty(k.minor ? MINOR_NAMES[k.pc] : KEY_BUTTONS[k.pc]);
  return pretty(keyName(k, accMode));
}

function drawKeys(info) {
  const box = $('keys');
  if (!box.children.length) {
    for (let pc = 0; pc < 12; pc++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.pc = pc;
      b.addEventListener('click', () => {
        const i = currentInfo();
        state.semis = normSemis(+b.dataset.pc - i.orig.pc);
        render();
      });
      box.appendChild(b);
    }
  }
  [...box.children].forEach((b) => {
    const pc = +b.dataset.pc;
    b.textContent = keyLabel({ pc, minor: info.orig.minor }, state.acc);
    b.classList.toggle('on', pc === info.target.pc);
    b.classList.toggle('orig', pc === info.orig.pc);
    b.setAttribute('aria-pressed', pc === info.target.pc);
  });
  $('curKey').textContent = keyLabel(info.target, state.acc);
  $('curShift').textContent = state.semis === 0 ? '原調' : `${state.semis > 0 ? '升' : '降'} ${Math.abs(state.semis)} 半音`;
  const lines = [];
  if (info.capo) lines.push(`原譜標示 Capo ${info.capo}，和弦已換算成實際音高（原調 ${keyLabel(info.orig, 'auto')}）`);
  let caps = [];
  if (state.prefs.inst === 'guitar') {
    const all = capoSuggestions(info.target);
    caps = all.length && all[0].capo === 0 ? [] : all;
    lines.push(caps.length ? '吉他夾品建議：' + caps.map((c) => `夾 ${c.capo} 格彈 ${c.shape} 指型`).join('，或 ') : '吉他：不用夾品，直接彈 ' + keyLabel(info.target, 'auto'));
  }
  $('capo').textContent = lines.join('\n');
  return caps;
}

/* ---------------- 繪製 ---------------- */
function revokeUrls() { state.urls.forEach((u) => URL.revokeObjectURL(u)); state.urls = []; }

async function render() {
  const id = ++state.renderId;
  const info = currentInfo();
  const caps = drawKeys(info);
  const isAbc = state.type !== 'chordpro';
  $('viewSeg').classList.toggle('hidden', !isAbc);
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === state.view));
  $('abcTools').classList.toggle('hidden', !isAbc);
  $('btnRef').classList.toggle('hidden', !state.refImages.length);
  persist();
  if (!state.src.trim()) { $('pages').innerHTML = ''; return; }

  const keyChanged = state.semis !== 0;
  const fns = chordFns(info);
  const tx = fns.view;
  const capoMeta = caps.length ? `Capo ${caps[0].capo}（${caps[0].shape} 指型）` : '';
  const names = state.prefs.inst !== 'none' ? diagramNames(info, fns) : [];
  // 譜的後面接按法圖
  const withDiag = (v) => (names.length ? { ...v, make: async (w) => [...await v.make(w), ...(state.prefs.inst === 'piano' ? pianoBlocks(names, w, v.cols === 2 ? 1 : 1.3) : diagramBlocks(names, 'guitar', w, v.cols === 2 ? 1 : 1.3))] } : v);
  const keyMeta = keyChanged ? `原調 ${keyLabel(info.orig, 'auto')} → ${keyLabel(info.target, state.acc)}` : `調：${keyLabel(info.target, state.acc)}`;

  let header, variants, fallback, title;
  try {
    if (!isAbc) {
      const doc = info.doc;
      title = doc.meta.title || '和弦譜';
      header = { title, meta: [doc.meta.artist, keyMeta, capoMeta].filter(Boolean) };
      await ensureFonts(state.src + title + header.meta.join('') + names.join(''));
      const mk = (cols, s) => withDiag({ cols, make: async (w) => chordProBlocks(doc, tx, w, s) });
      // 短歌用大字，放不下再縮小、排雙欄
      variants = [1.6, 1.5, 1.4, 1.3, 1.2, 1.1, 1, 0.94, 0.88, 0.82, 0.76].map((s) => mk(1, s)).concat([1, 0.92, 0.84, 0.76, 0.7].map((s) => mk(2, s)));
      fallback = mk(2, 0.82);
    } else {
      const parsed = parseAbc(state.src);
      title = parsed.title || '樂譜';
      const meter = parsed.meter.text;
      const tempo = parsed.tempo ? '♩=' + parsed.tempo.replace(/^.*=/, '') : '';
      if (state.view === 'jianpu') {
        const majorPc = mod12(parsed.key.majorPc + state.semis);
        const flatMajor = useFlat({ pc: majorPc, minor: false }, state.acc);
        const doName = state.acc === 'auto' ? KEY_BUTTONS[majorPc] : noteName(majorPc, flatMajor);
        header = { title, meta: [parsed.composer, `1=${pretty(doName)}`, meter, tempo, capoMeta].filter(Boolean) };
        await ensureFonts(state.src + title + header.meta.join(''));
        const mk = (s) => withDiag({ cols: 1, make: async (w) => jianpuBlocks(toJianpuModel(parsed), { scale: s, colW: w, tx }) });
        variants = [1.5, 1.38, 1.25, 1.12, 1, 0.92, 0.84, 0.76, 0.68].map(mk);
        fallback = mk(0.9);
      } else {
        header = { title, meta: [parsed.composer, keyMeta, meter, tempo, capoMeta].filter(Boolean) };
        await ensureFonts(title + header.meta.join(''));
        const abc = transposedAbc(info);
        const vt = abc == null ? state.semis : 0;
        let text = abc == null ? state.src : abc;
        if (abc != null && fns.changed) text = mapAbcChords(text, fns.disp);
        const count = parsed.measures.length;
        const mk = (v) => withDiag({ cols: 1, make: async (w) => staffBlocks(text, w, { ...v, visualTranspose: vt, count }) });
        variants = STAFF_VARIANTS.map(mk);
        fallback = mk(STAFF_VARIANTS[1]);
      }
    }
    const canvases = await renderPages(header, variants, fallback);
    if (id !== state.renderId) return;
    const blobs = await Promise.all(canvases.map((c) => canvasToJpeg(c)));
    if (id !== state.renderId) return;
    revokeUrls();
    const urls = blobs.map((b) => URL.createObjectURL(b));
    state.urls = urls;
    const box = $('pages');
    box.innerHTML = '';
    const base = `${title}-${keyLabel(info.target, 'auto').replace(/[♯]/g, '#').replace(/[♭]/g, 'b')}`.replace(/[\\/:*?"<>|]/g, '');
    urls.forEach((u, i) => {
      const img = document.createElement('img');
      img.src = u;
      img.alt = `${title} 第 ${i + 1} 頁`;
      img.width = 1240; img.height = 1754;
      box.appendChild(img);
    });
    const save = $('btnSave');
    save.href = urls[0];
    save.download = urls.length > 1 ? `${base}-1.jpg` : `${base}.jpg`;
    save.textContent = urls.length > 1 ? `下載 JPG（${urls.length} 張）` : '下載 JPG';
    save.dataset.count = urls.length;
    save.dataset.base = base;
  } catch (e) {
    console.error(e);
    if (id === state.renderId) {
      $('pages').innerHTML = '';
      const p = document.createElement('p');
      p.className = 'error';
      p.textContent = '繪製失敗：' + (e.message || e) + '。請檢查辨識結果的格式。';
      $('pages').appendChild(p);
    }
  }
}

function transposedAbc(info) {
  if (state.semis === 0 && state.acc === 'auto') return state.src;
  return transposeAbcText(state.src, state.semis, info.spell, window.ABCJS);
}

// 多頁時依序下載每一張
$('btnSave').addEventListener('click', (e) => {
  const n = +($('btnSave').dataset.count || 0);
  if (!n) { e.preventDefault(); return; }
  if (n > 1) {
    e.preventDefault();
    const base = $('btnSave').dataset.base;
    state.urls.forEach((u, i) => setTimeout(() => {
      const a = document.createElement('a');
      a.href = u; a.download = `${base}-${i + 1}.jpg`;
      document.body.appendChild(a); a.click(); a.remove();
    }, i * 400));
  }
});

/* ---------------- 複製 ---------------- */
async function copy(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
  toast(okMsg);
}

$('btnCopyText').addEventListener('click', () => {
  const info = currentInfo();
  const fns = chordFns(info);
  const kl = keyLabel(info.target, state.acc);
  let capo = '';
  if (state.prefs.inst === 'guitar') {
    const all = capoSuggestions(info.target);
    const caps = all.length && all[0].capo === 0 ? [] : all;
    capo = caps.length ? `Capo ${caps[0].capo}（${caps[0].shape} 指型）` : '';
  }
  let text;
  if (state.type === 'chordpro') {
    text = toPlainText(parseChordPro(mapChordProChords(state.src, fns.view)), kl, capo);
  } else if (state.view === 'jianpu') {
    text = jianpuToPlain(parseAbc(state.src), kl, capo, fns.view);
  } else {
    const abc = transposedAbc(info) || state.src;
    text = abcToPlain(abc, kl, capo, fns.changed ? fns.disp : (c) => c);
  }
  copy(text, '已複製文字譜');
});

$('btnCopyAbc').addEventListener('click', () => {
  const abc = transposedAbc(currentInfo());
  copy(beamAbc(abc || state.src), '已複製轉調後的 ABC');
});

/** ABC → 和弦對齊歌詞的純文字（依音樂行） */
function abcToPlain(abc, kl, capo, disp) {
  const p = parseAbc(abc);
  const out = [p.title || '', [`調：${kl}`, p.meter.text, capo].filter(Boolean).join('　'), ''];
  const lines = new Map();
  for (const m of p.measures) {
    if (!lines.has(m.line)) lines.set(m.line, []);
    lines.get(m.line).push(m);
  }
  for (const ms of lines.values()) {
    let chordLine = '', lyric = '';
    for (const m of ms) {
      for (const n of m.notes) {
        if (n.chord) {
          const c = pretty(disp(n.chord));
          const lw = textWidth(lyric), cw = textWidth(chordLine);
          if (cw > lw) lyric += ' '.repeat(cw - lw);
          chordLine += ' '.repeat(Math.max(0, textWidth(lyric) - textWidth(chordLine))) + c + ' ';
        }
        const l = n.lyrics && n.lyrics[0];
        if (l && l.t) lyric += l.t + (/[A-Za-z]$/.test(l.t) && !l.hyphen ? ' ' : '');
      }
      lyric += ' ';
      if (!ms.some((x) => x.notes.some((n) => n.lyrics && n.lyrics[0] && n.lyrics[0].t))) chordLine += '| ';
    }
    if (chordLine.trim()) out.push(chordLine.replace(/\s+$/, ''));
    if (lyric.trim()) out.push(lyric.replace(/\s+$/, ''));
  }
  return out.join('\n');
}

/** 簡譜 → 純文字：和弦、簡譜數字、歌詞三行對齊（高八度在數字上加點、低八度在下面加點） */
function jianpuToPlain(parsed, kl, capo, view) {
  const model = toJianpuModel(parsed);
  const out = [parsed.title || '', [`1=${kl.replace(/m$/, '')}`, parsed.meter.text, capo].filter(Boolean).join('　'), ''];
  const lines = new Map();
  for (const mm of model.measures) {
    const ln = mm.m.line;
    if (!lines.has(ln)) lines.set(ln, []);
    lines.get(ln).push(mm);
  }
  const UP = ['', '\u0307', '\u0308'];
  const DOWN = ['', '\u0323', '\u0324'];
  for (const mms of lines.values()) {
    let cl = '', nl = '', ll = '';
    const pad = () => { const w = Math.max(textWidth(cl), textWidth(nl), textWidth(ll)); cl += ' '.repeat(w - textWidth(cl)); nl += ' '.repeat(w - textWidth(nl)); ll += ' '.repeat(w - textWidth(ll)); };
    for (const mm of mms) {
      for (const t of mm.toks) {
        pad();
        if (t.kind === 'dash') { nl += '- '; continue; }
        if (t.chord) cl += pretty(view(t.chord)) + ' ';
        const marks = t.dots > 0 ? UP[Math.min(2, t.dots)] : DOWN[Math.min(2, -t.dots)];
        nl += t.acc + t.digit + marks + (t.dot ? '·' : '') + ' ';
        const ly = t.lyrics && t.lyrics[0] && t.lyrics[0].t;
        if (ly && ly !== '_') ll += ly + ' ';
      }
      pad();
      nl += '| ';
    }
    if (cl.trim()) out.push(cl.replace(/\s+$/, ''));
    out.push(nl.replace(/\s+$/, ''));
    if (ll.trim()) out.push(ll.replace(/\s+$/, ''));
    out.push('');
  }
  return out.join('\n').replace(/\n+$/, '');
}

/* ---------------- 最近的譜（存在瀏覽器） ---------------- */
let saveTimer;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!state.songId || !state.src.trim()) return;
    let title = '';
    try { title = state.type === 'chordpro' ? parseChordPro(state.src).meta.title : parseAbc(state.src).title; } catch { /* 忽略 */ }
    saveSong({ id: state.songId, title: title || '未命名', type: state.type, view: state.view, src: state.src,
      semis: state.semis, acc: state.acc, key: $('curKey').textContent, images: state.refImages });
  }, 800);
}

async function drawRecent() {
  const list = await listSongs();
  const ul = $('recentList');
  ul.innerHTML = '';
  $('recent').classList.toggle('hidden', !list.length);
  const TYPE = { chordpro: '和弦譜', staff: '五線譜', jianpu: '簡譜' };
  for (const r of list) {
    const li = document.createElement('li');
    const d = new Date(r.updated);
    li.innerHTML = '<button type="button" class="open"><b></b><span></span></button><button type="button" class="del" aria-label="刪除">×</button>';
    li.querySelector('b').textContent = r.title;
    li.querySelector('span').textContent = `${TYPE[r.type] || ''} · ${r.key || ''} · ${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    li.querySelector('.open').onclick = () => openSong(r);
    li.querySelector('.del').onclick = async () => {
      if (!confirm(`刪除「${r.title}」？`)) return;
      await deleteSong(r.id);
      drawRecent();
    };
    ul.appendChild(li);
  }
}

function openSong(r) {
  state.songId = r.id;
  state.refImages = r.images || [];
  loadSource(r.type, r.src, checkSource(r.type, r.src), []);
  state.semis = r.semis || 0;
  state.acc = r.acc || 'auto';
  if (r.view && r.type !== 'chordpro') state.view = r.view;
  document.querySelectorAll('[data-acc]').forEach((x) => x.classList.toggle('on', x.dataset.acc === state.acc));
  render();
}

/* ---------------- 對照原圖 ---------------- */
$('btnRef').addEventListener('click', () => {
  const box = $('refImgs');
  box.innerHTML = '';
  for (const u of state.refImages) { const im = document.createElement('img'); im.src = u; im.alt = '原圖'; box.appendChild(im); }
  $('refView').classList.remove('hidden');
});
$('refClose').addEventListener('click', () => $('refView').classList.add('hidden'));

/* ---------------- 測試範例（網址加 ?demo=chordpro|staff|jianpu） ---------------- */
(async () => {
  const demo = new URLSearchParams(location.search).get('demo');
  if (!demo) return;
  const file = { chordpro: 'samples/chordpro.txt', staff: 'samples/staff.abc', jianpu: 'samples/jianpu.abc' }[demo];
  if (!file) return;
  let text = await (await fetch(file)).text();
  const type = demo;
  if (type !== 'chordpro') text = fixTieLyrics(text);
  loadSource(type, text, checkSource(type, text), []);
})();

// 一般開啟：列出最近的譜；6 小時內編輯過的直接接著用（iPhone 切 App 回來常會整頁重載）
(async () => {
  if (new URLSearchParams(location.search).get('demo')) return;
  const list = await listSongs();
  if (list.length && Date.now() - list[0].updated < 6 * 3600 * 1000 && state.type == null) {
    openSong(list[0]);
    toast('已回到上次的譜');
  } else drawRecent();
})();
