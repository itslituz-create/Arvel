const PROJECTS_KEY = 'workspaceProjectsV1';
const SAVED_TABS_KEY = 'savedTabWorkspaces';
const WORKSPACE_EXIT_REQUEST_KEY = 'workspaceExitPromptRequestV1';
const WORKSPACE_TIME_KEY = 'workspaceTimeTotalsV1';
const WORKSPACE_TIME_SESSIONS_KEY = 'workspaceTimeSessionsV1';
let project = null;
let ownTabId = null;
let scratchSaveTimer = null;
let projectWriteQueue = Promise.resolve();
let workspaceTimeWriteQueue = Promise.resolve();
let workspaceTimeTotalMs = 0;
let workspaceTimePendingMs = 0;
let workspaceSessionElapsedMs = 0;
let workspaceActiveSegmentStartedAt = 0;
let workspaceTimeUiInterval = 0;
let workspaceTimeCommitInterval = 0;
let workspaceTimeTrackingEnabled = false;
let savedTabGroups = [];
let savedPageStore = { pages: [], folders: [] };
let savedTabPickerSelection = new Set();
let workspaceExitDestination = 'workspaces.html';
let quickNotePointerDrag = null;
let workspaceNotesReady = false;
const pendingQuickNoteMessages = [];

const byId = (id) => document.getElementById(id);
const escapeText = (value) => String(value || '');

function sendQuickNoteToNotes(message) {
  const frame = byId('work-notes');
  if (workspaceNotesReady && frame.contentWindow) frame.contentWindow.postMessage(message, location.origin);
  else pendingQuickNoteMessages.push(message);
}

async function saveProject(mutator) {
  const operation = projectWriteQueue.catch(() => {}).then(async () => {
    const saved = await chrome.storage.local.get(PROJECTS_KEY);
    const projects = Array.isArray(saved[PROJECTS_KEY]) ? saved[PROJECTS_KEY] : [];
    const index = projects.findIndex((item) => item.id === project?.id);
    if (index < 0) throw new Error('No se encontró este trabajo.');
    mutator(projects[index]);
    projects[index].updatedAt = Date.now();
    project = projects[index];
    await chrome.storage.local.set({ [PROJECTS_KEY]: projects });
    return project;
  });
  projectWriteQueue = operation;
  return operation;
}


function formatWorkspaceDuration(milliseconds) {
  const seconds = Math.max(0, Math.floor((Number(milliseconds) || 0) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  return String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0') + ':' + String(remainingSeconds).padStart(2, '0');
}

function updateWorkspaceTimeDisplay() {
  if (!project) return;
  const activeSegment = workspaceActiveSegmentStartedAt ? Math.max(0, Date.now() - workspaceActiveSegmentStartedAt) : 0;
  byId('workspace-time-total').textContent = formatWorkspaceDuration(workspaceTimeTotalMs + workspaceTimePendingMs + activeSegment);
  byId('workspace-time-session').textContent = formatWorkspaceDuration(workspaceSessionElapsedMs + activeSegment);
}

function persistPendingWorkspaceTime() {
  const operation = workspaceTimeWriteQueue.catch(() => {}).then(async () => {
    const delta = workspaceTimePendingMs;
    if (delta <= 0 || !project?.id) return;
    workspaceTimePendingMs -= delta;
    try {
      const saved = await chrome.storage.local.get([WORKSPACE_TIME_KEY, WORKSPACE_TIME_SESSIONS_KEY]);
      const totals = saved[WORKSPACE_TIME_KEY] && typeof saved[WORKSPACE_TIME_KEY] === 'object'
        ? { ...saved[WORKSPACE_TIME_KEY] }
        : {};
      totals[project.id] = (Number(totals[project.id]) || 0) + delta;
      const sessions = Array.isArray(saved[WORKSPACE_TIME_SESSIONS_KEY]) ? saved[WORKSPACE_TIME_SESSIONS_KEY] : [];
      const endedAt = Date.now();
      sessions.push({ id: crypto.randomUUID(), source: 'workspace', sourceId: project.id, startedAt: Math.max(0, endedAt - delta), endedAt, durationSeconds: Math.floor(delta / 1000) });
      await chrome.storage.local.set({ [WORKSPACE_TIME_KEY]: totals, [WORKSPACE_TIME_SESSIONS_KEY]: sessions.slice(-5000) });
      workspaceTimeTotalMs = Math.max(workspaceTimeTotalMs, Number(totals[project.id]) || 0);
    } catch (error) {
      workspaceTimePendingMs += delta;
      updateWorkspaceTimeDisplay();
      throw error;
    }
    updateWorkspaceTimeDisplay();
  });
  workspaceTimeWriteQueue = operation;
  return operation;
}

async function commitWorkspaceTime(pauseSegment = false) {
  if (!workspaceTimeTrackingEnabled || !project) return;
  const now = Date.now();
  const startedAt = workspaceActiveSegmentStartedAt;
  const delta = startedAt ? Math.max(0, now - startedAt) : 0;
  if (pauseSegment) workspaceActiveSegmentStartedAt = 0;
  else if (startedAt) workspaceActiveSegmentStartedAt = now;
  if (delta > 0) {
    workspaceSessionElapsedMs += delta;
    workspaceTimePendingMs += delta;
  }
  updateWorkspaceTimeDisplay();
  if (workspaceTimePendingMs > 0) await persistPendingWorkspaceTime();
}

function handleWorkspaceTimeVisibilityChange() {
  if (!workspaceTimeTrackingEnabled) return;
  if (document.visibilityState === 'hidden') {
    void commitWorkspaceTime(true).catch(() => {});
  } else if (!workspaceActiveSegmentStartedAt) {
    workspaceActiveSegmentStartedAt = Date.now();
    updateWorkspaceTimeDisplay();
  }
}

function handleWorkspaceTimePageHide() {
  void commitWorkspaceTime(true).catch(() => {});
}

function resumeWorkspaceTimeTracking() {
  if (workspaceTimeTrackingEnabled) return;
  workspaceTimeTrackingEnabled = true;
  if (document.visibilityState !== 'hidden') workspaceActiveSegmentStartedAt = Date.now();
  document.addEventListener('visibilitychange', handleWorkspaceTimeVisibilityChange);
  window.addEventListener('pagehide', handleWorkspaceTimePageHide, { once: true });
  if (!workspaceTimeUiInterval) workspaceTimeUiInterval = window.setInterval(updateWorkspaceTimeDisplay, 1000);
  if (!workspaceTimeCommitInterval) {
    workspaceTimeCommitInterval = window.setInterval(() => {
      void commitWorkspaceTime(false).catch(() => {});
    }, 15000);
  }
  updateWorkspaceTimeDisplay();
}

function startWorkspaceTimeTracking(saved) {
  const totals = saved?.[WORKSPACE_TIME_KEY];
  workspaceTimeTotalMs = Math.max(0, Number(totals?.[project.id]) || 0);
  workspaceTimePendingMs = 0;
  workspaceSessionElapsedMs = 0;
  workspaceActiveSegmentStartedAt = 0;
  resumeWorkspaceTimeTracking();
}

async function stopWorkspaceTimeTracking() {
  if (!workspaceTimeTrackingEnabled) return;
  await commitWorkspaceTime(true);
  workspaceTimeTrackingEnabled = false;
  document.removeEventListener('visibilitychange', handleWorkspaceTimeVisibilityChange);
  window.removeEventListener('pagehide', handleWorkspaceTimePageHide);
  window.clearInterval(workspaceTimeUiInterval);
  window.clearInterval(workspaceTimeCommitInterval);
  workspaceTimeUiInterval = 0;
  workspaceTimeCommitInterval = 0;
}

function addEmpty(container, text) {
  const empty = document.createElement('p'); empty.className = 'work-empty'; empty.textContent = text; container.append(empty);
}

function usableWebUrl(rawUrl) {
  try { const url = new URL(rawUrl); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; } catch (_error) { return ''; }
}

function visitedSiteUrl(rawUrl) {
  const safeUrl = usableWebUrl(rawUrl);
  if (!safeUrl) return '';
  const url = new URL(safeUrl);
  if (/^(www\.|encrypted\.)?google\.[a-z.]+$/i.test(url.hostname) && (/^\/(search|url)(\/|$)/i.test(url.pathname) || url.searchParams.has('q') || url.searchParams.has('oq'))) return '';
  url.search = '';
  url.hash = '';
  return url.href.replace(/\/$/, '');
}

function setVisitedActionIcon(button, name) {
  const paths = {
    plus: 'M12 5v14M5 12h14',
    close: 'm7 7 10 10M17 7 7 17',
    check: 'm5 12 4 4L19 6'
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  button.replaceChildren(svg);
}

function normalizeSavedPageUrl(raw) {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:', 'file:'].includes(url.protocol)) return '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|gclid|fbclid|dclid|mc_cid|mc_eid|igshid|ref_src|vero_id)$/i.test(key)) url.searchParams.delete(key);
    }
    const sorted = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
    url.search = '';
    sorted.forEach(([k, v]) => url.searchParams.append(k, v));
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/$/, '');
    return url.href;
  } catch (_error) {
    return '';
  }
}

