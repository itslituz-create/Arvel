(() => {
  const byId = (id) => document.getElementById(id);
  const syncDialog = byId('supabase-sync-dialog');
  const signInDialog = byId('supabase-sync-signin-dialog');
  const signUpDialog = byId('supabase-sync-signup-dialog');
  if (!syncDialog || !signInDialog || !signUpDialog || typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;

  const headerBtn = byId('supabase-sync-header-btn');
  const fabBtn = byId('supabase-sync-fab');
  const syncCloseBtn = byId('supabase-sync-close');
  const signInCloseBtn = byId('supabase-signin-close');
  const signUpCloseBtn = byId('supabase-signup-close');
  const modalDot = byId('supabase-sync-modal-dot');
  const stateLabel = byId('supabase-sync-state-label');
  const lastTimeLabel = byId('supabase-sync-last-time');
  const accountLine = byId('supabase-sync-account-line');
  const errorLine = byId('supabase-sync-error-line');
  const connectedActions = byId('supabase-sync-connected-actions');
  const syncNowBtn = byId('supabase-sync-now-btn');
  const signOutBtn = byId('supabase-sync-signout-btn');
  const syncFeedback = byId('supabase-sync-feedback');

  const signInForm = byId('supabase-signin-form');
  const signInEmail = byId('supabase-signin-email');
  const signInPassword = byId('supabase-signin-password');
  const signInSubmit = byId('supabase-signin-submit');
  const signInFeedback = byId('supabase-signin-feedback');
  const goSignUpBtn = byId('supabase-go-signup');

  const signUpForm = byId('supabase-signup-form');
  const signUpEmail = byId('supabase-signup-email');
  const signUpPassword = byId('supabase-signup-password');
  const signUpSubmit = byId('supabase-signup-submit');
  const signUpFeedback = byId('supabase-signup-feedback');
  const goSignInBtn = byId('supabase-go-signin');

  let busy = false;
  let lastStatus = null;

  function sendSyncMessage(payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(payload, (response) => {
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message));
        else if (response?.error) reject(new Error(response.error));
        else resolve(response);
      });
    });
  }

  function setFeedback(target, message = '', isError = false) {
    if (!target) return;
    target.textContent = message;
    target.classList.toggle('is-error', isError);
  }

  function formatSyncTimestamp(ts) {
    if (!ts) return 'Nunca sincronizado';
    try {
      return `Última sync: ${new Intl.DateTimeFormat('es-MX', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(ts))}`;
    } catch (_error) {
      return 'Sincronizado';
    }
  }

  function setDotState(state) {
    document.querySelectorAll('[data-sync-dot]').forEach((dot) => { dot.dataset.state = state; });
    if (modalDot) modalDot.dataset.state = state;
  }

  function closeAllSyncDialogs() {
    if (syncDialog.open) syncDialog.close();
    if (signInDialog.open) signInDialog.close();
    if (signUpDialog.open) signUpDialog.close();
  }

  function applyStatus(status) {
    if (!status) return;
    lastStatus = status;

    const signedIn = Boolean(status.signedIn);
    connectedActions.hidden = !signedIn;
    syncNowBtn.hidden = !signedIn;
    accountLine.hidden = !signedIn;
    if (signedIn) {
      accountLine.textContent = `Conectado como ${status.email || 'usuario'}`;
    }

    const hasError = Boolean(status.lastStatus === 'error' && status.lastError);
    errorLine.hidden = !hasError;
    errorLine.textContent = hasError ? status.lastError : '';

    lastTimeLabel.textContent = formatSyncTimestamp(status.lastSyncAt);

    if (busy) {
      setDotState('syncing');
      stateLabel.textContent = 'Sincronizando…';
    } else if (hasError) {
      setDotState('error');
      stateLabel.textContent = 'Error de sincronización';
    } else if (signedIn) {
      setDotState(status.lastSyncAt ? 'synced' : 'ready');
      stateLabel.textContent = status.lastSyncAt ? 'Sincronizado' : 'Conectado';
    } else {
      setDotState(status.configured ? 'ready' : 'idle');
      stateLabel.textContent = 'Sesión no iniciada';
    }
  }

  function setBusy(nextBusy) {
    busy = nextBusy;
    [signInSubmit, signUpSubmit, syncNowBtn, signOutBtn].forEach((btn) => {
      if (btn) btn.disabled = nextBusy;
    });
    if (nextBusy) setDotState('syncing');
  }

  async function refreshStatus() {
    try {
      const status = await sendSyncMessage({ type: 'SUPABASE_SYNC_GET_STATUS' });
      applyStatus(status);
      return status;
    } catch (_error) {
      return null;
    }
  }

  function showDialogOnly(targetDialog) {
    closeAllSyncDialogs();
    if (!targetDialog.open) targetDialog.showModal();
  }

  async function openSyncEntry(event) {
    event?.stopPropagation();
    setFeedback(syncFeedback, '');
    setFeedback(signInFeedback, '');
    setFeedback(signUpFeedback, '');

    if (lastStatus?.signedIn) {
      showDialogOnly(syncDialog);
      const status = await refreshStatus();
      if (status && !status.signedIn) showDialogOnly(signInDialog);
    } else {
      showDialogOnly(signInDialog);
      signInEmail.focus();
      const status = await refreshStatus();
      if (status?.signedIn) showDialogOnly(syncDialog);
    }
  }

  headerBtn?.addEventListener('click', openSyncEntry);
  fabBtn?.addEventListener('click', openSyncEntry);

  syncCloseBtn?.addEventListener('click', () => syncDialog.close());
  signInCloseBtn?.addEventListener('click', () => signInDialog.close());
  signUpCloseBtn?.addEventListener('click', () => signUpDialog.close());

  [syncDialog, signInDialog, signUpDialog].forEach((dlg) => {
    dlg.addEventListener('click', (event) => {
      if (event.target === dlg) dlg.close();
    });
  });

  goSignUpBtn?.addEventListener('click', () => {
    setFeedback(signInFeedback, '');
    setFeedback(signUpFeedback, '');
    if (signInEmail.value.trim() && !signUpEmail.value.trim()) {
      signUpEmail.value = signInEmail.value.trim();
    }
    showDialogOnly(signUpDialog);
    signUpEmail.focus();
  });

  goSignInBtn?.addEventListener('click', () => {
    setFeedback(signInFeedback, '');
    setFeedback(signUpFeedback, '');
    if (signUpEmail.value.trim() && !signInEmail.value.trim()) {
      signInEmail.value = signUpEmail.value.trim();
    }
    showDialogOnly(signInDialog);
    signInEmail.focus();
  });

  signInForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFeedback(signInFeedback, '');
    const email = signInEmail.value.trim();
    const password = signInPassword.value;
    if (!email || !password) {
      setFeedback(signInFeedback, 'Escribe tu correo electrónico y contraseña.', true);
      return;
    }
    setBusy(true);
    try {
      const res = await sendSyncMessage({ type: 'SUPABASE_SYNC_SIGN_IN', email, password });
      signInPassword.value = '';
      applyStatus(res.status);
      showDialogOnly(syncDialog);
      const s = res.syncResult;
      setFeedback(syncFeedback, s
        ? `Sincronización inicial completa (${s.pushedEntities} subidos, ${s.pulledEntities} descargados).`
        : 'Sesión iniciada.');
    } catch (error) {
      setFeedback(signInFeedback, error.message || 'No se pudo iniciar sesión.', true);
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  });

  signUpForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFeedback(signUpFeedback, '');
    const email = signUpEmail.value.trim();
    const password = signUpPassword.value;
    if (!email || !password) {
      setFeedback(signUpFeedback, 'Escribe tu correo electrónico y contraseña.', true);
      return;
    }
    setBusy(true);
    try {
      const res = await sendSyncMessage({ type: 'SUPABASE_SYNC_SIGN_UP', email, password });
      signUpPassword.value = '';
      applyStatus(res.status);
      if (res.needsEmailConfirmation) {
        setFeedback(signUpFeedback, 'Cuenta creada. Revisa tu correo para confirmar y luego inicia sesión.');
      } else {
        showDialogOnly(syncDialog);
        const s = res.syncResult;
        setFeedback(syncFeedback, s
          ? `Cuenta creada y sincronizada (${s.pushedEntities} subidos, ${s.pulledEntities} descargados).`
          : 'Cuenta creada y conectada.');
      }
    } catch (error) {
      setFeedback(signUpFeedback, error.message || 'No se pudo crear la cuenta.', true);
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  });

  syncNowBtn.addEventListener('click', async () => {
    setFeedback(syncFeedback, '');
    setBusy(true);
    stateLabel.textContent = 'Sincronizando…';
    try {
      const res = await sendSyncMessage({ type: 'SUPABASE_SYNC_NOW', reason: 'manual' });
      applyStatus(res.status);
      const s = res.syncResult;
      setFeedback(syncFeedback, s
        ? `Sincronizado · ↑ ${s.pushedEntities + s.pushedStates} / ↓ ${s.pulledEntities + s.pulledStates} cambios · Adjuntos ↑${s.uploadedAttachments}/↓${s.downloadedAttachments}.`
        : 'Sincronización completada.');
    } catch (error) {
      setFeedback(syncFeedback, error.message || 'No se pudo completar la sincronización.', true);
      await refreshStatus();
    } finally {
      setBusy(false);
    }
  });

  signOutBtn.addEventListener('click', async () => {
    setFeedback(syncFeedback, '');
    setBusy(true);
    try {
      const res = await sendSyncMessage({ type: 'SUPABASE_SYNC_SIGN_OUT' });
      applyStatus(res.status);
      showDialogOnly(signInDialog);
      setFeedback(signInFeedback, 'Sesión cerrada en este navegador.');
    } catch (error) {
      setFeedback(syncFeedback, error.message || 'No se pudo cerrar sesión.', true);
    } finally {
      setBusy(false);
    }
  });

  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes.supabaseSyncMetaV1 || changes.supabaseSyncSessionV1 || changes.supabaseSyncConfigV1) {
        void refreshStatus();
      }
    });
  }

  void refreshStatus();
})();
