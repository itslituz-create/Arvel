(() => {
  const PROJECTS_KEY = 'workspaceProjectsV1';
  const grid = document.getElementById('workspaces-grid');
  const createDialog = document.getElementById('workspace-create-dialog');
  const form = document.getElementById('workspace-create-form');
  const folderOptions = document.getElementById('workspace-folder-options');
  const pageFolderOptions = document.getElementById('workspace-page-folder-options');
  const tagOptions = document.getElementById('workspace-tag-options');
  const formStatus = document.getElementById('workspace-create-status');
  const deleteDialog = document.getElementById('workspace-delete-dialog');
  const sectionActive = document.getElementById('show-active-workspaces');
  const sectionArchived = document.getElementById('show-archived-workspaces');
  const activeCount = document.getElementById('active-workspaces-count');
  const archivedCount = document.getElementById('archived-workspaces-count');
  if (!grid || !createDialog || !form || !folderOptions || !pageFolderOptions || !formStatus || !deleteDialog || !sectionActive || !sectionArchived || !activeCount || !archivedCount) return;
  let workspaceView = 'active';
  let editingId = null;
  let deletingId = null;
  let projectsSnapshot = [];
  let archiveDeadlineTimer = 0;
  let lastRenderedProjectsSignature = null;
  let workspaceQueryHandled = false;
  const workspaceDeadlineFormatter = new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', year: 'numeric' });
  const completionPending = new Map();
  function openWorkspace(project) {
    location.assign(chrome.runtime.getURL('workspace.html?id=' + encodeURIComponent(project.id)));
  }
  function syncWorkspaceTask(project) {
    try {
      const tasks = JSON.parse(localStorage.getItem('mistareas') || '[]');
      let task = tasks.find((item) => item.workspaceProjectId === project.id);
      const due = getDeadline(project);
      if (!task && due) {
        task = { id: 'project-task-' + project.id, workspaceProjectId: project.id, titulo: project.name,
          dia: due.getDate(), mes: due.getMonth(), anio: due.getFullYear(),
          fechaTexto: String(due.getDate()).padStart(2, '0') + '/' + String(due.getMonth() + 1).padStart(2, '0'),
          completada: Boolean(project.completed) };
        tasks.push(task);
      } else if (task) {
        task.titulo = project.name;
        task.completada = Boolean(project.completed);
        if (due) { task.dia = due.getDate(); task.mes = due.getMonth(); task.anio = due.getFullYear(); }
      }
      localStorage.setItem('mistareas', JSON.stringify(tasks));
    } catch (_error) {}
  }
  function populatePageFolderOptions(savedPages, selectedIds = []) {
    pageFolderOptions.replaceChildren();
    const folders = Array.isArray(savedPages && savedPages.folders) ? savedPages.folders : [];
    if (!folders.length) {
      const empty = document.createElement('p');
      empty.className = 'workspace-folder-empty';
      empty.textContent = 'No hay carpetas de páginas. Puedes crearlas desde el widget de Páginas del Dashboard.';
      pageFolderOptions.append(empty);
      return;
    }
    folders.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es')).forEach((folder) => {
      const label = document.createElement('label');
      label.className = 'workspace-folder-choice';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = folder.id;
      checkbox.checked = selectedIds.some((id) => String(id) === String(folder.id));
      const name = document.createElement('span');
      name.textContent = folder.name || 'Carpeta';
      label.append(checkbox, name);
      pageFolderOptions.append(label);
    });
  }

  function populateTagOptions(notebookData, selectedIds = []) {
    if (!tagOptions) return;
    tagOptions.replaceChildren();
    const tags = Array.isArray(notebookData && notebookData.tags) ? notebookData.tags : [];
    if (!tags.length) {
      const empty = document.createElement('p');
      empty.className = 'workspace-folder-empty';
      empty.textContent = 'No hay etiquetas. Crea una en Notas.';
      tagOptions.append(empty);
      return;
    }
    tags.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'es')).forEach((tag) => {
      const label = document.createElement('label');
      label.className = 'workspace-folder-choice';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = tag.id;
      checkbox.checked = selectedIds.some((id) => String(id) === String(tag.id));
      const name = document.createElement('span');
      name.textContent = tag.name || 'Etiqueta';
      label.append(checkbox, name);
      tagOptions.append(label);
    });
  }

  function syncPageFolderWorkspaceLinks(folders, workspaceId, selectedFolders) {
    const selectedIds = new Set(selectedFolders.map((folder) => String(folder.id)));
    folders.forEach((folder) => {
      const related = (Array.isArray(folder.relatedWorkspaceIds) ? folder.relatedWorkspaceIds : [])
        .filter((id) => String(id) !== String(workspaceId));
      if (selectedIds.has(String(folder.id))) related.push(workspaceId);
      if (related.length) folder.relatedWorkspaceIds = [...new Set(related.map(String))];
      else delete folder.relatedWorkspaceIds;
    });
  }

  async function populateCreateOptions() {
    const saved = await chrome.storage.local.get(['notebookWorkspace', 'savedPagesV1']);
    folderOptions.replaceChildren();
    const folders = Array.isArray(saved.notebookWorkspace && saved.notebookWorkspace.folders) ? saved.notebookWorkspace.folders : [];
    if (!folders.length) {
      const empty = document.createElement('p');
      empty.className = 'workspace-folder-empty';
      empty.textContent = 'Primero crea al menos una carpeta en Notas.';
      folderOptions.append(empty);
    } else {
      folders.slice().sort((a, b) => a.name.localeCompare(b.name, 'es')).forEach((folder) => {
        const label = document.createElement('label');
        label.className = 'workspace-folder-choice';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = folder.id;
        const name = document.createElement('span');
        name.textContent = folder.name;
        label.append(checkbox, name);
        folderOptions.append(label);
      });
    }
    populatePageFolderOptions(saved.savedPagesV1);
    populateTagOptions(saved.notebookWorkspace);
  }

  function getDeadline(project) {
    if (!project || !project.deadline) return null;
    const date = new Date(project.deadline);
    return Number.isFinite(date.getTime()) ? date : null;
  }
  function isPastDeadline(project) {
    const date = getDeadline(project);
    return Boolean(date && date.getTime() < Date.now());
  }
  function archiveIfNeeded(items) {
    let changed = false;
    const now = Date.now();
    items.forEach((project) => {
      if (!project || project.archivedAt) return;
      if (project.completed) {
        project.archivedAt = project.completedAt || now;
        project.archiveReason = 'completed';
        changed = true;
      } else if (!project.restoredAfterExpiry && isPastDeadline(project)) {
        project.archivedAt = now;
        project.archiveReason = 'expired';
        changed = true;
      }
    });
    return changed;
  }
  function showFormStatus(message, isError) {
    formStatus.textContent = message || '';
    formStatus.hidden = !message;
    formStatus.classList.toggle('is-error', Boolean(isError));
  }
  function refreshProjectsFromStorage() {
    chrome.storage.local.get(PROJECTS_KEY).then((saved) => {
      refreshFromProjects(saved[PROJECTS_KEY], true);
    }).catch(() => {
      window.clearTimeout(archiveDeadlineTimer);
      archiveDeadlineTimer = window.setTimeout(refreshProjectsFromStorage, 60 * 1000);
    });
  }
  function scheduleArchiveDeadlineCheck(projects) {
    window.clearTimeout(archiveDeadlineTimer);
    archiveDeadlineTimer = 0;
    const now = Date.now();
    let nextDeadline = Infinity;
    projects.forEach((project) => {
      if (!project || project.archivedAt || project.completed || project.restoredAfterExpiry) return;
      const deadline = getDeadline(project)?.getTime();
      if (deadline > now) nextDeadline = Math.min(nextDeadline, deadline);
    });
    if (!Number.isFinite(nextDeadline)) return;
    const delay = Math.min(Math.max(0, nextDeadline - now + 25), 2147483647);
    archiveDeadlineTimer = window.setTimeout(refreshProjectsFromStorage, delay);
  }
  function refreshFromProjects(items, persistArchive = true) {
    const projects = Array.isArray(items) ? items.map((project) => ({ ...project })) : [];
    const changed = archiveIfNeeded(projects);
    projectsSnapshot = projects;
    renderArchiveAwareProjects(projects, true);
    if (!workspaceQueryHandled) {
      const query = new URLSearchParams(location.search);
      if (query.has('edit')) {
        workspaceQueryHandled = true;
        const project = projects.find((item) => String(item.id) === String(query.get('edit')));
        if (project) requestAnimationFrame(() => openWorkspaceEdit(project));
        else if (query.get('returnTo') === 'inbox.html') location.replace(chrome.runtime.getURL('inbox.html'));
      }
    }
    if (changed && persistArchive) chrome.storage.local.set({ [PROJECTS_KEY]: projects }).catch(() => {});
  }
  function button(label, title, className, text) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    if (className === 'workspace-card-delete') element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg>';
    else if (className === 'workspace-card-edit') element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16.5-.8 4.3 4.3-.8L20 7.5 16.5 4Z"/><path d="m14.8 5.7 3.5 3.5"/></svg>';
    else element.textContent = text;
    element.title = title;
    element.setAttribute('aria-label', label);
    return element;
  }
  function deadlineLabel(project) {
    const date = getDeadline(project);
    return date ? 'Límite · ' + workspaceDeadlineFormatter.format(date) : 'Sin fecha límite';
  }
  function renderArchiveAwareProjects(input, prepared = false) {
    const projects = Array.isArray(input) ? (prepared ? input : input.map((project) => ({ ...project }))) : [];
    const needsSave = prepared ? false : archiveIfNeeded(projects);
    projectsSnapshot = projects;
    const projectsSignature = JSON.stringify([workspaceView, [...completionPending.keys()].sort(), projects]);
    if (projectsSignature === lastRenderedProjectsSignature) {
      if (needsSave) chrome.storage.local.set({ [PROJECTS_KEY]: projects }).catch(() => {});
      scheduleArchiveDeadlineCheck(projects);
      return;
    }
    lastRenderedProjectsSignature = projectsSignature;
    const active = projects.filter((project) => !project.archivedAt);
    const archived = projects.filter((project) => Boolean(project.archivedAt));
    activeCount.textContent = String(active.length);
    archivedCount.textContent = String(archived.length);
    sectionActive.classList.toggle('is-active', workspaceView === 'active');
    sectionArchived.classList.toggle('is-active', workspaceView === 'archived');
    sectionActive.setAttribute('aria-pressed', String(workspaceView === 'active'));
    sectionArchived.setAttribute('aria-pressed', String(workspaceView === 'archived'));
    grid.replaceChildren();
    const visible = (workspaceView === 'archived' ? archived : active)
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'workspaces-empty';
      const inner = document.createElement('div');
      const heading = document.createElement('strong');
      const detail = document.createElement('span');
      heading.textContent = workspaceView === 'archived' ? 'No hay workspaces archivados' : 'Aún no tienes workspaces activos';
      detail.textContent = workspaceView === 'archived' ? 'Los completados o vencidos aparecerán aquí.' : 'Crea uno para reunir tus notas, enlaces y tareas.';
      inner.append(heading, detail);
      empty.append(inner);
      grid.append(empty);
    } else {
      visible.forEach((project) => {
        const isArchived = Boolean(project.archivedAt);
        const card = document.createElement('article');
        card.className = 'workspace-card' + (project.completed ? ' is-completed' : '') + (isArchived ? ' is-archived' : '');
        card.dataset.projectId = project.id;
        if (!isArchived) {
          card.tabIndex = 0;
          card.setAttribute('role', 'button');
          card.setAttribute('aria-label', 'Abrir ' + project.name);
        }

        const copy = document.createElement('div');
        copy.className = 'workspace-card-copy';
        const title = document.createElement('h2');
        title.textContent = project.name;
        const folderCount = Array.isArray(project.folderIds) ? project.folderIds.length : 0;
        const info = document.createElement('p');
        info.textContent = folderCount + (folderCount === 1 ? ' carpeta de notas' : ' carpetas de notas');
        copy.append(title, info);

        const top = document.createElement('div');
        top.className = 'workspace-card-top-actions';
        if (!isArchived) {
          top.append(button('Editar ' + project.name, 'Editar workspace', 'workspace-card-edit', '✎'));
        }
        top.append(button('Eliminar ' + project.name, 'Eliminar workspace', 'workspace-card-delete', '×'));

        const footer = document.createElement('div');
        footer.className = 'workspace-card-footer';
        const date = document.createElement('span');
        date.className = 'workspace-card-date';
        date.textContent = deadlineLabel(project);
        if (isArchived) {
          const badge = document.createElement('span');
          badge.className = 'workspace-completed-badge';
          badge.textContent = project.archiveReason === 'expired' ? 'Fecha límite vencida' : 'Completado';
          footer.append(date, badge, button('Recuperar ' + project.name, 'Recuperar workspace', 'workspace-card-restore', 'Recuperar'));
          card.append(copy, top, footer);
        } else {
          const complete = button('Completar ' + project.name, 'Pulsa dos veces para completar', 'workspace-card-complete', 'Completar');
          const pending = completionPending.get(project.id);
          if (pending) {
            complete.textContent = 'Confirmar';
            complete.title = 'Vuelve a pulsar para completar';
            complete.classList.add('is-confirming');
            complete.setAttribute('aria-label', 'Confirmar que completaste ' + project.name);
          }
          footer.append(date, complete);
          card.append(copy, top, footer);
          card.addEventListener('click', (event) => {
            if (!event.target.closest('button')) openWorkspace(project);
          });
          card.addEventListener('keydown', (event) => {
            if ((event.key === 'Enter' || event.key === ' ') && event.target === card) {
              event.preventDefault();
              openWorkspace(project);
            }
          });
        }
        grid.append(card);
      });
    }
    if (needsSave) chrome.storage.local.set({ [PROJECTS_KEY]: projects }).catch(() => {});
    scheduleArchiveDeadlineCheck(projects);
  }

  function openWorkspaceEdit(project) {
    editingId = project.id;
    showFormStatus('', false);
    form.reset();
    document.getElementById('workspace-dialog-title').textContent = 'Editar trabajo';
    document.getElementById('workspace-create-submit').textContent = 'Guardar cambios';
    document.getElementById('workspace-name').value = project.name || '';
    const date = getDeadline(project);
    document.getElementById('workspace-day').value = date ? String(date.getDate()).padStart(2, '0') : '';
    document.getElementById('workspace-month').value = date ? String(date.getMonth() + 1).padStart(2, '0') : '';

    chrome.storage.local.get(['notebookWorkspace', 'savedPagesV1']).then((saved) => {
      folderOptions.replaceChildren();
      const folders = Array.isArray(saved.notebookWorkspace && saved.notebookWorkspace.folders) ? saved.notebookWorkspace.folders : [];
      folders.slice().sort((a, b) => a.name.localeCompare(b.name, 'es')).forEach((folder) => {
        const label = document.createElement('label');
        label.className = 'workspace-folder-choice';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = folder.id;
        checkbox.checked = (project.folderIds || []).includes(folder.id);
        const name = document.createElement('span');
        name.textContent = folder.name;
        label.append(checkbox, name);
        folderOptions.append(label);
      });
      if (!folders.length) {
        const empty = document.createElement('p');
        empty.className = 'workspace-folder-empty';
        empty.textContent = 'Primero crea al menos una carpeta en Notas.';
        folderOptions.append(empty);
      }
      populatePageFolderOptions(saved.savedPagesV1, project.relatedPageFolderIds || []);
      populateTagOptions(saved.notebookWorkspace, project.tagIds || []);
      createDialog.showModal();
    }).catch((error) => showFormStatus(error.message || 'No se pudieron cargar las opciones.', true));
  }

  function askToDelete(project) {
    deletingId = project.id;
    document.getElementById('workspace-delete-message').textContent =
      '¿Seguro que quieres eliminar “' + project.name + '”? Esta acción no se puede deshacer.';
    deleteDialog.showModal();
  }
  async function confirmDelete() {
    if (!deletingId) return;
    const id = deletingId;
    const saved = await chrome.storage.local.get(PROJECTS_KEY);
    const projects = (Array.isArray(saved[PROJECTS_KEY]) ? saved[PROJECTS_KEY] : []).filter((project) => project.id !== id);
    await chrome.storage.local.set({ [PROJECTS_KEY]: projects });
    try {
      const tasks = JSON.parse(localStorage.getItem('mistareas') || '[]').filter((task) => task.workspaceProjectId !== id);
      localStorage.setItem('mistareas', JSON.stringify(tasks));
    } catch (_error) {}
    const confirmation = completionPending.get(id);
    if (confirmation) clearTimeout(confirmation.timer);
    completionPending.delete(id);
    deletingId = null;
    deleteDialog.close();
    renderArchiveAwareProjects(projects);
  }

  async function makeDeadline(day, month, previous) {
    const oldDate = previous ? getDeadline(previous) : null;
    if (oldDate && oldDate.getDate() === day && oldDate.getMonth() === month - 1) return oldDate;
    const now = new Date();
    for (let year = now.getFullYear(); year <= now.getFullYear() + 8; year += 1) {
      const candidate = new Date(year, month - 1, day, 23, 59, 59, 999);
      if (candidate.getDate() === day && candidate.getMonth() === month - 1 && candidate > now) return candidate;
    }
    return null;
  }
  async function saveWorkspace(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    showFormStatus('', false);
    const name = document.getElementById('workspace-name').value.trim();
    const day = Number(document.getElementById('workspace-day').value);
    const month = Number(document.getElementById('workspace-month').value);
    const folderIds = Array.from(folderOptions.querySelectorAll('input[type="checkbox"]:checked')).map((input) => input.value);
    const pageFolderIds = Array.from(pageFolderOptions.querySelectorAll('input[type="checkbox"]:checked')).map((input) => input.value);
    const tagIds = tagOptions ? Array.from(tagOptions.querySelectorAll('input[type="checkbox"]:checked')).map((input) => input.value) : [];
    if (!name || !day || !month || !folderIds.length) {
      showFormStatus(!folderIds.length ? 'Selecciona al menos una carpeta de notas.' : 'Escribe el nombre y la fecha límite.', true);
      return;
    }
    if (!Number.isInteger(day) || day < 1 || day > 31 || !Number.isInteger(month) || month < 1 || month > 12) {
      showFormStatus('Escribe un día entre 1 y 31 y un mes entre 1 y 12.', true);
      return;
    }
    const saved = await chrome.storage.local.get([PROJECTS_KEY, 'savedPagesV1', 'notebookWorkspace']);
    const projects = Array.isArray(saved[PROJECTS_KEY]) ? saved[PROJECTS_KEY] : [];
    const previous = editingId ? projects.find((project) => project.id === editingId) : null;
    const pageStore = saved.savedPagesV1 && typeof saved.savedPagesV1 === 'object' ? saved.savedPagesV1 : { pages: [], folders: [] };
    const noteTagMap = new Map(
      (Array.isArray(saved.notebookWorkspace?.tags) ? saved.notebookWorkspace.tags : [])
        .map((t) => [String(t.id), String(t.name || '').trim()])
    );
    const resolvedTagNames = [...new Map(
      tagIds
        .map((id) => noteTagMap.get(String(id)) || '')
        .filter(Boolean)
        .map((n) => [n.toLocaleLowerCase('es'), n])
    ).values()];
    pageStore.folders = Array.isArray(pageStore.folders) ? pageStore.folders : [];
    const selectedPageFolders = pageStore.folders.filter((folder) => pageFolderIds.some((id) => String(id) === String(folder.id)));
    const deadline = await makeDeadline(day, month, previous);
    if (!deadline) {
      showFormStatus('Esa fecha no existe o no se encontró una fecha futura.', true);
      return;
    }
    const now = Date.now();
    if (previous) {
      syncPageFolderWorkspaceLinks(pageStore.folders, previous.id, selectedPageFolders);
      const wsFolder = pageStore.folders.find(
        (item) => (previous.savedTabsPageFolderId && String(item.id) === String(previous.savedTabsPageFolderId))
          || String(item.workspaceOwnerId) === String(previous.id)
          || String(item.id) === 'page-folder-ws-' + previous.id
      );
      if (wsFolder) {
        wsFolder.name = name + ' - workspace';
        wsFolder.tags = resolvedTagNames;
        wsFolder.tagIds = [...tagIds];
        wsFolder.updatedAt = now;
      }
      previous.name = name;
      previous.folderIds = folderIds;
      previous.relatedPageFolderIds = selectedPageFolders.map((folder) => folder.id);
      previous.tagIds = tagIds;
      previous.deadline = deadline.toISOString();
      previous.updatedAt = now;
      if (deadline.getTime() > now) previous.restoredAfterExpiry = false;
      await chrome.storage.local.set({ [PROJECTS_KEY]: projects, savedPagesV1: pageStore });
      if (typeof syncWorkspaceTask === 'function') syncWorkspaceTask(previous);
      editingId = null;
      createDialog.close();
      refreshFromProjects(projects);
      return;
    }

    const id = 'project-' + (crypto.randomUUID ? crypto.randomUUID() : now + '-' + Math.random().toString(36).slice(2));
    syncPageFolderWorkspaceLinks(pageStore.folders, id, selectedPageFolders);
    const project = {
      id: id,
      name: name,
      folderIds: folderIds,
      relatedPageFolderIds: selectedPageFolders.map((folder) => folder.id),
      tagIds: tagIds,
      deadline: deadline.toISOString(),
      createdAt: now,
      updatedAt: now,
      savedTabs: [],
      links: [],
      visitedSites: [],
      openTabs: [],
      scratchpad: '',
      checklist: [],
      completed: false,
      archivedAt: null,
      archiveReason: null
    };
    projects.unshift(project);
    try {
      await chrome.storage.local.set({ [PROJECTS_KEY]: projects, savedPagesV1: pageStore });
      if (typeof syncWorkspaceTask === 'function') syncWorkspaceTask(project);
      openWorkspace(project);
    } catch (error) {
      showFormStatus(error.message || 'No se pudo crear el workspace.', true);
    }
  }

  grid?.addEventListener('click', async (event) => {
    const action = event.target.closest('button');
    if (!action || !action.closest('.workspace-card')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const card = action.closest('.workspace-card');
    const project = projectsSnapshot.find((item) => item.id === card.dataset.projectId);
    if (!project) return;
    if (action.classList.contains('workspace-card-edit')) {
      openWorkspaceEdit(project);
    } else if (action.classList.contains('workspace-card-delete')) {
      askToDelete(project);
    } else if (action.classList.contains('workspace-card-restore')) {
      const saved = await chrome.storage.local.get(PROJECTS_KEY);
      const projects = Array.isArray(saved[PROJECTS_KEY]) ? saved[PROJECTS_KEY] : [];
      const target = projects.find((item) => item.id === project.id);
      if (!target) return;
      const wasExpired = target.archiveReason === 'expired' || isPastDeadline(target);
      target.archivedAt = null;
      target.archiveReason = null;
      target.completed = false;
      target.completedAt = null;
      target.restoredAfterExpiry = wasExpired;
      target.updatedAt = Date.now();
      await chrome.storage.local.set({ [PROJECTS_KEY]: projects });
      if (typeof syncWorkspaceTask === 'function') syncWorkspaceTask(target);
      refreshFromProjects(projects);
    } else if (action.classList.contains('workspace-card-complete')) {
      const pending = completionPending.get(project.id);
      if (pending) {
        clearTimeout(pending.timer);
        completionPending.delete(project.id);
        const saved = await chrome.storage.local.get(PROJECTS_KEY);
        const projects = Array.isArray(saved[PROJECTS_KEY]) ? saved[PROJECTS_KEY] : [];
        const target = projects.find((item) => item.id === project.id);
        if (!target) return;
        const now = Date.now();
        target.completed = true;
        target.completedAt = now;
        target.archivedAt = now;
        target.archiveReason = 'completed';
        target.restoredAfterExpiry = false;
        target.updatedAt = now;
        await chrome.storage.local.set({ [PROJECTS_KEY]: projects });
        if (typeof syncWorkspaceTask === 'function') syncWorkspaceTask(target);
        refreshFromProjects(projects);
      } else {
        const timer = setTimeout(() => {
          completionPending.delete(project.id);
          chrome.storage.local.get(PROJECTS_KEY).then((saved) => renderArchiveAwareProjects(Array.isArray(saved[PROJECTS_KEY]) ? saved[PROJECTS_KEY] : []));
        }, 4500);
        completionPending.set(project.id, { timer: timer });
        action.textContent = 'Confirmar';
        action.title = 'Vuelve a pulsar para completar';
        action.setAttribute('aria-label', 'Confirmar que completaste ' + project.name);
        action.classList.add('is-confirming');
      }
    }
  }, true);

  form?.addEventListener('submit', saveWorkspace, true);
  document.getElementById('create-workspace-open')?.addEventListener('click', async () => {
    editingId = null;
    form.reset();
    showFormStatus('', false);
    document.getElementById('workspace-dialog-title').textContent = 'Crear un trabajo';
    document.getElementById('workspace-create-submit').textContent = 'Crear y entrar';
    try {
      await populateCreateOptions();
      createDialog.showModal();
    } catch (error) {
      showFormStatus(error.message || 'No se pudieron cargar las opciones.', true);
      createDialog.showModal();
    }
  });
  for (const fieldId of ['workspace-day', 'workspace-month']) {
    document.getElementById(fieldId)?.addEventListener('input', (event) => {
      event.target.value = event.target.value.replace(/\D/g, '').slice(0, 2);
    });
  }
  createDialog?.addEventListener('click', (event) => { if (event.target === createDialog) createDialog.close(); });
  createDialog?.addEventListener('close', () => {
    if (new URLSearchParams(location.search).get('returnTo') === 'inbox.html') location.replace(chrome.runtime.getURL('inbox.html'));
  });
  document.getElementById('workspace-dialog-close')?.addEventListener('click', () => { editingId = null; createDialog?.close(); });
  document.getElementById('workspace-delete-cancel')?.addEventListener('click', () => { deletingId = null; deleteDialog.close(); });
  document.getElementById('workspace-delete-confirm')?.addEventListener('click', () => confirmDelete().catch(() => {}));
  deleteDialog?.addEventListener('click', (event) => {
    if (event.target === deleteDialog) { deletingId = null; deleteDialog.close(); }
  });
  sectionActive?.addEventListener('click', () => { workspaceView = 'active'; renderArchiveAwareProjects(projectsSnapshot); });
  sectionArchived?.addEventListener('click', () => { workspaceView = 'archived'; renderArchiveAwareProjects(projectsSnapshot); });

  // Capture control actions before the original list handler can toggle or delete immediately.
  const originalRender = window.renderProjects;
  window.renderProjects = function (items) { renderArchiveAwareProjects(items); };
  if (typeof originalRender === 'function') window.renderProjectsOriginal = originalRender;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[PROJECTS_KEY]) {
      refreshFromProjects(changes[PROJECTS_KEY].newValue, true);
    }
  });
  refreshProjectsFromStorage();
  if (new URLSearchParams(location.search).get('create') === '1') requestAnimationFrame(() => document.getElementById('create-workspace-open')?.click());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const now = Date.now();
    const deadlinePassed = projectsSnapshot.some((project) => {
      if (!project || project.archivedAt || project.completed || project.restoredAfterExpiry) return false;
      const deadline = getDeadline(project);
      return Boolean(deadline && deadline.getTime() <= now);
    });
    if (deadlinePassed) refreshProjectsFromStorage();
  });
})();
