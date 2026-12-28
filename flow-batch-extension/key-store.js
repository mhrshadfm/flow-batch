/*
 * Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) · MIT License
 * Keeps the user's own Gemini API key, only for the optional Gemini mode.
 *
 * The key is in the extension's own database, not in chrome.storage: a web page
 * can't read it, and neither can Flow Batch's panel inside the Flow page. Only
 * the key page (key.html) and background.js load this file. The one thing the
 * panel is told is whether there is a key.
 */
(function (root) {
  'use strict';
  const FLAG = 'flowBatch.geminiKey'; // true = there is a key

  const db = (mode, fn) =>
    new Promise((resolve, reject) => {
      const open = indexedDB.open('flow-batch-key', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('kv', mode);
        const req = fn(tx.objectStore('kv'));
        tx.oncomplete = () => (open.result.close(), resolve(req.result));
        tx.onerror = tx.onabort = () => (open.result.close(), reject(tx.error));
      };
    });

  const get = () => db('readonly', (s) => s.get('gemini')).then((k) => k || '');
  async function set(key) {
    await db('readwrite', (s) => s.put(key, 'gemini'));
    await chrome.storage.local.set({ [FLAG]: true });
  }
  async function remove() {
    await db('readwrite', (s) => s.delete('gemini'));
    await chrome.storage.local.remove(FLAG);
  }

  root.FlowBatchKey = { get, set, remove };
})(globalThis);
