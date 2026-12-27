(() => {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  const relaySearchShortcut = () => document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        window.parent.postMessage({ type: 'OPEN_SEARCH_EVERYTHING' }, location.origin);
      }
    });
  // Embedded notes and the Workspace widget strip forward the shortcut to
  // their host page instead of drawing a clipped popup inside the iframe.
  if (new URLSearchParams(location.search).get('workspaceWidgets') === '1') { relaySearchShortcut(); return; }
  if (window.parent !== window) {
    relaySearchShortcut();
    return;
  }
  let root = document.getElementById('search-everything');
  if (!root) {
    root = document.createElement('section');
    root.id = 'search-everything'; root.className = 'search-everything';
    root.setAttribute('aria-label', 'Search Everything'); root.setAttribute('aria-hidden', 'true');
    root.innerHTML = '<div class="search-everything-panel"><div class="search-everything-input-row"><span aria-hidden="true">⌕</span><input id="search-everything-input" type="search" placeholder="Buscar notas, tareas, páginas…" autocomplete="off"><kbd>ESC</kbd></div><div id="search-everything-filters" class="search-everything-filters" role="tablist" aria-label="Filtrar resultados"></div><div id="search-everything-results" class="search-everything-results" role="listbox" aria-label="Resultados" hidden></div></div>';
    document.body.append(root);
  }
  const input = document.getElementById('search-everything-input');
  const resultsNode = document.getElementById('search-everything-results');
  const filtersNode = document.getElementById('search-everything-filters');
  const filters = [['all','Todos'],['note','Notas'],['task','Tareas'],['page','Páginas'],['workspace','Workspaces'],['book','Cuadernos'],['folder','Carpetas']];
  let selectedFilter = 'all'; let selectedTag = ''; let tagSelect = null; let records = []; let closeTimer = 0; let selectedIndex = 0; let renderedOptions = [];
  const TYPE_ICON = { note: '▤', task: '✓', page: '↗', workspace: '▱', book: '▣', folder: '▰' };
  const TYPE_DESC = { note: 'Nota', task: 'Tarea', page: 'Página guardada', workspace: 'Workspace', book: 'Cuaderno', folder: 'Carpeta' };
  const TYPE_LABEL = { note: 'Nota', task: 'Tarea', page: 'Página', workspace: 'Workspace', book: 'Cuaderno', folder: 'Carpeta' };
  const taskList = () => { try { return JSON.parse(localStorage.getItem('mistareas') || '[]'); } catch (_error) { return []; } };
  const domainOf = (raw) => { try { return new URL(raw).hostname.replace(/^www\./, ''); } catch (_error) { return String(raw || ''); } };
  function addFilterButtons() {
    const fragment = document.createDocumentFragment();
    filters.forEach(([value, label], index) => {
      const button = document.createElement('button');
      button.type = 'button'; button.role = 'tab'; button.textContent = label;
      button.setAttribute('aria-selected', String(index === 0));
      button.addEventListener('click', () => {
        selectedFilter = value;
        for (const item of filtersNode.children) item.setAttribute('aria-selected', String(item === button));
        renderResults();
      });
      fragment.append(button);
    });
    filtersNode.append(fragment);
    tagSelect = document.createElement('select');
    tagSelect.id = 'search-everything-tag-filter';
    tagSelect.className = 'search-everything-tag-select';
    tagSelect.dataset.hideEmptyOption = 'true';
    tagSelect.setAttribute('aria-label', 'Filtrar por etiqueta');
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = 'Etiquetas';
    tagSelect.append(defaultOpt);
    tagSelect.addEventListener('change', () => {
      selectedTag = tagSelect.value;
      selectedIndex = 0;
      renderResults();
    });
    filtersNode.append(tagSelect);
  }
  function updateTagFilterOptions(tagNames) {
    if (!tagSelect) return;
    const prev = selectedTag;
    tagSelect.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'Etiquetas';
    tagSelect.append(allOpt);
    [...tagNames].sort((a, b) => a.localeCompare(b, 'es')).forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name.toLocaleLowerCase('es');
      opt.textContent = `# ${name}`;
      tagSelect.append(opt);
    });
    tagSelect.value = [...tagSelect.options].some((o) => o.value === prev) ? prev : '';
    selectedTag = tagSelect.value;
  }
  function openItem(item) { const url=item.url||item.openUrl;if(url){chrome.tabs.create({url});return;}if(item.type==='note')chrome.tabs.create({url:chrome.runtime.getURL(`notes.html?noteId=${encodeURIComponent(item.id)}`)});else if(item.type==='task')chrome.tabs.create({url:chrome.runtime.getURL(`hello.html?openTodo=${encodeURIComponent(item.id)}`)});else if(item.type==='workspace')chrome.tabs.create({url:chrome.runtime.getURL(`workspace.html?id=${encodeURIComponent(item.id)}`)});else if(item.type==='book')chrome.tabs.create({url:chrome.runtime.getURL(`study.html?book=${encodeURIComponent(item.id)}`)});else if(item.type==='folder')chrome.tabs.create({url:chrome.runtime.getURL('notes.html?folderId='+encodeURIComponent(item.id))}); }
  async function loadRecords() {
    const stored = await chrome.storage.local.get(['notebookWorkspace', 'workspaceProjectsV1', 'studyNotebooksV1', 'savedPagesV1']);
    const notes = stored.notebookWorkspace?.notes || [];
    const noteFolders = stored.notebookWorkspace?.folders || [];
    const noteTagMap = new Map((stored.notebookWorkspace?.tags || []).map((tag) => [tag.id, tag.name || '']));
    const tasks = taskList();
    const pages = stored.savedPagesV1?.pages || [];
    const pageFolders = stored.savedPagesV1?.folders || [];
    const workspaces = stored.workspaceProjectsV1 || [];
    const books = stored.studyNotebooksV1 || [];
    const nextRecords = [];
    const availableTags = new Set();
    const collectTags = (rawTags) => {
      const list = [];
      (Array.isArray(rawTags) ? rawTags : []).forEach((value) => {
        const clean = String(value || '').trim();
        if (!clean) return;
        availableTags.add(clean);
        list.push(clean);
      });
      return list;
    };
    const resolveTagIds = (ids) => (Array.isArray(ids) ? ids : []).map((id) => noteTagMap.get(id) || '').filter(Boolean);
    const pushRecord = (record) => {
      const tagList = collectTags(record.tagList);
      record.tagList = tagList.map((tag) => tag.toLocaleLowerCase('es'));
      record.tags = tagList.join(' ');
      record.searchText = `${record.title || ''} ${record.description || ''} ${record.tags}`.toLocaleLowerCase('es');
      nextRecords.push(record);
    };
    for (const note of notes) {
      if (note.deletedAt) continue;
      pushRecord({ type: 'note', id: note.id, title: note.title || 'Sin título', description: (note.content || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180), tagList: resolveTagIds(note.tagIds) });
    }
    for (const task of tasks) {
      pushRecord({ type: 'task', id: task.id, title: task.titulo || 'Tarea', description: task.description || '', tagList: [...resolveTagIds(task.tagIds), ...(task.tags || [])], openUrl: chrome.runtime.getURL(`hello.html?openTodo=${encodeURIComponent(task.id)}`) });
    }
    for (const page of pages) {
      pushRecord({ type: 'page', id: page.id, title: page.title || page.url, description: domainOf(page.url), tagList: page.tags || [], url: page.url });
    }
    for (const project of workspaces) {
      pushRecord({ type: 'workspace', id: project.id, title: project.name, description: project.description || '', tagList: resolveTagIds(project.tagIds), openUrl: chrome.runtime.getURL(`workspace.html?id=${encodeURIComponent(project.id)}`) });
    }
    for (const book of books) {
      pushRecord({ type: 'book', id: book.id, title: book.title, description: book.generated?.summary || '', tagList: resolveTagIds(book.tagIds), openUrl: chrome.runtime.getURL(`study.html?book=${encodeURIComponent(book.id)}`) });
    }
    for (const folder of noteFolders) {
      pushRecord({ type: 'folder', id: folder.id, title: folder.name, description: 'Carpeta de notas', tagList: resolveTagIds(folder.tagIds), openUrl: chrome.runtime.getURL(`notes.html?folderId=${encodeURIComponent(folder.id)}`) });
    }
    for (const folder of pageFolders) {
      pushRecord({ type: 'folder', id: folder.id, title: folder.name, description: 'Carpeta de páginas', tagList: folder.tags || [], openUrl: chrome.runtime.getURL(`dashboard.html?folder=${encodeURIComponent(folder.id)}`) });
    }
    records = nextRecords;
    updateTagFilterOptions(availableTags);
  }
  function setSelectedResult(nextIndex) {
    if (renderedOptions[selectedIndex]) renderedOptions[selectedIndex].setAttribute('aria-selected', 'false');
    selectedIndex = nextIndex;
    if (renderedOptions[selectedIndex]) renderedOptions[selectedIndex].setAttribute('aria-selected', 'true');
  }
  function renderResults() {
    const rawQuery = input.value.trim().toLocaleLowerCase('es');
    const tagQuery = rawQuery.startsWith('#') ? rawQuery.slice(1).trim() : '';
    const query = rawQuery.startsWith('#') ? '' : rawQuery;
    resultsNode.replaceChildren();
    renderedOptions = [];
    if (!rawQuery && !selectedTag) { resultsNode.hidden = true; return; }
    const matches = [];
    for (let i = 0; i < records.length; i += 1) {
      const item = records[i];
      const matchesType = selectedFilter === 'all' || item.type === selectedFilter;
      const matchesTagSelect = !selectedTag || (item.tagList || []).includes(selectedTag);
      const matchesTagQuery = !tagQuery || (item.tagList || []).some((tag) => tag.includes(tagQuery));
      const matchesText = !query || item.searchText.includes(query);
      if (matchesType && matchesTagSelect && matchesTagQuery && matchesText) {
        matches.push(item);
        if (matches.length >= 40) break;
      }
    }
    if (!matches.length) {
      const empty = document.createElement('p');
      empty.className = 'search-everything-empty';
      empty.textContent = 'No se encontraron resultados.';
      resultsNode.append(empty);
      resultsNode.hidden = false;
      return;
    }
    const fragment = document.createDocumentFragment();
    matches.forEach((item, index) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'search-everything-result';
      button.setAttribute('role', 'option'); button.setAttribute('aria-selected', String(index === selectedIndex));
      const icon = document.createElement('span'); icon.className = 'search-result-icon'; icon.textContent = TYPE_ICON[item.type];
      const copy = document.createElement('span'); copy.className = 'search-result-copy';
      const title = document.createElement('strong'); title.textContent = item.title;
      const description = document.createElement('small'); description.textContent = item.description || TYPE_DESC[item.type];
      const type = document.createElement('small'); type.className = 'search-result-type'; type.textContent = TYPE_LABEL[item.type];
      copy.append(title, description); button.append(icon, copy, type);
      button.addEventListener('click', () => openItem(item));
      button.addEventListener('mouseenter', () => setSelectedResult(index));
      renderedOptions.push(button);
      fragment.append(button);
    });
    resultsNode.append(fragment);
    resultsNode.hidden = false;
  }
  async function openSearch() { clearTimeout(closeTimer);root.classList.add('is-open');root.setAttribute('aria-hidden','false');await loadRecords();input.focus();renderResults(); }
  function closeSearch() { root.classList.remove('is-open','is-peeking');root.setAttribute('aria-hidden','true');input.value='';resultsNode.hidden=true;renderedOptions=[];selectedFilter='all';selectedTag='';if(tagSelect)tagSelect.value='';filtersNode.querySelector('button')?.click(); }
  function scheduleClose(){clearTimeout(closeTimer);closeTimer=setTimeout(()=>{if(!root.matches(':hover')&&!root.contains(document.activeElement)&&!document.querySelector('.extension-select-menu[open]'))closeSearch();},220);}
  addFilterButtons();
  input.addEventListener('input', () => { selectedIndex = 0; renderResults(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); closeSearch(); }
    else if (event.key === 'ArrowDown' && renderedOptions.length) { event.preventDefault(); setSelectedResult(Math.min(selectedIndex + 1, renderedOptions.length - 1)); renderedOptions[selectedIndex].scrollIntoView({ block: 'nearest' }); }
    else if (event.key === 'ArrowUp' && renderedOptions.length) { event.preventDefault(); setSelectedResult(Math.max(selectedIndex - 1, 0)); renderedOptions[selectedIndex].scrollIntoView({ block: 'nearest' }); }
    else if (event.key === 'Enter' && renderedOptions[selectedIndex]) renderedOptions[selectedIndex].click();
  });
  root.addEventListener('click',(event)=>{if(event.target===root){scheduleClose();return;}if(event.target.closest('.search-everything-input-row')){openSearch();}});
  const allowHoverPreview = location.pathname.endsWith('/hello.html');
  if (allowHoverPreview) root.addEventListener('pointerenter',()=>{clearTimeout(closeTimer);root.classList.add('is-peeking');});
  root.addEventListener('pointerleave',scheduleClose);document.addEventListener('pointerdown',(event)=>{if(event.target.closest?.('.extension-select-menu'))return;if(root.classList.contains('is-open')&&!root.contains(event.target))closeSearch();});
  document.addEventListener('keydown',(event)=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openSearch();}else if(event.key==='Escape'&&root.classList.contains('is-open'))closeSearch();});
  if (allowHoverPreview) {
    let pointerTimer=0;document.addEventListener('pointermove',(event)=>{const hoverWidth=Math.min(680,Math.max(0,window.innerWidth-28));const hoverLeft=(window.innerWidth-hoverWidth)/2;const hoverBottom=window.innerHeight-32;const hoverTop=hoverBottom-50;const overSearchArea=event.clientX>=hoverLeft&&event.clientX<=hoverLeft+hoverWidth&&event.clientY>=hoverTop&&event.clientY<=hoverBottom;if(overSearchArea){clearTimeout(pointerTimer);root.classList.add('is-peeking');}else if(!root.classList.contains('is-open')){clearTimeout(pointerTimer);if(!root.matches(':hover'))pointerTimer=setTimeout(()=>root.classList.remove('is-peeking'),220);}});
  }
  window.addEventListener('message', (event) => {
    if (event.origin === location.origin && event.data?.type === 'OPEN_SEARCH_EVERYTHING') openSearch();
  });
  chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&root.classList.contains('is-open'))loadRecords().then(renderResults).catch(()=>{});});window.addEventListener('storage',(event)=>{if(event.key==='mistareas'&&root.classList.contains('is-open'))loadRecords().then(renderResults).catch(()=>{});});
})();