async function syncWorkspaceSavedTabsToPageFolder(explicitTabs = null) {
  if (!project) return;
  const tabs = Array.isArray(explicitTabs) ? explicitTabs : getSavedTabEntries();
  const stored = await chrome.storage.local.get(['savedPagesV1', 'notebookWorkspace']);
  const pageStore = {
    folders: Array.isArray(stored.savedPagesV1?.folders) ? [...stored.savedPagesV1.folders] : [],
    pages: Array.isArray(stored.savedPagesV1?.pages) ? [...stored.savedPagesV1.pages] : []
  };
  const noteTagMap = new Map(
    (Array.isArray(stored.notebookWorkspace?.tags) ? stored.notebookWorkspace.tags : [])
      .map((t) => [String(t.id), String(t.name || '').trim()])
  );
  const tagIds = Array.isArray(project.tagIds) ? [...project.tagIds] : [];
  const resolvedTags = [...new Map(
    tagIds
      .map((id) => noteTagMap.get(String(id)) || '')
      .filter(Boolean)
      .map((name) => [name.toLocaleLowerCase('es'), name])
  ).values()];
  const folderName = `${(project.name || 'Trabajo').trim() || 'Trabajo'} - workspace`;
  const defaultFolderId = `page-folder-ws-${project.id}`;
  let folder = pageStore.folders.find(
    (item) => (project.savedTabsPageFolderId && String(item.id) === String(project.savedTabsPageFolderId))
      || String(item.workspaceOwnerId) === String(project.id)
      || String(item.id) === defaultFolderId
      || String(item.name || '').trim().toLocaleLowerCase('es') === folderName.toLocaleLowerCase('es')
  );
  if (!tabs.length && !folder) return;

  const now = Date.now();
  if (!folder) {
    folder = {
      id: defaultFolderId,
      name: folderName,
      icon: '▱',
      tags: resolvedTags,
      tagIds,
      workspaceOwnerId: project.id,
      createdAt: now,
      updatedAt: now
    };
    pageStore.folders.push(folder);
  } else {
    folder.name = folderName;
    folder.tags = resolvedTags;
    folder.tagIds = tagIds;
    folder.workspaceOwnerId = project.id;
    folder.updatedAt = now;
  }

  const desiredByUrl = new Map();
  tabs.forEach((tab) => {
    const norm = normalizeSavedPageUrl(tab.url);
    if (norm && !desiredByUrl.has(norm)) desiredByUrl.set(norm, tab);
  });

  pageStore.pages = pageStore.pages.filter((page) => {
    if (String(page.folderId) !== String(folder.id)) return true;
    const norm = normalizeSavedPageUrl(page.url);
    if (norm && desiredByUrl.has(norm)) return true;
    if (page.source === 'workspace-saved-tab' && !(Array.isArray(page.links) && page.links.length)) return false;
    page.folderId = null;
    page.updatedAt = now;
    return true;
  });

  desiredByUrl.forEach((tab, normUrl) => {
    const existing = pageStore.pages.find((p) => normalizeSavedPageUrl(p.url) === normUrl);
    if (existing) {
      existing.folderId = folder.id;
      existing.title = tab.title || existing.title;
      existing.updatedAt = now;
      return;
    }
    let fallbackTitle = normUrl;
    try { fallbackTitle = new URL(normUrl).hostname.replace(/^www\./i, ''); } catch (_e) {}
    pageStore.pages.unshift({
      id: `page-${crypto.randomUUID()}`,
      url: normUrl,
      title: tab.title || fallbackTitle,
      folderId: folder.id,
      tags: [...resolvedTags],
      links: [],
      savedAt: now,
      updatedAt: now,
      readAt: null,
      source: 'workspace-saved-tab'
    });
  });

  savedPageStore = pageStore;
  await chrome.storage.local.set({ savedPagesV1: pageStore });
  if (String(project.savedTabsPageFolderId || '') !== String(folder.id)) {
    await saveProject((current) => { current.savedTabsPageFolderId = folder.id; });
  }
}

