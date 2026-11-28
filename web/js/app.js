// 主程式：介面狀態、轉調、繪製預覽與輸出
import { KEY_BUTTONS, mod12, pretty, useFlat, transposeChord, capoSuggestions, noteName, keyName } from './theory.js';
import { parseChordPro, transposeChordProText, transposeChordToken, toPlainText, guessKey, textWidth } from './chordpro.js';
import { parseAbc, parseAbcKey, transposeAbcText, headerField, fixTieLyrics } from './abc.js';
import { renderPages, ensureFonts, chordProBlocks, canvasToJpeg } from './render.js';
import { staffBlocks, STAFF_VARIANTS } from './staff.js';
import { toJianpuModel, jianpuBlocks } from './jianpu.js';
import { prepareImage, recognize, MAX_IMAGES, checkSource } from './recognize.js';
import { initGate } from './gate.js';

initGate();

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
};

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

let editTimer;
$('src').addEventListener('input', () => {
  clearTimeout(editTimer);
  editTimer = setTimeout(() => {
    const text = $('src').value;
    const t = detectType(text, state.type);
    if (t !== state.type) { state.type = t; state.view = t === 'chordpro' ? null : t; }
    state.src = text;
    state.issues = text.trim() ? checkSource(state.type, text) : [];
    state.unsure = [];
    drawIssues();
    render();
  }, 350);
});

/* ---------------- 調的資訊 ---------------- */
function currentInfo() {
  let orig, doc = null, abcKey = null;
  if (state.type === 'chordpro') {
    doc = parseChordPro(state.src);
    orig = guessKey(doc);
  } else {
    abcKey = parseAbcKey(headerField(state.src, 'K') || 'C');
    orig = { pc: abcKey.tonicPc, minor: abcKey.minor };
  }
  const target = { pc: mod12(orig.pc + state.semis), minor: orig.minor };
  // abcjs 轉到大調 pc 6 時調號一律用 G♭（6 個降記號），五線譜自動模式下和弦與調名跟著用 G♭ 才一致
  if (state.type !== 'chordpro' && state.view !== 'jianpu' && state.semis !== 0 && state.acc === 'auto' && !target.minor && target.pc === 6) target.gb = true;
  const flat = target.gb ? true : useFlat(target, state.acc);
  return { orig, target, flat, doc, abcKey };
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
  const all = capoSuggestions(info.target);
  const caps = all.length && all[0].capo === 0 ? [] : all;
  const capoTxt = caps.length ? '吉他夾品建議：' + caps.map((c) => `夾 ${c.capo} 格彈 ${c.shape} 指型`).join('，或 ') : '吉他：不用夾品，直接彈 ' + keyLabel(info.target, 'auto');
  $('capo').textContent = capoTxt;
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
  $('btnCopyAbc').classList.toggle('hidden', !isAbc);
  if (!state.src.trim()) { $('pages').innerHTML = ''; return; }

  const keyChanged = state.semis !== 0;
  const tx = (c) => (state.semis === 0 && state.acc === 'auto' ? c : transposeChordToken(c, state.semis, info.flat));
  const capoMeta = caps.length ? `Capo ${caps[0].capo}（${caps[0].shape} 指型）` : '';
  const keyMeta = keyChanged ? `原調 ${keyLabel(info.orig, 'auto')} → ${keyLabel(info.target, state.acc)}` : `調：${keyLabel(info.target, state.acc)}`;

  let header, variants, fallback, title;
  try {
    if (!isAbc) {
      const doc = info.doc;
      title = doc.meta.title || '和弦譜';
      header = { title, meta: [doc.meta.artist, keyMeta, capoMeta].filter(Boolean) };
      await ensureFonts(state.src + title + header.meta.join(''));
      const mk = (cols, s) => ({ cols, make: async (w) => chordProBlocks(doc, tx, w, s) });
      variants = [1.4, 1.3, 1.2, 1.1, 1, 0.94, 0.88, 0.82, 0.76].map((s) => mk(1, s)).concat([1, 0.92, 0.84, 0.76, 0.7].map((s) => mk(2, s)));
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
        const jtx = (c) => (state.semis === 0 && state.acc === 'auto' ? c : transposeChord(c, state.semis, info.flat));
        const mk = (s) => ({ cols: 1, make: async (w) => jianpuBlocks(toJianpuModel(parsed), { scale: s, colW: w, tx: jtx }) });
        variants = [1.25, 1.12, 1, 0.92, 0.84, 0.76, 0.68].map(mk);
        fallback = mk(0.9);
      } else {
        header = { title, meta: [parsed.composer, keyMeta, meter, tempo, capoMeta].filter(Boolean) };
        await ensureFonts(title + header.meta.join(''));
        const abc = transposedAbc(info);
        const vt = abc == null ? state.semis : 0;
        const text = abc == null ? state.src : abc;
        const mk = (v) => ({ cols: 1, make: async (w) => staffBlocks(text, w, { ...v, visualTranspose: vt }) });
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
  return transposeAbcText(state.src, state.semis, info.flat, window.ABCJS);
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
  const kl = keyLabel(info.target, state.acc);
  const all = capoSuggestions(info.target);
  const caps = all.length && all[0].capo === 0 ? [] : all;
  const capo = caps.length ? `Capo ${caps[0].capo}（${caps[0].shape} 指型）` : '';
  let text;
  if (state.type === 'chordpro') {
    const t = state.semis === 0 && state.acc === 'auto' ? state.src : transposeChordProText(state.src, state.semis, info.flat, keyLabel(info.target, state.acc).replace('♯', '#').replace('♭', 'b'));
    text = toPlainText(parseChordPro(t), kl, capo);
  } else {
    const abc = transposedAbc(info) || state.src;
    text = abcToPlain(abc, kl, capo);
  }
  copy(text, '已複製文字譜');
});

$('btnCopyAbc').addEventListener('click', () => {
  const abc = transposedAbc(currentInfo());
  copy(abc || state.src, '已複製轉調後的 ABC');
});

/** ABC → 和弦對齊歌詞的純文字（依音樂行） */
function abcToPlain(abc, kl, capo) {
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
          const c = pretty(n.chord);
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
