// 密碼畫面
import { getApiBase } from './config.js';

const KEY = 'chord-access-key';
const $ = (id) => document.getElementById(id);

export function getAccessKey() {
  try { return localStorage.getItem(KEY) || ''; } catch { return ''; }
}
function setAccessKey(v) {
  try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* 無痕模式 */ }
}

async function verify(pw) {
  const base = await getApiBase();
  let res;
  try {
    res = await fetch(base + '/api/auth', { method: 'POST', headers: { 'X-Access-Key': pw } });
  } catch {
    throw new Error('服務暫時無法使用，請稍後再試');
  }
  if (res.ok) return true;
  let msg = '密碼錯誤';
  try { msg = (await res.json()).error || msg; } catch { /* 忽略 */ }
  if (res.status === 401) return false;
  throw new Error(msg);
}

/** 顯示密碼畫面（密碼失效時由辨識流程呼叫） */
export function lock(message = '') {
  setAccessKey('');
  $('gate').classList.remove('hidden');
  $('gateMsg').textContent = message;
  $('gatePw').value = '';
  $('gatePw').focus();
}

/** 頁面載入時呼叫：有記住的密碼就自動驗證，否則顯示密碼畫面 */
export async function initGate() {
  const form = $('gateForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pw = $('gatePw').value.trim();
    if (!pw) return;
    $('gateBtn').disabled = true;
    $('gateMsg').textContent = '';
    try {
      if (await verify(pw)) {
        setAccessKey(pw);
        $('gate').classList.add('hidden');
      } else {
        $('gateMsg').textContent = '密碼錯誤';
        $('gatePw').select();
      }
    } catch (err) {
      $('gateMsg').textContent = err.message;
    } finally {
      $('gateBtn').disabled = false;
    }
  });
  const saved = getAccessKey();
  if (saved) {
    try {
      if (await verify(saved)) { $('gate').classList.add('hidden'); return; }
      setAccessKey('');
    } catch (err) {
      $('gateMsg').textContent = err.message;
    }
  }
  $('gatePw').focus();
}