function getSavedTabEntries() {
  if (!project) return [];
  const group = savedTabGroups.find((item) => item.id === project.linkedTabGroupId);
  const sourceTabs = group ? (Array.isArray(group.tabs) ? group.tabs : []) : (Array.isArray(project.savedTabs) ? project.savedTabs : []);
  const candidates = [
    ...sourceTabs.map((tab) => ({ ...tab, source: group ? `Tabs · ${group.name}` : (project.savedTabsUpdatedAt ? 'Guardada al salir' : 'Guardada') })),
    ...(Array.isArray(project.manualTabs) ? project.manualTabs : []).map((tab) => ({ ...tab, source: tab.sourceLabel || 'Manual' })),
    ...(Array.isArray(project.links) ? project.links : []).map((link) => ({ ...link, source: 'Enlace guardado' }))
  ];
  const removed = new Set(Array.isArray(project.removedSavedTabs) ? project.removedSavedTabs : []);
  const unique = new Map();
  candidates.forEach((record) => {
    const url = usableWebUrl(record.url);
    if (!url || unique.has(url) || removed.has(url)) return;
    unique.set(url, { ...record, url });
  });
  return [...unique.values()];
}

function renderSavedTabs() {
  const container = byId('saved-tabs'); container.replaceChildren();
  const tabs = getSavedTabEntries();
  byId('saved-tab-count').textContent = String(tabs.length);
  if (!tabs.length) { addEmpty(container, 'Usa + para elegir pestañas de Tabs o guardar un enlace.'); return; }
  tabs.forEach((tab) => {
    const row = document.createElement('div'); row.className = 'work-list-item';
    row.classList.add('saved-tab-row');
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.className = 'saved-tab-checkbox';
    checkbox.checked = Boolean(project.savedTabDone?.[tab.url]); checkbox.setAttribute('aria-label', `Marcar ${tab.title || tab.url} como terminada`);
    checkbox.addEventListener('change', () => saveProject((current) => {
      current.savedTabDone ||= {};
      current.savedTabDone[tab.url] = checkbox.checked;
    }).then(render));
    const copy = document.createElement('div'); copy.className = 'work-list-copy';
    const link = document.createElement('a'); link.href = tab.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    link.className = 'saved-tab-address';
    const address = new URL(tab.url);
    const host = document.createElement('strong'); host.textContent = address.hostname.replace(/^www\./i, '');
    const suffix = document.createElement('span'); suffix.textContent = `${address.pathname === '/' ? '' : address.pathname}${address.search}${address.hash}`;
    link.append(host, suffix); copy.append(link);
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'saved-tab-remove'; remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3"/></svg>'; remove.title = 'Borrar pestaña de este trabajo'; remove.setAttribute('aria-label', `Borrar ${tab.title || tab.url} de este trabajo`);
    remove.addEventListener('click', () => saveProject((current) => {
      current.removedSavedTabs ||= [];
      if (!current.removedSavedTabs.includes(tab.url)) current.removedSavedTabs.push(tab.url);
      current.manualTabs = (current.manualTabs || []).filter((item) => item.url !== tab.url);
      current.links = (current.links || []).filter((item) => item.url !== tab.url);
      if (current.savedTabDone) delete current.savedTabDone[tab.url];
    }).then(async () => { await syncWorkspaceSavedTabsToPageFolder(); render(); }));
    row.append(checkbox, copy, remove); container.append(row);
  });
}

function renderSavedTabPicker() {
  const container = byId('saved-tab-picker-list'); container.replaceChildren();
  const alreadySaved = new Set(getSavedTabEntries().map((tab) => tab.url));
  const candidates = new Map();
  savedTabGroups.forEach((group) => (Array.isArray(group.tabs) ? group.tabs : []).forEach((tab) => {
    const url = usableWebUrl(tab.url); if (!url || candidates.has(url)) return;
    candidates.set(url, { ...tab, url, sourceLabel: group.name || 'Tabs' });
  }));
  const wsFolderId = project?.savedTabsPageFolderId || (project?.id ? `page-folder-ws-${project.id}` : '');
  const folderById = new Map((savedPageStore.folders || []).map((folder) => [String(folder.id), folder]));
  (savedPageStore.pages || []).forEach((page) => {
    if (wsFolderId && String(page.folderId) === String(wsFolderId)) return;
    const url = usableWebUrl(page.url); if (!url || candidates.has(url)) return;
    const folder = page.folderId ? folderById.get(String(page.folderId)) : null;
    candidates.set(url, { title: page.title || url, url, pinned: false, sourceLabel: folder?.name || 'Leer después' });
  });
  const tabs = [...candidates.values()];
  if (!tabs.length) { addEmpty(container, 'No hay pestañas guardadas en el widget Tabs. Guárdalas allí o agrega un enlace manualmente.'); }
  tabs.forEach((tab) => {
    const row = document.createElement('label'); row.className = 'saved-tab-picker-row';
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.className = 'saved-tab-picker-checkbox';
    const isSaved = alreadySaved.has(tab.url);
    checkbox.checked = isSaved || savedTabPickerSelection.has(tab.url); checkbox.disabled = isSaved;
    if (isSaved) row.classList.add('is-saved');
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) savedTabPickerSelection.add(tab.url); else savedTabPickerSelection.delete(tab.url);
      byId('saved-tab-picker-save').disabled = savedTabPickerSelection.size === 0;
    });
    const copy = document.createElement('span'); copy.className = 'saved-tab-picker-copy';
    const title = document.createElement('strong'); title.textContent = tab.title || tab.url;
    const detail = document.createElement('small'); detail.textContent = `${new URL(tab.url).hostname} · ${tab.sourceLabel}${isSaved ? ' · Ya guardada' : ''}`;
    copy.append(title, detail); row.append(checkbox, copy); container.append(row);
  });
  byId('saved-tab-picker-save').disabled = savedTabPickerSelection.size === 0;
}

