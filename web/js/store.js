// 最近的譜：存在這支手機／電腦的瀏覽器（IndexedDB），重新整理或切 App 回來不會不見
const DB = 'chord-transpose';
const STORE = 'songs';
const KEEP = 20;

function open() {
  return new Promise((res, rej) => {
    if (!('indexedDB' in window)) { rej(new Error('no idb')); return; }
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}

/** rec: {id, title, type, view, src, semis, acc, images:[dataUrl], updated} */
export async function saveSong(rec) {
  try {
    await tx('readwrite', (s) => s.put({ ...rec, updated: Date.now() }));
    const all = await listSongs();
    for (const old of all.slice(KEEP)) await deleteSong(old.id);
  } catch { /* 無痕模式等情況存不了就算了 */ }
}

export async function listSongs() {
  try {
    const all = await tx('readonly', (s) => s.getAll());
    return (all || []).sort((a, b) => b.updated - a.updated);
  } catch { return []; }
}

export async function deleteSong(id) {
  try { await tx('readwrite', (s) => s.delete(id)); } catch { /* 忽略 */ }
}

/** 存檔用的小圖（長邊 1400px），避免占太多空間 */
export async function shrink(dataUrl, max = 1400) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = dataUrl; });
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k);
  c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.78);
}
