// Reports are kept only in this browser (IndexedDB), so a refresh does not reprocess a recording.
const DB = 'class-quality-assessor';
const STORE = 'reports';

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
}

export const reportId = (file, vttText) => `${file.name}|${file.size}|${file.lastModified}|${vttText ? vttText.length : 0}`;

export async function saveReport(id, report) {
  try { await tx('readwrite', (s) => s.put({ id, savedAt: Date.now(), report })); } catch { /* storage may be blocked */ }
}

export async function loadReport(id) {
  try {
    const db = await open();
    return await new Promise((resolve) => {
      const r = db.transaction(STORE).objectStore(STORE).get(id);
      r.onsuccess = () => resolve(r.result?.report || null);
      r.onerror = () => resolve(null);
    });
  } catch { return null; }
}

export async function listReports() {
  try {
    const db = await open();
    return await new Promise((resolve) => {
      const r = db.transaction(STORE).objectStore(STORE).getAll();
      r.onsuccess = () => resolve((r.result || []).sort((a, b) => b.savedAt - a.savedAt));
      r.onerror = () => resolve([]);
    });
  } catch { return []; }
}

export async function deleteReport(id) {
  try { await tx('readwrite', (s) => s.delete(id)); } catch { /* ignore */ }
}