function renderVisitedSites() {
  const container = byId('visited-sites-all'); container.replaceChildren();
  const query = byId('visited-sites-search').value.trim().toLocaleLowerCase('es-MX');
  const dismissed = new Set((project?.visitedSiteDismissals || []).map(visitedSiteUrl).filter(Boolean));
  const entries = new Map();
  (project?.visitedSites || []).forEach((visit) => {
    const url = visitedSiteUrl(visit.url); if (!url || dismissed.has(url)) return;
    entries.set(url, { ...visit, url, visitedAt: visit.visitedAt || 0, isOpen: false });
  });
  (project?.openTabs || []).forEach((tab) => {
    const url = visitedSiteUrl(tab.url); if (!url || dismissed.has(url)) return;
    const previous = entries.get(url);
    entries.set(url, { ...previous, ...tab, url, title: tab.title || previous?.title, host: new URL(url).hostname, visitedAt: previous?.visitedAt || tab.updatedAt || 0, isOpen: true });
  });
  const visits = [...entries.values()].sort((a, b) => (b.visitedAt || 0) - (a.visitedAt || 0));
  const savedVisitUrls = new Set(getSavedTabEntries().map((tab) => visitedSiteUrl(tab.url)).filter(Boolean));
  byId('visited-site-count').textContent = String(visits.length);
  visits.filter((visit) => {
    if (!query) return true;
    return `${visit.title || ''} ${visit.host || ''} ${visit.url || ''}`.toLocaleLowerCase('es-MX').includes(query);
  }).forEach((visit) => {
    const row = document.createElement('div'); row.className = 'work-list-item';
    const copy = document.createElement('div'); copy.className = 'work-list-copy';
    const link = document.createElement('a'); link.href = visit.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    const title = document.createElement('strong'); title.textContent = visit.title || visit.host || visit.url;
    const host = document.createElement('small'); host.textContent = visit.host || new URL(visit.url).hostname;
    link.append(title, host); copy.append(link);
    const isSaved = savedVisitUrls.has(visit.url);
    const save = document.createElement('button'); save.type = 'button'; save.className = `visited-site-save${isSaved ? ' is-saved' : ''}`;
    setVisitedActionIcon(save, isSaved ? 'check' : 'plus'); save.disabled = isSaved;
    save.title = isSaved ? 'Ya está en Pestañas guardadas' : 'Guardar en Pestañas guardadas';
    save.setAttribute('aria-label', save.title);
    save.addEventListener('click', async (event) => {
      event.stopPropagation();
      try {
        await saveProject((current) => {
          current.manualTabs = Array.isArray(current.manualTabs) ? current.manualTabs : [];
          if (!current.manualTabs.some((tab) => visitedSiteUrl(tab.url) === visit.url)) {
            current.manualTabs.unshift({ title: visit.title || visit.host || visit.url, url: visit.url, sourceLabel: 'Sitios visitados', addedAt: Date.now() });
          }
          current.removedSavedTabs = (current.removedSavedTabs || []).filter((url) => visitedSiteUrl(url) !== visit.url);
        });
        await syncWorkspaceSavedTabsToPageFolder();
        renderSavedTabs(); renderVisitedSites();
      } catch (error) { console.error('No se pudo guardar el sitio:', error); }
    });
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'visited-site-delete';
    setVisitedActionIcon(remove, 'close'); remove.title = 'Borrar del historial de sitios visitados'; remove.setAttribute('aria-label', remove.title);
    remove.addEventListener('click', async (event) => {
      event.stopPropagation();
      try {
        await saveProject((current) => {
          current.visitedSiteDismissals = [...new Set([...(current.visitedSiteDismissals || []).map(visitedSiteUrl).filter(Boolean), visit.url])];
          current.visitedSites = (current.visitedSites || []).filter((item) => visitedSiteUrl(item.url) !== visit.url);
        });
        renderVisitedSites();
      } catch (error) { console.error('No se pudo borrar el sitio:', error); }
    });
    row.append(copy, save, remove); container.append(row);
  });
}

function renderChecklist() {
  const list = byId('checklist-list'); list.replaceChildren();
  const items = Array.isArray(project?.checklist) ? project.checklist : [];
  if (!items.length) { addEmpty(list, 'Esta lista es solo para este trabajo.'); return; }
  items.forEach((item) => {
    const row = document.createElement('li'); row.classList.toggle('is-checked', Boolean(item.checked));
    const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.checked = Boolean(item.checked); checkbox.setAttribute('aria-label', `Marcar ${item.text}`);
    checkbox.addEventListener('change', () => saveProject((current) => { const match = current.checklist.find((entry) => entry.id === item.id); if (match) match.checked = checkbox.checked; }).then(renderChecklist));
    const text = document.createElement('span'); text.textContent = item.text;
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '×'; remove.title = 'Eliminar'; remove.setAttribute('aria-label', 'Eliminar elemento');
    remove.addEventListener('click', () => saveProject((current) => { current.checklist = current.checklist.filter((entry) => entry.id !== item.id); }).then(renderChecklist));
    row.append(checkbox, text, remove); list.append(row);
  });
}

function render() {
  if (!project) return;
  byId('work-title').textContent = project.name;
  byId('work-deadline').textContent = project.deadline ? `Fecha límite · ${new Intl.DateTimeFormat('es-MX', { dateStyle: 'full' }).format(new Date(project.deadline))}` : '';
  if (document.activeElement !== byId('scratchpad')) byId('scratchpad').value = project.scratchpad || '';
  syncScratchActions();
  renderSavedTabs(); renderVisitedSites(); renderChecklist(); renderRelatedPages();
}

function workspaceSafeHost(raw) { try { return new URL(raw).hostname.replace(/^www\./, ''); } catch (_error) { return ''; } }

async function renderRelatedPages() {
  const section=byId('workspace-related-pages'),list=byId('workspace-related-page-list');if(!section||!list||!project)return;
  const saved=await chrome.storage.local.get('savedPagesV1');const store=saved.savedPagesV1||{};const pages=(project.relatedPageIds||[]).map((id)=>(store.pages||[]).find((page)=>page.id===id)).filter(Boolean);const relatedFolders=(project.relatedPageFolderIds||[]).map((id)=>(store.folders||[]).find((folder)=>folder.id===id)).filter(Boolean);
  let allTasks=[];try{allTasks=JSON.parse(localStorage.getItem('mistareas')||'[]');}catch(_error){}const relatedTasks=allTasks.filter((task)=>(project.relatedTaskIds||[]).some((id)=>String(id)===String(task.id))||task.workspaceProjectId===project.id);
  if(project?.id!==new URLSearchParams(location.search).get('id'))return;
  list.replaceChildren();section.hidden=!pages.length&&!relatedTasks.length&&!relatedFolders.length;
  pages.forEach((page)=>{const row=document.createElement('div');row.className='workspace-related-page';const icon=document.createElement('img');const host=workspaceSafeHost(page.url);icon.src=page.favicon||(host?`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`:chrome.runtime.getURL('confi.png'));icon.alt='';const copy=document.createElement('div');const title=document.createElement('a');title.href=page.url;title.target='_blank';title.rel='noopener noreferrer';title.textContent=page.title||page.url;const domain=document.createElement('small');domain.textContent=host||page.url;copy.append(title,domain);const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.title='Quitar conexión';remove.addEventListener('click',async()=>{page.links=(page.links||[]).filter((item)=>!(item.type==='workspace'&&item.id===project.id));await saveProject((current)=>{current.relatedPageIds=(current.relatedPageIds||[]).filter((id)=>id!==page.id);});await chrome.storage.local.set({savedPagesV1:store});renderRelatedPages();});row.append(icon,copy,remove);list.append(row);});
  relatedFolders.forEach((folder)=>{const row=document.createElement('div');row.className='workspace-related-page';const icon=document.createElement('span');icon.className='workspace-related-task-icon';icon.textContent='▱';const copy=document.createElement('div');const title=document.createElement('a');title.href=chrome.runtime.getURL(`dashboard.html?folder=${encodeURIComponent(folder.id)}`);title.target='_blank';title.rel='noopener noreferrer';title.textContent=`Carpeta · ${folder.name||'Páginas'}`;const description=document.createElement('small');description.textContent=`${(store.pages||[]).filter((page)=>page.folderId===folder.id).length} páginas guardadas`;copy.append(title,description);const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.title='Quitar conexión';remove.addEventListener('click',async()=>{folder.relatedWorkspaceIds=(folder.relatedWorkspaceIds||[]).filter((id)=>String(id)!==String(project.id));await saveProject((current)=>{current.relatedPageFolderIds=(current.relatedPageFolderIds||[]).filter((id)=>String(id)!==String(folder.id));});await chrome.storage.local.set({savedPagesV1:store});renderRelatedPages();});row.append(icon,copy,remove);list.append(row);});
  relatedTasks.forEach((task)=>{const row=document.createElement('div');row.className='workspace-related-page';const icon=document.createElement('span');icon.className='workspace-related-task-icon';icon.textContent='✓';const copy=document.createElement('div');const title=document.createElement('a');title.href=chrome.runtime.getURL(`hello.html?openTodo=${encodeURIComponent(task.id)}`);title.target='_blank';title.rel='noopener noreferrer';title.textContent=task.titulo||'Tarea';const description=document.createElement('small');description.textContent=task.dueTime?`Vence ${task.fechaTexto||''} · ${task.dueTime}`:`Vence ${task.fechaTexto||'fecha pendiente'}`;copy.append(title,description);const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.title='Quitar conexión';remove.addEventListener('click',async()=>{task.relatedWorkspaceIds=(task.relatedWorkspaceIds||[]).filter((id)=>id!==project.id);if(task.workspaceProjectId===project.id&&!task.id?.toString().startsWith('project-task-'))task.workspaceProjectId=null;localStorage.setItem('mistareas',JSON.stringify(allTasks));await saveProject((current)=>{current.relatedTaskIds=(current.relatedTaskIds||[]).filter((id)=>String(id)!==String(task.id));});renderRelatedPages();});row.append(icon,copy,remove);list.append(row);});
}

