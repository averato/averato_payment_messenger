// This phone's storage (IndexedDB): the device record (account, token, the
// encrypted vault) and the message history (each message encrypted under a
// key from the recovery words, so nothing is readable while locked).
const DB = 'averato-messenger'
let dbp = null

function db() {
  dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 2)
    r.onupgradeneeded = () => {
      const d = r.result
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv')
      if (!d.objectStoreNames.contains('messages')) d.createObjectStore('messages', { keyPath: 'id' }).createIndex('peer', 'peer')
      // Files (photos, voice, documents): encrypted pieces, key `${fileId}:${i}` (lib/files.js).
      if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs')
    }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  return dbp
}

function tx(store, mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode)
    const out = fn(t.objectStore(store))
    // A request's result (undefined when nothing is stored), never the request itself.
    t.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out)
    t.onerror = () => reject(t.error)
  }))
}

export const get = (key) => tx('kv', 'readonly', (s) => s.get(key))
export const put = (key, value) => tx('kv', 'readwrite', (s) => s.put(value, key))
export const del = (key) => tx('kv', 'readwrite', (s) => s.delete(key))

export const saveMessage = (rec) => tx('messages', 'readwrite', (s) => s.put(rec))
export const deleteMessage = (id) => tx('messages', 'readwrite', (s) => s.delete(id))
export const messagesWith = (peer) => tx('messages', 'readonly', (s) => s.index('peer').getAll(peer))
export const allMessages = () => tx('messages', 'readonly', (s) => s.getAll())
export const putChunk = (fileId, i, bytes) => tx('blobs', 'readwrite', (s) => s.put(bytes, `${fileId}:${i}`))
export const getChunk = (fileId, i) => tx('blobs', 'readonly', (s) => s.get(`${fileId}:${i}`))
export const chunkCount = (fileId) => tx('blobs', 'readonly', (s) => s.count(IDBKeyRange.bound(`${fileId}:`, `${fileId}:\uffff`)))
export const deleteFile = (fileId) => tx('blobs', 'readwrite', (s) => s.delete(IDBKeyRange.bound(`${fileId}:`, `${fileId}:\uffff`)))
export const clearAll = () => Promise.all(['kv', 'messages', 'blobs'].map((n) => tx(n, 'readwrite', (s) => s.clear())))
