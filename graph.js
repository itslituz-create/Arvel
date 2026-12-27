(() => {
  'use strict';

  const NODE_META = {
    note: { label: 'Nota', color: '#60a5fa', baseRadius: 10 },
    folder: { label: 'Carpeta', color: '#f59e0b', baseRadius: 13 },
    workspace: { label: 'Workspace', color: '#1ed760', baseRadius: 15 },
    book: { label: 'Cuaderno', color: '#a855f7', baseRadius: 14 },
    tag: { label: 'Etiqueta', color: '#f472b6', baseRadius: 12 }
  };

  const canvas = document.getElementById('graph-canvas');
  const ctx = canvas.getContext('2d');
  const statsEl = document.getElementById('graph-stats');
  const searchInput = document.getElementById('graph-search');
  const searchResults = document.getElementById('graph-search-results');
  const filterButtons = [...document.querySelectorAll('#graph-filters .graph-filter')];
  const inspector = document.getElementById('graph-inspector');
  const inspectorType = document.getElementById('graph-inspector-type');
  const inspectorTitle = document.getElementById('graph-inspector-title');
  const inspectorMeta = document.getElementById('graph-inspector-meta');
  const inspectorRelations = document.getElementById('graph-inspector-relations');
  const inspectorOpen = document.getElementById('graph-inspector-open');
  const inspectorClose = document.getElementById('graph-inspector-close');
  const emptyState = document.getElementById('graph-empty');
  const tooltip = document.getElementById('graph-tooltip');

  let nodes = [];
  let nodeById = new Map();
  let edges = [];
  let adjacency = new Map();
  let activeTypes = new Set(['note', 'folder', 'workspace', 'book', 'tag']);

  let selectedId = null;
  let hoveredId = null;
  let dragNodeId = null;
  let isPanning = false;
  let pointerDownPos = { x: 0, y: 0 };
  let lastPointerPos = { x: 0, y: 0 };
  let didDrag = false;

  let view = { x: 0, y: 0, scale: 1 };
  let width = 0;
  let height = 0;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let alpha = 1;
  let rafId = 0;

  /**
   * Build graph nodes and edges strictly from existing NewTab storage records.
   */
  function buildGraphFromStorage(stored, previousPositions) {
    const nb = stored.notebookWorkspace && typeof stored.notebookWorkspace === 'object' ? stored.notebookWorkspace : {};
    const folders = Array.isArray(nb.folders) ? nb.folders : [];
    const notes = (Array.isArray(nb.notes) ? nb.notes : []).filter((note) => note && !note.deletedAt);
    const tags = Array.isArray(nb.tags) ? nb.tags : [];
    const workspaces = Array.isArray(stored.workspaceProjectsV1) ? stored.workspaceProjectsV1 : [];
    const books = Array.isArray(stored.studyNotebooksV1) ? stored.studyNotebooksV1 : [];

    const nextNodes = [];
    const nextById = new Map();
    const edgeMap = new Map();
    const tagUsageCounts = new Map();

    const addNode = (node) => {
      const prev = previousPositions.get(node.id);
      const angle = (nextNodes.length * 2.399963) % (Math.PI * 2);
      const radius = 50 + Math.sqrt(nextNodes.length + 1) * 34;
      node.x = prev ? prev.x : Math.cos(angle) * radius;
      node.y = prev ? prev.y : Math.sin(angle) * radius;
      node.vx = 0;
      node.vy = 0;
      node.degree = 0;
      nextNodes.push(node);
      nextById.set(node.id, node);
    };

    const addEdge = (fromId, toId, kind) => {
      if (!fromId || !toId || fromId === toId) return;
      if (!nextById.has(fromId) || !nextById.has(toId)) return;
      const key = fromId < toId ? `${fromId}|${toId}|${kind}` : `${toId}|${fromId}|${kind}`;
      if (edgeMap.has(key)) return;
      edgeMap.set(key, { source: fromId, target: toId, kind });
      nextById.get(fromId).degree += 1;
      nextById.get(toId).degree += 1;
    };

    tags.forEach((tag) => {
      if (!tag?.id) return;
      addNode({
        id: `tag:${tag.id}`,
        rawId: tag.id,
        type: 'tag',
        title: `#${tag.name || 'Etiqueta'}`,
        rawName: tag.name || 'Etiqueta',
        url: ''
      });
    });

    folders.forEach((folder) => {
      if (!folder?.id) return;
      addNode({
        id: `folder:${folder.id}`,
        rawId: folder.id,
        type: 'folder',
        title: folder.name || 'Carpeta',
        url: chrome.runtime.getURL(`notes.html?folderId=${encodeURIComponent(folder.id)}`)
      });
    });

    notes.forEach((note) => {
      if (!note?.id) return;
      addNode({
        id: `note:${note.id}`,
        rawId: note.id,
        type: 'note',
        title: note.title || 'Sin título',
        url: chrome.runtime.getURL(`notes.html?noteId=${encodeURIComponent(note.id)}`)
      });
    });

    workspaces.forEach((project) => {
      if (!project?.id) return;
      addNode({
        id: `workspace:${project.id}`,
        rawId: project.id,
        type: 'workspace',
        title: project.name || 'Workspace',
        archived: Boolean(project.archivedAt),
        url: chrome.runtime.getURL(`workspace.html?id=${encodeURIComponent(project.id)}`)
      });
    });

    books.forEach((book) => {
      if (!book?.id) return;
      addNode({
        id: `book:${book.id}`,
        rawId: book.id,
        type: 'book',
        title: book.title || 'Cuaderno',
        url: chrome.runtime.getURL(`study.html?book=${encodeURIComponent(book.id)}`)
      });
    });

    const connectTags = (nodeId, tagIds) => {
      (Array.isArray(tagIds) ? tagIds : []).forEach((tid) => {
        const targetId = `tag:${tid}`;
        if (!nextById.has(targetId)) return;
        addEdge(nodeId, targetId, 'thematic');
        tagUsageCounts.set(targetId, (tagUsageCounts.get(targetId) || 0) + 1);
      });
    };

    folders.forEach((folder) => {
      const nodeId = `folder:${folder.id}`;
      if (folder.parentId) addEdge(nodeId, `folder:${folder.parentId}`, 'structural');
      connectTags(nodeId, folder.tagIds);
    });

    notes.forEach((note) => {
      const nodeId = `note:${note.id}`;
      if (note.folderId) addEdge(nodeId, `folder:${note.folderId}`, 'structural');
      connectTags(nodeId, note.tagIds);
    });

    workspaces.forEach((project) => {
      const nodeId = `workspace:${project.id}`;
      (Array.isArray(project.folderIds) ? project.folderIds : []).forEach((fid) => addEdge(nodeId, `folder:${fid}`, 'structural'));
      (Array.isArray(project.noteIds) ? project.noteIds : []).forEach((nid) => addEdge(nodeId, `note:${nid}`, 'structural'));
      (Array.isArray(project.relatedBookIds) ? project.relatedBookIds : []).forEach((bid) => addEdge(nodeId, `book:${bid}`, 'structural'));
      (Array.isArray(project.links) ? project.links : []).forEach((link) => {
        if (link?.type === 'book' && link.id) addEdge(nodeId, `book:${link.id}`, 'structural');
      });
      connectTags(nodeId, project.tagIds);
    });

    books.forEach((book) => {
      const nodeId = `book:${book.id}`;
      (Array.isArray(book.folderIds) ? book.folderIds : []).forEach((fid) => addEdge(nodeId, `folder:${fid}`, 'structural'));
      (Array.isArray(book.noteIds) ? book.noteIds : []).forEach((nid) => addEdge(nodeId, `note:${nid}`, 'structural'));
      if (book.repasoNoteId) addEdge(nodeId, `note:${book.repasoNoteId}`, 'structural');
      connectTags(nodeId, book.tagIds);
    });

    nextNodes.forEach((node) => {
      const meta = NODE_META[node.type];
      if (node.type === 'tag') node.tagCount = tagUsageCounts.get(node.id) || 0;
      node.radius = meta.baseRadius + Math.min(8, Math.sqrt(node.degree) * 1.6);
    });

    const nextAdj = new Map();
    nextNodes.forEach((node) => nextAdj.set(node.id, new Set()));
    const nextEdges = [...edgeMap.values()];
    nextEdges.forEach((edge) => {
      nextAdj.get(edge.source)?.add(edge.target);
      nextAdj.get(edge.target)?.add(edge.source);
    });

    nodes = nextNodes;
    nodeById = nextById;
    edges = nextEdges;
    adjacency = nextAdj;
  }

  function isNodeVisible(node) {
    return Boolean(node && activeTypes.has(node.type));
  }

  function visibleNodesAndEdges() {
    const vNodes = nodes.filter(isNodeVisible);
    const vEdges = edges.filter((edge) => isNodeVisible(nodeById.get(edge.source)) && isNodeVisible(nodeById.get(edge.target)));
    return { vNodes, vEdges };
  }

  function updateStats() {
    const { vNodes, vEdges } = visibleNodesAndEdges();
    statsEl.textContent = `${vNodes.length} ${vNodes.length === 1 ? 'nodo' : 'nodos'} · ${vEdges.length} ${vEdges.length === 1 ? 'conexión' : 'conexiones'}`;
    emptyState.hidden = nodes.length > 0;
  }

  /**
   * Spatial-grid repulsion + spring attraction simulation for smooth O(N) layout.
   */
  function stepSimulation(vNodes, vEdges) {
    if (alpha < 0.008 || !vNodes.length) return false;
    const cellSize = 140;
    const grid = new Map();
    for (let i = 0; i < vNodes.length; i += 1) {
      const n = vNodes[i];
      const cx = Math.floor(n.x / cellSize);
      const cy = Math.floor(n.y / cellSize);
      const key = `${cx},${cy}`;
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(n);
    }

    const repulsion = 2600;
    for (let i = 0; i < vNodes.length; i += 1) {
      const a = vNodes[i];
      const cx = Math.floor(a.x / cellSize);
      const cy = Math.floor(a.y / cellSize);
      for (let ox = -1; ox <= 1; ox += 1) {
        for (let oy = -1; oy <= 1; oy += 1) {
          const bucket = grid.get(`${cx + ox},${cy + oy}`);
          if (!bucket) continue;
          for (let j = 0; j < bucket.length; j += 1) {
            const b = bucket[j];
            if (a === b) continue;
            let dx = a.x - b.x;
            let dy = a.y - b.y;
            let distSq = dx * dx + dy * dy;
            if (distSq < 1) { dx = (Math.random() - 0.5) * 2; dy = (Math.random() - 0.5) * 2; distSq = 4; }
            const dist = Math.sqrt(distSq);
            const minDist = a.radius + b.radius + 26;
            let force = (repulsion / distSq) * alpha;
            if (dist < minDist) force += (minDist - dist) * 0.45;
            a.vx += (dx / dist) * force;
            a.vy += (dy / dist) * force;
          }
        }
      }
      // Gentle centering gravity to keep disconnected components together.
      a.vx -= a.x * 0.012 * alpha;
      a.vy -= a.y * 0.012 * alpha;
    }

    for (let i = 0; i < vEdges.length; i += 1) {
      const edge = vEdges[i];
      const a = nodeById.get(edge.source);
      const b = nodeById.get(edge.target);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const targetDist = edge.kind === 'thematic' ? 115 : 88;
      const strength = edge.kind === 'thematic' ? 0.035 : 0.06;
      const force = (dist - targetDist) * strength * alpha;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    const damping = 0.82;
    for (let i = 0; i < vNodes.length; i += 1) {
      const n = vNodes[i];
      if (n.id === dragNodeId) {
        n.vx = 0;
        n.vy = 0;
        continue;
      }
      n.vx *= damping;
      n.vy *= damping;
      const speed = Math.hypot(n.vx, n.vy);
      if (speed > 18) {
        n.vx = (n.vx / speed) * 18;
        n.vy = (n.vy / speed) * 18;
      }
      n.x += n.vx;
      n.y += n.vy;
    }

    alpha *= 0.985;
    return alpha >= 0.008;
  }

  function drawNodeShape(node, radius) {
    const { x, y, type } = node;
    ctx.beginPath();
    if (type === 'folder') {
      const w = radius * 2.1;
      const h = radius * 1.6;
      const left = x - w / 2;
      const top = y - h / 2;
      ctx.roundRect(left, top + 2, w, h - 2, 4);
    } else if (type === 'workspace') {
      const s = radius * 1.85;
      ctx.roundRect(x - s / 2, y - s / 2, s, s, 5);
    } else if (type === 'book') {
      const w = radius * 1.6;
      const h = radius * 2.05;
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 4);
    } else if (type === 'tag') {
      ctx.moveTo(x, y - radius * 1.15);
      ctx.lineTo(x + radius * 1.15, y);
      ctx.lineTo(x, y + radius * 1.15);
      ctx.lineTo(x - radius * 1.15, y);
      ctx.closePath();
    } else {
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
  }

  function draw() {
    const { vNodes, vEdges } = visibleNodesAndEdges();
    const stillMoving = stepSimulation(vNodes, vEdges);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    ctx.save();
    ctx.translate(width / 2 + view.x, height / 2 + view.y);
    ctx.scale(view.scale, view.scale);

    const focusId = hoveredId || selectedId;
    const focusNeighbors = focusId ? (adjacency.get(focusId) || new Set()) : null;

    // Draw edges
    for (let i = 0; i < vEdges.length; i += 1) {
      const edge = vEdges[i];
      const a = nodeById.get(edge.source);
      const b = nodeById.get(edge.target);
      const isHighlighted = focusId && (edge.source === focusId || edge.target === focusId);

      ctx.beginPath();
      ctx.setLineDash(edge.kind === 'thematic' ? [5 / view.scale, 5 / view.scale] : []);
      if (focusId) {
        ctx.strokeStyle = isHighlighted
          ? (edge.kind === 'thematic' ? 'rgba(244, 114, 182, 0.92)' : 'rgba(139, 213, 165, 0.9)')
          : 'rgba(255, 255, 255, 0.045)';
        ctx.lineWidth = (isHighlighted ? 2.1 : 1) / view.scale;
      } else {
        ctx.strokeStyle = edge.kind === 'thematic' ? 'rgba(244, 114, 182, 0.34)' : 'rgba(210, 230, 224, 0.22)';
        ctx.lineWidth = 1.2 / view.scale;
      }
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    const showAllLabels = view.scale >= 0.55 && vNodes.length <= 140;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const fontSize = Math.max(9.5, Math.min(12.5, 11.5 / Math.sqrt(view.scale)));
    ctx.font = `600 ${fontSize}px system-ui, sans-serif`;

    // Pass 1: Draw all node shapes
    for (let i = 0; i < vNodes.length; i += 1) {
      const node = vNodes[i];
      const meta = NODE_META[node.type];
      const isFocus = node.id === focusId;
      const isNeighbor = focusNeighbors ? focusNeighbors.has(node.id) : false;
      const dimmed = Boolean(focusId && !isFocus && !isNeighbor);

      ctx.globalAlpha = dimmed ? 0.16 : 1;
      drawNodeShape(node, node.radius);
      ctx.fillStyle = meta.color;
      ctx.fill();

      if (isFocus || node.id === selectedId) {
        ctx.lineWidth = 2.6 / view.scale;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      } else {
        ctx.lineWidth = 1.1 / view.scale;
        ctx.strokeStyle = 'rgba(10, 20, 21, 0.65)';
        ctx.stroke();
      }
    }

    // Pass 2: Draw all labels on top of node shapes
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.2 / view.scale;
    ctx.strokeStyle = 'rgba(20, 32, 33, 0.88)';
    const deferredLabels = [];
    for (let i = 0; i < vNodes.length; i += 1) {
      const node = vNodes[i];
      const isFocus = node.id === focusId;
      const isNeighbor = focusNeighbors ? focusNeighbors.has(node.id) : false;
      if (!showAllLabels && !isFocus && !isNeighbor) continue;
      if (isFocus) {
        deferredLabels.push(node);
        continue;
      }
      const dimmed = Boolean(focusId && !isFocus && !isNeighbor);
      ctx.globalAlpha = dimmed ? 0.35 : 1;
      const raw = node.type === 'tag' && node.tagCount ? `${node.title} (${node.tagCount})` : node.title;
      const label = raw.length > 24 ? `${raw.slice(0, 23)}…` : raw;
      const labelY = node.y + node.radius + 4 / view.scale;
      ctx.strokeText(label, node.x, labelY);
      ctx.fillStyle = '#eef5f2';
      ctx.fillText(label, node.x, labelY);
    }
    for (let i = 0; i < deferredLabels.length; i += 1) {
      const node = deferredLabels[i];
      ctx.globalAlpha = 1;
      const raw = node.type === 'tag' && node.tagCount ? `${node.title} (${node.tagCount})` : node.title;
      const labelY = node.y + node.radius + 4 / view.scale;
      ctx.strokeText(raw, node.x, labelY);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(raw, node.x, labelY);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    if (stillMoving || dragNodeId) {
      rafId = requestAnimationFrame(draw);
    } else {
      rafId = 0;
    }
  }

  function scheduleDraw(reheatAlpha = 0) {
    if (reheatAlpha > alpha) alpha = reheatAlpha;
    if (!rafId) rafId = requestAnimationFrame(draw);
  }

  function screenToWorld(sx, sy) {
    return {
      x: (sx - width / 2 - view.x) / view.scale,
      y: (sy - height / 2 - view.y) / view.scale
    };
  }

  function findNodeAt(sx, sy) {
    const world = screenToWorld(sx, sy);
    const { vNodes } = visibleNodesAndEdges();
    for (let i = vNodes.length - 1; i >= 0; i -= 1) {
      const node = vNodes[i];
      const hitRadius = node.radius + 6 / view.scale;
      if (Math.hypot(world.x - node.x, world.y - node.y) <= hitRadius) return node;
    }
    return null;
  }

  function centerOnNode(node) {
    if (!node) return;
    if (view.scale < 1) view.scale = 1.05;
    view.x = -node.x * view.scale;
    view.y = -node.y * view.scale;
    scheduleDraw();
  }

  function fitView() {
    const { vNodes } = visibleNodesAndEdges();
    if (!vNodes.length) {
      view = { x: 0, y: 0, scale: 1 };
      scheduleDraw();
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    vNodes.forEach((n) => {
      minX = Math.min(minX, n.x - n.radius);
      maxX = Math.max(maxX, n.x + n.radius);
      minY = Math.min(minY, n.y - n.radius);
      maxY = Math.max(maxY, n.y + n.radius);
    });
    const spanX = Math.max(120, maxX - minX + 120);
    const spanY = Math.max(120, maxY - minY + 140);
    const scale = Math.max(0.28, Math.min(1.35, Math.min(width / spanX, height / spanY)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    view = { x: -cx * scale, y: -cy * scale, scale };
    scheduleDraw();
  }

  function selectNode(nodeId) {
    selectedId = nodeId || null;
    const node = selectedId ? nodeById.get(selectedId) : null;
    if (!node || !isNodeVisible(node)) {
      selectedId = null;
      inspector.hidden = true;
      scheduleDraw();
      return;
    }

    const meta = NODE_META[node.type];
    inspectorType.textContent = meta.label;
    inspectorType.style.color = meta.color;
    inspectorTitle.textContent = node.title;

    const neighbors = [...(adjacency.get(node.id) || [])]
      .map((id) => nodeById.get(id))
      .filter((item) => item && isNodeVisible(item))
      .sort((a, b) => a.type.localeCompare(b.type) || a.title.localeCompare(b.title, 'es'));

    inspectorMeta.textContent = node.type === 'tag'
      ? `${node.tagCount || neighbors.length} ${(node.tagCount || neighbors.length) === 1 ? 'elemento asociado' : 'elementos asociados'}`
      : `${neighbors.length} ${neighbors.length === 1 ? 'conexión directa' : 'conexiones directas'}`;

    inspectorRelations.replaceChildren();
    neighbors.slice(0, 30).forEach((neighbor) => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'graph-rel-chip';
      const dot = document.createElement('i');
      dot.className = `dot dot-${neighbor.type}`;
      const text = document.createElement('span');
      text.textContent = neighbor.title;
      chip.append(dot, text);
      chip.addEventListener('click', () => {
        selectNode(neighbor.id);
        centerOnNode(neighbor);
      });
      inspectorRelations.append(chip);
    });

    const hasUrl = Boolean(node.url);
    inspectorOpen.hidden = !hasUrl;
    if (inspectorOpen.parentElement) inspectorOpen.parentElement.hidden = !hasUrl;
    inspectorOpen.onclick = () => {
      if (node.url) location.assign(node.url);
    };
    inspector.hidden = false;
    scheduleDraw();
  }

  function renderSearchDropdown() {
    const raw = searchInput.value.trim().toLocaleLowerCase('es');
    searchResults.replaceChildren();
    if (!raw) { searchResults.hidden = true; return; }
    const tagOnly = raw.startsWith('#');
    const query = tagOnly ? raw.slice(1).trim() : raw;
    const matches = nodes.filter((node) => {
      if (!isNodeVisible(node)) return false;
      if (tagOnly) return node.type === 'tag' && (!query || node.rawName.toLocaleLowerCase('es').includes(query));
      return node.title.toLocaleLowerCase('es').includes(query);
    }).slice(0, 14);

    if (!matches.length) {
      const empty = document.createElement('div');
      empty.className = 'graph-search-item';
      empty.textContent = 'Sin coincidencias';
      searchResults.append(empty);
      searchResults.hidden = false;
      return;
    }

    matches.forEach((node) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'graph-search-item';
      const name = document.createElement('strong');
      name.textContent = node.title;
      const type = document.createElement('small');
      type.textContent = NODE_META[node.type].label;
      btn.append(name, type);
      btn.addEventListener('click', () => {
        searchResults.hidden = true;
        selectNode(node.id);
        centerOnNode(node);
      });
      searchResults.append(btn);
    });
    searchResults.hidden = false;
  }

  function resizeCanvas() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    scheduleDraw();
  }

  async function reloadGraph(shouldFit = false) {
    const previousPositions = new Map(nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
    const stored = await chrome.storage.local.get(['notebookWorkspace', 'workspaceProjectsV1', 'studyNotebooksV1']);
    buildGraphFromStorage(stored, previousPositions);
    updateStats();
    if (selectedId && !nodeById.has(selectedId)) selectNode(null);
    else if (selectedId) selectNode(selectedId);
    alpha = previousPositions.size ? 0.35 : 1;
    if (shouldFit) {
      for (let i = 0; i < 65; i += 1) {
        const { vNodes, vEdges } = visibleNodesAndEdges();
        stepSimulation(vNodes, vEdges);
      }
      fitView();
    } else {
      scheduleDraw(0.35);
    }
  }

  // Event listeners
  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    pointerDownPos = { x: event.clientX, y: event.clientY };
    lastPointerPos = { x: event.clientX, y: event.clientY };
    didDrag = false;
    const hit = findNodeAt(event.clientX, event.clientY);
    if (hit) {
      dragNodeId = hit.id;
      scheduleDraw(0.2);
    } else {
      isPanning = true;
      canvas.classList.add('is-panning');
    }
  });

  canvas.addEventListener('pointermove', (event) => {
    const dx = event.clientX - lastPointerPos.x;
    const dy = event.clientY - lastPointerPos.y;
    lastPointerPos = { x: event.clientX, y: event.clientY };
    if (Math.hypot(event.clientX - pointerDownPos.x, event.clientY - pointerDownPos.y) > 4) didDrag = true;

    if (dragNodeId) {
      const node = nodeById.get(dragNodeId);
      if (node) {
        node.x += dx / view.scale;
        node.y += dy / view.scale;
        scheduleDraw(0.15);
      }
      tooltip.hidden = true;
      return;
    }
    if (isPanning) {
      view.x += dx;
      view.y += dy;
      tooltip.hidden = true;
      scheduleDraw();
      return;
    }

    const hit = findNodeAt(event.clientX, event.clientY);
    const nextHover = hit ? hit.id : null;
    if (nextHover !== hoveredId) {
      hoveredId = nextHover;
      canvas.classList.toggle('is-hovering', Boolean(hit));
      scheduleDraw();
    }
    if (hit) {
      tooltip.textContent = hit.type === 'tag' ? `${hit.title} (${hit.tagCount || 0})` : `${hit.title} · ${NODE_META[hit.type].label}`;
      tooltip.style.left = `${Math.min(window.innerWidth - 270, event.clientX + 14)}px`;
      tooltip.style.top = `${Math.min(window.innerHeight - 44, event.clientY + 14)}px`;
      tooltip.hidden = false;
    } else {
      tooltip.hidden = true;
    }
  });

  const endPointer = (event) => {
    if (dragNodeId && !didDrag) {
      selectNode(dragNodeId);
    } else if (isPanning && !didDrag) {
      selectNode(null);
    }
    dragNodeId = null;
    isPanning = false;
    canvas.classList.remove('is-panning');
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    const nextScale = Math.max(0.2, Math.min(3.2, view.scale * factor));
    const ratio = nextScale / view.scale;
    const cx = event.clientX - width / 2;
    const cy = event.clientY - height / 2;
    view.x = cx - (cx - view.x) * ratio;
    view.y = cy - (cy - view.y) * ratio;
    view.scale = nextScale;
    scheduleDraw();
  }, { passive: false });

  filterButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.type;
      if (activeTypes.has(type)) activeTypes.delete(type);
      else activeTypes.add(type);
      const isActive = activeTypes.has(type);
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
      updateStats();
      if (selectedId && !isNodeVisible(nodeById.get(selectedId))) selectNode(null);
      scheduleDraw(0.25);
    });
  });

  searchInput.addEventListener('input', renderSearchDropdown);
  searchInput.addEventListener('focus', renderSearchDropdown);
  document.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('.graph-search-wrap')) searchResults.hidden = true;
  });

  inspectorClose.addEventListener('click', () => selectNode(null));
  document.getElementById('graph-zoom-in').addEventListener('click', () => {
    view.scale = Math.min(3.2, view.scale * 1.2);
    scheduleDraw();
  });
  document.getElementById('graph-zoom-out').addEventListener('click', () => {
    view.scale = Math.max(0.2, view.scale * 0.82);
    scheduleDraw();
  });
  document.getElementById('graph-fit').addEventListener('click', fitView);
  document.getElementById('graph-reheat').addEventListener('click', () => scheduleDraw(0.95));

  window.addEventListener('resize', resizeCanvas);
  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.notebookWorkspace || changes.workspaceProjectsV1 || changes.studyNotebooksV1) {
        reloadGraph(false).catch(() => {});
      }
    });
  }

  resizeCanvas();
  reloadGraph(true).catch(() => {});
})();
