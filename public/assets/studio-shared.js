// Shared browser-local utilities for Video Studio:
// 1. Cross-tool IndexedDB file handoff (same-origin, zero upload)
// 2. Dark in-app confirmation modal (replaces native window.confirm)
// 3. Before-unload unsaved work guard
// 4. Snapshot-based Undo/Redo history stack
// 5. SRT subtitle parser & formatter
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.StudioShared = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  // ==========================================
  // 1. SRT Subtitle Parser & Formatter
  // ==========================================
  function parseSrtTime(str) {
    const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
    if (!m) return NaN;
    const h = Number(m[1]);
    const min = Number(m[2]);
    const sec = Number(m[3]);
    const ms = Number(m[4].padEnd(3, '0'));
    return h * 3600 + min * 60 + sec + ms / 1000;
  }

  function formatSrtTime(sec) {
    const safe = Math.max(0, Number(sec) || 0);
    const totalMs = Math.round(safe * 1000);
    const h = Math.floor(totalMs / 3600000);
    const m = Math.floor((totalMs % 3600000) / 60000);
    const s = Math.floor((totalMs % 60000) / 1000);
    const ms = totalMs % 1000;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
  }

  function parseSrt(rawText) {
    const normalized = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
    if (!normalized) return [];
    const blocks = normalized.split(/\n{2,}/);
    const cues = [];
    for (const block of blocks) {
      const lines = block.split('\n').map(l => l.trimEnd()).filter(Boolean);
      if (lines.length < 2) continue;
      let timeLineIdx = lines.findIndex(l => l.includes('-->'));
      if (timeLineIdx === -1) continue;
      const parts = lines[timeLineIdx].split('-->');
      if (parts.length < 2) continue;
      const start = parseSrtTime(parts[0]);
      const end = parseSrtTime(parts[1].trim().split(/\s+/)[0]);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
      const text = lines.slice(timeLineIdx + 1).join('\n').replace(/<[^>]+>/g, '').trim();
      if (!text) continue;
      cues.push({
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2)),
        text
      });
    }
    return cues;
  }

  function stringifySrt(overlays) {
    const list = (overlays || [])
      .filter(ov => ov && String(ov.text || '').trim() && Number(ov.end) > Number(ov.start))
      .slice()
      .sort((a, b) => a.start - b.start || a.end - b.end);
    return list.map((ov, i) => (
      `${i + 1}\n${formatSrtTime(ov.start)} --> ${formatSrtTime(ov.end)}\n${String(ov.text).trim()}`
    )).join('\n\n') + (list.length ? '\n' : '');
  }

  // ==========================================
  // 2. Undo / Redo Snapshot History
  // ==========================================
  function createHistory(limit = 40) {
    let stack = [];
    let index = -1;
    let listeners = [];

    function notify() {
      const state = {
        canUndo: index > 0,
        canRedo: index >= 0 && index < stack.length - 1,
        size: stack.length,
        index
      };
      listeners.forEach(fn => { try { fn(state); } catch (_) {} });
    }

    return {
      reset(initialSnapshot) {
        stack = initialSnapshot !== undefined ? [JSON.stringify(initialSnapshot)] : [];
        index = stack.length - 1;
        notify();
      },
      push(snapshot) {
        const serialized = JSON.stringify(snapshot);
        if (index >= 0 && stack[index] === serialized) return false;
        if (index < stack.length - 1) stack = stack.slice(0, index + 1);
        stack.push(serialized);
        if (stack.length > limit) {
          stack.shift();
        }
        index = stack.length - 1;
        notify();
        return true;
      },
      undo() {
        if (index <= 0) return null;
        index--;
        notify();
        return JSON.parse(stack[index]);
      },
      redo() {
        if (index < 0 || index >= stack.length - 1) return null;
        index++;
        notify();
        return JSON.parse(stack[index]);
      },
      canUndo() { return index > 0; },
      canRedo() { return index >= 0 && index < stack.length - 1; },
      onChange(fn) {
        listeners.push(fn);
        notify();
      }
    };
  }

  // ==========================================
  // 3. IndexedDB Cross-Tool Handoff
  // ==========================================
  const DB_NAME = 'video_studio_handoff_v1';
  const STORE_NAME = 'transfers';
  const MAX_AGE_MS = 30 * 60 * 1000;

  function openHandoffDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
    });
  }

  async function cleanupStaleTransfers(db) {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const now = Date.now();
      await new Promise(resolve => {
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) { resolve(); return; }
          if (now - (cursor.value.createdAt || 0) > MAX_AGE_MS) {
            cursor.delete();
          }
          cursor.continue();
        };
        req.onerror = () => resolve();
      });
    } catch (_) {}
  }

  let suppressBeforeUnload = false;

  async function sendToTool(targetTool, blob, fileName, sourceLabel) {
    const allowed = new Set(['privacyblur', 'dualcut', 'autocut']);
    if (!allowed.has(targetTool)) throw new Error('Invalid target tool');
    if (!blob) throw new Error('No video blob to transfer');
    const db = await openHandoffDb();
    await cleanupStaleTransfers(db);
    const id = `tr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({
        id,
        blob,
        fileName: fileName || 'video_studio_transfer.webm',
        sourceLabel: sourceLabel || 'Video Studio',
        createdAt: Date.now()
      });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error('Failed to store handoff blob'));
    });
    db.close();
    suppressBeforeUnload = true;
    window.location.href = `../${targetTool}/?handoff=${encodeURIComponent(id)}`;
  }

  async function receiveHandoff() {
    if (typeof window === 'undefined' || !window.location) return null;
    const params = new URLSearchParams(window.location.search);
    const id = params.get('handoff');
    if (!id) return null;
    // Clean URL immediately
    params.delete('handoff');
    const cleanSearch = params.toString();
    const cleanUrl = window.location.pathname + (cleanSearch ? `?${cleanSearch}` : '') + window.location.hash;
    try { window.history.replaceState(null, '', cleanUrl); } catch (_) {}

    try {
      const db = await openHandoffDb();
      const record = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(id);
        getReq.onsuccess = () => {
          const val = getReq.result || null;
          if (val) store.delete(id);
          resolve(val);
        };
        getReq.onerror = () => reject(getReq.error);
      });
      db.close();
      if (!record || !record.blob) return null;
      const file = new File([record.blob], record.fileName || 'transfer.webm', {
        type: record.blob.type || 'video/webm'
      });
      return { file, sourceLabel: record.sourceLabel || '其他工具' };
    } catch (_) {
      return null;
    }
  }

  // ==========================================
  // 4. Dark In-App Confirm Modal & Unload Guard
  // ==========================================
  function confirmDialog({
    title = '確認操作',
    message = '',
    confirmText = '確定',
    cancelText = '取消',
    danger = false
  } = {}) {
    if (typeof document === 'undefined') return Promise.resolve(true);
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className = 'fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');

      const box = document.createElement('div');
      box.className = 'w-full max-w-md rounded-2xl bg-[#13161F] border border-[#272E3F] p-5 shadow-2xl space-y-4';

      const h3 = document.createElement('h3');
      h3.className = 'text-base font-bold text-slate-100';
      h3.textContent = title;

      const p = document.createElement('p');
      p.className = 'text-xs sm:text-sm text-slate-300 leading-relaxed whitespace-pre-line';
      p.textContent = message;

      const actions = document.createElement('div');
      actions.className = 'flex items-center justify-end gap-2 pt-1';

      const btnCancel = document.createElement('button');
      btnCancel.type = 'button';
      btnCancel.className = 'px-3.5 py-2 rounded-lg bg-[#1A1F2C] hover:bg-[#222838] border border-[#272E3F] text-xs font-medium text-slate-200 transition cursor-pointer';
      btnCancel.textContent = cancelText;

      const btnOk = document.createElement('button');
      btnOk.type = 'button';
      btnOk.className = danger
        ? 'px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white transition cursor-pointer'
        : 'px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-xs font-semibold text-slate-950 transition cursor-pointer';
      btnOk.textContent = confirmText;

      const finish = (val) => {
        document.removeEventListener('keydown', onKey);
        overlay.remove();
        resolve(val);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        else if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      };

      btnCancel.addEventListener('click', () => finish(false));
      btnOk.addEventListener('click', () => finish(true));
      overlay.addEventListener('click', e => { if (e.target === overlay) finish(false); });
      document.addEventListener('keydown', onKey);

      actions.append(btnCancel, btnOk);
      box.append(h3, p, actions);
      overlay.appendChild(box);
      document.body.appendChild(overlay);
      btnOk.focus();
    });
  }

  function installBeforeUnload(isDirtyFn) {
    if (typeof window === 'undefined') return;
    window.addEventListener('beforeunload', e => {
      try {
        if (!suppressBeforeUnload && isDirtyFn && isDirtyFn()) {
          e.preventDefault();
          e.returnValue = '';
        }
      } catch (_) {}
    });
  }

  // ==========================================
  // 5. Audio Bleep / Mute Envelope Helper (Shared for WebCodecs & Preview)
  // ==========================================
  function evaluateAudioMask(audioMasks, t) {
    if (!audioMasks || audioMasks.length === 0) return null;
    for (let i = 0; i < audioMasks.length; i++) {
      const m = audioMasks[i];
      if (m && m.enabled !== false && t >= m.start && t <= m.end) {
        return m;
      }
    }
    return null;
  }

  return {
    parseSrtTime,
    formatSrtTime,
    parseSrt,
    stringifySrt,
    createHistory,
    sendToTool,
    receiveHandoff,
    confirmDialog,
    installBeforeUnload,
    evaluateAudioMask
  };
});
