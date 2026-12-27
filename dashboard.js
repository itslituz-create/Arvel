(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const PAGE_KEY = 'savedPagesV1';
  const GROUP_KEY = 'savedTabWorkspaces';
  const TASK_KEY = 'mistareas';
  const PROJECT_KEY = 'workspaceProjectsV1';
  const BOOK_KEY = 'studyNotebooksV1';
  const NOTE_KEY = 'notebookWorkspace';
  let pageStore = { folders: [], pages: [] };
  let savedGroups = [];
  let projects = [];
  let currentPageView = 'recent';
  let activeFolderId = null;
  let recentPages = [];
  let recentHistoryRawCount = 0;
  let historyResultLimit = 30;
  let historyPermission = false;
  const favoritePageUrls = new Set();
  let statPeriod = 'week';
  let activeDashboardTaskId = null;
  let activeDashboardEditorTaskId = null;
  let reopenTabsAfterFolderCreate = false;
  let editingPageFolderId = null;
  const pageStatus = $('#page-status');

  function setPageStatus(text, error = false) { pageStatus.textContent = text; pageStatus.classList.toggle('is-error', error); }
  function readTasks() { try { return JSON.parse(localStorage.getItem(TASK_KEY) || '[]'); } catch (_error) { return []; } }
  function normalUrl(raw) {
    try {
      const url = new URL(raw);
      for (const key of [...url.searchParams.keys()]) if (/^(utm_.+|gclid|fbclid|dclid|mc_cid|mc_eid|igshid|ref_src|vero_id)$/i.test(key)) url.searchParams.delete(key);
      const sorted = [...url.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b)); url.search = '';
      sorted.forEach(([key, value]) => url.searchParams.append(key, value));
      if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/$/, '');
      return url.href;
    } catch (_error) { return ''; }
  }
  function domainOf(raw) { try { return new URL(raw).hostname.replace(/^www\./, ''); } catch (_error) { return raw || ''; } }
  function safeDate(value, fallback = '') { const date = value ? new Date(value) : null; return date && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: value?.includes?.('T') ? 'short' : undefined }).format(date) : fallback; }
  function timeAgo(value) { const elapsed = Math.max(0, Date.now() - Number(value || 0)); if (elapsed < 60_000) return 'hace un momento'; if (elapsed < 3_600_000) return `hace ${Math.floor(elapsed / 60_000)} min`; if (elapsed < 86_400_000) return `hace ${Math.floor(elapsed / 3_600_000)} h`; return safeDate(value, 'reciente'); }
  function openExtensionPage(path) { chrome.tabs.create({ url: chrome.runtime.getURL(path) }); }
  async function loadPageStore() {
    const saved = await chrome.storage.local.get([PAGE_KEY, GROUP_KEY, PROJECT_KEY]);
    const current = saved[PAGE_KEY] || {};
    pageStore = { folders: Array.isArray(current.folders) ? current.folders : [], pages: Array.isArray(current.pages) ? current.pages : [] };
    savedGroups = Array.isArray(saved[GROUP_KEY]) ? saved[GROUP_KEY] : [];
    projects = Array.isArray(saved[PROJECT_KEY]) ? saved[PROJECT_KEY] : [];
    if (savedGroups.length) {
      savedGroups.forEach((group) => {
        const tabs = Array.isArray(group.tabs) ? group.tabs.filter((tab) => /^https?:|^file:/i.test(tab.url || '')) : [];
        if (!tabs.length) return;
        const groupName = String(group.name || 'Pestañas guardadas').trim() || 'Pestañas guardadas';
        const folder = pageStore.folders.find((item) => String(item.id) === String(group.folderId))
          || pageStore.folders.find((item) => String(item.name || '').trim().toLocaleLowerCase('es') === groupName.toLocaleLowerCase('es'))
          || { id: `page-folder-${crypto.randomUUID()}`, name: groupName, icon: '▱', tags: [], createdAt: group.createdAt || Date.now(), updatedAt: Date.now() };
        if (!pageStore.folders.some((item) => String(item.id) === String(folder.id))) pageStore.folders.push(folder);
        tabs.forEach((tab) => ensurePage(tab.url, tab.title || domainOf(tab.url), folder.id, 'tab-migration'));
      });
      savedGroups = [];
      await chrome.storage.local.set({ [PAGE_KEY]: pageStore, [GROUP_KEY]: [] });
    }
    renderFolderSelects(); renderPagesView();
  }
  async function savePageStore() { await chrome.storage.local.set({ [PAGE_KEY]: pageStore }); }
  async function renderNoteTagOptions(container, selectedNames = []) {
    container.replaceChildren();
    const stored = await chrome.storage.local.get(NOTE_KEY);
    const tags = Array.isArray(stored[NOTE_KEY]?.tags) ? stored[NOTE_KEY].tags : [];
    const seen = new Set();
    const uniqueTags = tags.filter((tag) => {
      const name = String(tag?.name || '').trim();
      const key = name.toLocaleLowerCase('es');
      if (!name || seen.has(key)) return false;
      seen.add(key); return true;
    }).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    if (!uniqueTags.length) {
      const empty = document.createElement('small'); empty.textContent = 'Todavía no hay etiquetas. Puedes agregar una abajo.'; container.append(empty);
      return [];
    }
    uniqueTags.forEach((tag) => {
      const label = document.createElement('label'); label.className = 'page-note-tag-option';
      const input = document.createElement('input'); input.type = 'checkbox'; input.value = tag.name;
      input.checked = selectedNames.some((name) => name.toLocaleLowerCase('es') === tag.name.toLocaleLowerCase('es'));
      const text = document.createElement('span'); text.textContent = tag.name;
      label.append(input, text); container.append(label);
    });
    return uniqueTags.map((tag) => tag.name);
  }
  async function ensureSharedTags(rawNames) {
    const names = [...new Map((Array.isArray(rawNames) ? rawNames : []).map((raw) => String(raw || '').trim()).filter(Boolean).map((name) => [name.toLocaleLowerCase('es'), name])).values()];
    if (!names.length) return [];
    const saved = await chrome.storage.local.get(NOTE_KEY);
    const notebook = saved[NOTE_KEY] && typeof saved[NOTE_KEY] === 'object' ? saved[NOTE_KEY] : { folders: [], notes: [], tags: [] };
    notebook.tags = Array.isArray(notebook.tags) ? notebook.tags : [];
    let changed = false;
    names.forEach((name) => {
      const exists = notebook.tags.some((tag) => String(tag?.name || '').toLocaleLowerCase('es') === name.toLocaleLowerCase('es'));
      if (!exists) { notebook.tags.push({ id: `tag-${crypto.randomUUID()}`, name }); changed = true; }
    });
    if (changed) await chrome.storage.local.set({ [NOTE_KEY]: notebook });
    return names;
  }
  function selectedNoteTagNames(container) {
    return [...container.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value);
  }
  async function choosePageTags(currentTags = []) {
    const dialog = $('#page-tags-dialog'); const form = $('#page-tags-form');
    const options = $('#page-tags-options'); const custom = $('#page-tags-custom');
    const existingNames = await renderNoteTagOptions(options, currentTags);
    custom.value = currentTags.filter((name) => !existingNames.some((existing) => existing.toLocaleLowerCase('es') === name.toLocaleLowerCase('es'))).join(', ');
    return new Promise((resolve) => {
      let finished = false;
      const finish = (value) => {
        if (finished) return; finished = true;
        form.removeEventListener('submit', onSubmit); dialog.removeEventListener('close', onClose);
        if (dialog.open) dialog.close();
        resolve(value);
      };
      const onSubmit = (event) => {
        event.preventDefault();
        const extra = custom.value.split(',').map((name) => name.trim()).filter(Boolean);
        const names = [...selectedNoteTagNames(options), ...extra];
        ensureSharedTags(extra).then(() => finish([...new Map(names.map((name) => [name.toLocaleLowerCase('es'), name])).values()]));
      };
      const onClose = () => finish(null);
      form.addEventListener('submit', onSubmit);
      dialog.addEventListener('close', onClose);
      dialog.showModal(); custom.focus();
    });
  }
  function ensurePage(url, title, folderId = null, source = 'manual') {
    const normalizedUrl = normalUrl(url); if (!normalizedUrl) return null;
    let page = pageStore.pages.find((item) => normalUrl(item.url) === normalizedUrl);
    if (page) { page.title = title || page.title; if (source === 'history') { page.folderId = folderId || null; page.readAt = null; page.savedAt = Date.now(); } else if (folderId) page.folderId = folderId; page.updatedAt = Date.now(); page.source = source; return page; }
    page = { id: `page-${crypto.randomUUID()}`, url: normalizedUrl, title: title || domainOf(url), folderId, tags: [], links: [], savedAt: Date.now(), updatedAt: Date.now(), readAt: null, source };
    pageStore.pages.unshift(page); return page;
  }
  function renderFolderSelects() {
    const options = pageStore.folders.slice().sort((a, b) => a.name.localeCompare(b.name, 'es'));
    const fill = (select, includeUnfiled = true) => {
      const selectedFolderId = select.value;
      select.replaceChildren(); if (includeUnfiled) select.add(new Option('Sin carpeta', ''));
      options.forEach((folder) => select.add(new Option(`${folder.icon || '▱'} ${folder.name}`, folder.id)));
      if ([...select.options].some((option) => option.value === selectedFolderId)) select.value = selectedFolderId;
    };
    fill($('#page-folder-select')); fill($('#page-tabs-folder'));
    window.refreshExtensionSelects?.();
  }
  let editingConnectionsFolderId = null;
  const connectionGroups = [
    { key:'notes', title:'Notas', label:item=>item.title||'Sin título' },
    { key:'noteFolders', title:'Carpetas de notas', label:item=>item.name||'Carpeta' },
    { key:'pages', title:'Páginas', label:item=>item.title||item.url||'Página' },
    { key:'workspaces', title:'Workspaces', label:item=>item.name||'Workspace' },
    { key:'books', title:'Cuadernos', label:item=>item.title||'Cuaderno' },
    { key:'tasks', title:'Tareas', label:item=>item.titulo||'Tarea' }
  ];
  async function openFolderConnections(folder) {
    editingConnectionsFolderId = folder.id;
    const stored = await chrome.storage.local.get([NOTE_KEY, PAGE_KEY, PROJECT_KEY, BOOK_KEY]);
    const notebook = stored[NOTE_KEY] || {};
    const pages = stored[PAGE_KEY] || {};
    const records = {
      notes:(notebook.notes||[]).filter(item=>!item.deletedAt), noteFolders:notebook.folders||[],
      pages:pages.pages||[],
      workspaces:Array.isArray(stored[PROJECT_KEY])?stored[PROJECT_KEY]:[], books:Array.isArray(stored[BOOK_KEY])?stored[BOOK_KEY]:[],
      tasks:readTasks().filter(item=>!item.completada)
    };
    const selected = {
      notes:folder.relatedNoteIds||[], noteFolders:folder.relatedNoteFolderIds||[], pages:folder.relatedPageIds||[],
      workspaces:folder.relatedWorkspaceIds||[], books:folder.relatedBookIds||[], tasks:folder.relatedTaskIds||[]
    };
    const root=$('#page-folder-connection-options'); root.replaceChildren();
    connectionGroups.forEach(group=>{
      const section=document.createElement('section');section.className='page-connection-group';
      const heading=document.createElement('h3');heading.textContent=group.title;section.append(heading);
      const list=records[group.key];
      const search=document.createElement('input');search.type='search';search.className='page-connection-search';search.placeholder=`Buscar ${group.title.toLocaleLowerCase('es')}…`;search.setAttribute('aria-label',search.placeholder);section.append(search);
      const results=document.createElement('div');results.className='page-connection-results';
      const selectionCount=document.createElement('small');selectionCount.className='page-connection-count';
      if(!list.length){const empty=document.createElement('small');empty.className='page-connection-empty';empty.textContent='No hay elementos disponibles.';results.append(empty);}
      list.forEach(item=>{const label=document.createElement('label');label.className='page-connection-option';label.hidden=true;const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.dataset.kind=group.key;checkbox.value=String(item.id);checkbox.checked=(selected[group.key]||[]).some(id=>String(id)===String(item.id));const text=document.createElement('span');text.textContent=group.label(item);label.append(checkbox,text);results.append(label);});
      const filterResults=()=>{const query=search.value.trim().toLocaleLowerCase('es');let visible=0;results.querySelectorAll('.page-connection-option').forEach(label=>{const matches=Boolean(query)&&label.textContent.toLocaleLowerCase('es').includes(query);label.hidden=!matches;if(matches)visible++;});const selectedCount=results.querySelectorAll('input:checked').length;selectionCount.textContent=`${selectedCount} seleccionados`;let noResults=results.querySelector('.page-connection-no-results');if(query&&list.length&&!visible){if(!noResults){noResults=document.createElement('small');noResults.className='page-connection-empty page-connection-no-results';noResults.textContent='Sin resultados.';results.append(noResults);}}else noResults?.remove();};
      search.addEventListener('input',filterResults);results.addEventListener('change',filterResults);section.append(selectionCount,results);
      root.append(section);
    });
    $('#page-folder-connections-status').textContent='';$('#page-folder-connections-dialog').showModal();
  }
  async function saveFolderConnections(event) {
    event.preventDefault();const folder=pageStore.folders.find(item=>String(item.id)===String(editingConnectionsFolderId));if(!folder)return;
    const ids={};connectionGroups.forEach(group=>{ids[group.key]=$$(`input[data-kind="${group.key}"]:checked`,$('#page-folder-connection-options')).map(input=>input.value);});
    const stored=await chrome.storage.local.get([NOTE_KEY, PAGE_KEY, PROJECT_KEY, BOOK_KEY]);
    const notebook=stored[NOTE_KEY]||{notes:[],folders:[],tags:[]};const pages=stored[PAGE_KEY]||{pages:[],folders:[]};
    const workspaces=Array.isArray(stored[PROJECT_KEY])?stored[PROJECT_KEY]:[];const books=Array.isArray(stored[BOOK_KEY])?stored[BOOK_KEY]:[];const tasks=readTasks();
    Object.assign(folder,{relatedNoteIds:ids.notes,relatedNoteFolderIds:ids.noteFolders,relatedPageIds:ids.pages,relatedPageFolderIds:[],relatedWorkspaceIds:ids.workspaces,relatedBookIds:ids.books,relatedTaskIds:ids.tasks});
    const sync=(items,key)=>{(items||[]).forEach(item=>{const current=(item.relatedPageFolderIds||[]).map(String).filter(id=>id!==String(folder.id));if(ids[key].includes(String(item.id)))current.push(String(folder.id));item.relatedPageFolderIds=[...new Set(current)];});};
    sync(notebook.notes,'notes');sync(notebook.folders,'noteFolders');sync(workspaces,'workspaces');sync(books,'books');sync(tasks,'tasks');
    (pages.pages||[]).forEach(page=>{page.links=Array.isArray(page.links)?page.links:[];page.links=page.links.filter(link=>!(link.type==='pageFolder'&&String(link.id)===String(folder.id)));if(ids.pages.includes(String(page.id)))page.links.push({type:'pageFolder',id:String(folder.id)});});
    (pages.folders||[]).forEach(item=>{item.relatedPageFolderIds=(item.relatedPageFolderIds||[]).map(String).filter(id=>id!==String(folder.id));});
    localStorage.setItem(TASK_KEY,JSON.stringify(tasks));await Promise.all([savePageStore(),chrome.storage.local.set({[NOTE_KEY]:notebook,[PAGE_KEY]:pages,[PROJECT_KEY]:workspaces,[BOOK_KEY]:books})]);
    $('#page-folder-connections-dialog').close();renderPagesView();setPageStatus('Conexiones actualizadas.');
  }
  function pageCard(page, options = {}) {
    const row = document.createElement('article'); row.className = 'page-item';
    const copy = document.createElement('div'); copy.className = 'page-copy'; const title = document.createElement('button'); title.type='button'; title.className='page-title-open'; title.textContent = page.title || domainOf(page.url); title.addEventListener('click',()=>chrome.tabs.create({url:page.url})); const domain = document.createElement('small'); domain.textContent = `${domainOf(page.url)} · ${options.history ? timeAgo(page.lastVisitTime) : `Guardada ${safeDate(page.savedAt, 'recientemente')}`}`; copy.append(title, domain);
    const actions = document.createElement('div'); actions.className = 'page-actions';
    if (options.history) {
      const normalizedUrl = normalUrl(page.url);
      const storedPage = pageStore.pages.find((item) => normalUrl(item.url) === normalizedUrl);
      const isSaved = Boolean(storedPage);
      const isLater = Boolean(storedPage && !storedPage.readAt && !storedPage.folderId);
      const save = document.createElement('button'); save.type = 'button'; save.textContent = 'Guardar'; save.classList.toggle('is-page-saved', isSaved); save.setAttribute('aria-pressed', String(isSaved)); save.addEventListener('click', async () => { const folderId = $('#page-folder-select').value || null; const existing = ensurePage(page.url, page.title, folderId, 'history'); if (existing) { await savePageStore(); setPageStatus(''); renderPagesView(); } });
      const later = document.createElement('button'); later.type='button'; later.textContent='Leer después'; later.classList.toggle('is-page-later', isLater); later.setAttribute('aria-pressed', String(isLater)); later.addEventListener('click',async()=>{const existing=ensurePage(page.url,page.title,null,'history');if(existing){await savePageStore();setPageStatus('');renderPagesView();}});actions.append(save,later);
      const favorite=document.createElement('button');favorite.type='button';favorite.className='page-favorite-button';favorite.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9L12 3Z"/></svg>';const favoriteUrl=normalizedUrl;const setFavoriteState=isFavorite=>{favorite.classList.toggle('is-favorite',isFavorite);favorite.title=isFavorite?'Quitar de Favoritos':'Agregar a Favoritos';favorite.setAttribute('aria-label',`${isFavorite?'Quitar':'Agregar'} ${page.title||domainOf(page.url)} ${isFavorite?'de':'a'} Favoritos`);};setFavoriteState(favoritePageUrls.has(favoriteUrl));chrome.bookmarks.search({url:page.url},matches=>{if(chrome.runtime.lastError)return;const found=(matches||[]).some(item=>item.url&&normalUrl(item.url)===favoriteUrl);if(found)favoritePageUrls.add(favoriteUrl);else favoritePageUrls.delete(favoriteUrl);setFavoriteState(found);});favorite.addEventListener('click',async()=>{favorite.disabled=true;try{const matches=await chrome.bookmarks.search({url:page.url});const exact=(matches||[]).filter(item=>item.url&&normalUrl(item.url)===favoriteUrl);if(exact.length){await Promise.all(exact.map(item=>chrome.bookmarks.remove(item.id)));favoritePageUrls.delete(favoriteUrl);setFavoriteState(false);}else{await new Promise((resolve,reject)=>chrome.bookmarks.create({title:page.title||domainOf(page.url),url:page.url},bookmark=>{if(chrome.runtime.lastError)reject(new Error(chrome.runtime.lastError.message));else resolve(bookmark);}));favoritePageUrls.add(favoriteUrl);setFavoriteState(true);}setPageStatus('');}catch(error){setPageStatus(error.message||'No se pudo actualizar Favoritos.',true);}finally{favorite.disabled=false;}});actions.append(favorite);
    } else if (options.folder) {
      if (currentPageView === 'later') {
        const read = document.createElement('button'); read.type = 'button'; read.textContent = 'Leída'; read.title = 'Marcar como leída'; read.addEventListener('click', async () => { page.readAt = Date.now(); await savePageStore(); renderPagesView(); }); actions.append(read);
      }
      const remove = document.createElement('button'); remove.type='button'; remove.className='page-delete-button'; remove.title='Eliminar página guardada'; remove.setAttribute('aria-label',`Eliminar ${page.title||domainOf(page.url)}`); remove.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3"/></svg>'; remove.addEventListener('click',async()=>{await removeSavedPage(page);renderPagesView();});actions.append(remove);
    }
    row.append(copy, actions);
    if (page.tags?.length) { const tags = document.createElement('small'); tags.className = 'page-extra'; tags.textContent = `# ${page.tags.join(' · # ')}`; row.append(tags); }
    return row;
  }
  async function removeSavedPage(page) {
    pageStore.pages = pageStore.pages.filter((item) => item.id !== page.id);
    pageStore.folders.forEach((folder) => { folder.relatedPageIds = (folder.relatedPageIds || []).filter((id) => id !== page.id); });
    const tasks = readTasks(); tasks.forEach((task) => { task.relatedPageIds = (task.relatedPageIds || []).filter((id) => id !== page.id); });
    const saved = await chrome.storage.local.get([NOTE_KEY, PROJECT_KEY, BOOK_KEY]);
    const notebook = saved[NOTE_KEY] || { notes: [], folders: [], tags: [] };
    [...(notebook.notes || []), ...(notebook.folders || [])].forEach((item) => { item.relatedPageIds = (item.relatedPageIds || []).filter((id) => id !== page.id); });
    const workspaces = Array.isArray(saved[PROJECT_KEY]) ? saved[PROJECT_KEY] : [];
    workspaces.forEach((item) => { item.relatedPageIds = (item.relatedPageIds || []).filter((id) => id !== page.id); });
    const books = Array.isArray(saved[BOOK_KEY]) ? saved[BOOK_KEY] : [];
    books.forEach((item) => { item.relatedPageIds = (item.relatedPageIds || []).filter((id) => id !== page.id); });
    localStorage.setItem(TASK_KEY, JSON.stringify(tasks));
    await Promise.all([savePageStore(), chrome.storage.local.set({ [NOTE_KEY]: notebook, [PROJECT_KEY]: workspaces, [BOOK_KEY]: books })]);
  }
  async function deletePageFolder(folder) {
    if (!folder || !confirm(`¿Eliminar la carpeta “${folder.name}”? Las páginas se conservarán sin carpeta.`)) return;
    const saved = await chrome.storage.local.get([NOTE_KEY, PROJECT_KEY, BOOK_KEY]);
    pageStore.pages.forEach((page) => { page.links = (page.links || []).filter((link) => !(link.type === 'pageFolder' && String(link.id) === String(folder.id))); if (page.folderId === folder.id) page.folderId = null; });
    pageStore.folders = pageStore.folders.filter((item) => item.id !== folder.id);
    const tasks = readTasks(); tasks.forEach((task) => { task.relatedPageFolderIds = (task.relatedPageFolderIds || []).filter((id) => String(id) !== String(folder.id)); });
    const notebook = saved[NOTE_KEY] || { notes: [], folders: [], tags: [] };
    [...(notebook.notes || []), ...(notebook.folders || [])].forEach((item) => { item.relatedPageFolderIds = (item.relatedPageFolderIds || []).filter((id) => String(id) !== String(folder.id)); });
    const workspaces = Array.isArray(saved[PROJECT_KEY]) ? saved[PROJECT_KEY] : [];
    workspaces.forEach((item) => { item.relatedPageFolderIds = (item.relatedPageFolderIds || []).filter((id) => String(id) !== String(folder.id)); });
    const books = Array.isArray(saved[BOOK_KEY]) ? saved[BOOK_KEY] : [];
    books.forEach((item) => { item.relatedPageFolderIds = (item.relatedPageFolderIds || []).filter((id) => String(id) !== String(folder.id)); });
    localStorage.setItem(TASK_KEY, JSON.stringify(tasks));
    await Promise.all([savePageStore(), chrome.storage.local.set({ [NOTE_KEY]: notebook, [PROJECT_KEY]: workspaces, [BOOK_KEY]: books })]);
    if (activeFolderId === folder.id) activeFolderId = null;
    renderFolderSelects(); renderPagesView();
  }
  function renderPagesView() {
    const root = $('#pages-content'); root.replaceChildren();
    if (currentPageView === 'recent') {
      if (!historyPermission) {
        const empty = document.createElement('div'); empty.className = 'dashboard-empty'; const text = document.createElement('p'); text.textContent = 'El historial solo se consulta cuando autorizas el acceso.'; const button = document.createElement('button'); button.type='button'; button.className='dash-button'; button.textContent='Permitir historial reciente'; button.addEventListener('click', requestHistory); empty.append(text,button); root.append(empty); return;
      }
      if (!recentPages.length) { root.innerHTML = '<div class="dashboard-empty">No hay páginas recientes para mostrar.</div>'; if (recentHistoryRawCount >= historyResultLimit && historyResultLimit < 120) { const more = document.createElement('button'); more.type = 'button'; more.className = 'dash-button dash-button-secondary'; more.textContent = 'Ver más recientes'; more.addEventListener('click', async () => { historyResultLimit = Math.min(120, historyResultLimit + 30); await loadRecentHistory(); }); root.append(more); } return; }
      recentPages.forEach((page) => root.append(pageCard(page, {history:true})));
      if (recentHistoryRawCount >= historyResultLimit && historyResultLimit < 120) { const more = document.createElement('button'); more.type = 'button'; more.className = 'dash-button dash-button-secondary'; more.textContent = 'Ver más recientes'; more.addEventListener('click', async () => { historyResultLimit = Math.min(120, historyResultLimit + 30); await loadRecentHistory(); }); root.append(more); }
      return;
    }
    if (currentPageView === 'later') {
      const pages = pageStore.pages.filter((page) => !page.readAt && !page.folderId).sort((a,b) => b.savedAt-a.savedAt);
      if (!pages.length) { root.innerHTML = '<div class="dashboard-empty">No hay páginas en Leer después.</div>'; return; }
      pages.forEach((page) => root.append(pageCard(page,{folder:true}))); return;
    }
    const folders = pageStore.folders.slice().sort((a,b) => a.name.localeCompare(b.name,'es'));
    if (!folders.length) { root.innerHTML = '<div class="dashboard-empty">Crea una carpeta para organizar tus páginas.</div>'; return; }
    const pagesByFolder = new Map();
    const pageById = new Map();
    for (const page of pageStore.pages) {
      pageById.set(page.id, page);
      if (page.folderId) {
        if (!pagesByFolder.has(page.folderId)) pagesByFolder.set(page.folderId, []);
        pagesByFolder.get(page.folderId).push(page);
      }
    }
    const foldersFragment = document.createDocumentFragment();
    folders.forEach((folder) => {
      const card = document.createElement('article'); card.className='page-folder'; card.dataset.folderId=folder.id; card.tabIndex=0; card.setAttribute('role','group'); card.setAttribute('aria-expanded',String(activeFolderId===folder.id)); const toggleFolder=()=>{activeFolderId=activeFolderId===folder.id?null:folder.id;renderPagesView();}; card.addEventListener('click',(event)=>{if(event.target.closest('button,select,input,a,summary'))return;toggleFolder();});card.addEventListener('keydown',(event)=>{if((event.key==='Enter'||event.key===' ')&&event.target===card){event.preventDefault();toggleFolder();}});
      const summary = document.createElement('div'); summary.className='page-folder-summary';
      const copy = document.createElement('div'); copy.className='page-folder-toggle';
      const name=document.createElement('strong'); name.textContent=`${folder.icon||'▱'} ${folder.name}`;
      const folderPages = pagesByFolder.get(folder.id) || [];
      const count = folderPages.length;
      const meta=document.createElement('div'); meta.className='page-folder-meta'; meta.textContent=`${count} ${count===1?'página':'páginas'}${folder.tags?.length?` · #${folder.tags.join(' #')}`:''}`;
      copy.append(name,meta);
      const actions=document.createElement('div'); actions.className='page-folder-actions';
      const connections=document.createElement('button'); connections.type='button'; connections.textContent='Conexiones'; connections.addEventListener('click',()=>openFolderConnections(folder));
      const edit=document.createElement('button'); edit.type='button'; edit.className='page-folder-edit'; edit.title='Editar carpeta'; edit.setAttribute('aria-label',`Editar carpeta ${folder.name}`); edit.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg>'; edit.addEventListener('click',()=>openPageFolderDialog(folder).catch((error)=>setPageStatus(error.message||'No se pudo abrir la carpeta.',true)));
      const remove=document.createElement('button'); remove.type='button'; remove.textContent='Eliminar'; remove.title='Eliminar carpeta'; remove.addEventListener('click',async()=>{if(!confirm(`¿Eliminar la carpeta “${folder.name}”? Las páginas se conservarán sin carpeta.`))return;pageStore.folders=pageStore.folders.filter((item)=>item.id!==folder.id);pageStore.pages.forEach((page)=>{if(page.folderId===folder.id)page.folderId=null;});await savePageStore();renderFolderSelects();renderPagesView();});
      actions.append(connections,edit,remove); summary.append(copy,actions); card.append(summary);
      if(activeFolderId===folder.id){const contents=document.createElement('div');contents.className='page-folder-open';folderPages.forEach((page)=>contents.append(pageCard(page,{folder:true})));(folder.relatedPageIds||[]).map((id)=>pageById.get(id)).filter(Boolean).forEach((page)=>{const linked=document.createElement('div');linked.className='page-group';const label=document.createElement('span');label.textContent=`Página relacionada · ${page.title||page.url}`;const open=document.createElement('button');open.type='button';open.textContent='Abrir';open.addEventListener('click',()=>chrome.tabs.create({url:page.url}));linked.append(label,open);contents.append(linked);});card.append(contents);}
      foldersFragment.append(card);
    });
    root.append(foldersFragment);
    if (activeFolderId) {
      const folder = pageStore.folders.find((item) => item.id === activeFolderId); const contents = root.querySelector('.page-folder-open');
      if (folder && contents) {
        chrome.storage.local.get([NOTE_KEY,BOOK_KEY,PROJECT_KEY]).then(relatedData=>{
        const liveContents=root.querySelector(`.page-folder[data-folder-id="${CSS.escape(String(folder.id))}"] .page-folder-open`);if(!liveContents||activeFolderId!==folder.id)return;
        const linkedRecords=[
          ...(folder.relatedNoteIds||[]).map(id=>({type:'Nota',record:(relatedData[NOTE_KEY]?.notes||[]).find(item=>String(item.id)===String(id)),url:id=>`notes.html?noteId=${encodeURIComponent(id)}`})),
          ...(folder.relatedNoteFolderIds||[]).map(id=>({type:'Carpeta de notas',record:(relatedData[NOTE_KEY]?.folders||[]).find(item=>String(item.id)===String(id)),url:id=>`notes.html?folderId=${encodeURIComponent(id)}`})),
          ...(folder.relatedWorkspaceIds||[]).map(id=>({type:'Workspace',record:projects.find(item=>String(item.id)===String(id)),url:id=>`workspace.html?id=${encodeURIComponent(id)}`})),
          ...(folder.relatedBookIds||[]).map(id=>({type:'Cuaderno',record:(relatedData[BOOK_KEY]||[]).find(item=>String(item.id)===String(id)),url:id=>`study.html?book=${encodeURIComponent(id)}`})),
          ...(folder.relatedTaskIds||[]).map(id=>({type:'Tarea',record:readTasks().find(item=>String(item.id)===String(id)),url:id=>`hello.html?openTodo=${encodeURIComponent(id)}`}))
        ];
        linkedRecords.filter(item=>item.record).forEach(({type,record,url})=>{const linked=document.createElement('div');linked.className='page-group';const label=document.createElement('span');label.textContent=`${type} relacionado · ${record.title||record.name||record.titulo||record.url||'Sin título'}`;const open=document.createElement('button');open.type='button';open.textContent='Abrir';open.addEventListener('click',()=>openExtensionPage(url(record.id)));linked.append(label,open);liveContents.append(linked);});
        }).catch(()=>{});
      }
    }
  }
  async function requestHistory() {
    try { historyPermission = await chrome.permissions.request({permissions:['history']}); if (!historyPermission) { setPageStatus('No se concedió el permiso del historial.',true); return; } await loadRecentHistory(); }
    catch (error) { setPageStatus(error.message || 'No se pudo consultar el historial.',true); }
  }
  async function loadRecentHistory() {
    const items = await chrome.history.search({text:'',startTime:Date.now()-14*86400000,maxResults:historyResultLimit}); recentHistoryRawCount=items.length;
    recentPages = items.filter((item)=>/^https?:/i.test(item.url||'')).map((item)=>({id:item.id,url:item.url,title:item.title||domainOf(item.url),lastVisitTime:item.lastVisitTime||Date.now(),savedAt:item.lastVisitTime||Date.now()})); renderPagesView();
  }
  async function createFolder(name, tags = []) { const clean=name.trim();if(!clean)return null;const folder={id:`page-folder-${crypto.randomUUID()}`,name:clean,icon:'▱',tags:[...new Set(tags)],createdAt:Date.now(),updatedAt:Date.now()};pageStore.folders.push(folder);await savePageStore();renderFolderSelects();renderPagesView();return folder; }
  async function openPageFolderDialog(folder = null) {
    editingPageFolderId = folder?.id || null;
    $('#page-folder-form').reset();
    resetPageFolderTagCreator();
    $('#page-folder-error').textContent = '';
    $('#page-folder-title').textContent = folder ? 'Editar carpeta de páginas' : 'Nueva carpeta de páginas';
    $('#page-folder-save').textContent = folder ? 'Guardar cambios' : 'Crear carpeta';
    $('#page-folder-name').value = folder?.name || '';
    const tags = Array.isArray(folder?.tags) ? folder.tags : [];
    if (tags.length) await ensureSharedTags(tags);
    await renderNoteTagOptions($('#page-folder-note-tag-options'), tags);
    $('#page-folder-dialog').showModal();
    $('#page-folder-name').focus();
  }
  function resetPageFolderTagCreator() { $('#page-folder-create-tag-form').hidden = true; $('#page-folder-new-tag').value = ''; }
  async function createPageFolderTag() {
    const input = $('#page-folder-new-tag');
    const name = input.value.trim();
    if (!name) { $('#page-folder-error').textContent = 'Escribe un nombre para la etiqueta.'; input.focus(); return; }
    const selected = selectedNoteTagNames($('#page-folder-note-tag-options'));
    const [createdName] = await ensureSharedTags([name]);
    await renderNoteTagOptions($('#page-folder-note-tag-options'), [...selected, createdName]);
    resetPageFolderTagCreator();
    $('#page-folder-error').textContent = '';
  }
  async function submitPageFolder(event) {
    event.preventDefault();
    const name = $('#page-folder-name').value.trim();
    const error = $('#page-folder-error');
    error.textContent = '';
    if (!name) { error.textContent = 'Escribe un nombre para la carpeta.'; $('#page-folder-name').focus(); return; }
    const selectedTags = selectedNoteTagNames($('#page-folder-note-tag-options'));
    if (editingPageFolderId) {
      const folder = pageStore.folders.find((item) => String(item.id) === String(editingPageFolderId));
      if (!folder) { error.textContent = 'No se encontró la carpeta para editar.'; return; }
      folder.name = name;
      folder.tags = [...new Map(selectedTags.map((tag) => [tag.toLocaleLowerCase('es'), tag])).values()];
      folder.updatedAt = Date.now();
      await savePageStore();
      renderFolderSelects();
      renderPagesView();
      $('#page-folder-dialog').close();
      $('#page-folder-form').reset();
      setPageStatus(`Carpeta “${folder.name}” actualizada.`);
      return;
    }
    const folder = await createFolder(name, [...new Set(selectedTags)]);
    if (!folder) return;
    const returnToTabs = reopenTabsAfterFolderCreate;
    reopenTabsAfterFolderCreate = false;
    $('#page-folder-dialog').close();
    $('#page-folder-form').reset();
    if (returnToTabs) {
      $('#page-tabs-folder').value = folder.id;
      window.refreshExtensionSelects?.();
      $('#page-tabs-dialog').showModal();
    } else {
      $('#page-folder-select').value = folder.id;
      window.refreshExtensionSelects?.();
      setPageStatus(`Carpeta “${folder.name}” creada.`);
    }
  }
  function renderUpcoming() {
    const root=$('#upcoming-list');root.replaceChildren();const now=new Date();now.setHours(0,0,0,0);const end=new Date(now);end.setDate(end.getDate()+7);
    const entries=[],overdueEntries=[];const localTasks=readTasks();
    localTasks.filter((task)=>!task.completada).forEach((task)=>{const due=task.dueAt?new Date(task.dueAt):new Date(Number(task.anio)||now.getFullYear(),Number(task.mes),Number(task.dia),task.dueTime?Number(task.dueTime.split(':')[0]):23,task.dueTime?Number(task.dueTime.split(':')[1]):59);if(!Number.isFinite(due.getTime()))return;const entry={id:String(task.id),title:task.titulo||'Tarea',description:task.description||'',due,kind:'task',task};const day=new Date(due);day.setHours(0,0,0,0);if(due.getTime()<Date.now()){overdueEntries.push(entry);return;}if(day>end)return;entries.push(entry);});
    projects.filter((project)=>!project.completed&&project.deadline&&!localTasks.some(task=>!task.completada&&(String(task.workspaceProjectId)===String(project.id)||String(task.id)===`project-task-${project.id}`))).forEach((project)=>{const raw=String(project.deadline);const due=/^\d{4}-\d{2}-\d{2}$/.test(raw)?new Date(`${raw}T23:59:59`):new Date(project.deadline);if(!Number.isFinite(due.getTime()))return;const entry={id:project.id,title:project.name,description:'Entrega de workspace',due,kind:'workspace',project};const day=new Date(due);day.setHours(0,0,0,0);if(due.getTime()<Date.now()){overdueEntries.push(entry);return;}if(day>end)return;entries.push(entry);});
    entries.sort((a,b)=>a.due-b.due);overdueEntries.sort((a,b)=>a.due-b.due);$('#upcoming-count').textContent=String(entries.length+overdueEntries.length);
    if(!entries.length&&!overdueEntries.length){const empty=document.createElement('div');empty.className='dashboard-empty';const title=document.createElement('strong');title.textContent='Todo despejado';const p=document.createElement('span');p.textContent='No hay entregas vencidas ni pendientes para los próximos siete días.';empty.append(title,p);root.append(empty);return;}
    const grouped=new Map();entries.forEach((entry)=>{const key=new Date(entry.due);key.setHours(0,0,0,0);const dayKey=key.toISOString().slice(0,10);if(!grouped.has(dayKey))grouped.set(dayKey,{date:key,items:[]});grouped.get(dayKey).items.push(entry);});
    if(overdueEntries.length){const section=makeUpcomingGroup('Vencidas',null,true);overdueEntries.slice(0,30).forEach((entry)=>section.append(makeUpcomingItem(entry,now)));root.append(section);}
    [...grouped.values()].forEach(({date,items})=>{const label=date.getTime()===now.getTime()?'Hoy':new Intl.DateTimeFormat('es-MX',{weekday:'long',day:'numeric',month:'long'}).format(date);const section=makeUpcomingGroup(label,date,false);items.forEach((entry)=>section.append(makeUpcomingItem(entry,now)));root.append(section);});
  }
  function makeUpcomingGroup(label,date,overdue){const section=document.createElement('section');section.className='upcoming-day';const heading=document.createElement('div');heading.className=`upcoming-day-heading${overdue?' is-overdue':''}`;const strong=document.createElement('span');strong.textContent=label;heading.append(strong);if(overdue){const small=document.createElement('small');small.textContent='Requieren atención';heading.append(small);}section.append(heading);return section;}
  async function syncDashboardTaskRelations(task){const stored=await chrome.storage.local.get([NOTE_KEY,PAGE_KEY,PROJECT_KEY,BOOK_KEY]);const related={notes:task.relatedNoteIds||[],noteFolders:task.relatedNoteFolderIds||[],pages:task.relatedPageIds||[],pageFolders:task.relatedPageFolderIds||[],workspaces:[...(task.relatedWorkspaceIds||[]),...(task.workspaceProjectId?[task.workspaceProjectId]:[])],books:task.relatedBookIds||[]};const add=(items,ids)=>{(Array.isArray(items)?items:[]).forEach(item=>{if(ids.some(id=>String(id)===String(item.id))){item.relatedTaskIds=Array.isArray(item.relatedTaskIds)?item.relatedTaskIds:[];if(!item.relatedTaskIds.some(id=>String(id)===String(task.id)))item.relatedTaskIds.push(String(task.id));}});};const notebook=stored[NOTE_KEY]||{notes:[],folders:[],tags:[]};const pages=stored[PAGE_KEY]||{pages:[],folders:[]};const projects=Array.isArray(stored[PROJECT_KEY])?stored[PROJECT_KEY]:[];const books=Array.isArray(stored[BOOK_KEY])?stored[BOOK_KEY]:[];add(notebook.notes,related.notes);add(notebook.folders,related.noteFolders);add(pages.pages,related.pages);add(pages.folders,related.pageFolders);add(projects,related.workspaces);add(books,related.books);pages.pages.forEach(page=>{if(!related.pages.some(id=>String(id)===String(page.id)))return;page.links=Array.isArray(page.links)?page.links:[];if(!page.links.some(link=>link.type==='task'&&String(link.id)===String(task.id)))page.links.push({type:'task',id:String(task.id)});});await chrome.storage.local.set({[NOTE_KEY]:notebook,[PAGE_KEY]:pages,[PROJECT_KEY]:projects,[BOOK_KEY]:books});}
  function completeDashboardTask(task,tasks){if(!task||task.completada)return;const completedAt=Date.now();task.completada=true;task.completedAt=completedAt;task.updatedAt=completedAt;task.completionHistory=Array.isArray(task.completionHistory)?task.completionHistory:[];task.completionHistory.push({id:`${task.id}:${completedAt}`,completedAt,dueAt:task.dueAt||0});const repeat=task.repeat;if(repeat&&repeat!=='none'){const nextDue=new Date(Number(task.repeatOccurrenceAt)||Number(task.dueAt)||new Date(Number(task.anio),Number(task.mes),Number(task.dia),23,59,59,999).getTime());if(repeat==='daily')nextDue.setDate(nextDue.getDate()+1);else if(repeat==='weekly')nextDue.setDate(nextDue.getDate()+7);else if(repeat==='monthly'){const day=nextDue.getDate();nextDue.setDate(1);nextDue.setMonth(nextDue.getMonth()+1);nextDue.setDate(Math.min(day,new Date(nextDue.getFullYear(),nextDue.getMonth()+1,0).getDate()));}else if(repeat==='yearly'){const month=nextDue.getMonth(),day=nextDue.getDate();nextDue.setDate(1);nextDue.setFullYear(nextDue.getFullYear()+1);nextDue.setMonth(month);nextDue.setDate(Math.min(day,new Date(nextDue.getFullYear(),month+1,0).getDate()));}else if(repeat.type==='custom')nextDue.setDate(nextDue.getDate()+Math.max(1,Number(repeat.days)||1));else return;task.repeatOccurrenceAt=nextDue.getTime();const next={...task,id:`${Date.now()}-${crypto.randomUUID()}`,dia:nextDue.getDate(),mes:nextDue.getMonth(),anio:nextDue.getFullYear(),dueAt:nextDue.getTime(),fechaTexto:`${String(nextDue.getDate()).padStart(2,'0')}/${String(nextDue.getMonth()+1).padStart(2,'0')}`,completada:false,completedAt:null,completionHistory:[],createdAt:Date.now(),updatedAt:Date.now()};tasks.push(next);syncDashboardTaskRelations(next).catch(()=>{});} }
  function dashboardTaskDueDate(task) {
    const due = task?.dueAt ? new Date(task.dueAt) : new Date(Number(task?.anio) || new Date().getFullYear(), Number.isFinite(Number(task?.mes)) ? Number(task.mes) : 0, Number(task?.dia) || 1, task?.dueTime ? Number(task.dueTime.slice(0, 2)) : 23, task?.dueTime ? Number(task.dueTime.slice(3, 5)) : 59);
    return Number.isFinite(due.getTime()) ? due : new Date();
  }
  function addDashboardTaskFact(container, label, value) {
    if (!value) return;
    const fact = document.createElement('div'); fact.className = 'dashboard-task-fact';
    const name = document.createElement('span'); name.textContent = label;
    const detail = document.createElement('strong'); detail.textContent = value;
    fact.append(name, detail); container.append(fact);
  }
  function autoFormatDashboardTaskDate(input) {
    const digits = input.value.replace(/\D/g, '').slice(0, 4);
    input.value = digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits.length === 2 ? `${digits}/` : digits;
  }
  async function openDashboardTaskEditor(task = null) {
    const form = $('#dashboard-task-form');
    activeDashboardEditorTaskId = task ? String(task.id) : null;
    form.reset();
    $('#dashboard-task-editor-error').textContent = '';
    $('#dashboard-task-editor-title').textContent = task ? 'Editar tarea' : 'Nueva tarea';
    $('#dashboard-task-editor-name').value = task?.titulo || '';
    $('#dashboard-task-editor-description').value = task?.description || '';
    $('#dashboard-task-editor-time').value = task?.dueTime || '';
    const repeat = typeof task?.repeat === 'string' ? task.repeat : 'none';
    $('#dashboard-task-editor-repeat').value = ['none', 'daily', 'weekly', 'monthly', 'yearly'].includes(repeat) ? repeat : 'none';
    const tagOptions = $('#dashboard-task-editor-tags');
    const noteTags = await renderNoteTagOptions(tagOptions, Array.isArray(task?.tags) ? task.tags : []);
    const selected = new Set(noteTags.map((name) => name.toLocaleLowerCase('es')));
    $('#dashboard-task-editor-custom-tags').value = (Array.isArray(task?.tags) ? task.tags : []).filter((name) => !selected.has(String(name).toLocaleLowerCase('es'))).join(', ');
    if (task) {
      const due = dashboardTaskDueDate(task);
      $('#dashboard-task-editor-date').value = `${String(due.getDate()).padStart(2, '0')}/${String(due.getMonth() + 1).padStart(2, '0')}`;
    }
    $('#dashboard-task-editor-dialog').showModal();
    window.refreshExtensionSelects?.();
    $('#dashboard-task-editor-name').focus();
  }
  async function saveDashboardTask(event) {
    event.preventDefault();
    const title = $('#dashboard-task-editor-name').value.trim();
    const dateText = $('#dashboard-task-editor-date').value.trim();
    const match = /^(\d{1,2})\/(\d{1,2})$/.exec(dateText);
    const error = $('#dashboard-task-editor-error');
    if (!title) { error.textContent = 'Escribe un título para la tarea.'; $('#dashboard-task-editor-name').focus(); return; }
    if (!match) { error.textContent = 'Escribe la fecha como DD/MM.'; $('#dashboard-task-editor-date').focus(); return; }
    const day = Number(match[1]), month = Number(match[2]);
    const tasks = readTasks();
    const existing = activeDashboardEditorTaskId ? tasks.find((task) => String(task.id) === activeDashboardEditorTaskId) : null;
    const now = new Date();
    let year = existing ? dashboardTaskDueDate(existing).getFullYear() : now.getFullYear();
    if (!existing && (month - 1 < now.getMonth() || (month - 1 === now.getMonth() && day < now.getDate()))) year += 1;
    const time = $('#dashboard-task-editor-time').value;
    const due = new Date(year, month - 1, day, time ? Number(time.slice(0, 2)) : 23, time ? Number(time.slice(3, 5)) : 59, time ? 0 : 59, time ? 0 : 999);
    if (day < 1 || day > 31 || month < 1 || month > 12 || due.getFullYear() !== year || due.getMonth() !== month - 1 || due.getDate() !== day) { error.textContent = 'Esa fecha no existe. Revisa el día y el mes.'; $('#dashboard-task-editor-date').focus(); return; }
    const customTags = $('#dashboard-task-editor-custom-tags').value.split(',').map((tag) => tag.trim()).filter(Boolean);
    await ensureSharedTags(customTags);
    const tags = [...new Map([...selectedNoteTagNames($('#dashboard-task-editor-tags')), ...customTags].map((tag) => [tag.toLocaleLowerCase('es'), tag])).values()];
    const dueAt = due.getTime();
    const saved = {
      ...(existing || {}), id: existing?.id ?? `${Date.now()}-${crypto.randomUUID()}`, titulo: title,
      description: $('#dashboard-task-editor-description').value.trim(), dia: day, mes: month - 1, anio: year,
      dueAt, dueTime: time, fechaTexto: `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`,
      repeat: $('#dashboard-task-editor-repeat').value,
      repeatAnchorAt: existing?.repeatAnchorAt || existing?.repeatOccurrenceAt || dueAt,
      repeatOccurrenceAt: existing?.repeatOccurrenceAt || dueAt, tags,
      relatedNoteIds: existing?.relatedNoteIds || [], relatedNoteFolderIds: existing?.relatedNoteFolderIds || [],
      relatedPageIds: existing?.relatedPageIds || [], relatedPageFolderIds: existing?.relatedPageFolderIds || [],
      relatedWorkspaceIds: existing?.relatedWorkspaceIds || [], relatedBookIds: existing?.relatedBookIds || [],
      workspaceProjectId: existing?.workspaceProjectId || null, completada: existing?.completada || false,
      createdAt: existing?.createdAt || Date.now(), updatedAt: Date.now()
    };
    if (existing) tasks[tasks.indexOf(existing)] = saved; else tasks.push(saved);
    localStorage.setItem(TASK_KEY, JSON.stringify(tasks));
    $('#dashboard-task-editor-dialog').close();
    renderAll();
    if (existing) openDashboardTask(saved);
  }
  function openDashboardTask(task) {
    const current = readTasks().find((candidate) => String(candidate.id) === String(task?.id)) || task;
    if (!current) return;
    activeDashboardTaskId = String(current.id);
    $('#dashboard-task-title').textContent = current.titulo || 'Tarea';
    const content = $('#dashboard-task-content'); content.replaceChildren();
    const due = dashboardTaskDueDate(current);
    const status = current.completada ? 'Completada' : due.getTime() < Date.now() ? 'Vencida' : 'Pendiente';
    const dueLabel = `${new Intl.DateTimeFormat('es-MX', { dateStyle: 'full' }).format(due)}${current.dueTime ? ` · ${current.dueTime}` : ' · Todo el día'}`;
    const statusLine = document.createElement('p'); statusLine.className = 'dashboard-task-status'; statusLine.textContent = `${status} · vence ${dueLabel}`; content.append(statusLine);
    const descriptionText = String(current.description || '').trim();
    if (descriptionText) { const description = document.createElement('p'); description.className = 'dashboard-task-description'; description.textContent = descriptionText; content.append(description); }
    const facts = document.createElement('div'); facts.className = 'dashboard-task-facts';
    if (current.createdAt) addDashboardTaskFact(facts, 'Creada', new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium' }).format(new Date(current.createdAt)));
    const repeatLabel = current.repeat && typeof current.repeat === 'object' ? `Cada ${current.repeat.days || 1} días` : ({ daily: 'Diariamente', weekly: 'Semanalmente', monthly: 'Mensualmente', yearly: 'Anualmente' })[current.repeat || ''];
    addDashboardTaskFact(facts, 'Repetición', repeatLabel);
    const tags = Array.isArray(current.tags) ? current.tags.map((tag) => String(tag || '').trim()).filter(Boolean) : [];
    addDashboardTaskFact(facts, 'Etiquetas', tags.join(', '));
    const projectIds = [...new Set([...(current.relatedWorkspaceIds || []), ...(current.workspaceProjectId ? [current.workspaceProjectId] : [])])];
    const projectNames = projectIds.map((id) => projects.find((project) => String(project.id) === String(id))?.name).filter(Boolean);
    addDashboardTaskFact(facts, 'Workspace', projectNames.join(', '));
    if (facts.childElementCount) content.append(facts);
    renderDashboardTaskRelations(current, content).catch(() => {});
    $('#dashboard-task-complete').textContent = current.completada ? 'Completada' : 'Completar';
    $('#dashboard-task-complete').disabled = Boolean(current.completada);
    $('#dashboard-task-dialog').showModal();
  }
  async function renderDashboardTaskRelations(task, container) {
    const ids = [task.relatedNoteIds, task.relatedNoteFolderIds, task.relatedPageIds, task.relatedPageFolderIds, task.relatedWorkspaceIds, task.relatedBookIds].some((items) => Array.isArray(items) && items.length) || task.workspaceProjectId;
    if (!ids) return;
    const saved = await chrome.storage.local.get([NOTE_KEY, PAGE_KEY, PROJECT_KEY, BOOK_KEY]);
    if (!$('#dashboard-task-dialog').open || activeDashboardTaskId !== String(task.id)) return;
    const notebook = saved[NOTE_KEY] || {}, pages = saved[PAGE_KEY] || {}, savedProjects = Array.isArray(saved[PROJECT_KEY]) ? saved[PROJECT_KEY] : [], books = Array.isArray(saved[BOOK_KEY]) ? saved[BOOK_KEY] : [];
    const links = [];
    const addLinks = (items, selected, label, url) => (Array.isArray(selected) ? selected : []).forEach((id) => { const item = (Array.isArray(items) ? items : []).find((candidate) => String(candidate.id) === String(id)); if (item && url(item)) links.push({ label: `${label} · ${item.title || item.name || 'Sin título'}`, url: url(item) }); });
    const localUrl = (path) => chrome.runtime.getURL(path);
    addLinks(notebook.notes, task.relatedNoteIds, 'Nota', (item) => localUrl(`notes.html?noteId=${encodeURIComponent(item.id)}`));
    addLinks(notebook.folders, task.relatedNoteFolderIds, 'Carpeta de notas', (item) => localUrl(`notes.html?folderId=${encodeURIComponent(item.id)}`));
    addLinks(pages.pages, task.relatedPageIds, 'Página', (item) => item.url);
    addLinks(pages.folders, task.relatedPageFolderIds, 'Carpeta de páginas', (item) => localUrl(`dashboard.html?folder=${encodeURIComponent(item.id)}`));
    addLinks(savedProjects, [...(task.relatedWorkspaceIds || []), ...(task.workspaceProjectId ? [task.workspaceProjectId] : [])], 'Workspace', (item) => localUrl(`workspace.html?id=${encodeURIComponent(item.id)}`));
    addLinks(books, task.relatedBookIds, 'Cuaderno', (item) => localUrl(`study.html?book=${encodeURIComponent(item.id)}`));
    if (!links.length) return;
    const section = document.createElement('section'); section.className = 'dashboard-task-related';
    const heading = document.createElement('h3'); heading.textContent = 'Elementos conectados'; section.append(heading);
    links.forEach((link) => { const button = document.createElement('button'); button.type = 'button'; button.textContent = link.label; button.addEventListener('click', () => chrome.tabs.create({ url: link.url })); section.append(button); });
    container.append(section);
  }
  async function deleteDashboardTask(task){if(!task||!confirm(`¿Eliminar la tarea “${task.titulo||'Tarea'}”?`))return;const tasks=readTasks().filter(item=>String(item.id)!==String(task.id));const stored=await chrome.storage.local.get([NOTE_KEY,PAGE_KEY,PROJECT_KEY,BOOK_KEY,'taskNoteLinksV1']);const notebook=stored[NOTE_KEY]||{notes:[],folders:[],tags:[]};const pages=stored[PAGE_KEY]||{pages:[],folders:[]};const workspaces=Array.isArray(stored[PROJECT_KEY])?stored[PROJECT_KEY]:[];const books=Array.isArray(stored[BOOK_KEY])?stored[BOOK_KEY]:[];const taskId=String(task.id);[...(notebook.notes||[]),...(notebook.folders||[]),...(pages.pages||[]),...(pages.folders||[]),...workspaces,...books].forEach(item=>{item.relatedTaskIds=(item.relatedTaskIds||[]).filter(id=>String(id)!==taskId);});(pages.pages||[]).forEach(page=>{page.links=(page.links||[]).filter(link=>!(link.type==='task'&&String(link.id)===taskId));});const noteLinks=stored.taskNoteLinksV1&&typeof stored.taskNoteLinksV1==='object'?stored.taskNoteLinksV1:{};delete noteLinks[`local:${taskId}`];localStorage.setItem(TASK_KEY,JSON.stringify(tasks));localStorage.setItem('taskNoteLinksV1',JSON.stringify(noteLinks));await chrome.storage.local.set({[NOTE_KEY]:notebook,[PAGE_KEY]:pages,[PROJECT_KEY]:workspaces,[BOOK_KEY]:books,taskNoteLinksV1:noteLinks});if(activeDashboardTaskId===taskId)$('#dashboard-task-dialog').close();renderAll();}
  function makeUpcomingItem(entry,now){const item=document.createElement('article');const today=new Date(now);today.setHours(0,0,0,0);const dueDay=new Date(entry.due);dueDay.setHours(0,0,0,0);const overdue=entry.due.getTime()<Date.now(),urgent=!overdue&&entry.due.getTime()-Date.now()<=86400000;item.className=`upcoming-item${dueDay.getTime()===today.getTime()?' is-today':''}${overdue?' is-overdue':''}${urgent?' is-urgent':''}`;const indicator=document.createElement('span');indicator.className='upcoming-indicator';const copy=document.createElement('div');copy.className='upcoming-item-copy';const title=document.createElement('strong');title.textContent=entry.title;const sub=document.createElement('span');const projectId=entry.kind==='task'?(entry.task.workspaceProjectId||(entry.task.relatedWorkspaceIds||[])[0]):entry.project?.id;const related=projects.find((project)=>String(project.id)===String(projectId));const source=entry.kind==='workspace'||related?'Workspace':'Tarea';const details=[];if(related&&String(related.name||'').trim().toLocaleLowerCase('es')!==String(entry.title||'').trim().toLocaleLowerCase('es'))details.push(related.name);const description=String(entry.description||'').trim();if(description&&![source,entry.title,related?.name].some(value=>String(value||'').trim().toLocaleLowerCase('es')===description.toLocaleLowerCase('es')))details.push(description);sub.textContent=[source,...details].filter(Boolean).join(' · ');copy.append(title,sub);const actions=document.createElement('div');actions.className='upcoming-item-actions';const due=document.createElement('small');due.textContent=entry.due.getHours()===23&&entry.due.getMinutes()===59?'Todo el día':new Intl.DateTimeFormat('es-MX',{hour:'numeric',minute:'2-digit'}).format(entry.due);actions.append(due);if(entry.kind==='task'){const complete=document.createElement('button');complete.type='button';complete.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';complete.title='Completar tarea';complete.setAttribute('aria-label',`Completar ${entry.title}`);complete.addEventListener('click',(event)=>{event.stopPropagation();const tasks=readTasks();const task=tasks.find((candidate)=>String(candidate.id)===String(entry.id));if(task){completeDashboardTask(task,tasks);localStorage.setItem(TASK_KEY,JSON.stringify(tasks));renderAll();}});const remove=document.createElement('button');remove.type='button';remove.className='upcoming-delete';remove.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';remove.title='Eliminar tarea';remove.setAttribute('aria-label',`Eliminar ${entry.title}`);remove.addEventListener('click',event=>{event.stopPropagation();deleteDashboardTask(entry.task);});actions.append(complete,remove);}item.append(indicator,copy,actions);item.setAttribute('role','button');item.tabIndex=0;const openEntry=()=>entry.kind==='workspace'?openExtensionPage(`workspace.html?id=${encodeURIComponent(entry.project.id)}`):openDashboardTask(entry.task);item.addEventListener('click',openEntry);item.addEventListener('keydown',(event)=>{if((event.key==='Enter'||event.key===' ')&&!event.target.closest('button')){event.preventDefault();openEntry();}});return item;}
  function timestamp(value) {
    if (value == null || value === '' || value === 0 || value === '0') return 0;
    if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : 0;
    const numeric = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(numeric) && numeric > 0) return numeric < 1e12 ? numeric * 1000 : numeric;
    const parsed = Date.parse(String(value || ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }
  function periodBounds(period, offset = 0, reference = new Date()) {
    if (period === 'day') {
      const start = new Date(reference.getFullYear(), reference.getMonth(), reference.getDate() + offset);
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      const label = new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short' }).format(start).replace(',', '');
      return { start, end, label };
    }
    const start = new Date(reference.getFullYear(), reference.getMonth() + offset, 1);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    return { start, end, label: new Intl.DateTimeFormat('es-MX', { month: 'short' }).format(start) };
  }
  function taskCompletionTimes(task) {
    const history = Array.isArray(task.completionHistory) ? task.completionHistory.map((entry) => timestamp(entry.completedAt)).filter(Boolean) : [];
    if (history.length) return history;
    const completed = timestamp(task.completedAt || task.completedAtTimestamp || 0);
    return completed ? [completed] : [];
  }
  function renderStats(){
    const tasks=readTasks();
    const now = new Date();
    const ranges=statPeriod==='week'?Array.from({length:7},(_,i)=>periodBounds('day',i-6,now)):Array.from({length:6},(_,i)=>periodBounds('month',i-5,now));
    const current=ranges[ranges.length-1],sessionsRaw=window.__pomodoroSessions||[],trackedRaw=[...(window.__workspaceTimeSessions||[]),...(window.__notebookTimeSessions||[])];
    const inRange=(value,range)=>value>=range.start.getTime()&&value<range.end.getTime();
    const studyIntervals=[...sessionsRaw.map(item=>{const end=timestamp(item.completedAt);const duration=Math.max(0,Number(item.durationSeconds)||0)*1000;return{start:timestamp(item.startedAt)||(end-duration),end};}),...trackedRaw.map(item=>({start:timestamp(item.startedAt),end:timestamp(item.endedAt)}))].filter(item=>item.end>item.start);
    const studySecondsInRange=(range)=>{const start=range.start.getTime(),end=range.end.getTime(),intervals=studyIntervals.map(item=>({start:Math.max(start,item.start),end:Math.min(end,item.end)})).filter(item=>item.end>item.start).sort((a,b)=>a.start-b.start);let seconds=0,segment=null;intervals.forEach(item=>{if(!segment)segment={...item};else if(item.start<=segment.end)segment.end=Math.max(segment.end,item.end);else{seconds+=(segment.end-segment.start)/1000;segment={...item};}});if(segment)seconds+=(segment.end-segment.start)/1000;return Math.floor(seconds);};
    const seconds=studySecondsInRange(current);
    $('#stat-study').textContent=seconds>=3600?`${(seconds/3600).toFixed(1)} h`:`${Math.round(seconds/60)} min`;
    const completionTimes=tasks.flatMap(taskCompletionTimes);
    $('#stat-completed').textContent=String(completionTimes.filter((time)=>inRange(time,current)).length);
    $('#stat-pending').textContent=String(tasks.filter((task)=>!task.completada).length);
    const renderBars=(chartId,labelsId,values,format)=>{const chart=$(chartId),labels=$(labelsId);chart.replaceChildren();labels.replaceChildren();const max=Math.max(1,...values.map((item)=>item.count));values.forEach(({range,count})=>{const bar=document.createElement('span');bar.className='stats-bar';bar.style.setProperty('--bar-height',`${Math.max(4,Math.round(count/max*100))}%`);bar.title=`${range.label}: ${format(count)}`;chart.append(bar);const label=document.createElement('span');label.textContent=range.label;labels.append(label);});};
    renderBars('#stats-chart','#stats-chart-labels',ranges.map((range)=>({range,count:studySecondsInRange(range)})),(value)=>`${Math.round(value/60)} min`);
    renderBars('#stats-tasks-chart','#stats-tasks-chart-labels',ranges.map((range)=>({range,count:completionTimes.filter((time)=>inRange(time,range)).length})),(value)=>`${value} tareas`);
  }
  function renderAll(){renderUpcoming();renderStats();}
  let statsRolloverTimer=0;
  function scheduleStatsRollover(){window.clearTimeout(statsRolloverTimer);const now=new Date();const nextMidnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1,0,0,100);statsRolloverTimer=window.setTimeout(()=>{updateGreeting();renderStats();scheduleStatsRollover();},Math.max(250,nextMidnight.getTime()-Date.now()));}
  async function captureTabs() {
    const tabs=await chrome.tabs.query({currentWindow:true});
    const captured=tabs.filter((tab)=>/^https?:|^file:/i.test(tab.url||'')).map((tab)=>({title:tab.title||domainOf(tab.url),url:normalUrl(tab.url)||tab.url}));
    if(!captured.length){$('#page-tabs-status').textContent='No encontré pestañas que se puedan guardar.';return;}
    const folderId=$('#page-tabs-folder').value||null;
    const capturedPages=captured.map((tab)=>ensurePage(tab.url,tab.title,folderId,'tab-folder')).filter(Boolean);
    if(!capturedPages.length){$('#page-tabs-status').textContent='No se pudieron guardar las páginas.';return;}
    await savePageStore();
    $('#page-tabs-dialog').close();
    $('#page-tabs-status').textContent='';
    currentPageView=folderId?'folders':'later';
    activeFolderId=folderId;
    $$('[data-page-view]').forEach((button)=>button.setAttribute('aria-selected',String(button.dataset.pageView===currentPageView)));
    renderPagesView();
  }
  function bindEvents(){
    $('#pages-content').addEventListener('click',(event)=>{const button=event.target.closest?.('button[title="Eliminar carpeta"]');if(!button)return;const folder=pageStore.folders.find((item)=>item.id===button.closest('.page-folder')?.dataset.folderId);if(!folder)return;event.preventDefault();event.stopImmediatePropagation();deletePageFolder(folder).catch((error)=>setPageStatus(error.message||'No se pudo eliminar la carpeta.',true));},true);
    $$('[data-create]').forEach((button)=>button.addEventListener('click',()=>{if(button.dataset.create==='task'){openDashboardTaskEditor();return;}const target={note:'notes.html?create=1',workspace:'workspaces.html?create=1',book:'study.html?create=1'}[button.dataset.create];openExtensionPage(target);}));
    $$('[data-page-view]').forEach((button)=>button.addEventListener('click',async()=>{currentPageView=button.dataset.pageView;activeFolderId=null;$$('[data-page-view]').forEach((item)=>item.setAttribute('aria-selected',String(item===button)));if(currentPageView==='recent'){const permission=await chrome.permissions.contains({permissions:['history']});if(permission){historyPermission=true;await loadRecentHistory();return;}}renderPagesView();}));
    $('#create-page-folder').addEventListener('click',()=>{reopenTabsAfterFolderCreate=false;openPageFolderDialog().catch(error=>setPageStatus(error.message||'No se pudo abrir el formulario de carpeta.',true));});
    $('#page-folder-cancel').addEventListener('click',()=>$('#page-folder-dialog').close());
    $('#page-folder-form').addEventListener('submit',(event)=>submitPageFolder(event).catch(error=>{$('#page-folder-error').textContent=error.message||'No se pudo crear la carpeta.';}));
    $('#page-folder-dialog').addEventListener('click',(event)=>{if(event.target===$('#page-folder-dialog'))$('#page-folder-cancel').click();});
    $('#page-folder-dialog').addEventListener('close',()=>{editingPageFolderId=null;$('#page-folder-title').textContent='Nueva carpeta de páginas';$('#page-folder-save').textContent='Crear carpeta';if(reopenTabsAfterFolderCreate){reopenTabsAfterFolderCreate=false;$('#page-tabs-dialog').showModal();}});
    $('#page-folder-create-tag-toggle').addEventListener('click',()=>{const creator=$('#page-folder-create-tag-form');creator.hidden=!creator.hidden;if(!creator.hidden)$('#page-folder-new-tag').focus();});
    $('#page-folder-create-tag').addEventListener('click',()=>createPageFolderTag().catch(error=>{$('#page-folder-error').textContent=error.message||'No se pudo crear la etiqueta.';}));
    $('#page-folder-new-tag').addEventListener('keydown',(event)=>{if(event.key==='Enter'){event.preventDefault();$('#page-folder-create-tag').click();}});
    $('#page-folder-connections-form').addEventListener('submit',(event)=>saveFolderConnections(event).catch(error=>{$('#page-folder-connections-status').textContent=error.message||'No se pudieron guardar las conexiones.';}));$('#page-folder-connections-cancel').addEventListener('click',()=>$('#page-folder-connections-dialog').close());$('#page-folder-connections-dialog').addEventListener('click',event=>{if(event.target===$('#page-folder-connections-dialog'))$('#page-folder-connections-dialog').close();});
    $('#save-current-tabs').addEventListener('click',()=>{$('#page-tabs-status').textContent='';$('#page-tabs-dialog').showModal();$('#page-tabs-folder').focus();});$('#page-tabs-cancel').addEventListener('click',()=>$('#page-tabs-dialog').close());$('#page-tags-cancel').addEventListener('click',()=>$('#page-tags-dialog').close());$('#page-tabs-form').addEventListener('submit',(event)=>{event.preventDefault();captureTabs().catch((error)=>$('#page-tabs-status').textContent=error.message||'No se pudieron guardar las páginas.');});
    $('#page-tabs-create-folder').addEventListener('click',()=>{reopenTabsAfterFolderCreate=true;$('#page-tabs-dialog').close();openPageFolderDialog().catch(error=>setPageStatus(error.message||'No se pudo abrir el formulario de carpeta.',true));});
    $$('[data-period]').forEach((button)=>button.addEventListener('click',()=>{statPeriod=button.dataset.period;$$('[data-period]').forEach((item)=>item.classList.toggle('is-active',item===button));renderStats();}));
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){updateGreeting();renderAll();scheduleStatsRollover();}});
    $('#dashboard-task-close').addEventListener('click', () => $('#dashboard-task-dialog').close());
    $('#dashboard-task-dialog').addEventListener('click', (event) => { if (event.target === $('#dashboard-task-dialog')) $('#dashboard-task-dialog').close(); });
    $('#dashboard-task-edit').addEventListener('click', () => { const task = readTasks().find((candidate) => String(candidate.id) === activeDashboardTaskId); $('#dashboard-task-dialog').close(); if (task) openDashboardTaskEditor(task); });
    $('#dashboard-task-delete').addEventListener('click',()=>{const task=readTasks().find(candidate=>String(candidate.id)===activeDashboardTaskId);if(task)deleteDashboardTask(task);});
    $('#dashboard-task-complete').addEventListener('click', () => { const tasks = readTasks(); const task = tasks.find((candidate) => String(candidate.id) === activeDashboardTaskId); if (!task) return; completeDashboardTask(task, tasks); localStorage.setItem(TASK_KEY, JSON.stringify(tasks)); $('#dashboard-task-dialog').close(); renderAll(); });    window.addEventListener('storage',(event)=>{if(event.key===TASK_KEY){renderAll();renderPagesView();}});chrome.storage.onChanged.addListener((changes,area)=>{if(area!=='local')return;if(changes[PROJECT_KEY])projects=Array.isArray(changes[PROJECT_KEY].newValue)?changes[PROJECT_KEY].newValue:[];if(changes.pomodoroSessionsV1)window.__pomodoroSessions=Array.isArray(changes.pomodoroSessionsV1.newValue)?changes.pomodoroSessionsV1.newValue:[];if(changes.workspaceTimeSessionsV1)window.__workspaceTimeSessions=Array.isArray(changes.workspaceTimeSessionsV1.newValue)?changes.workspaceTimeSessionsV1.newValue:[];if(changes.studyNotebookTimeSessionsV1)window.__notebookTimeSessions=Array.isArray(changes.studyNotebookTimeSessionsV1.newValue)?changes.studyNotebookTimeSessionsV1.newValue:[];if(changes[PAGE_KEY]){const current=changes[PAGE_KEY].newValue||{};pageStore={folders:Array.isArray(current.folders)?current.folders:[],pages:Array.isArray(current.pages)?current.pages:[]};renderFolderSelects();renderPagesView();}if(changes[GROUP_KEY]){savedGroups=Array.isArray(changes[GROUP_KEY].newValue)?changes[GROUP_KEY].newValue:[];renderPagesView();}if(changes[PROJECT_KEY]||changes.pomodoroSessionsV1||changes.workspaceTimeSessionsV1||changes.studyNotebookTimeSessionsV1)renderAll();});
    $('#dashboard-task-editor-close').addEventListener('click', () => $('#dashboard-task-editor-dialog').close());
    $('#dashboard-task-editor-cancel').addEventListener('click', () => $('#dashboard-task-editor-dialog').close());
    $('#dashboard-task-editor-dialog').addEventListener('click', (event) => { if (event.target === $('#dashboard-task-editor-dialog')) $('#dashboard-task-editor-dialog').close(); });
    $('#dashboard-task-form').addEventListener('submit', saveDashboardTask);
    $('#dashboard-task-form').addEventListener('input', () => { $('#dashboard-task-editor-error').textContent = ''; });
    $('#dashboard-task-editor-date').addEventListener('input', (event) => autoFormatDashboardTaskDate(event.currentTarget));
    window.addEventListener('storage',(event)=>{if(event.key===TASK_KEY){renderAll();renderPagesView();}});chrome.storage.onChanged.addListener((changes,area)=>{if(area!=='local')return;if(changes[PROJECT_KEY])projects=Array.isArray(changes[PROJECT_KEY].newValue)?changes[PROJECT_KEY].newValue:[];if(changes.pomodoroSessionsV1)window.__pomodoroSessions=Array.isArray(changes.pomodoroSessionsV1.newValue)?changes.pomodoroSessionsV1.newValue:[];if(changes.workspaceTimeSessionsV1)window.__workspaceTimeSessions=Array.isArray(changes.workspaceTimeSessionsV1.newValue)?changes.workspaceTimeSessionsV1.newValue:[];if(changes.studyNotebookTimeSessionsV1)window.__notebookTimeSessions=Array.isArray(changes.studyNotebookTimeSessionsV1.newValue)?changes.studyNotebookTimeSessionsV1.newValue:[];if(changes[PAGE_KEY]){const current=changes[PAGE_KEY].newValue||{};pageStore={folders:Array.isArray(current.folders)?current.folders:[],pages:Array.isArray(current.pages)?current.pages:[]};renderFolderSelects();renderPagesView();}if(changes[GROUP_KEY]){savedGroups=Array.isArray(changes[GROUP_KEY].newValue)?changes[GROUP_KEY].newValue:[];renderPagesView();}if(changes[PROJECT_KEY]||changes.pomodoroSessionsV1||changes.workspaceTimeSessionsV1||changes.studyNotebookTimeSessionsV1)renderAll();});
  }
  function updateGreeting(){const hour=new Date().getHours();$('#dashboard-greeting').textContent=hour<12?'Buenos días':hour<19?'Buenas tardes':'Buenas noches';$('#dashboard-date').textContent=new Intl.DateTimeFormat('es-MX',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date());}
  async function initialize(){updateGreeting();const saved=await chrome.storage.local.get(['pomodoroSessionsV1','workspaceTimeSessionsV1','studyNotebookTimeSessionsV1']);window.__pomodoroSessions=Array.isArray(saved.pomodoroSessionsV1)?saved.pomodoroSessions:[];window.__workspaceTimeSessions=Array.isArray(saved.workspaceTimeSessionsV1)?saved.workspaceTimeSessionsV1:[];window.__notebookTimeSessions=Array.isArray(saved.studyNotebookTimeSessionsV1)?saved.studyNotebookTimeSessionsV1:[];await loadPageStore();const requestedFolder=new URLSearchParams(location.search).get('folder');if(requestedFolder&&pageStore.folders.some((folder)=>folder.id===requestedFolder)){activeFolderId=requestedFolder;currentPageView='folders';$('[data-page-view="folders"]').setAttribute('aria-selected','true');$('[data-page-view="recent"]').setAttribute('aria-selected','false');}renderPagesView();renderUpcoming();renderStats();scheduleStatsRollover();bindEvents();if(await chrome.permissions.contains({permissions:['history']})){historyPermission=true;if(currentPageView==='recent')await loadRecentHistory();}}
  initialize().catch((error)=>setPageStatus(error.message||'No se pudo cargar el Dashboard.',true));
})();
