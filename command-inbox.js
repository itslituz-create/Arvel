(() => {
  const nav = document.querySelector('.floating-pill-nav');
  if (!nav || window.parent !== window || document.documentElement.classList.contains('project-notes-mode')) return;
  const params = new URLSearchParams(location.search);
  if (['extensionOverlay', 'workspaceWidgets', 'notesWidgets', 'studyWidgets'].some((key) => params.has(key))) return;

  const shell = document.createElement('div');
  shell.className = 'command-inbox-nav-shell';
  const commandSide = document.createElement('div');
  commandSide.className = 'command-inbox-side command-side';
  const commandButton = document.createElement('button');
  commandButton.type = 'button';
  commandButton.className = 'command-inbox-button';
  commandButton.setAttribute('aria-label', 'Command, acciones rápidas');
  commandButton.title = 'Command';
  commandButton.setAttribute('aria-haspopup', 'dialog');
  commandButton.setAttribute('aria-expanded', 'false');
  commandButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.64 5.64l2.12 2.12m8.48 8.48 2.12 2.12m0-12.72-2.12 2.12m-8.48 8.48-2.12 2.12"/><circle cx="12" cy="12" r="4"/></svg>';
  const popup = document.createElement('section');
  popup.className = 'command-popup';
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', 'Acciones rápidas');
  popup.hidden = true;
  const popupTitle = document.createElement('h2');
  popupTitle.textContent = 'Acciones rápidas';
  const popupSection = document.createElement('h3');
  popupSection.textContent = 'Crear nuevo';
  const popupActions = document.createElement('div');
  popupActions.className = 'command-popup-actions';
  popup.append(popupTitle, popupSection, popupActions);
  commandSide.append(commandButton, popup);

  const inboxSide = document.createElement('div');
  inboxSide.className = 'command-inbox-side inbox-side';
  const inboxButton = document.createElement('a');
  inboxButton.className = 'command-inbox-button';
  inboxButton.href = 'inbox.html';
  inboxButton.setAttribute('aria-label', 'Inbox');
  inboxButton.title = 'Inbox';
  inboxButton.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5h16v13H4z"/><path d="M4 14h4l1.5 2h5L16 14h4"/></svg><span class="command-inbox-unread" aria-hidden="true"></span>';
  const badge = inboxButton.querySelector('.command-inbox-unread');
  if (location.pathname.endsWith('/inbox.html')) {
    inboxButton.classList.add('is-active');
    inboxButton.setAttribute('aria-current', 'page');
  }
  inboxSide.append(inboxButton);
  nav.before(shell);
  shell.append(commandSide, nav, inboxSide);

  const createActions = [
    { label: 'Nueva nota', icon: '<path d="M5 4h10l4 4v12H5z"/><path d="M14 4v5h5M8 13h8m-8 3h6"/>', url: 'notes.html?create=1' },
    { label: 'Nueva tarea', icon: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12h8m-8 4h5M8 8h8"/>', url: 'hello.html?openTodo=1' },
    { label: 'Nuevo workspace', icon: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 4V2m8 2V2M3 9h18m-9 3v5m-2.5-2.5h5"/>', url: 'workspaces.html?create=1' },
    { label: 'Nuevo cuaderno', icon: '<path d="M5 4h14v16H5z"/><path d="M8 4v16M11 8h5m-5 4h5m-5 4h5"/>', url: 'study.html?create=1' }
  ];
  createActions.forEach((item) => {
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'command-popup-action';
    action.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${item.icon}</svg><span></span>`;
    action.querySelector('span').textContent = item.label;
    action.addEventListener('click', () => {
      closeCommand();
      location.assign(chrome.runtime.getURL(item.url));
    });
    popupActions.append(action);
  });

  function closeCommand() {
    popup.hidden = true;
    commandButton.setAttribute('aria-expanded', 'false');
    shell.classList.remove('is-command-open');
  }
  commandButton.addEventListener('click', () => {
    const open = popup.hidden;
    popup.hidden = !open;
    commandButton.setAttribute('aria-expanded', String(open));
    shell.classList.toggle('is-command-open', open);
  });
  document.addEventListener('pointerdown', (event) => {
    if (!commandSide.contains(event.target)) closeCommand();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !popup.hidden) { closeCommand(); commandButton.focus(); }
  });

  const READ_KEY = 'inboxReadStateV1';
  const TASK_KEY = 'mistareas';
  const PROJECT_KEY = 'workspaceProjectsV1';
  const page = location.pathname.endsWith('/inbox.html') ? document.getElementById('inbox-content') : null;
  const unreadCount = document.getElementById('inbox-unread-count');
  let refreshTimer = 0;
  let snapshot = { projects: [] };
  let readState = {};
  const openWorkspaceGroups = new Set();

  function readTasks() {
    try { const value = JSON.parse(localStorage.getItem(TASK_KEY) || '[]'); return Array.isArray(value) ? value : []; }
    catch (_error) { return []; }
  }
  function loadReadState() {
    try { const value = JSON.parse(localStorage.getItem(READ_KEY) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
    catch (_error) { return {}; }
  }
  function saveReadState(next) {
    readState = next;
    localStorage.setItem(READ_KEY, JSON.stringify(next));
    updateBadge();
    renderInbox();
  }
  function dueDate(task) {
    if (task?.dueAt !== undefined && task?.dueAt !== null) {
      const rawDue = typeof task.dueAt === 'string' && /^\d{10,13}$/.test(task.dueAt) ? Number(task.dueAt) : task.dueAt;
      const direct = new Date(rawDue);
      if (Number.isFinite(direct.getTime())) return direct;
    }
    if (task?.dia === undefined || task?.dia === null) return null;
    const year = Number(task?.anio) || new Date().getFullYear();
    const month = Number.isInteger(Number(task?.mes)) ? Number(task.mes) : 0;
    const day = Number(task?.dia) || 1;
    const parts = /^\d{1,2}:\d{2}$/.test(task?.dueTime || '') ? task.dueTime.split(':').map(Number) : [23, 59];
    const due = new Date(year, month, day, parts[0], parts[1], parts[0] === 23 && parts[1] === 59 ? 59 : 0, parts[0] === 23 && parts[1] === 59 ? 999 : 0);
    return Number.isFinite(due.getTime()) ? due : null;
  }
  function dayDistance(date) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const target = new Date(date); target.setHours(0, 0, 0, 0);
    return Math.round((target.getTime() - today.getTime()) / 86400000);
  }
  function workspaceDeadline(raw) {
    if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      const [year, month, day] = raw.split('-').map(Number);
      const localDate = new Date(year, month - 1, day, 23, 59, 59, 999);
      return localDate.getFullYear() === year && localDate.getMonth() === month - 1 && localDate.getDate() === day ? localDate : null;
    }
    const parsed = new Date(raw);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
  }
  function getCandidates() {
    const now = Date.now();
    const taskRecords = new Map();
    readTasks().filter((task) => task && task.id !== undefined && task.id !== null && !task.completada && !String(task.id).startsWith('project-task-'))
      .forEach((task) => {
        const key = String(task.id), previous = taskRecords.get(key);
        if (!previous || Number(task.updatedAt || 0) >= Number(previous.updatedAt || 0)) taskRecords.set(key, task);
      });
    const tasks = [...taskRecords.values()]
      .map((task) => ({ task, due: dueDate(task) }))
      .filter(({ due }) => due && (due.getTime() < now || (dayDistance(due) >= 0 && dayDistance(due) <= 5)))
      .map(({ task, due }) => ({ kind: 'task', id: String(task.id), task, due, fingerprint: JSON.stringify([task.titulo || '', due.getTime(), Number(task.updatedAt || 0), task.workspaceProjectId || '', ...(task.relatedWorkspaceIds || [])]) }));
    const projects = snapshot.projects.filter((project) => project && !project.completed && !project.archivedAt && project.deadline)
      .map((project) => ({ project, due: workspaceDeadline(project.deadline) }))
      .filter(({ due }) => due && due.getTime() >= now && dayDistance(due) >= 0 && dayDistance(due) <= 7)
      .map(({ project, due }) => ({ kind: 'workspace', id: String(project.id), project, due, fingerprint: JSON.stringify([project.name || '', due.getTime(), Number(project.updatedAt || 0)]) }));
    return { tasks, projects };
  }
  function reconcile(candidates) {
    const next = {};
    [...candidates.tasks, ...candidates.projects].forEach((item) => {
      const key = `${item.kind}:${item.id}`;
      const old = readState[key];
      next[key] = old?.fingerprint === item.fingerprint ? old : { fingerprint: item.fingerprint, read: false };
    });
    const changed = JSON.stringify(next) !== JSON.stringify(readState);
    if (changed) { readState = next; localStorage.setItem(READ_KEY, JSON.stringify(next)); }
  }
  function allCandidates() { const candidates = getCandidates(); return [...candidates.tasks, ...candidates.projects]; }
  function unreadTotal() { return allCandidates().filter((item) => !readState[`${item.kind}:${item.id}`]?.read).length; }
  function updateBadge() {
    const count = unreadTotal();
    badge.textContent = count > 99 ? '99+' : String(count);
    badge.classList.toggle('has-count', count > 0);
    inboxButton.setAttribute('aria-label', count ? `Inbox, ${count} sin leer` : 'Inbox');
    if (unreadCount) unreadCount.textContent = `${count} sin leer`;
  }
  const dateFormatter = new Intl.DateTimeFormat('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  function dateKey(date) { return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`; }
  function appendTaskAction(actions, text, className, callback, disabled = false) {
    const button = document.createElement('button'); button.type = 'button'; button.className = `inbox-action ${className || ''}`.trim(); button.textContent = text; button.disabled = disabled;
    button.addEventListener('click', (event) => { event.stopPropagation(); callback(); }); actions.append(button); return button;
  }
  function setRead(kind, id, read) {
    const item = allCandidates().find((candidate) => candidate.kind === kind && candidate.id === String(id));
    if (!item) return;
    const key = `${kind}:${id}`;
    saveReadState({ ...readState, [key]: { fingerprint: item.fingerprint, read: Boolean(read) } });
  }
  function groupByDate(items) {
    const groups = new Map();
    items.sort((a, b) => a.due - b.due).forEach((item) => {
      const key = dateKey(item.due);
      if (!groups.has(key)) groups.set(key, { date: item.due, items: [] });
      groups.get(key).items.push(item);
    });
    return [...groups.values()];
  }
  function makeTaskCard(item) {
    const article = document.createElement('article'); article.className = 'inbox-notification';
    const key = `task:${item.id}`; const isRead = Boolean(readState[key]?.read); article.classList.toggle('is-read', isRead);
    const content = document.createElement('div'); content.className = 'inbox-notification-copy';
    const title = document.createElement('h4'); title.textContent = item.task.titulo || 'Tarea sin título';
    const details = document.createElement('p');
    const when = item.task.dueTime ? ` · ${item.task.dueTime}` : '';
    const projectId = item.task.workspaceProjectId || item.task.relatedWorkspaceIds?.[0];
    const project = snapshot.projects.find((candidate) => String(candidate.id) === String(projectId));
    details.textContent = `${dateFormatter.format(item.due)}${when}${project ? ` · ${project.name}` : ''}`;
    content.append(title, details);
    const actions = document.createElement('div'); actions.className = 'inbox-notification-actions';
    appendTaskAction(actions, 'Completar', 'inbox-action-primary', () => location.assign(chrome.runtime.getURL(`hello.html?completeTodo=${encodeURIComponent(item.id)}&returnTo=inbox.html`)));
    appendTaskAction(actions, 'Editar', '', () => location.assign(chrome.runtime.getURL(`hello.html?editTodo=${encodeURIComponent(item.id)}&returnTo=inbox.html`)));
    appendTaskAction(actions, isRead ? 'Marcar no leída' : 'Marcar leída', '', () => setRead('task', item.id, !isRead));
    article.append(content, actions); return article;
  }
  function makeWorkspaceCard(item) {
    const article = document.createElement('article'); article.className = 'inbox-notification';
    const key = `workspace:${item.id}`; const isRead = Boolean(readState[key]?.read); article.classList.toggle('is-read', isRead);
    const content = document.createElement('div'); content.className = 'inbox-notification-copy';
    const title = document.createElement('h4'); title.textContent = item.project.name || 'Workspace';
    const details = document.createElement('p'); details.textContent = `Fecha límite · ${dateFormatter.format(item.due)}`; content.append(title, details);
    const actions = document.createElement('div'); actions.className = 'inbox-notification-actions';
    appendTaskAction(actions, 'Abrir', 'inbox-action-primary', () => location.assign(chrome.runtime.getURL(`workspace.html?id=${encodeURIComponent(item.id)}`)));
    appendTaskAction(actions, 'Editar fecha', '', () => location.assign(chrome.runtime.getURL(`workspaces.html?edit=${encodeURIComponent(item.id)}&returnTo=inbox.html`)));
    appendTaskAction(actions, isRead ? 'Marcar no leída' : 'Marcar leída', '', () => setRead('workspace', item.id, !isRead));
    article.append(content, actions); return article;
  }
  function appendTaskGroups(root, heading, items, overdue) {
    const section = document.createElement('section'); section.className = 'inbox-category';
    const title = document.createElement('h2'); title.textContent = heading; section.append(title);
    if (!items.length) { const empty = document.createElement('p'); empty.className = 'inbox-empty'; empty.textContent = overdue ? 'No hay tareas vencidas.' : 'No hay tareas próximas a vencer.'; section.append(empty); root.append(section); return; }
    groupByDate(items).forEach((group) => {
      const day = document.createElement('section'); day.className = 'inbox-date-group';
      const date = document.createElement('h3'); date.textContent = dateFormatter.format(group.date); day.append(date);
      const list = document.createElement('div'); list.className = 'inbox-notification-list'; group.items.forEach((item) => list.append(makeTaskCard(item)));
      day.append(list); section.append(day);
    });
    root.append(section);
  }
  function renderInbox() {
    if (!page) return;
    const candidates = getCandidates();
    page.querySelectorAll('.inbox-expandable-group[open]').forEach((group) => openWorkspaceGroups.add(group.dataset.dateKey));
    page.replaceChildren();
    appendTaskGroups(page, 'Tareas vencidas', candidates.tasks.filter((item) => item.due.getTime() < Date.now()), true);
    appendTaskGroups(page, 'Próximas tareas', candidates.tasks.filter((item) => item.due.getTime() >= Date.now()), false);
    const section = document.createElement('section'); section.className = 'inbox-category';
    const title = document.createElement('h2'); title.textContent = 'Workspaces próximos a vencer'; section.append(title);
    if (!candidates.projects.length) { const empty = document.createElement('p'); empty.className = 'inbox-empty'; empty.textContent = 'No hay workspaces con fecha límite en los próximos siete días.'; section.append(empty); }
    else groupByDate(candidates.projects).forEach((group) => {
      const details = document.createElement('details'); details.className = 'inbox-date-group inbox-expandable-group';
      details.dataset.dateKey = dateKey(group.date);
      details.open = openWorkspaceGroups.has(details.dataset.dateKey);
      details.addEventListener('toggle', () => {
        if (details.open) openWorkspaceGroups.add(details.dataset.dateKey);
        else openWorkspaceGroups.delete(details.dataset.dateKey);
      });
      const summary = document.createElement('summary'); const date = document.createElement('span'); date.textContent = dateFormatter.format(group.date);
      const count = document.createElement('span'); count.className = 'inbox-group-count'; count.textContent = String(group.items.length); summary.append(date, count);
      const list = document.createElement('div'); list.className = 'inbox-notification-list'; group.items.forEach((item) => list.append(makeWorkspaceCard(item)));
      details.append(summary, list); section.append(details);
    });
    page.append(section);
    updateBadge();
  }
  function refreshInbox() {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(async () => {
      try { const saved = await chrome.storage.local.get(PROJECT_KEY); snapshot.projects = Array.isArray(saved[PROJECT_KEY]) ? saved[PROJECT_KEY] : []; }
      catch (_error) { snapshot.projects = []; }
      readState = loadReadState();
      reconcile(getCandidates());
      updateBadge();
      renderInbox();
    }, 80);
  }
  window.addEventListener('storage', (event) => { if (event.key === TASK_KEY || event.key === READ_KEY) refreshInbox(); });
  chrome.storage.onChanged?.addListener((changes, area) => { if (area === 'local' && changes[PROJECT_KEY]) refreshInbox(); });
  window.addEventListener('newtab:tasks-changed', refreshInbox);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshInbox(); });
  const taskRenderTargets = ['dias', 'upcoming-list'].map((id) => document.getElementById(id)).filter(Boolean);
  if (taskRenderTargets.length) {
    const observer = new MutationObserver(() => refreshInbox());
    taskRenderTargets.forEach((target) => observer.observe(target, { childList: true, subtree: true }));
  }
  window.setInterval(() => { if (!document.hidden) refreshInbox(); }, 60000);
  refreshInbox();
})();
