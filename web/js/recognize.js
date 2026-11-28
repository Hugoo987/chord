// 圖片辨識：縮圖、兩輪辨識（轉寫 → 程式檢查 → 校對）
import { getApiBase } from './config.js';
import { getAccessKey, lock } from './gate.js';
import { checkAbc, fixTieLyrics } from './abc.js';
import { checkChordPro } from './chordpro.js';

export const MAX_IMAGES = 5;
const MAX_SIDE = 2000;

/** 縮圖到長邊 2000px，輸出 JPEG base64 */
export async function prepareImage(file) {
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    bmp = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('無法讀取圖片：' + file.name));
      img.src = URL.createObjectURL(file);
    });
  }
  const w = bmp.width, h = bmp.height;
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  const dataUrl = c.toDataURL('image/jpeg', 0.85);
  return { media_type: 'image/jpeg', data: dataUrl.split(',')[1], preview: dataUrl };
}

/** 解析模型回覆 */
export function parseReply(text) {
  const t = String(text || '');
  const tm = /TYPE:\s*(chordpro|staff|jianpu|none)/i.exec(t);
  const type = tm ? tm[1].toLowerCase() : null;
  const bm = /```[a-zA-Z]*\s*\n([\s\S]*?)```/.exec(t);
  let body = bm ? bm[1].trim() : '';
  if (!bm && type && type !== 'none') {
    // 沒有程式碼區塊時，取 TYPE 行之後的內容
    body = t.replace(/^[\s\S]*?TYPE:.*\n/, '').replace(/UNSURE:[\s\S]*$/, '').trim();
  }
  const um = /UNSURE:\s*(.*)$/im.exec(t.slice(bm ? bm.index + bm[0].length : 0));
  let unsure = [];
  if (um) {
    const v = um[1].trim();
    if (v && !/^(無|沒有|none|n\/a)$/i.test(v)) unsure = v.split(/[；;]\s*/).map((s) => s.trim()).filter(Boolean);
  }
  return { type, body, unsure };
}

export async function callServer(payload, signal) {
  const base = await getApiBase();
  let res;
  try {
    res = await fetch(base + '/api/recognize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Access-Key': getAccessKey() },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('辨識服務暫時無法使用，可以先用「貼上文字譜」手動轉調');
  }
  const raw = await res.text();
  let json;
  try { json = JSON.parse(raw.trim()); } catch { throw new Error(`辨識服務回應格式錯誤（HTTP ${res.status}）`); }
  if (res.status === 401) { lock('密碼已變更，請重新輸入'); throw new Error('請重新輸入密碼'); }
  if (!res.ok || json.error) throw new Error(json.error || `辨識失敗（HTTP ${res.status}）`);
  return json;
}

const pack = (images) => images.map(({ media_type, data }) => ({ media_type, data }));

export function checkSource(type, body) {
  return type === 'chordpro' ? checkChordPro(body) : checkAbc(body);
}

/**
 * 兩輪辨識
 * onStep(message) 回報進度
 */
export async function recognize(images, onStep, signal) {
  onStep('第一輪：辨識譜面中…');
  const r1 = parseReply((await callServer({ stage: 'transcribe', images: pack(images) }, signal)).text);
  if (!r1.type || r1.type === 'none' || !r1.body) throw new Error('看不出這是樂譜，請換一張清楚一點的圖片');
  let draft = r1.type === 'chordpro' ? r1.body : fixTieLyrics(r1.body);
  const issues1 = checkSource(r1.type, draft);
  onStep(`程式檢查：發現 ${issues1.length} 個疑點，第二輪校對中…`);
  let final = { type: r1.type, body: draft, unsure: r1.unsure };
  try {
    const r2 = parseReply((await callServer({ stage: 'verify', images: pack(images), type: r1.type, draft, issues: issues1.map((i) => i.msg) }, signal)).text);
    if (r2.type && r2.type !== 'none' && r2.body) {
      final = { type: r2.type, body: r2.type === 'chordpro' ? r2.body : fixTieLyrics(r2.body), unsure: r2.unsure };
    }
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    // 第二輪失敗時保留初稿
    final.unsure = [...final.unsure, '第二輪校對失敗：' + e.message];
  }
  const issues = checkSource(final.type, final.body);
  return { ...final, issues };
}
