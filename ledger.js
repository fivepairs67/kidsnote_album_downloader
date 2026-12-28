// Keep file receipts and outstanding tasks across service-worker and browser restarts.
// No API responses, signed URLs, credentials or document contents are stored here.
let connection;

function openLedger() {
  if (!connection) {
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open('kidsnote-downloads', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('entries');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  }
  return connection;
}

async function access(mode, operation) {
  const db = await openLedger();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('entries', mode);
    const request = operation(tx.objectStore('entries'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error('저장 기록을 처리하지 못했습니다.'));
  });
}

export const read = key => access('readonly', store => store.get(key));
export const write = (key, value) => access('readwrite', store => store.put(value, key));
export const remove = key => access('readwrite', store => store.delete(key));

export function list(prefix) {
  const range = IDBKeyRange.bound(prefix, [...prefix, []], false, true);
  return access('readonly', store => store.getAll(range));
}

export async function fingerprint(parts) {
  const bytes = new TextEncoder().encode(JSON.stringify(parts));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
