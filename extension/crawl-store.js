let opening;
function database() {
  if (!opening) opening = new Promise((resolve, reject) => {
    const request = indexedDB.open('mango-ui-crawl', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('state');
      request.result.createObjectStore('pages', {keyPath:'index'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}
async function transaction(stores, mode, fn) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode); let result;
    fn(tx, v => { result = v; });
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Хранилище недоступно'));
  });
}
export const readJob = () => transaction(['state'], 'readonly', (tx, done) => { const r = tx.objectStore('state').get('current'); r.onsuccess = () => done(r.result || null); });
export const writeJob = job => transaction(['state'], 'readwrite', tx => tx.objectStore('state').put(job, 'current'));
export const updateJob = (id, status, patch) => transaction(['state'], 'readwrite', (tx, done) => {
  const store = tx.objectStore('state'), r = store.get('current');
  r.onsuccess = () => { const j = r.result; if (!j || j.id !== id || (status && j.status !== status)) { done(null); return; } Object.assign(j, patch); store.put(j, 'current'); done(j); };
});
export const resetJob = job => transaction(['state', 'pages'], 'readwrite', tx => { tx.objectStore('pages').clear(); tx.objectStore('state').put(job, 'current'); });
export const savePage = (job, page) => transaction(['state', 'pages'], 'readwrite', (tx, done) => {
  const state = tx.objectStore('state'), r = state.get('current');
  r.onsuccess = () => {
    if (r.result?.id !== job.id || r.result.status !== 'running' || job.count !== r.result.count + 1) { done(false); return; }
    tx.objectStore('pages').put(page); state.put(job, 'current'); done(true);
  };
});
export const readPages = () => transaction(['pages'], 'readonly', (tx, done) => { const r = tx.objectStore('pages').getAll(); r.onsuccess = () => done(r.result); });
export const readPage = index => transaction(['pages'], 'readonly', (tx, done) => { const r = tx.objectStore('pages').get(index); r.onsuccess = () => done(r.result); });
export const pageList = () => transaction(['pages'], 'readonly', (tx, done) => {
  const rows = [], r = tx.objectStore('pages').openCursor();
  r.onsuccess = () => { const c = r.result; if (!c) { done(rows); return; } const {index, url, title, error, screenshots, partial} = c.value; rows.push({index, url, title, error, shots:screenshots?.length || 0, partial}); c.continue(); };
});
