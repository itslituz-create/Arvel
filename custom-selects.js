(() => {
  let active = null;
  const menu = document.createElement('dialog');
  menu.className = 'extension-select-menu';
  menu.setAttribute('aria-label', 'Opciones');
  const optionsHost = document.createElement('div');
  optionsHost.className = 'extension-select-options';
  optionsHost.setAttribute('role', 'listbox');
  menu.append(optionsHost);
  document.body.append(menu);

  function sync(control) {
    const { select, button } = control;
    const selectedOption = select.options[select.selectedIndex];
    button.textContent = selectedOption?.textContent?.trim() || select.getAttribute('data-placeholder') || 'Selecciona una opción';
    button.disabled = select.disabled;
    button.title = selectedOption?.textContent?.trim() || '';
    button.setAttribute('aria-label', select.getAttribute('aria-label') || select.closest('label')?.childNodes?.[0]?.textContent?.trim() || selectedOption?.textContent?.trim() || 'Seleccionar');
    button.setAttribute('aria-expanded', String(active === control && menu.open));
  }

  function place(control) {
    const rect = control.button.getBoundingClientRect();
    menu.style.width = `${Math.min(Math.max(rect.width, 170), window.innerWidth - 24)}px`;
    menu.style.maxHeight = `${Math.max(100, Math.min(330, window.innerHeight - 24))}px`;
    const height = Math.min(menu.scrollHeight, 330, window.innerHeight - 24);
    const top = rect.bottom + height + 6 <= window.innerHeight ? rect.bottom + 5 : Math.max(12, rect.top - height - 5);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - menu.offsetWidth - 12));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  function render(control) {
    optionsHost.replaceChildren();
    const hideEmpty = control.select.dataset.hideEmptyOption === 'true';
    const fragment = document.createDocumentFragment();
    [...control.select.options].forEach((option, index) => {
      if (hideEmpty && option.value === '') return;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'extension-select-option';
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.selected));
      item.disabled = option.disabled;
      item.textContent = option.textContent.trim() || '—';
      item.addEventListener('click', () => {
        control.select.selectedIndex = hideEmpty && option.selected ? 0 : index;
        close();
        control.select.dispatchEvent(new Event('input', { bubbles: true }));
        control.select.dispatchEvent(new Event('change', { bubbles: true }));
        sync(control);
        control.button.focus();
      });
      fragment.append(item);
    });
    optionsHost.append(fragment);
  }

  function open(control) {
    if (active === control && menu.open) { close(); return; }
    if (menu.open) menu.close();
    active = control;
    sync(control);
    render(control);
    menu.showModal();
    sync(control);
    place(control);
    optionsHost.querySelector('[aria-selected="true"]:not(:disabled)')?.focus();
    if (!optionsHost.contains(document.activeElement)) optionsHost.querySelector('button:not(:disabled)')?.focus();
  }

  function close() {
    if (menu.open) menu.close();
    if (active) sync(active);
    active = null;
  }

  function enhance(select) {
    if (select.dataset.customSelectReady || select.multiple || select.hidden || select.getAttribute('aria-hidden') === 'true' || select.closest('.todo-hidden-relations,.workspace-tab-native-select')) return;
    select.dataset.customSelectReady = 'true';
    const wrapper = document.createElement('span');
    wrapper.className = 'extension-select';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'extension-select-trigger';
    button.setAttribute('aria-haspopup', 'listbox');
    const listId = 'extension-select-options';
    button.setAttribute('aria-controls', listId);
    optionsHost.id = listId;
    wrapper.append(button);
    select.before(wrapper);
    wrapper.append(select);
    select.classList.add('extension-select-source');
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    const control = { select, button, wrapper };
    button.addEventListener('click', event => { event.preventDefault(); open(control); });
    button.setAttribute('role', 'combobox');
    button.addEventListener('keydown', event => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) { event.preventDefault(); open(control); }
    });
    select.addEventListener('change', () => sync(control));
    select.addEventListener('input', () => sync(control));
    select.form?.addEventListener('reset', () => requestAnimationFrame(() => sync(control)));
    new MutationObserver(() => sync(control)).observe(select, { childList: true, subtree: true, attributes: true, characterData: true });
    sync(control);
    select._extensionSelectControl = control;
  }

  function scan(root = document) { root.querySelectorAll('select').forEach(enhance); }
  window.refreshExtensionSelects = () => { scan(); document.querySelectorAll('select').forEach(select => { if (select._extensionSelectControl) sync(select._extensionSelectControl); }); };
  menu.addEventListener('cancel', event => { event.preventDefault(); close(); });
  menu.addEventListener('click', event => { event.stopPropagation(); if (event.target === menu) close(); });
  window.addEventListener('resize', () => { if (menu.open && active) place(active); });
  window.addEventListener('scroll', () => { if (menu.open && active) place(active); }, true);
  scan();
  new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(node => { if (node.nodeType === Node.ELEMENT_NODE) { if (node.matches?.('select')) enhance(node); scan(node); } }))).observe(document.documentElement, { childList: true, subtree: true });
})();
