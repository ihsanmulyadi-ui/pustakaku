const open = new Promise((res, rej) => {
  const r = indexedDB.open('pustakaku', 1);
  r.onupgradeneeded = () => {
    for (const s of ['books', 'files', 'music']) r.result.createObjectStore(s, { keyPath: 'id' });
  };
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function run(store, mode, fn) {
  const db = await open;
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
export const all = s => run(s, 'readonly', o => o.getAll());
export const get = (s, id) => run(s, 'readonly', o => o.get(id));
export const put = (s, v) => run(s, 'readwrite', o => o.put(v));
export const del = (s, id) => run(s, 'readwrite', o => o.delete(id));
export const clear = s => run(s, 'readwrite', o => o.clear());