function syncScratchActions() {
  const empty = !byId('scratchpad').value.trim();
  ['scratch-to-note', 'scratch-drag-handle'].forEach((id) => {
    byId(id).disabled = empty;
    byId(id).hidden = false;
  });
}

async function getCurrentTabId() {
  try {
    const tab = await chrome.tabs.getCurrent();
    if (Number.isInteger(tab?.id)) return tab.id;
  } catch (_error) {}
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return active?.id ?? null;
}

function isCapturableTab(tab) {
  if (!tab || tab.id === ownTabId) return false;
  try {
    const url = new URL(tab.url || tab.pendingUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    if (url.pathname.endsWith('/hello.html') && url.origin === new URL(chrome.runtime.getURL('/')).origin) return false;
    return !url.href.startsWith(chrome.runtime.getURL('workspace.html'));
  } catch (_error) { return false; }
}

async function captureTabs() {
  const tabs = (await chrome.tabs.query({})).filter(isCapturableTab);
  return tabs.sort((a, b) => a.windowId - b.windowId || a.index - b.index).map((tab) => ({ title: tab.title || tab.url, url: tab.url || tab.pendingUrl, pinned: Boolean(tab.pinned) }));
}

async function saveTabsToTabsWidget() {
  const tabs = await captureTabs();
  const [projectData, tabsData] = await Promise.all([chrome.storage.local.get(PROJECTS_KEY), chrome.storage.local.get(SAVED_TABS_KEY)]);
  const projects = Array.isArray(projectData[PROJECTS_KEY]) ? projectData[PROJECTS_KEY] : [];
  const current = projects.find((item) => item.id === project.id);
  if (!current) throw new Error('No se encontró este trabajo.');
  const groups = Array.isArray(tabsData[SAVED_TABS_KEY]) ? tabsData[SAVED_TABS_KEY] : [];
  const folderName = `${(current.name || 'Trabajo').trim() || 'Trabajo'} - workspace`;
  const folderId = current.savedTabsPageFolderId || `page-folder-ws-${current.id}`;
  let group = groups.find((item) => item.id === current.linkedTabGroupId);
  if (!group) {
    group = { id: `tabs-${current.id}`, name: folderName, folderId, createdAt: Date.now(), tabs: [] };
    groups.unshift(group);
    current.linkedTabGroupId = group.id;
  }
  group.name = folderName;
  group.folderId = folderId;
  current.linkedTabGroupName = folderName;
  current.savedTabsPageFolderId = folderId;
  group.tabs = tabs;
  group.updatedAt = Date.now();
  current.savedTabs = tabs;
  current.savedTabsUpdatedAt = Date.now();
  current.updatedAt = Date.now();
  project = current;
  await chrome.storage.local.set({ [SAVED_TABS_KEY]: groups, [PROJECTS_KEY]: projects });
  await syncWorkspaceSavedTabsToPageFolder();
  return tabs.length;
}

async function finishWorkspace(saveTabs) {
  const saveButton = byId('exit-work-save'); saveButton.disabled = true;
  try {
    if (saveTabs) {
      const count = await saveTabsToTabsWidget();
      byId('exit-work-message').textContent = `${count} pestañas quedaron guardadas en Tabs.`;
    }
    await stopWorkspaceTimeTracking();
    await chrome.runtime.sendMessage({ type: 'PROJECT_FOCUS_END', projectId: project.id });
    location.replace(chrome.runtime.getURL(workspaceExitDestination));
  } catch (error) {
    resumeWorkspaceTimeTracking();
    byId('exit-work-message').textContent = error.message || 'No se pudieron guardar las pestañas.';
    saveButton.disabled = false;
  }
}

function showExitPrompt(destination = 'workspaces.html') {
  workspaceExitDestination = destination;
  const dialog = byId('exit-work-dialog');
  const savedTabCount = getSavedTabEntries().length;
  const hasSavedTabs = savedTabCount > 0;
  const hasGroup = Boolean(project?.linkedTabGroupId);
  byId('exit-work-message').textContent = hasSavedTabs
    ? `Ya tienes ${savedTabCount} pestañas guardadas${project.linkedTabGroupName ? ` en “${project.linkedTabGroupName}”` : ''}. ¿Quieres actualizarlas con las que están abiertas ahora?`
    : hasGroup ? `Este trabajo está conectado a “${project.linkedTabGroupName}”. ¿Quieres guardar ahí las pestañas abiertas ahora?` : 'Aún no has guardado pestañas para este trabajo. ¿Quieres guardarlas en un grupo nuevo de Tabs?';
  byId('exit-work-save').textContent = hasSavedTabs ? 'Actualizar y salir' : 'Guardar pestañas y salir';
  byId('exit-work-save').hidden = false;
  byId('exit-work-without-save').hidden = false;
  dialog.showModal();
}

byId('exit-work-cancel').addEventListener('click', () => byId('exit-work-dialog').close());
byId('exit-work-without-save').addEventListener('click', () => finishWorkspace(false));
byId('exit-work-save').addEventListener('click', () => finishWorkspace(true));
byId('visited-sites-open').addEventListener('click', () => { byId('visited-sites-search').value = ''; renderVisitedSites(); byId('visited-sites-dialog').showModal(); byId('visited-sites-search').focus(); });
byId('visited-sites-search').addEventListener('input', renderVisitedSites);
byId('visited-sites-close').addEventListener('click', () => byId('visited-sites-dialog').close());
byId('visited-sites-dialog').addEventListener('click', (event) => { if (event.target === byId('visited-sites-dialog')) byId('visited-sites-dialog').close(); });
const widgetToggle = byId('work-widgets-toggle');
const widgetToggleLabel = byId('work-widgets-toggle-label');
widgetToggle.addEventListener('click', () => {
  const hidden = document.querySelector('.work-app').classList.toggle('is-widgets-hidden');
  byId('work-widget-strip').inert = hidden;
  widgetToggle.classList.toggle('is-hidden', hidden);
  widgetToggle.setAttribute('aria-expanded', String(!hidden));
  widgetToggle.title = hidden ? 'Mostrar widgets' : 'Ocultar widgets';
  widgetToggle.setAttribute('aria-label', widgetToggle.title);
  widgetToggleLabel.textContent = hidden ? 'Mostrar widgets' : 'Ocultar widgets';
});
const workApp = byId('work-app');
const leftPanelsToggle = byId('work-left-panels-toggle');
const rightPanelsToggle = byId('work-right-panels-toggle');
function setSidePanelsHidden(side, hidden) {
  const isLeft = side === 'left';
  const className = isLeft ? 'is-left-panels-hidden' : 'is-right-panels-hidden';
  const button = isLeft ? leftPanelsToggle : rightPanelsToggle;
  const panel = document.querySelector(isLeft ? '.work-links-column' : '.work-side-column');
  workApp.classList.toggle(className, hidden);
  if (panel) panel.inert = hidden;
  button.setAttribute('aria-expanded', String(!hidden));
  button.title = hidden ? `Mostrar panel ${side}` : `Ocultar panel ${side}`;
  button.setAttribute('aria-label', button.title);
}
leftPanelsToggle.addEventListener('click', () => setSidePanelsHidden('left', !workApp.classList.contains('is-left-panels-hidden')));
rightPanelsToggle.addEventListener('click', () => setSidePanelsHidden('right', !workApp.classList.contains('is-right-panels-hidden')));
const savedTabPickerDialog = byId('saved-tab-picker-dialog');
byId('saved-tab-picker-open').addEventListener('click', () => {
  savedTabPickerSelection = new Set();
  byId('saved-tab-picker-status').textContent = '';
  renderSavedTabPicker(); savedTabPickerDialog.showModal();
});
const closeSavedTabPicker = () => { savedTabPickerSelection.clear(); savedTabPickerDialog.close(); };
byId('saved-tab-picker-close').addEventListener('click', closeSavedTabPicker);
byId('saved-tab-picker-cancel').addEventListener('click', closeSavedTabPicker);
savedTabPickerDialog.addEventListener('click', (event) => { if (event.target === savedTabPickerDialog) closeSavedTabPicker(); });
byId('saved-tab-picker-save').addEventListener('click', async () => {
  const selectedUrls = new Set(savedTabPickerSelection);
  const selectedTabs = [];
  savedTabGroups.forEach((group) => (Array.isArray(group.tabs) ? group.tabs : []).forEach((tab) => {
    const url = usableWebUrl(tab.url);
    if (url && selectedUrls.has(url) && !selectedTabs.some((item) => item.url === url)) selectedTabs.push({ title: tab.title || url, url, pinned: Boolean(tab.pinned), sourceLabel: group.name || 'Tabs', addedAt: Date.now() });
  }));
  if (!selectedTabs.length) return;
  const existingUrls = new Set(getSavedTabEntries().map((tab) => tab.url));
  const saveButton = byId('saved-tab-picker-save'); saveButton.disabled = true;
  try {
    await saveProject((current) => {
      current.manualTabs ||= [];
      current.removedSavedTabs = (current.removedSavedTabs || []).filter((url) => !selectedUrls.has(url));
      selectedTabs.forEach((tab) => {
        if (!existingUrls.has(tab.url) && !current.manualTabs.some((item) => item.url === tab.url)) current.manualTabs.push(tab);
      });
    });
    await syncWorkspaceSavedTabsToPageFolder();
    closeSavedTabPicker(); render();
  } catch (error) {
    byId('saved-tab-picker-status').textContent = error.message || 'No se pudieron guardar las pestañas.';
    saveButton.disabled = savedTabPickerSelection.size === 0;
  }
});

byId('saved-tab-manual-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = byId('saved-tab-manual-url');
  const url = usableWebUrl(input.value.trim());
  if (!url) {
    input.setCustomValidity('Escribe un enlace web que empiece con http o https.');
    input.reportValidity();
    return;
  }
  input.setCustomValidity('');
  if (getSavedTabEntries().some((tab) => tab.url === url)) {
    byId('saved-tab-picker-status').textContent = 'Ese enlace ya está en Pestañas guardadas.';
    return;
  }
  const record = { title: new URL(url).hostname.replace(/^www\./, ''), url, pinned: false, sourceLabel: 'Manual', addedAt: Date.now() };
  const submitButton = event.currentTarget.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    await saveProject((current) => {
      current.manualTabs ||= [];
      current.removedSavedTabs = (current.removedSavedTabs || []).filter((removedUrl) => removedUrl !== url);
      if (!current.manualTabs.some((tab) => usableWebUrl(tab.url) === url)) current.manualTabs.push(record);
    });
    await syncWorkspaceSavedTabsToPageFolder();
    input.value = '';
    byId('saved-tab-picker-status').textContent = 'Enlace guardado en Pestañas guardadas.';
    renderSavedTabs();
  } catch (error) {
    byId('saved-tab-picker-status').textContent = error.message || 'No se pudo guardar el enlace.';
  } finally {
    submitButton.disabled = false;
  }
});
byId('saved-tab-manual-url').addEventListener('input', (event) => event.currentTarget.setCustomValidity(''));

