// 專屬連結：網址 #k=… 帶入通行碼，記在瀏覽器；由辨識服務驗證
import { getApiBase } from './config.js';

const KEY = 'chord-access-key';
const $ = (id) => document.getElementById(id);
const NO_LINK = '請使用專屬連結開啟';
const BAD_LINK = '這個連結已失效，請向提供者索取新的連結';

export function getAccessKey() {
  try { return localStorage.getItem(KEY) || ''; } catch { return ''; }
}
function setAccessKey(v) {
  try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* 無痕模式 */ }
}
function fromHash() {
  const m = /[#&]k=([A-Za-z0-9_-]{16,})/.exec(location.hash);
  return m ? m[1] : '';
}

async function verify(k) {
  const base = await getApiBase();
  let res;
  try {
    // 用純文字 body 傳碼，屬於「簡單請求」，省掉一次 CORS 預檢
    res = await fetch(base + '/api/auth', { method: 'POST', body: k });
  } catch {
    throw new Error('服務暫時無法使用，請稍後再試');
  }
  if (res.ok) return true;
  if (res.status === 401) return false;
  let msg = '服務暫時無法使用，請稍後再試';
  try { msg = (await res.json()).error || msg; } catch { /* 忽略 */ }
  throw new Error(msg);
}

/** 連結失效時由辨識流程呼叫 */
export function lock(message = BAD_LINK) {
  setAccessKey('');
  $('gate').classList.remove('hidden');
  $('gateMsg').textContent = message;
}

let started = false;
export async function initGate() {
  if (started) return;
  started = true;
  const k = fromHash() || getAccessKey();
  if (!k) { $('gate').classList.remove('hidden'); $('gateMsg').textContent = NO_LINK; return; }
  // 先放行，背景驗證；只有確定碼無效才擋（連不上主機時不擋，轉調照常可用）
  setAccessKey(k);
  $('gate').classList.add('hidden');
  try {
    if (!(await verify(k))) lock(BAD_LINK);
  } catch { /* 主機暫時連不上 */ }
}

initGate();
