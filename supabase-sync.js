(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NewTabSupabaseSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (globalScope) {
  'use strict';

  const CONFIG_KEY = 'supabaseSyncConfigV1';
  const SESSION_KEY = 'supabaseSyncSessionV1';
  const META_KEY = 'supabaseSyncMetaV1';
  const BRIDGE_KEY = '_syncLocalStorageBridgeV1';
  const STORAGE_BUCKET = 'newtab-attachments';
  const ATTACHMENTS_DB_NAME = 'newtab-note-attachments';
  const ATTACHMENTS_STORE_NAME = 'files';
  const TRASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
  const DEFAULT_SUPABASE_CONFIG = {
    url: 'https://ukswjmmkwjpbakilwupi.supabase.co',
    anonKey: 'sb_publishable_KGUhtgsYnM0MLmtBCbcs5A_XS9nvXZz'
  };

  const SYNC_CHROME_KEYS = [
    'notebookWorkspace',
    'workspaceProjectsV1',
    'studyNotebooksV1',
    'savedPagesV1',
    'savedTabWorkspaces',
    'taskNoteLinksV1',
    'studyFlashcardReviewV1',
    'studyFlashcardWidgetStateV1',
    'pomodoroSessionsV1',
    'pomodoroState',
    'workspaceTimeTotalsV1',
    'workspaceTimeSessionsV1',
    'studyNotebookTimeSessionsV1',
    'savedCitations',
    'misNotas',
    'dashboardWidgetOrder',
    'dashboardWidgetCollapsed',
    'dashboardWidgetPinned',
    'weatherCity',
    'spotifySelectedPlaylistId',
    'spotifyPinnedPlaylistIds',
    'spotifyLyricsVisible',
    'canvasTaskCompletedIds',
    'canvasTaskDismissedIds',
    'canvasTaskSnapshot',
    'collectionOrderV1'
  ];

  const SYNC_LOCAL_STORAGE_KEYS = [
    'mistareas',
    'inboxReadStateV1',
    'notebookLayoutPrefsV1',
    'agendaWidgetViewV1',
    'dashboardWidgetCollapsedCacheV1',
    'misNotas',
    'misNotasPendingRecoveryV1',
    'taskNoteLinksV1',
    'notebookWorkspace'
  ];

  const BRIDGE_MANAGED_KEYS = [
    'mistareas',
    'inboxReadStateV1',
    'notebookLayoutPrefsV1',
    'agendaWidgetViewV1',
    'dashboardWidgetCollapsedCacheV1',
    'misNotas',
    'misNotasPendingRecoveryV1'
  ];

  const SYNC_STATE_KEYS = [
    'misNotas',
    'misNotasPendingRecoveryV1',
    'dashboardWidgetOrder',
    'dashboardWidgetCollapsed',
    'dashboardWidgetPinned',
    'notebookLayoutPrefsV1',
    'agendaWidgetViewV1',
    'weatherCity',
    'spotifySelectedPlaylistId',
    'spotifyPinnedPlaylistIds',
    'spotifyLyricsVisible',
    'studyFlashcardWidgetStateV1',
    'pomodoroState',
    'workspaceTimeTotalsV1',
    'canvasTaskCompletedIds',
    'canvasTaskDismissedIds',
    'canvasTaskSnapshot',
    'collectionOrderV1'
  ];

  const SET_UNION_STATE_KEYS = new Set(['canvasTaskCompletedIds', 'canvasTaskDismissedIds']);

  const ENTITY_TYPES = [
    'note',
    'note_folder',
    'tag',
    'workspace',
    'notebook',
    'task',
    'saved_page',
    'saved_page_folder',
    'saved_tab_group',
    'citation',
    'flashcard_review',
    'pomodoro_session',
    'workspace_time_session',
    'notebook_time_session',
    'task_note_link',
    'inbox_read_state'
  ];

  function deepClone(value) {
    if (value === undefined) return undefined;
    if (typeof structuredClone === 'function') {
      try { return structuredClone(value); } catch (_error) {}
    }
    return JSON.parse(JSON.stringify(value));
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function stableStringify(value) {
    if (value === null || value === undefined) return JSON.stringify(value ?? null);
    if (typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }

  function fastHash(input) {
    const str = typeof input === 'string' ? input : stableStringify(input);
    let h1 = 0xdeadbeef ^ str.length;
    let h2 = 0x41c6ce57 ^ str.length;
    for (let i = 0; i < str.length; i += 1) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  async function computeSha256Hex(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const cryptoApi = globalScope?.crypto;
    if (cryptoApi?.subtle?.digest) {
      const digest = await cryptoApi.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    }
    // Determinístico en entornos sin WebCrypto subtle
    let str = '';
    for (let i = 0; i < bytes.length; i += 1) str += String.fromCharCode(bytes[i]);
    return `fh-${bytes.length}-${fastHash(str)}`;
  }

  function randomUuid() {
    if (globalScope?.crypto?.randomUUID) return globalScope.crypto.randomUUID();
    return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function sanitizeSupabaseUrl(raw) {
    const text = String(raw || '').trim().replace(/\/+$/, '');
    if (!text) return '';
    try {
      const url = new URL(text.startsWith('http') ? text : `https://${text}`);
      if (!['https:', 'http:'].includes(url.protocol)) return '';
      return `${url.origin}${url.pathname === '/' ? '' : url.pathname}`;
    } catch (_error) {
      return '';
    }
  }

  function sanitizeStorageSegment(value) {
    return String(value || '').replace(/[^a-zA-Z0-9._-]/g, '_');
  }

  function safeJsonParse(raw, fallback) {
    if (typeof raw !== 'string') return raw === undefined ? fallback : raw;
    try {
      const parsed = JSON.parse(raw);
      return parsed === undefined ? fallback : parsed;
    } catch (_error) {
      return fallback;
    }
  }

  /**
   * Preserva claves desconocidas o específicas de otra plataforma (ej. Android vs Chrome)
   * sin sobrescribir las ediciones explícitas de la versión más reciente.
   */
  function mergePreservingUnknownFields(winner, loser) {
    if (!isPlainObject(winner) || !isPlainObject(loser)) return deepClone(winner);
    const merged = deepClone(winner);
    for (const key of Object.keys(loser)) {
      if (loser[key] === undefined) continue;
      if (!Object.prototype.hasOwnProperty.call(merged, key)) {
        merged[key] = deepClone(loser[key]);
      } else if (isPlainObject(merged[key]) && isPlainObject(loser[key])) {
        merged[key] = mergeObjectMissingKeys(merged[key], loser[key]);
      }
    }
    return merged;
  }

  function mergeObjectMissingKeys(target, source) {
    const result = { ...target };
    for (const key of Object.keys(source)) {
      if (source[key] === undefined) continue;
      if (!Object.prototype.hasOwnProperty.call(result, key)) {
        result[key] = deepClone(source[key]);
      } else if (isPlainObject(result[key]) && isPlainObject(source[key])) {
        result[key] = mergeObjectMissingKeys(result[key], source[key]);
      }
    }
    return result;
  }

  /**
   * Crea adaptadores por defecto para el entorno Chrome / DOM / Service Worker.
   */
  function createChromeAdapters() {
    const chromeStorageGet = (keys) => {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        return chrome.storage.local.get(keys);
      }
      return Promise.resolve({});
    };
    const chromeStorageSet = (values) => {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        return chrome.storage.local.set(values);
      }
      return Promise.resolve();
    };
    const chromeStorageRemove = (keys) => {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        return chrome.storage.local.remove(keys);
      }
      return Promise.resolve();
    };

    const hasLocalStorage = () => {
      try { return typeof localStorage !== 'undefined' && localStorage !== null; }
      catch (_error) { return false; }
    };

    const attachmentsAdapter = {
      async getAll() {
        if (typeof indexedDB === 'undefined') return [];
        const db = await openIdb();
        return new Promise((resolve, reject) => {
          const req = db.transaction(ATTACHMENTS_STORE_NAME, 'readonly').objectStore(ATTACHMENTS_STORE_NAME).getAll();
          req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
          req.onerror = () => reject(req.error || new Error('No se pudieron leer los adjuntos.'));
        });
      },
      async get(id) {
        if (typeof indexedDB === 'undefined') return null;
        const db = await openIdb();
        return new Promise((resolve, reject) => {
          const req = db.transaction(ATTACHMENTS_STORE_NAME, 'readonly').objectStore(ATTACHMENTS_STORE_NAME).get(id);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error || new Error('No se pudo leer el adjunto.'));
        });
      },
      async put(record) {
        if (typeof indexedDB === 'undefined') return;
        const db = await openIdb();
        return new Promise((resolve, reject) => {
          const tx = db.transaction(ATTACHMENTS_STORE_NAME, 'readwrite');
          tx.objectStore(ATTACHMENTS_STORE_NAME).put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('No se pudo guardar el adjunto.'));
          tx.onabort = () => reject(tx.error || new Error('No se pudo guardar el adjunto.'));
        });
      },
      async remove(id) {
        if (typeof indexedDB === 'undefined' || !id) return;
        const db = await openIdb();
        return new Promise((resolve, reject) => {
          const tx = db.transaction(ATTACHMENTS_STORE_NAME, 'readwrite');
          tx.objectStore(ATTACHMENTS_STORE_NAME).delete(id);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      }
    };

    let idbPromise = null;
    function openIdb() {
      if (idbPromise) return idbPromise;
      idbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(ATTACHMENTS_DB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(ATTACHMENTS_STORE_NAME)) {
            req.result.createObjectStore(ATTACHMENTS_STORE_NAME, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('No se pudo abrir IndexedDB de adjuntos.'));
      });
      return idbPromise;
    }

    return {
      chromeGet: chromeStorageGet,
      chromeSet: chromeStorageSet,
      chromeRemove: chromeStorageRemove,
      localGet(key) {
        if (!hasLocalStorage()) return null;
        try { return localStorage.getItem(key); } catch (_error) { return null; }
      },
      localSet(key, rawValue) {
        if (!hasLocalStorage()) return;
        try { localStorage.setItem(key, rawValue); } catch (_error) {}
      },
      localRemove(key) {
        if (!hasLocalStorage()) return;
        try { localStorage.removeItem(key); } catch (_error) {}
      },
      attachments: attachmentsAdapter,
      fetch: (...args) => globalScope.fetch(...args),
      platform: 'chrome',
      defaultConfig: DEFAULT_SUPABASE_CONFIG
    };
  }

  /**
   * Cliente HTTP REST + Auth + Storage para Supabase compatible con MV3 CSP y Node.
   */
  class SupabaseHttpClient {
    constructor(config, fetchImpl) {
      this.url = sanitizeSupabaseUrl(config?.url);
      this.anonKey = String(config?.anonKey || '').trim();
      this.fetch = fetchImpl || ((...args) => globalScope.fetch(...args));
    }

    assertConfigured() {
      if (!this.url || !this.anonKey) {
        throw new Error('Configura la URL de tu proyecto y la Anon Key de Supabase primero.');
      }
    }

    headers(accessToken, extra = {}) {
      this.assertConfigured();
      const hdrs = {
        apikey: this.anonKey,
        ...extra
      };
      const bearer = accessToken || (this.anonKey.startsWith('eyJ') ? this.anonKey : '');
      if (bearer) hdrs.Authorization = `Bearer ${bearer}`;
      return hdrs;
    }

    async requestJson(path, options = {}, accessToken = null) {
      this.assertConfigured();
      const response = await this.fetch(`${this.url}${path}`, {
        ...options,
        headers: this.headers(accessToken, options.headers || {})
      });
      const text = await response.text();
      const payload = text ? safeJsonParse(text, { message: text }) : null;
      if (!response.ok) {
        let msg = payload?.msg || payload?.error_description || payload?.message || payload?.error || `Error HTTP ${response.status}`;
        if (payload?.code === 'PGRST205') {
          msg = 'Faltan las tablas en Supabase. Ejecuta supabase_schema.sql en el SQL Editor de tu proyecto.';
        }
        const err = new Error(String(msg));
        err.status = response.status;
        err.payload = payload;
        throw err;
      }
      return payload;
    }

    async signUp(email, password) {
      const payload = await this.requestJson('/auth/v1/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: String(email || '').trim(), password: String(password || '') })
      });
      const session = normalizeAuthPayload(payload);
      return {
        user: payload?.user || session?.user || null,
        session,
        needsEmailConfirmation: !session?.access_token
      };
    }

    async signInWithPassword(email, password) {
      const payload = await this.requestJson('/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: String(email || '').trim(), password: String(password || '') })
      });
      const session = normalizeAuthPayload(payload);
      if (!session?.access_token) throw new Error('Supabase no devolvió un token de sesión válido.');
      return session;
    }

    async refreshSession(refreshToken) {
      if (!refreshToken) throw new Error('La sesión expiró; inicia sesión nuevamente.');
      const payload = await this.requestJson('/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken })
      });
      const session = normalizeAuthPayload(payload);
      if (!session?.access_token) throw new Error('No se pudo renovar la sesión de Supabase.');
      return session;
    }

    async signOut(accessToken) {
      if (!accessToken || !this.url || !this.anonKey) return;
      try {
        await this.fetch(`${this.url}/auth/v1/logout`, {
          method: 'POST',
          headers: this.headers(accessToken)
        });
      } catch (_error) {}
    }

    async selectAll(table, accessToken, userId, pageSize = 1000) {
      const rows = [];
      let offset = 0;
      while (true) {
        const query = `/rest/v1/${table}?select=*&user_id=eq.${encodeURIComponent(userId)}&limit=${pageSize}&offset=${offset}`;
        const chunk = await this.requestJson(query, { method: 'GET' }, accessToken);
        if (!Array.isArray(chunk) || !chunk.length) break;
        rows.push(...chunk);
        if (chunk.length < pageSize) break;
        offset += pageSize;
      }
      return rows;
    }

    async upsertRows(table, rows, onConflict, accessToken, batchSize = 150) {
      if (!Array.isArray(rows) || !rows.length) return [];
      const results = [];
      for (let i = 0; i < rows.length; i += batchSize) {
        const chunk = rows.slice(i, i + batchSize);
        const res = await this.requestJson(
          `/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Prefer: 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify(chunk)
          },
          accessToken
        );
        if (Array.isArray(res)) results.push(...res);
      }
      return results;
    }

    async uploadAttachmentObject(storagePath, blobOrBytes, mimeType, accessToken) {
      this.assertConfigured();
      const body = await toBinaryPayload(blobOrBytes);
      const response = await this.fetch(`${this.url}/storage/v1/object/${STORAGE_BUCKET}/${storagePath}`, {
        method: 'POST',
        headers: this.headers(accessToken, {
          'Content-Type': mimeType || 'application/octet-stream',
          'x-upsert': 'true'
        }),
        body
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        const payload = safeJsonParse(text, { message: text });
        throw new Error(payload?.message || payload?.error || `Error subiendo adjunto (${response.status})`);
      }
      return true;
    }

    async downloadAttachmentObject(storagePath, mimeType, accessToken) {
      this.assertConfigured();
      const response = await this.fetch(`${this.url}/storage/v1/object/${STORAGE_BUCKET}/${storagePath}`, {
        method: 'GET',
        headers: this.headers(accessToken)
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(`No se pudo descargar adjunto ${storagePath} (${response.status}): ${text}`);
      }
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      if (typeof Blob !== 'undefined') {
        return new Blob([bytes], { type: mimeType || response.headers.get('content-type') || 'application/octet-stream' });
      }
      return { bytes, type: mimeType || 'application/octet-stream', size: bytes.byteLength };
    }

    async deleteAttachmentObject(storagePath, accessToken) {
      this.assertConfigured();
      await this.fetch(`${this.url}/storage/v1/object/${STORAGE_BUCKET}/${storagePath}`, {
        method: 'DELETE',
        headers: this.headers(accessToken)
      }).catch(() => {});
    }
  }

  function normalizeAuthPayload(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const src = payload.session && typeof payload.session === 'object' ? payload.session : payload;
    if (!src.access_token) return null;
    const expiresIn = Number(src.expires_in) || 3600;
    const expiresAt = src.expires_at
      ? (Number(src.expires_at) > 1e12 ? Number(src.expires_at) : Number(src.expires_at) * 1000)
      : Date.now() + expiresIn * 1000;
    return {
      access_token: src.access_token,
      refresh_token: src.refresh_token || '',
      token_type: src.token_type || 'bearer',
      expires_at: expiresAt,
      user: src.user || payload.user || null
    };
  }

  async function toBinaryPayload(blobOrRecord) {
    const raw = blobOrRecord?.blob ?? blobOrRecord;
    if (raw instanceof Uint8Array) return raw;
    if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
    if (raw && typeof raw.arrayBuffer === 'function') {
      return new Uint8Array(await raw.arrayBuffer());
    }
    if (raw?.bytes instanceof Uint8Array) return raw.bytes;
    if (Array.isArray(raw?.bytes)) return new Uint8Array(raw.bytes);
    return new Uint8Array(0);
  }

  async function readBinaryBytes(record) {
    const raw = record?.blob ?? record;
    if (raw instanceof Uint8Array) return raw;
    if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
    if (raw && typeof raw.arrayBuffer === 'function') {
      return new Uint8Array(await raw.arrayBuffer());
    }
    if (raw?.bytes instanceof Uint8Array) return raw.bytes;
    if (Array.isArray(raw?.bytes)) return new Uint8Array(raw.bytes);
    if (typeof Buffer !== 'undefined' && Buffer.isBuffer(raw)) return new Uint8Array(raw);
    return null;
  }

  /**
   * Lee el estado completo del dispositivo (chrome.storage.local + puente/localStorage)
   * y lo descompone en entidades normalizadas y estados clave-valor sin perder campos.
   */
  async function readLocalBundle(adapters) {
    const chromeSaved = await adapters.chromeGet([...SYNC_CHROME_KEYS, BRIDGE_KEY, META_KEY]);
    const bridge = isPlainObject(chromeSaved[BRIDGE_KEY]?.keys) ? chromeSaved[BRIDGE_KEY].keys : {};

    const readJsonStore = (key, fallback, preferLocalStorage = true) => {
      const bridgeEntry = bridge[key];
      let lsRaw = null;
      if (preferLocalStorage) lsRaw = adapters.localGet(key);
      if (typeof lsRaw === 'string' && lsRaw !== '') {
        const parsed = safeJsonParse(lsRaw, fallback);
        if (bridgeEntry && Number(bridgeEntry.updatedAt) > Number(bridgeEntry.localAppliedAt || 0) && bridgeEntry.origin === 'remote') {
          return deepClone(safeJsonParse(bridgeEntry.raw, fallback));
        }
        return parsed;
      }
      if (bridgeEntry && typeof bridgeEntry.raw === 'string') {
        return deepClone(safeJsonParse(bridgeEntry.raw, fallback));
      }
      if (chromeSaved[key] !== undefined) return deepClone(chromeSaved[key]);
      return deepClone(fallback);
    };

    const readRawStringStore = (key) => {
      const lsRaw = adapters.localGet(key);
      if (typeof lsRaw === 'string') return lsRaw;
      if (bridge[key] && typeof bridge[key].raw === 'string') return bridge[key].raw;
      if (typeof chromeSaved[key] === 'string') return chromeSaved[key];
      return undefined;
    };

    const notebookWorkspace = isPlainObject(chromeSaved.notebookWorkspace)
      ? deepClone(chromeSaved.notebookWorkspace)
      : readJsonStore('notebookWorkspace', { folders: [], notes: [], tags: [] }, true);
    if (!Array.isArray(notebookWorkspace.folders)) notebookWorkspace.folders = [];
    if (!Array.isArray(notebookWorkspace.notes)) notebookWorkspace.notes = [];
    if (!Array.isArray(notebookWorkspace.tags)) notebookWorkspace.tags = [];

    const tasks = readJsonStore('mistareas', [], true);
    const inboxReadState = readJsonStore('inboxReadStateV1', {}, true);
    const taskNoteLinks = isPlainObject(chromeSaved.taskNoteLinksV1)
      ? deepClone(chromeSaved.taskNoteLinksV1)
      : readJsonStore('taskNoteLinksV1', {}, true);

    const meta = normalizeMeta(chromeSaved[META_KEY]);
    const now = Date.now();
    const entities = new Map();

    const registerEntity = (type, id, item, explicitUpdatedAt = null) => {
      if (id === undefined || id === null || id === '') return;
      const entityId = String(id);
      const mapKey = `${type}:${entityId}`;
      const payload = deepClone(item);
      const hash = fastHash(payload);
      const prevTracker = meta.entityTrackers[mapKey];
      const itemUpdated = Number(explicitUpdatedAt ?? payload?.updatedAt ?? payload?.completedAt ?? payload?.lastReviewedAt ?? payload?.endedAt ?? payload?.addedAt ?? payload?.savedAt ?? payload?.createdAt) || 0;
      let updatedAt = itemUpdated;
      if (prevTracker && prevTracker.hash !== hash) {
        updatedAt = Math.max(updatedAt, now);
      } else if (!prevTracker) {
        updatedAt = updatedAt || now;
      } else {
        updatedAt = Math.max(updatedAt, Number(prevTracker.updatedAt) || 0);
      }
      entities.set(mapKey, {
        entity_type: type,
        entity_id: entityId,
        data: payload,
        updated_at: updatedAt,
        deleted_at: null,
        hash
      });
    };

    // Notas, carpetas y etiquetas
    notebookWorkspace.folders.forEach((folder) => {
      if (folder && folder.id) registerEntity('note_folder', folder.id, folder);
    });
    notebookWorkspace.notes.forEach((note) => {
      if (!note || !note.id) return;
      // Saltar borradores vacíos efímeros si todavía no tienen contenido real
      if (note._draft && !noteHasRealContent(note)) return;
      const cleanNote = { ...note };
      delete cleanNote._draft;
      registerEntity('note', note.id, cleanNote);
    });
    notebookWorkspace.tags.forEach((tag) => {
      if (tag && tag.id) registerEntity('tag', tag.id, tag);
    });

    // Workspaces
    (Array.isArray(chromeSaved.workspaceProjectsV1) ? chromeSaved.workspaceProjectsV1 : []).forEach((project) => {
      if (project && project.id) registerEntity('workspace', project.id, project);
    });

    // Cuadernos
    (Array.isArray(chromeSaved.studyNotebooksV1) ? chromeSaved.studyNotebooksV1 : []).forEach((book) => {
      if (book && book.id) registerEntity('notebook', book.id, book);
    });

    // Páginas y carpetas guardadas
    const savedPages = isPlainObject(chromeSaved.savedPagesV1) ? chromeSaved.savedPagesV1 : { folders: [], pages: [] };
    (Array.isArray(savedPages.folders) ? savedPages.folders : []).forEach((folder) => {
      if (folder && folder.id) registerEntity('saved_page_folder', folder.id, folder);
    });
    (Array.isArray(savedPages.pages) ? savedPages.pages : []).forEach((page) => {
      if (page && page.id) registerEntity('saved_page', page.id, page);
    });

    // Grupos de pestañas guardadas
    (Array.isArray(chromeSaved.savedTabWorkspaces) ? chromeSaved.savedTabWorkspaces : []).forEach((group) => {
      if (group && group.id) registerEntity('saved_tab_group', group.id, group);
    });

    // Citas APA
    (Array.isArray(chromeSaved.savedCitations) ? chromeSaved.savedCitations : []).forEach((citation) => {
      if (citation && citation.id) registerEntity('citation', citation.id, citation);
    });

    // Tareas y eventos locales
    (Array.isArray(tasks) ? tasks : []).forEach((task) => {
      if (task && task.id !== undefined && task.id !== null) registerEntity('task', String(task.id), task);
    });

    // Relación tarea -> nota
    Object.entries(isPlainObject(taskNoteLinks) ? taskNoteLinks : {}).forEach(([taskKey, noteId]) => {
      if (taskKey && noteId) registerEntity('task_note_link', taskKey, { key: taskKey, noteId });
    });

    // Estado de lectura en Inbox
    Object.entries(isPlainObject(inboxReadState) ? inboxReadState : {}).forEach(([key, rec]) => {
      if (!key) return;
      const obj = isPlainObject(rec) ? { ...rec, key } : { key, read: Boolean(rec) };
      registerEntity('inbox_read_state', key, obj, rec?.updatedAt);
    });

    // Flashcard spaced repetition
    const flashcardReview = isPlainObject(chromeSaved.studyFlashcardReviewV1) ? chromeSaved.studyFlashcardReviewV1 : {};
    Object.entries(flashcardReview).forEach(([cardKey, rec]) => {
      if (cardKey && rec) registerEntity('flashcard_review', cardKey, { ...rec, key: cardKey }, rec.lastReviewedAt);
    });

    // Sesiones de tiempo (Pomodoro, Workspaces, Cuadernos)
    (Array.isArray(chromeSaved.pomodoroSessionsV1) ? chromeSaved.pomodoroSessionsV1 : []).forEach((sess) => {
      if (sess && sess.id) registerEntity('pomodoro_session', sess.id, sess, sess.completedAt || sess.startedAt);
    });
    (Array.isArray(chromeSaved.workspaceTimeSessionsV1) ? chromeSaved.workspaceTimeSessionsV1 : []).forEach((sess) => {
      if (sess && sess.id) registerEntity('workspace_time_session', sess.id, sess, sess.endedAt || sess.startedAt);
    });
    (Array.isArray(chromeSaved.studyNotebookTimeSessionsV1) ? chromeSaved.studyNotebookTimeSessionsV1 : []).forEach((sess) => {
      if (sess && sess.id) registerEntity('notebook_time_session', sess.id, sess, sess.endedAt || sess.startedAt);
    });

    // Detectar eliminaciones locales (entidades que estaban trackeadas y ahora faltan)
    for (const [mapKey, tracker] of Object.entries(meta.entityTrackers)) {
      if (entities.has(mapKey)) continue;
      if (tracker.deletedAt) {
        const [entityType, ...rest] = mapKey.split(':');
        entities.set(mapKey, {
          entity_type: entityType,
          entity_id: rest.join(':'),
          data: tracker.lastDeletedData || {},
          updated_at: tracker.deletedAt,
          deleted_at: tracker.deletedAt,
          hash: tracker.hash
        });
      } else {
        const colonIdx = mapKey.indexOf(':');
        const entityType = mapKey.slice(0, colonIdx);
        const entityId = mapKey.slice(colonIdx + 1);
        const deletedAt = now;
        entities.set(mapKey, {
          entity_type: entityType,
          entity_id: entityId,
          data: {},
          updated_at: deletedAt,
          deleted_at: deletedAt,
          hash: 'deleted'
        });
      }
    }

    // Estados clave-valor
    const states = new Map();
    const stateReaders = {
      misNotas: () => readRawStringStore('misNotas'),
      misNotasPendingRecoveryV1: () => readRawStringStore('misNotasPendingRecoveryV1'),
      dashboardWidgetOrder: () => chromeSaved.dashboardWidgetOrder,
      dashboardWidgetCollapsed: () => chromeSaved.dashboardWidgetCollapsed,
      dashboardWidgetPinned: () => chromeSaved.dashboardWidgetPinned,
      notebookLayoutPrefsV1: () => readJsonStore('notebookLayoutPrefsV1', undefined, true),
      agendaWidgetViewV1: () => readRawStringStore('agendaWidgetViewV1'),
      weatherCity: () => chromeSaved.weatherCity,
      spotifySelectedPlaylistId: () => chromeSaved.spotifySelectedPlaylistId,
      spotifyPinnedPlaylistIds: () => chromeSaved.spotifyPinnedPlaylistIds,
      spotifyLyricsVisible: () => chromeSaved.spotifyLyricsVisible,
      studyFlashcardWidgetStateV1: () => chromeSaved.studyFlashcardWidgetStateV1,
      pomodoroState: () => chromeSaved.pomodoroState,
      workspaceTimeTotalsV1: () => chromeSaved.workspaceTimeTotalsV1,
      canvasTaskCompletedIds: () => chromeSaved.canvasTaskCompletedIds,
      canvasTaskDismissedIds: () => chromeSaved.canvasTaskDismissedIds,
      canvasTaskSnapshot: () => chromeSaved.canvasTaskSnapshot,
      collectionOrderV1: () => {
        const order = {
          note_folder: (notebookWorkspace.folders || []).map((x) => x?.id).filter(Boolean),
          note: (notebookWorkspace.notes || []).filter((n) => n && n.id && (!n._draft || noteHasRealContent(n))).map((n) => n.id),
          tag: (notebookWorkspace.tags || []).map((x) => x?.id).filter(Boolean),
          workspace: (Array.isArray(chromeSaved.workspaceProjectsV1) ? chromeSaved.workspaceProjectsV1 : []).map((x) => x?.id).filter(Boolean),
          notebook: (Array.isArray(chromeSaved.studyNotebooksV1) ? chromeSaved.studyNotebooksV1 : []).map((x) => x?.id).filter(Boolean),
          saved_page_folder: (Array.isArray(savedPages.folders) ? savedPages.folders : []).map((x) => x?.id).filter(Boolean),
          saved_page: (Array.isArray(savedPages.pages) ? savedPages.pages : []).map((x) => x?.id).filter(Boolean),
          saved_tab_group: (Array.isArray(chromeSaved.savedTabWorkspaces) ? chromeSaved.savedTabWorkspaces : []).map((x) => x?.id).filter(Boolean),
          citation: (Array.isArray(chromeSaved.savedCitations) ? chromeSaved.savedCitations : []).map((x) => x?.id).filter(Boolean),
          task: (Array.isArray(tasks) ? tasks : []).filter((x) => x && x.id !== undefined && x.id !== null).map((x) => String(x.id))
        };
        const hasAny = Object.values(order).some((arr) => arr.length > 0);
        return hasAny ? order : undefined;
      }
    };

    for (const key of SYNC_STATE_KEYS) {
      const value = stateReaders[key]();
      if (value === undefined) continue;
      const cloned = deepClone(value);
      const hash = fastHash(cloned);
      const prev = meta.stateTrackers[key];
      const isTriviallyEmpty = cloned === '' || cloned === null || (Array.isArray(cloned) && cloned.length === 0) || (isPlainObject(cloned) && Object.keys(cloned).length === 0);
      const updatedAt = !meta.lastSyncAt && isTriviallyEmpty
        ? 0
        : (!prev || prev.hash !== hash ? now : (Number(prev.updatedAt) || now));
      states.set(key, { state_key: key, value: cloned, updated_at: updatedAt, hash });
    }

    return {
      chromeSaved,
      notebookWorkspace,
      entities,
      states,
      meta,
      now
    };
  }

  function noteHasRealContent(note) {
    return Boolean(
      String(note.title || '').trim()
      || String(note.content || '').replace(/<[^>]+>/g, '').trim()
      || (Array.isArray(note.attachments) && note.attachments.length)
      || (Array.isArray(note.tagIds) && note.tagIds.length)
      || note.linkedTaskKey
    );
  }

  function normalizeMeta(savedMeta) {
    const base = isPlainObject(savedMeta) ? savedMeta : {};
    return {
      deviceId: typeof base.deviceId === 'string' && base.deviceId ? base.deviceId : `dev-${randomUuid()}`,
      lastSyncAt: Number(base.lastSyncAt) || 0,
      lastPushAt: Number(base.lastPushAt) || 0,
      lastPullAt: Number(base.lastPullAt) || 0,
      lastStatus: typeof base.lastStatus === 'string' ? base.lastStatus : 'idle',
      lastError: typeof base.lastError === 'string' ? base.lastError : '',
      entityTrackers: isPlainObject(base.entityTrackers) ? { ...base.entityTrackers } : {},
      stateTrackers: isPlainObject(base.stateTrackers) ? { ...base.stateTrackers } : {},
      attachmentTrackers: isPlainObject(base.attachmentTrackers) ? { ...base.attachmentTrackers } : {}
    };
  }

  /**
   * Fusiona entidades locales y remotas respetando updated_at, tombstones y claves
   * desconocidas multiplataforma.
   */
  function mergeEntities(localEntities, remoteRows, deviceId) {
    const remoteMap = new Map();
    for (const row of Array.isArray(remoteRows) ? remoteRows : []) {
      if (!row?.entity_type || !row?.entity_id) continue;
      remoteMap.set(`${row.entity_type}:${row.entity_id}`, row);
    }

    const mergedMap = new Map();
    const toPush = [];
    let pullUpdatesCount = 0;

    const allKeys = new Set([...localEntities.keys(), ...remoteMap.keys()]);
    for (const key of allKeys) {
      const local = localEntities.get(key) || null;
      const remote = remoteMap.get(key) || null;

      if (local && !remote) {
        mergedMap.set(key, local);
        toPush.push({
          entity_type: local.entity_type,
          entity_id: local.entity_id,
          data: local.data,
          updated_at: local.updated_at,
          deleted_at: local.deleted_at || null,
          device_id: deviceId
        });
        continue;
      }

      if (!local && remote) {
        pullUpdatesCount += 1;
        mergedMap.set(key, {
          entity_type: remote.entity_type,
          entity_id: remote.entity_id,
          data: deepClone(remote.data || {}),
          updated_at: Number(remote.updated_at) || Date.now(),
          deleted_at: remote.deleted_at ? Number(remote.deleted_at) : null,
          hash: fastHash(remote.data || {})
        });
        continue;
      }

      // Ambos existen: resolver conflicto por timestamp y preservar claves desconocidas
      const localDeleted = local.deleted_at ? Number(local.deleted_at) : null;
      const remoteDeleted = remote.deleted_at ? Number(remote.deleted_at) : null;
      const localTs = localDeleted || Number(local.updated_at) || 0;
      const remoteTs = remoteDeleted || Number(remote.updated_at) || 0;

      if (remoteDeleted && !localDeleted) {
        if (remoteDeleted >= localTs) {
          pullUpdatesCount += 1;
          mergedMap.set(key, {
            entity_type: remote.entity_type,
            entity_id: remote.entity_id,
            data: deepClone(remote.data || {}),
            updated_at: remoteTs,
            deleted_at: remoteDeleted,
            hash: fastHash(remote.data || {})
          });
        } else {
          // Editado localmente después del borrado remoto: resucitar en la nube
          mergedMap.set(key, local);
          toPush.push({
            entity_type: local.entity_type,
            entity_id: local.entity_id,
            data: local.data,
            updated_at: localTs,
            deleted_at: null,
            device_id: deviceId
          });
        }
        continue;
      }

      if (localDeleted && !remoteDeleted) {
        if (localDeleted >= remoteTs) {
          mergedMap.set(key, local);
          toPush.push({
            entity_type: local.entity_type,
            entity_id: local.entity_id,
            data: local.data,
            updated_at: localDeleted,
            deleted_at: localDeleted,
            device_id: deviceId
          });
        } else {
          pullUpdatesCount += 1;
          mergedMap.set(key, {
            entity_type: remote.entity_type,
            entity_id: remote.entity_id,
            data: deepClone(remote.data || {}),
            updated_at: remoteTs,
            deleted_at: null,
            hash: fastHash(remote.data || {})
          });
        }
        continue;
      }

      if (localDeleted && remoteDeleted) {
        const finalDeleted = Math.max(localDeleted, remoteDeleted);
        mergedMap.set(key, {
          entity_type: local.entity_type,
          entity_id: local.entity_id,
          data: {},
          updated_at: finalDeleted,
          deleted_at: finalDeleted,
          hash: 'deleted'
        });
        if (localDeleted > remoteDeleted) {
          toPush.push({
            entity_type: local.entity_type,
            entity_id: local.entity_id,
            data: {},
            updated_at: finalDeleted,
            deleted_at: finalDeleted,
            device_id: deviceId
          });
        }
        continue;
      }

      // Ambos vivos
      const remoteHash = fastHash(remote.data || {});
      if (local.hash === remoteHash) {
        // Incluso si el hash es igual, tomar el objeto fusionado por si orden interno difiere
        mergedMap.set(key, local);
        continue;
      }

      if (remoteTs > localTs) {
        const mergedData = mergePreservingUnknownFields(remote.data || {}, local.data || {});
        const mergedHash = fastHash(mergedData);
        pullUpdatesCount += 1;
        mergedMap.set(key, {
          entity_type: remote.entity_type,
          entity_id: remote.entity_id,
          data: mergedData,
          updated_at: remoteTs,
          deleted_at: null,
          hash: mergedHash
        });
        if (mergedHash !== remoteHash) {
          toPush.push({
            entity_type: remote.entity_type,
            entity_id: remote.entity_id,
            data: mergedData,
            updated_at: remoteTs + 1,
            deleted_at: null,
            device_id: deviceId
          });
        }
      } else {
        const mergedData = mergePreservingUnknownFields(local.data || {}, remote.data || {});
        const mergedHash = fastHash(mergedData);
        const finalTs = Math.max(localTs, remoteTs, Date.now());
        if (mergedHash !== local.hash) pullUpdatesCount += 1;
        mergedMap.set(key, {
          entity_type: local.entity_type,
          entity_id: local.entity_id,
          data: mergedData,
          updated_at: finalTs,
          deleted_at: null,
          hash: mergedHash
        });
        toPush.push({
          entity_type: local.entity_type,
          entity_id: local.entity_id,
          data: mergedData,
          updated_at: finalTs,
          deleted_at: null,
          device_id: deviceId
        });
      }
    }

    return { mergedMap, toPush, pullUpdatesCount };
  }

  /**
   * Fusiona configuraciones/estados clave-valor preservando propiedades y haciendo
   * unión de IDs en conjuntos de completado/descartado o máximos en acumulados.
   */
  function mergeStates(localStates, remoteStateRows, mergedEntities, prevChromeSaved, deviceId) {
    const remoteMap = new Map();
    for (const row of Array.isArray(remoteStateRows) ? remoteStateRows : []) {
      if (row?.state_key) remoteMap.set(row.state_key, row);
    }

    const finalStates = new Map();
    const toPush = [];
    let pullUpdatesCount = 0;

    const allKeys = new Set([...localStates.keys(), ...remoteMap.keys()]);
    for (const key of allKeys) {
      const local = localStates.get(key) || null;
      const remote = remoteMap.get(key) || null;

      if (local && !remote) {
        finalStates.set(key, local);
        toPush.push({
          state_key: key,
          value: local.value,
          updated_at: local.updated_at,
          device_id: deviceId
        });
        continue;
      }

      if (!local && remote) {
        pullUpdatesCount += 1;
        finalStates.set(key, {
          state_key: key,
          value: deepClone(remote.value),
          updated_at: Number(remote.updated_at) || Date.now(),
          hash: fastHash(remote.value)
        });
        continue;
      }

      const localHash = local.hash;
      const remoteHash = fastHash(remote.value);
      if (localHash === remoteHash) {
        finalStates.set(key, local);
        continue;
      }

      // Casos especiales sin pérdida
      if (SET_UNION_STATE_KEYS.has(key)) {
        const union = Array.from(new Set([
          ...(Array.isArray(local.value) ? local.value : []),
          ...(Array.isArray(remote.value) ? remote.value : [])
        ])).sort((a, b) => String(a).localeCompare(String(b)));
        const unionHash = fastHash(union);
        const ts = Math.max(local.updated_at, Number(remote.updated_at) || 0);
        finalStates.set(key, { state_key: key, value: union, updated_at: ts, hash: unionHash });
        if (unionHash !== localHash) pullUpdatesCount += 1;
        if (unionHash !== remoteHash) toPush.push({ state_key: key, value: union, updated_at: ts, device_id: deviceId });
        continue;
      }

      if (key === 'workspaceTimeTotalsV1') {
        const totals = mergeWorkspaceTotals(local.value, remote.value, mergedEntities);
        const totalsHash = fastHash(totals);
        const ts = Math.max(local.updated_at, Number(remote.updated_at) || 0);
        finalStates.set(key, { state_key: key, value: totals, updated_at: ts, hash: totalsHash });
        if (totalsHash !== localHash) pullUpdatesCount += 1;
        if (totalsHash !== remoteHash) toPush.push({ state_key: key, value: totals, updated_at: ts, device_id: deviceId });
        continue;
      }

      if (key === 'collectionOrderV1') {
        const remoteTs = Number(remote.updated_at) || 0;
        const mergedOrder = mergeCollectionOrderMaps(local.value, remote.value, local.updated_at, remoteTs, mergedEntities);
        const orderHash = fastHash(mergedOrder);
        const ts = Math.max(local.updated_at, remoteTs);
        finalStates.set(key, { state_key: key, value: mergedOrder, updated_at: ts, hash: orderHash });
        if (orderHash !== localHash) pullUpdatesCount += 1;
        if (orderHash !== remoteHash) toPush.push({ state_key: key, value: mergedOrder, updated_at: ts, device_id: deviceId });
        continue;
      }

      const remoteTs = Number(remote.updated_at) || 0;
      if (remoteTs > local.updated_at) {
        const mergedValue = mergePreservingUnknownFields(remote.value, local.value);
        const mergedHash = fastHash(mergedValue);
        pullUpdatesCount += 1;
        finalStates.set(key, { state_key: key, value: mergedValue, updated_at: remoteTs, hash: mergedHash });
        if (mergedHash !== remoteHash) toPush.push({ state_key: key, value: mergedValue, updated_at: remoteTs + 1, device_id: deviceId });
      } else {
        const mergedValue = mergePreservingUnknownFields(local.value, remote.value);
        const mergedHash = fastHash(mergedValue);
        const ts = Math.max(local.updated_at, remoteTs);
        if (mergedHash !== localHash) pullUpdatesCount += 1;
        finalStates.set(key, { state_key: key, value: mergedValue, updated_at: ts, hash: mergedHash });
        toPush.push({ state_key: key, value: mergedValue, updated_at: ts, device_id: deviceId });
      }
    }

    // Recalcular workspaceTimeTotalsV1 con base en las sesiones fusionadas si aún no existe o le falta algún proyecto
    const existingTotals = finalStates.get('workspaceTimeTotalsV1')?.value;
    const computedTotals = mergeWorkspaceTotals(existingTotals, prevChromeSaved?.workspaceTimeTotalsV1, mergedEntities);
    if (Object.keys(computedTotals).length) {
      const hash = fastHash(computedTotals);
      const prevEntry = finalStates.get('workspaceTimeTotalsV1');
      if (!prevEntry || prevEntry.hash !== hash) {
        const ts = Date.now();
        finalStates.set('workspaceTimeTotalsV1', { state_key: 'workspaceTimeTotalsV1', value: computedTotals, updated_at: ts, hash });
        toPush.push({ state_key: 'workspaceTimeTotalsV1', value: computedTotals, updated_at: ts, device_id: deviceId });
      }
    }

    return { finalStates, toPush, pullUpdatesCount };
  }

  function mergeWorkspaceTotals(localTotals, remoteTotals, mergedEntities) {
    const out = {};
    const applyMap = (src) => {
      if (!isPlainObject(src)) return;
      for (const [id, ms] of Object.entries(src)) {
        const n = Number(ms) || 0;
        if (n > (Number(out[id]) || 0)) out[id] = n;
      }
    };
    applyMap(localTotals);
    applyMap(remoteTotals);
    const sessionSums = {};
    for (const entry of mergedEntities.values()) {
      if (entry.entity_type !== 'workspace_time_session' || entry.deleted_at) continue;
      const s = entry.data || {};
      if (!s.sourceId) continue;
      const ms = (Number(s.durationSeconds) || 0) * 1000;
      sessionSums[s.sourceId] = (sessionSums[s.sourceId] || 0) + ms;
    }
    for (const [id, sumMs] of Object.entries(sessionSums)) {
      if (sumMs > (Number(out[id]) || 0)) out[id] = sumMs;
    }
    return out;
  }

  function mergeCollectionOrderMaps(localMap, remoteMap, localTs, remoteTs, mergedEntities) {
    const primary = remoteTs > localTs ? (isPlainObject(remoteMap) ? remoteMap : {}) : (isPlainObject(localMap) ? localMap : {});
    const secondary = remoteTs > localTs ? (isPlainObject(localMap) ? localMap : {}) : (isPlainObject(remoteMap) ? remoteMap : {});
    const out = {};
    const keys = new Set([...Object.keys(primary), ...Object.keys(secondary)]);
    for (const type of keys) {
      const aliveIds = new Set();
      for (const entry of mergedEntities.values()) {
        if (entry.entity_type === type && !entry.deleted_at) aliveIds.add(entry.entity_id);
      }
      const seen = new Set();
      const ordered = [];
      for (const id of [...(Array.isArray(primary[type]) ? primary[type] : []), ...(Array.isArray(secondary[type]) ? secondary[type] : [])]) {
        const sid = String(id);
        if (aliveIds.has(sid) && !seen.has(sid)) {
          seen.add(sid);
          ordered.push(sid);
        }
      }
      for (const sid of aliveIds) {
        if (!seen.has(sid)) ordered.push(sid);
      }
      out[type] = ordered;
    }
    return out;
  }

  /**
   * Reconstruye exactamente la estructura de almacenes locales a partir del grafo fusionado.
   */
  function reconstructStores(mergedMap, finalStates, baseChromeSaved) {
    const collectAlive = (type) => {
      const items = [];
      for (const entry of mergedMap.values()) {
        if (entry.entity_type === type && !entry.deleted_at) {
          items.push({ id: entry.entity_id, data: deepClone(entry.data) });
        }
      }
      return items;
    };

    const orderMap = finalStates.get('collectionOrderV1')?.value || {};
    const applyOrder = (type, fallbackSort) => {
      const entries = collectAlive(type);
      const explicitOrder = Array.isArray(orderMap[type]) ? orderMap[type] : [];
      const rank = new Map(explicitOrder.map((id, idx) => [String(id), idx]));
      entries.sort((a, b) => {
        const ra = rank.has(a.id) ? rank.get(a.id) : Number.MAX_SAFE_INTEGER;
        const rb = rank.has(b.id) ? rank.get(b.id) : Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        return fallbackSort ? fallbackSort(a.data, b.data) : 0;
      });
      return entries.map((e) => e.data);
    };

    const folders = applyOrder('note_folder', (a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const notes = applyOrder('note', (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    const tags = applyOrder('tag', (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es'));
    const notebookWorkspace = {
      ...(isPlainObject(baseChromeSaved?.notebookWorkspace) ? baseChromeSaved.notebookWorkspace : {}),
      folders,
      notes,
      tags
    };

    const workspaces = applyOrder('workspace', (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    const notebooks = applyOrder('notebook', (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));

    const savedPageFolders = applyOrder('saved_page_folder', (a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const savedPageItems = applyOrder('saved_page', (a, b) => (b.updatedAt || b.savedAt || 0) - (a.updatedAt || a.savedAt || 0));
    const savedPagesV1 = { folders: savedPageFolders, pages: savedPageItems };

    const savedTabWorkspaces = applyOrder('saved_tab_group', (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    const savedCitations = applyOrder('citation', (a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const tasks = applyOrder('task', (a, b) => (Number(a.dueAt) || 0) - (Number(b.dueAt) || 0));

    const collectDirect = (type) => collectAlive(type).map((e) => e.data);

    const taskNoteLinksV1 = {};
    for (const entry of mergedMap.values()) {
      if (entry.entity_type === 'task_note_link' && !entry.deleted_at && entry.data?.noteId) {
        taskNoteLinksV1[entry.entity_id] = entry.data.noteId;
      }
    }

    const inboxReadStateV1 = {};
    for (const entry of mergedMap.values()) {
      if (entry.entity_type === 'inbox_read_state' && !entry.deleted_at) {
        const copy = deepClone(entry.data || {});
        delete copy.key;
        inboxReadStateV1[entry.entity_id] = copy;
      }
    }

    const studyFlashcardReviewV1 = {};
    for (const entry of mergedMap.values()) {
      if (entry.entity_type === 'flashcard_review' && !entry.deleted_at) {
        const copy = deepClone(entry.data || {});
        delete copy.key;
        studyFlashcardReviewV1[entry.entity_id] = copy;
      }
    }

    const pomodoroSessionsV1 = collectDirect('pomodoro_session')
      .sort((a, b) => (Number(a.startedAt || a.completedAt) || 0) - (Number(b.startedAt || b.completedAt) || 0))
      .slice(-1000);
    const workspaceTimeSessionsV1 = collectDirect('workspace_time_session')
      .sort((a, b) => (Number(a.startedAt || a.endedAt) || 0) - (Number(b.startedAt || b.endedAt) || 0))
      .slice(-5000);
    const studyNotebookTimeSessionsV1 = collectDirect('notebook_time_session')
      .sort((a, b) => (Number(a.startedAt || a.endedAt) || 0) - (Number(b.startedAt || b.endedAt) || 0))
      .slice(-5000);

    const chromeUpdates = {
      notebookWorkspace,
      workspaceProjectsV1: workspaces,
      studyNotebooksV1: notebooks,
      savedPagesV1,
      savedTabWorkspaces,
      taskNoteLinksV1,
      studyFlashcardReviewV1,
      pomodoroSessionsV1,
      workspaceTimeSessionsV1,
      studyNotebookTimeSessionsV1,
      savedCitations
    };

    const localUpdates = {
      mistareas: JSON.stringify(tasks),
      inboxReadStateV1: JSON.stringify(inboxReadStateV1),
      taskNoteLinksV1: JSON.stringify(taskNoteLinksV1),
      notebookWorkspace: JSON.stringify(notebookWorkspace)
    };

    for (const [key, entry] of finalStates.entries()) {
      const val = entry.value;
      if (key === 'collectionOrderV1') {
        continue;
      } else if (key === 'misNotasPendingRecoveryV1') {
        if (val === null || val === undefined) continue;
        localUpdates[key] = typeof val === 'string' ? val : JSON.stringify(val);
      } else if (key === 'misNotas') {
        chromeUpdates.misNotas = String(val ?? '');
        localUpdates.misNotas = String(val ?? '');
      } else if (key === 'agendaWidgetViewV1') {
        localUpdates[key] = String(val ?? 'agenda');
      } else if (key === 'notebookLayoutPrefsV1' || key === 'dashboardWidgetCollapsedCacheV1') {
        localUpdates[key] = typeof val === 'string' ? val : JSON.stringify(val);
      } else {
        chromeUpdates[key] = deepClone(val);
      }
    }

    return { chromeUpdates, localUpdates };
  }

  /**
   * Sincroniza los binarios de IndexedDB (adjuntos e imágenes inline) con Supabase Storage
   * y la tabla sync_attachments.
   */
  async function syncAttachments(client, session, adapters, mergedEntities, meta, now) {
    if (!adapters.attachments) return { uploaded: 0, downloaded: 0 };
    const userId = session.user?.id;
    if (!userId) return { uploaded: 0, downloaded: 0 };

    // Conjunto de IDs referenciados por notas vivas o en papelera no expirada
    const referencedAttachmentIds = new Set();
    const attachmentMetaById = new Map();
    for (const entry of mergedEntities.values()) {
      if (entry.entity_type !== 'note' || entry.deleted_at) continue;
      const list = Array.isArray(entry.data?.attachments) ? entry.data.attachments : [];
      for (const att of list) {
        if (!att?.id) continue;
        referencedAttachmentIds.add(att.id);
        attachmentMetaById.set(att.id, att);
      }
    }

    const localRecords = await adapters.attachments.getAll().catch(() => []);
    const localMap = new Map(localRecords.filter((r) => r && r.id).map((r) => [r.id, r]));
    const remoteRows = await client.selectAll('sync_attachments', session.access_token, userId);
    const remoteMap = new Map(remoteRows.filter((r) => r?.attachment_id).map((r) => [r.attachment_id, r]));

    const rowsToUpsert = [];
    let uploaded = 0;
    let downloaded = 0;

    // 1. Subir adjuntos locales faltantes o modificados
    for (const [attId, record] of localMap.entries()) {
      const bytes = await readBinaryBytes(record);
      if (!bytes) continue;
      const sha256 = await computeSha256Hex(bytes);
      const storagePath = `${userId}/${sanitizeStorageSegment(attId)}`;
      const remote = remoteMap.get(attId);
      const recordUpdatedAt = Number(record.updatedAt || record.addedAt) || now;

      if (remote?.deleted_at && Number(remote.deleted_at) >= recordUpdatedAt && !referencedAttachmentIds.has(attId)) {
        await adapters.attachments.remove(attId).catch(() => {});
        delete meta.attachmentTrackers[attId];
        continue;
      }

      if (!remote || remote.sha256 !== sha256 || remote.deleted_at) {
        const mimeType = record.type || attachmentMetaById.get(attId)?.type || 'application/octet-stream';
        await client.uploadAttachmentObject(storagePath, bytes, mimeType, session.access_token);
        uploaded += 1;
        rowsToUpsert.push({
          user_id: userId,
          attachment_id: attId,
          name: record.name || attachmentMetaById.get(attId)?.name || 'archivo',
          mime_type: mimeType,
          size: bytes.byteLength,
          storage_path: storagePath,
          sha256,
          added_at: Number(record.addedAt) || now,
          updated_at: Math.max(recordUpdatedAt, now),
          deleted_at: null,
          device_id: meta.deviceId
        });
      }
      meta.attachmentTrackers[attId] = { sha256, updatedAt: Math.max(recordUpdatedAt, now), deletedAt: null };
    }

    // 2. Descargar adjuntos remotos vivos que falten o hayan cambiado localmente
    for (const [attId, remote] of remoteMap.entries()) {
      if (remote.deleted_at) {
        if (localMap.has(attId) && !referencedAttachmentIds.has(attId)) {
          await adapters.attachments.remove(attId).catch(() => {});
        }
        meta.attachmentTrackers[attId] = { sha256: remote.sha256 || '', updatedAt: Number(remote.deleted_at), deletedAt: Number(remote.deleted_at) };
        continue;
      }
      const local = localMap.get(attId);
      let needsDownload = !local;
      if (local && remote.sha256) {
        const bytes = await readBinaryBytes(local);
        const localSha = bytes ? await computeSha256Hex(bytes) : '';
        if (localSha !== remote.sha256 && Number(remote.updated_at) >= Number(meta.attachmentTrackers[attId]?.updatedAt || 0)) {
          needsDownload = true;
        }
      }
      if (needsDownload && remote.storage_path) {
        const blob = await client.downloadAttachmentObject(remote.storage_path, remote.mime_type, session.access_token);
        const record = {
          id: attId,
          name: remote.name || 'archivo',
          type: remote.mime_type || 'application/octet-stream',
          size: Number(remote.size) || 0,
          blob,
          addedAt: Number(remote.added_at) || Number(remote.updated_at) || now,
          updatedAt: Number(remote.updated_at) || now
        };
        await adapters.attachments.put(record);
        downloaded += 1;
        meta.attachmentTrackers[attId] = { sha256: remote.sha256 || '', updatedAt: Number(remote.updated_at) || now, deletedAt: null };
      }
    }

    // 3. Propagar eliminación de adjuntos que estaban trackeados, ya no existen localmente y no están referenciados por notas
    for (const [attId, tracker] of Object.entries(meta.attachmentTrackers)) {
      if (tracker.deletedAt || localMap.has(attId) || referencedAttachmentIds.has(attId)) continue;
      const remote = remoteMap.get(attId);
      if (remote && !remote.deleted_at) {
        await client.deleteAttachmentObject(remote.storage_path, session.access_token);
        rowsToUpsert.push({
          user_id: userId,
          attachment_id: attId,
          name: remote.name || 'archivo',
          mime_type: remote.mime_type || 'application/octet-stream',
          size: Number(remote.size) || 0,
          storage_path: remote.storage_path,
          sha256: remote.sha256 || null,
          added_at: remote.added_at || null,
          updated_at: now,
          deleted_at: now,
          device_id: meta.deviceId
        });
      }
      meta.attachmentTrackers[attId] = { ...tracker, deletedAt: now, updatedAt: now };
    }

    if (rowsToUpsert.length) {
      await client.upsertRows('sync_attachments', rowsToUpsert, 'user_id,attachment_id', session.access_token);
    }

    return { uploaded, downloaded };
  }

  /**
   * Orquestador principal de sincronización (configurable por adaptadores para extensiones o Node).
   */
  function createSyncEngine(customAdapters = null) {
    const adapters = customAdapters || createChromeAdapters();
    let activeSyncPromise = null;
    let suppressWritesUntil = 0;

    async function getConfig() {
      const saved = await adapters.chromeGet([CONFIG_KEY, SESSION_KEY, META_KEY]);
      const storedConfig = isPlainObject(saved[CONFIG_KEY]) ? saved[CONFIG_KEY] : {};
      const fallback = isPlainObject(adapters.defaultConfig) ? adapters.defaultConfig : {};
      const session = normalizeAuthPayload(saved[SESSION_KEY]);
      const meta = normalizeMeta(saved[META_KEY]);
      return {
        config: {
          url: sanitizeSupabaseUrl(storedConfig.url || fallback.url),
          anonKey: String(storedConfig.anonKey || fallback.anonKey || '').trim()
        },
        session,
        meta
      };
    }

    async function setConfig(url, anonKey) {
      const clean = { url: sanitizeSupabaseUrl(url), anonKey: String(anonKey || '').trim() };
      if (!clean.url || !clean.anonKey) throw new Error('Ingresa una Project URL y una Anon Key válidas.');
      await adapters.chromeSet({ [CONFIG_KEY]: clean });
      return clean;
    }

    async function ensureValidSession() {
      const { config, session } = await getConfig();
      const client = new SupabaseHttpClient(config, adapters.fetch);
      if (!session?.access_token) throw new Error('Inicia sesión con tu cuenta de Supabase para sincronizar.');
      if (session.expires_at && Date.now() >= session.expires_at - 60_000) {
        const refreshed = await client.refreshSession(session.refresh_token);
        await adapters.chromeSet({ [SESSION_KEY]: refreshed });
        return { client, session: refreshed, config };
      }
      return { client, session, config };
    }

    async function signUp(email, password, customConfig = null) {
      const cfg = customConfig ? await setConfig(customConfig.url, customConfig.anonKey) : (await getConfig()).config;
      const client = new SupabaseHttpClient(cfg, adapters.fetch);
      const res = await client.signUp(email, password);
      if (res.session) await adapters.chromeSet({ [SESSION_KEY]: res.session });
      return res;
    }

    async function signIn(email, password, customConfig = null) {
      const cfg = customConfig ? await setConfig(customConfig.url, customConfig.anonKey) : (await getConfig()).config;
      const client = new SupabaseHttpClient(cfg, adapters.fetch);
      const session = await client.signInWithPassword(email, password);
      await adapters.chromeSet({ [SESSION_KEY]: session });
      return session;
    }

    async function signOut() {
      const { config, session } = await getConfig();
      const client = new SupabaseHttpClient(config, adapters.fetch);
      await client.signOut(session?.access_token);
      await adapters.chromeRemove([SESSION_KEY]);
    }

    async function runSyncOnce(reason = 'manual') {
      const { client, session, config } = await ensureValidSession();
      const userId = session.user?.id;
      if (!userId) throw new Error('La sesión no contiene user.id.');

      const local = await readLocalBundle(adapters);
      const { meta, now } = local;

      const [remoteEntities, remoteStates] = await Promise.all([
        client.selectAll('sync_entities', session.access_token, userId),
        client.selectAll('sync_states', session.access_token, userId)
      ]);

      const { mergedMap, toPush: entityRows, pullUpdatesCount: pulledEntities } = mergeEntities(
        local.entities,
        remoteEntities,
        meta.deviceId
      );

      const { finalStates, toPush: stateRows, pullUpdatesCount: pulledStates } = mergeStates(
        local.states,
        remoteStates,
        mergedMap,
        local.chromeSaved,
        meta.deviceId
      );

      // Purgar notas cuya papelera expiró hace > 7 días si aplica, propagando borrado definitivo
      const cleanUpExpiredTrash = [];
      for (const [key, entry] of mergedMap.entries()) {
        if (entry.entity_type !== 'note' || entry.deleted_at || !entry.data?.deletedAt) continue;
        if (now - Number(entry.data.deletedAt) >= TRASH_RETENTION_MS) {
          cleanUpExpiredTrash.push(key);
        }
      }
      for (const key of cleanUpExpiredTrash) {
        const entry = mergedMap.get(key);
        mergedMap.set(key, { ...entry, data: {}, updated_at: now, deleted_at: now, hash: 'deleted' });
        entityRows.push({
          entity_type: entry.entity_type,
          entity_id: entry.entity_id,
          data: {},
          updated_at: now,
          deleted_at: now,
          device_id: meta.deviceId
        });
      }

      // Sincronizar adjuntos e imágenes embebidas
      const attachmentStats = await syncAttachments(client, session, adapters, mergedMap, meta, now);

      // Subir cambios pendientes
      if (entityRows.length) {
        const rowsWithUser = entityRows.map((row) => ({ ...row, user_id: userId, version: 1 }));
        await client.upsertRows('sync_entities', rowsWithUser, 'user_id,entity_type,entity_id', session.access_token);
      }
      if (stateRows.length) {
        const stateRowsWithUser = stateRows.map((row) => ({ ...row, user_id: userId }));
        await client.upsertRows('sync_states', stateRowsWithUser, 'user_id,state_key', session.access_token);
      }

      // Reconstruir y persistir estado local
      const { chromeUpdates, localUpdates } = reconstructStores(mergedMap, finalStates, local.chromeSaved);
      const prevBridge = isPlainObject(local.chromeSaved[BRIDGE_KEY]) ? local.chromeSaved[BRIDGE_KEY] : { keys: {} };
      const nextBridgeKeys = { ...(isPlainObject(prevBridge.keys) ? prevBridge.keys : {}) };
      for (const key of BRIDGE_MANAGED_KEYS) {
        if (typeof localUpdates[key] === 'string') {
          nextBridgeKeys[key] = {
            raw: localUpdates[key],
            updatedAt: now,
            origin: 'remote',
            localAppliedAt: typeof adapters.localGet === 'function' && typeof window !== 'undefined' ? now : 0
          };
        }
      }

      // Actualizar trackers en meta
      const nextEntityTrackers = {};
      for (const [key, entry] of mergedMap.entries()) {
        nextEntityTrackers[key] = {
          hash: entry.hash,
          updatedAt: entry.updated_at,
          deletedAt: entry.deleted_at || null
        };
      }
      const nextStateTrackers = {};
      for (const [key, entry] of finalStates.entries()) {
        nextStateTrackers[key] = { hash: entry.hash, updatedAt: entry.updated_at };
      }

      const nextMeta = {
        ...meta,
        lastSyncAt: now,
        lastPushAt: entityRows.length || stateRows.length || attachmentStats.uploaded ? now : meta.lastPushAt,
        lastPullAt: pulledEntities || pulledStates || attachmentStats.downloaded ? now : meta.lastPullAt,
        lastStatus: 'synced',
        lastError: '',
        entityTrackers: nextEntityTrackers,
        stateTrackers: nextStateTrackers
      };

      suppressWritesUntil = Date.now() + 1500;
      await adapters.chromeSet({
        ...chromeUpdates,
        [BRIDGE_KEY]: { updatedAt: now, keys: nextBridgeKeys },
        [META_KEY]: nextMeta
      });

      for (const [k, v] of Object.entries(localUpdates)) {
        const previousRaw = adapters.localGet(k);
        if (previousRaw !== v) {
          adapters.localSet(k, v);
          if (typeof globalScope?.window !== 'undefined' && typeof globalScope.StorageEvent === 'function') {
            try {
              globalScope.window.dispatchEvent(new globalScope.StorageEvent('storage', { key: k, newValue: v, oldValue: previousRaw }));
            } catch (_error) {}
          }
        }
      }

      // Registrar heartbeat de dispositivo sin bloquear si la tabla no existiera
      client.upsertRows('sync_devices', [{
        user_id: userId,
        device_id: meta.deviceId,
        platform: adapters.platform || 'chrome',
        last_sync_at: now
      }], 'user_id,device_id', session.access_token).catch(() => {});

      return {
        reason,
        syncedAt: now,
        pushedEntities: entityRows.length,
        pushedStates: stateRows.length,
        pulledEntities,
        pulledStates,
        uploadedAttachments: attachmentStats.uploaded,
        downloadedAttachments: attachmentStats.downloaded,
        email: session.user?.email || ''
      };
    }

    async function syncNow(reason = 'manual') {
      if (activeSyncPromise) return activeSyncPromise;
      activeSyncPromise = runSyncOnce(reason).catch(async (error) => {
        try {
          const { meta } = await getConfig();
          await adapters.chromeSet({
            [META_KEY]: { ...meta, lastStatus: 'error', lastError: error?.message || 'Error al sincronizar' }
          });
        } catch (_err) {}
        throw error;
      }).finally(() => {
        activeSyncPromise = null;
      });
      return activeSyncPromise;
    }

    function isWriteSuppressed() {
      return Date.now() < suppressWritesUntil;
    }

    return {
      getConfig,
      setConfig,
      signUp,
      signIn,
      signOut,
      syncNow,
      isWriteSuppressed,
      readLocalBundle: () => readLocalBundle(adapters)
    };
  }

  /**
   * Puente automático de localStorage en páginas DOM:
   *  - Intercepta escrituras en mistareas/inbox/prefs para reflejarlas en chrome.storage.local
   *  - Aplica actualizaciones remotas recibidas por chrome.storage.onChanged sin pérdida
   */
  function installDomSyncBridge() {
    if (typeof window === 'undefined' || typeof chrome === 'undefined' || !chrome.storage?.local) return;
    if (window.__newtabSupabaseBridgeInstalled) return;
    window.__newtabSupabaseBridgeInstalled = true;

    let applyingRemote = false;
    let syncDebounceTimer = 0;

    function queueBackgroundSync(reason) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = window.setTimeout(() => {
        chrome.runtime.sendMessage({ type: 'SUPABASE_SYNC_NOW', reason }).catch(() => {});
      }, 1500);
    }

    async function pushLocalKeysToBridge(specificKey = null) {
      if (applyingRemote) return;
      const keysToCheck = specificKey ? [specificKey] : BRIDGE_MANAGED_KEYS;
      const saved = await chrome.storage.local.get(BRIDGE_KEY).catch(() => ({}));
      const prevBridge = isPlainObject(saved[BRIDGE_KEY]) ? saved[BRIDGE_KEY] : { keys: {} };
      const nextKeys = { ...(isPlainObject(prevBridge.keys) ? prevBridge.keys : {}) };
      const now = Date.now();
      let changed = false;

      for (const key of keysToCheck) {
        if (!BRIDGE_MANAGED_KEYS.includes(key)) continue;
        let raw = null;
        try { raw = localStorage.getItem(key); } catch (_error) { continue; }
        if (raw === null) {
          if (nextKeys[key] && nextKeys[key].raw !== null) {
            nextKeys[key] = { raw: null, updatedAt: now, origin: 'local', localAppliedAt: now };
            changed = true;
          }
          continue;
        }
        const existing = nextKeys[key];
        if (!existing || existing.raw !== raw) {
          nextKeys[key] = { raw, updatedAt: now, origin: 'local', localAppliedAt: now };
          changed = true;
        }
      }

      if (changed) {
        await chrome.storage.local.set({ [BRIDGE_KEY]: { updatedAt: now, keys: nextKeys } }).catch(() => {});
        queueBackgroundSync('localStorage');
      }
    }

    function applyRemoteBridge(bridgeValue) {
      if (!isPlainObject(bridgeValue?.keys)) return;
      applyingRemote = true;
      try {
        for (const key of BRIDGE_MANAGED_KEYS) {
          const entry = bridgeValue.keys[key];
          if (!entry || entry.origin !== 'remote' || typeof entry.raw !== 'string') continue;
          let current = null;
          try { current = localStorage.getItem(key); } catch (_error) {}
          if (current !== entry.raw) {
            try { localStorage.setItem(key, entry.raw); } catch (_error) {}
            try {
              window.dispatchEvent(new StorageEvent('storage', { key, newValue: entry.raw, oldValue: current }));
            } catch (_error) {}
          }
        }
      } finally {
        applyingRemote = false;
      }
    }

    // Interceptar setItem/removeItem de localStorage para capturar mutaciones en tiempo real
    const originalSetItem = Storage.prototype.setItem;
    const originalRemoveItem = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (key, value) {
      originalSetItem.call(this, key, value);
      if (!applyingRemote && this === localStorage && BRIDGE_MANAGED_KEYS.includes(key)) {
        void pushLocalKeysToBridge(key);
      }
    };
    Storage.prototype.removeItem = function (key) {
      originalRemoveItem.call(this, key);
      if (!applyingRemote && this === localStorage && BRIDGE_MANAGED_KEYS.includes(key)) {
        void pushLocalKeysToBridge(key);
      }
    };

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[BRIDGE_KEY]?.newValue) return;
      applyRemoteBridge(changes[BRIDGE_KEY].newValue);
    });

    // Al iniciar: si el puente tiene un cambio remoto pendiente más nuevo, aplicarlo; si no, sincronizar el estado local
    chrome.storage.local.get([BRIDGE_KEY, SESSION_KEY]).then((saved) => {
      const bridge = saved[BRIDGE_KEY];
      if (isPlainObject(bridge?.keys)) {
        const hasRemote = Object.values(bridge.keys).some((e) => e?.origin === 'remote' && Number(e.updatedAt) > Number(e.localAppliedAt || 0));
        if (hasRemote) applyRemoteBridge(bridge);
      }
      void pushLocalKeysToBridge();
      if (saved[SESSION_KEY]?.access_token) {
        chrome.runtime.sendMessage({ type: 'SUPABASE_SYNC_IF_DUE' }).catch(() => {});
      }
    }).catch(() => {});
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    installDomSyncBridge();
  }

  return {
    CONFIG_KEY,
    SESSION_KEY,
    META_KEY,
    BRIDGE_KEY,
    STORAGE_BUCKET,
    SYNC_CHROME_KEYS,
    SYNC_LOCAL_STORAGE_KEYS,
    SYNC_STATE_KEYS,
    ENTITY_TYPES,
    SupabaseHttpClient,
    createSyncEngine,
    createChromeAdapters,
    mergeEntities,
    mergeStates,
    reconstructStores,
    mergePreservingUnknownFields,
    stableStringify,
    fastHash,
    computeSha256Hex
  };
});