window.addEventListener('message', (event) => {
  const notesFrame = byId('work-notes');
  if (event.source !== notesFrame.contentWindow) return;
  if (event.data?.type === 'WORKSPACE_NOTES_READY') {
    workspaceNotesReady = true;
    while (pendingQuickNoteMessages.length) sendQuickNoteToNotes(pendingQuickNoteMessages.shift());
    return;
  }
  if (event.data?.type === 'WORKSPACE_NOTE_FOCUS') {
    byId('work-app').classList.toggle('is-note-focus', event.data.active === true);
    return;
  }
  if (event.data?.type === 'WORKSPACE_QUICK_NOTE_DROPPED' && typeof event.data.text === 'string') {
    const scratchpad = byId('scratchpad');
    if (scratchpad.value !== event.data.text) return;
    scratchpad.value = '';
    saveProject((current) => { current.scratchpad = scratchpad.value; }).catch(() => {});
    syncScratchActions();
    byId('scratch-status').textContent = 'Nota rápida movida a la nota.';
    setTimeout(() => { byId('scratch-status').textContent = ''; }, 2200);
    return;
  }
  if (event.data?.type === 'WORKSPACE_QUICK_NOTE_REJECTED') {
    byId('scratch-status').textContent = 'No se pudo colocar la nota rápida. Inténtalo de nuevo.';
    setTimeout(() => { byId('scratch-status').textContent = ''; }, 2600);
  }
});

