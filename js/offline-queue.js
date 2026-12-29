/* ============================================================
   Little Things — Persistent Offline Queue & Snapshot Cache
   Uses built-in IndexedDB, strictly scoped by user_id, so
   unsynchronised edits survive closing and reopening the app.
   ============================================================ */

(function () {
  "use strict";

  const DB_NAME = "little-things-offline-v1";
  const DB_VERSION = 1;
  const STORE_QUEUE = "pending_ops";
  const STORE_SNAPSHOT = "user_snapshots";

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_QUEUE)) {
          const q = db.createObjectStore(STORE_QUEUE, { keyPath: "storageKey" });
          q.createIndex("by_user", "userId", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_SNAPSHOT)) {
          db.createObjectStore(STORE_SNAPSHOT, { keyPath: "userId" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function enqueue(userId, opKey, type, payload) {
    const db = await openDB();
    const tx = db.transaction(STORE_QUEUE, "readwrite");
    const store = tx.objectStore(STORE_QUEUE);
    const storageKey = `${userId}::${opKey}`;
    store.put({
      storageKey,
      userId,
      opKey,
      type,
      payload,
      updatedAt: new Date().toISOString()
    });
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getAll(userId) {
    const db = await openDB();
    const tx = db.transaction(STORE_QUEUE, "readonly");
    const idx = tx.objectStore(STORE_QUEUE).index("by_user");
    const rows = await reqToPromise(idx.getAll(userId));
    return (rows || []).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  }

  async function remove(userId, opKey) {
    const db = await openDB();
    const tx = db.transaction(STORE_QUEUE, "readwrite");
    tx.objectStore(STORE_QUEUE).delete(`${userId}::${opKey}`);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function count(userId) {
    const rows = await getAll(userId);
    return rows.length;
  }

  async function clearUser(userId) {
    const db = await openDB();
    const rows = await getAll(userId);
    const tx = db.transaction([STORE_QUEUE, STORE_SNAPSHOT], "readwrite");
    const qStore = tx.objectStore(STORE_QUEUE);
    rows.forEach((r) => qStore.delete(r.storageKey));
    tx.objectStore(STORE_SNAPSHOT).delete(userId);
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function saveSnapshot(userId, data) {
    const db = await openDB();
    const tx = db.transaction(STORE_SNAPSHOT, "readwrite");
    tx.objectStore(STORE_SNAPSHOT).put({
      userId,
      savedAt: new Date().toISOString(),
      data
    });
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function loadSnapshot(userId) {
    const db = await openDB();
    const tx = db.transaction(STORE_SNAPSHOT, "readonly");
    return reqToPromise(tx.objectStore(STORE_SNAPSHOT).get(userId));
  }

  window.LT_OFFLINE = {
    enqueue,
    getAll,
    remove,
    count,
    clearUser,
    saveSnapshot,
    loadSnapshot
  };
})();
