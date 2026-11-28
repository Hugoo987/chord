const LOCAL = 'http://127.0.0.1:8791';
let cached;

export async function getApiBase() {
  if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return LOCAL;
  if (cached) return cached;
  try {
    const r = await fetch('./backend.json?t=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    if (j.url) return (cached = String(j.url).replace(/\/$/, ''));
  } catch { /* 交給下面的錯誤訊息 */ }
  throw new Error('辨識服務暫時無法使用，請稍後再試');
}