byId('scratchpad').addEventListener('input', () => {
  syncScratchActions();
  clearTimeout(scratchSaveTimer);
  scratchSaveTimer = setTimeout(() => saveProject((current) => { current.scratchpad = byId('scratchpad').value; }).catch(() => {}), 250);
});
function clearQuickNoteDragPreview() {
  if (!quickNotePointerDrag) return;
  quickNotePointerDrag.overlay?.remove();
  quickNotePointerDrag.ghost?.remove();
  byId('work-notes').closest('.work-notes-column')?.classList.remove('is-quick-note-drop-target');
}

byId('scratch-drag-handle').addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const text = byId('scratchpad').value;
  if (!text.trim()) return;
  quickNotePointerDrag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, text, active: false, overlay: null, ghost: null };
  try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_error) {}
});
window.addEventListener('pointermove', (event) => {
  const drag = quickNotePointerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  if (!drag.active && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
  if (!drag.active) {
    drag.active = true;
    drag.overlay = document.createElement('div');
    drag.overlay.className = 'quick-note-drag-overlay';
    document.body.append(drag.overlay);
    drag.ghost = document.createElement('div');
    drag.ghost.className = 'quick-note-drag-ghost';
    drag.ghost.textContent = drag.text.length > 100 ? `${drag.text.slice(0, 100)}…` : drag.text;
    drag.overlay.append(drag.ghost);
    try {
      drag.overlay.setPointerCapture(event.pointerId);
      const handle = byId('scratch-drag-handle');
      if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    } catch (_error) {}
  }
  drag.ghost.style.left = `${event.clientX + 14}px`;
  drag.ghost.style.top = `${event.clientY + 14}px`;
  const frameRect = byId('work-notes').getBoundingClientRect();
  const overNotes = event.clientX >= frameRect.left && event.clientX <= frameRect.right && event.clientY >= frameRect.top && event.clientY <= frameRect.bottom;
  byId('work-notes').closest('.work-notes-column')?.classList.toggle('is-quick-note-drop-target', overNotes);
  event.preventDefault();
});
function finishQuickNotePointerDrag(event) {
  const drag = quickNotePointerDrag;
  if (!drag || drag.pointerId !== event.pointerId) return;
  const frame = byId('work-notes');
  const rect = frame.getBoundingClientRect();
  const overNotes = drag.active && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
  if (overNotes && frame.contentWindow) {
    sendQuickNoteToNotes({
      type: 'WORKSPACE_INSERT_QUICK_NOTE', text: drag.text,
      clientX: event.clientX - rect.left, clientY: event.clientY - rect.top
    });
  } else if (drag.active) {
    byId('scratch-status').textContent = 'Suelta la nota sobre una nota abierta.';
    setTimeout(() => { byId('scratch-status').textContent = ''; }, 2200);
  }
  clearQuickNoteDragPreview();
  quickNotePointerDrag = null;
}
window.addEventListener('pointerup', (event) => {
  if (quickNotePointerDrag?.pointerId !== event.pointerId) return;
  finishQuickNotePointerDrag(event);
});
window.addEventListener('pointercancel', (event) => {
  if (quickNotePointerDrag?.pointerId !== event.pointerId) return;
  clearQuickNoteDragPreview(); quickNotePointerDrag = null;
});
byId('scratch-to-note').addEventListener('click', async () => {
  const content = byId('scratchpad').value.trim();
  if (!content) { byId('scratch-status').textContent = 'Escribe algo antes de convertirlo en una nota.'; return; }
  const saved = await chrome.storage.local.get('notebookWorkspace');
  const notebook = saved.notebookWorkspace && typeof saved.notebookWorkspace === 'object' ? saved.notebookWorkspace : { folders: [], notes: [], tags: [] };
  notebook.folders = Array.isArray(notebook.folders) ? notebook.folders : [];
  notebook.notes = Array.isArray(notebook.notes) ? notebook.notes : [];
  notebook.tags = Array.isArray(notebook.tags) ? notebook.tags : [];
  const folderId = project.folderIds.find((id) => notebook.folders.some((folder) => folder.id === id)) || null;
  const now = Date.now();
  notebook.notes.push({ id: `note-${crypto.randomUUID()}`, folderId, title: 'nota rapida', content, contentFormat: 'text', createdAt: now, updatedAt: now, pinned: false, deletedAt: null, linkedTaskKey: null, tagIds: [], attachments: [] });
  await chrome.storage.local.set({ notebookWorkspace: notebook });
  await saveProject((current) => { current.scratchpad = ''; });
  byId('scratchpad').value = ''; byId('scratch-status').textContent = 'Se guardó como “nota rapida” en Notas.';
  syncScratchActions();
  setTimeout(() => { byId('scratch-status').textContent = ''; }, 2500);
});

byId('checklist-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = byId('checklist-input'); const text = input.value.trim(); if (!text) return;
  await saveProject((current) => { current.checklist ||= []; current.checklist.push({ id: `todo-${crypto.randomUUID()}`, text, checked: false, createdAt: Date.now() }); });
  input.value = ''; renderChecklist();
});

function initializeWorkspaceCalculator() {
  const root = byId('work-calculator');
  const result = byId('work-calculator-result');
  const expression = byId('work-calculator-expression');
  let current = '0';
  let stored = null;
  let operator = null;
  let waitingForNumber = false;
  const symbols = { '+': '+', '-': '−', '*': '×', '/': '÷' };
  const format = (value) => Number.isFinite(value) ? String(Number(value.toPrecision(12))) : 'Error';
  const render = () => { result.textContent = current; result.classList.toggle('is-error', current === 'Error'); };
  const clear = () => { current = '0'; stored = null; operator = null; waitingForNumber = false; expression.textContent = ''; render(); };
  const inputDigit = (digit) => {
    if (current === 'Error' || waitingForNumber) { current = digit; waitingForNumber = false; }
    else if (current.replace('-', '').replace('.', '').length < 14) current = current === '0' ? digit : current + digit;
    render();
  };
  const inputDecimal = () => {
    if (current === 'Error' || waitingForNumber) { current = '0.'; waitingForNumber = false; }
    else if (!current.includes('.')) current += '.';
    render();
  };
  const calculate = (left, right, op) => op === '+' ? left + right : op === '-' ? left - right : op === '*' ? left * right : op === '/' ? (right === 0 ? NaN : left / right) : right;
  const chooseOperator = (op) => {
    if (current === 'Error') clear();
    const value = Number(current);
    if (operator && !waitingForNumber) { current = format(calculate(stored, value, operator)); stored = Number(current); render(); }
    else stored = value;
    operator = op; waitingForNumber = true; expression.textContent = `${current} ${symbols[op]}`;
  };
  const equals = () => {
    if (!operator || stored === null || current === 'Error') return;
    const right = Number(current);
    expression.textContent = `${stored} ${symbols[operator]} ${current} =`;
    current = format(calculate(stored, right, operator)); stored = null; operator = null; waitingForNumber = true; render();
  };
  const action = (name) => {
    if (name === 'clear') clear();
    else if (name === 'decimal') inputDecimal();
    else if (name === 'equals') equals();
    else if (name === 'sign' && current !== 'Error') { current = format(-Number(current)); waitingForNumber = false; render(); }
    else if (name === 'percent' && current !== 'Error') { current = format(Number(current) / 100); waitingForNumber = false; render(); }
    else if (name === 'delete' && current !== 'Error') { current = waitingForNumber || current.length <= 1 ? '0' : current.slice(0, -1); waitingForNumber = false; render(); }
  };
  root.querySelectorAll('[data-work-calc-digit]').forEach((button) => button.addEventListener('click', () => inputDigit(button.dataset.workCalcDigit)));
  root.querySelectorAll('[data-work-calc-operator]').forEach((button) => button.addEventListener('click', () => chooseOperator(button.dataset.workCalcOperator)));
  root.querySelectorAll('[data-work-calc-action]').forEach((button) => button.addEventListener('click', () => action(button.dataset.workCalcAction)));
  root.addEventListener('keydown', (event) => {
    if (event.target.matches('button') && ['Enter', ' '].includes(event.key)) return;
    if (/^\d$/.test(event.key)) inputDigit(event.key);
    else if (event.key === '.' || event.key === ',') inputDecimal();
    else if (['+', '-', '*', '/'].includes(event.key)) chooseOperator(event.key);
    else if (event.key === 'Enter' || event.key === '=') equals();
    else if (event.key === 'Backspace') action('delete');
    else if (event.key === 'Escape') clear();
    else return;
    event.preventDefault();
  });
}
initializeWorkspaceCalculator();

async function initializeWorkspace() {
  const id = new URLSearchParams(location.search).get('id');
  const saved = await chrome.storage.local.get([PROJECTS_KEY, SAVED_TABS_KEY, WORKSPACE_TIME_KEY, 'savedPagesV1']);
  savedTabGroups = Array.isArray(saved[SAVED_TABS_KEY]) ? saved[SAVED_TABS_KEY] : [];
  savedPageStore = saved.savedPagesV1 && typeof saved.savedPagesV1 === 'object'
    ? { pages: Array.isArray(saved.savedPagesV1.pages) ? saved.savedPagesV1.pages : [], folders: Array.isArray(saved.savedPagesV1.folders) ? saved.savedPagesV1.folders : [] }
    : { pages: [], folders: [] };
  const projects = Array.isArray(saved[PROJECTS_KEY]) ? saved[PROJECTS_KEY] : [];
  project = projects.find((item) => item.id === id) || null;
  if (!project) {
    byId('work-title').textContent = 'No se encontró el trabajo';
    byId('work-deadline').textContent = 'Vuelve a la página principal para abrir otro trabajo.';
    byId('work-exit').textContent = 'Volver al inicio';
    byId('work-exit').addEventListener('click', () => { location.href = chrome.runtime.getURL('workspaces.html'); });
    return;
  }
  byId('work-exit').addEventListener('click', () => showExitPrompt('workspaces.html'));
  render();
  syncWorkspaceSavedTabsToPageFolder().catch(() => {});
  startWorkspaceTimeTracking(saved);
  workspaceNotesReady = false;
  pendingQuickNoteMessages.length = 0;
  byId('work-notes').src = chrome.runtime.getURL(`notes.html?projectId=${encodeURIComponent(project.id)}&folders=${encodeURIComponent(project.folderIds.join(','))}`);
  byId('work-widgets').src = chrome.runtime.getURL('hello.html?workspaceWidgets=1');
  ownTabId = await getCurrentTabId();
  try {
    const focusResult = await chrome.runtime.sendMessage({ type: 'PROJECT_FOCUS_START', projectId: project.id, tabId: ownTabId });
    if (focusResult?.error) byId('work-deadline').textContent = `No se pudo activar el bloqueo: ${focusResult.error}`;
  } catch (error) { byId('work-deadline').textContent = `No se pudo activar el modo de concentración: ${error.message}`; }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[WORKSPACE_EXIT_REQUEST_KEY]?.newValue?.projectId === project?.id) {
    chrome.storage.local.remove(WORKSPACE_EXIT_REQUEST_KEY).catch(() => {});
    showExitPrompt('workspaces.html');
  }
  if (changes[SAVED_TABS_KEY]) {
    savedTabGroups = Array.isArray(changes[SAVED_TABS_KEY].newValue) ? changes[SAVED_TABS_KEY].newValue : [];
    if (project) renderSavedTabs();
  }
  if (changes.savedPagesV1) {
    const nextPages = changes.savedPagesV1.newValue;
    savedPageStore = nextPages && typeof nextPages === 'object'
      ? { pages: Array.isArray(nextPages.pages) ? nextPages.pages : [], folders: Array.isArray(nextPages.folders) ? nextPages.folders : [] }
      : { pages: [], folders: [] };
    if (project) renderRelatedPages();
  }
  if (!changes[PROJECTS_KEY] || !project) return;
  const projects = Array.isArray(changes[PROJECTS_KEY].newValue) ? changes[PROJECTS_KEY].newValue : [];
  const updated = projects.find((item) => item.id === project.id);
  if (updated) { project = updated; render(); }
});
window.addEventListener('storage',(event)=>{if(event.key==='mistareas')renderRelatedPages();});

initializeWorkspace().catch((error) => {
  byId('work-title').textContent = 'No se pudo abrir el trabajo';
  byId('work-deadline').textContent = error.message || 'Inténtalo de nuevo desde la página principal.';
});
