import {
  BrowserOAuthClient,
  OAuthCallbackError,
  type OAuthClientMetadataInput,
  type OAuthSession,
} from '@atproto/oauth-client-browser';
import { buildAtprotoLoopbackClientMetadata } from '@atproto/oauth-types';
import clientMetadataJson from '../../media/oauth-client-metadata.json';
import {
  createNote,
  deleteNote,
  fetchImageBlob,
  getNote,
  listNotes,
  putNote,
  uploadImage,
  type NoteRecord,
  type NotesSession,
} from './spaces';
import { MarkdownDocumentEditor } from './editor';

const clientMetadata = clientMetadataJson as OAuthClientMetadataInput;
const base = (window as unknown as { CC_NOTES_BASE?: string }).CC_NOTES_BASE
  || (window.location.pathname === '/docs' || window.location.pathname.startsWith('/docs/') ? '/docs' : '');
const appPath = base && window.location.pathname.startsWith(base)
  ? window.location.pathname.slice(base.length) || '/'
  : window.location.pathname;

type Session = Pick<OAuthSession, 'did' | 'fetchHandler' | 'signOut'>;

let client: BrowserOAuthClient | undefined;
let session: Session | undefined;
let initializationError: unknown;
let callbackState: string | null | undefined;

function errorMessage(error: unknown) {
  if (error instanceof OAuthCallbackError) {
    return error.params.get('error_description') || error.message || 'Sign-in was canceled or could not be completed.';
  }
  return error instanceof Error ? error.message : 'An unexpected error occurred.';
}

function safeReturnPath(value: string | null | undefined) {
  const fallback = `${base}/app`;
  if (!value || !value.startsWith('/') || value.startsWith('//')) return fallback;
  try {
    const target = new URL(value, window.location.origin);
    if (target.origin !== window.location.origin) return fallback;
    if (target.pathname !== fallback && !target.pathname.startsWith(`${fallback}/`)) return fallback;
    return target.pathname;
  } catch {
    return fallback;
  }
}

function appUrl(rkey?: string) {
  return `${base}/app${rkey ? `/${encodeURIComponent(rkey)}` : ''}`;
}

function productionDriveHost() {
  return window.location.origin === 'https://drive.coffeencode.cc';
}

function centralAuthUrl() {
  const params = new URLSearchParams(window.location.search);
  const url = new URL('https://coffeencode.cc/auth');
  url.searchParams.set('service', 'drive');
  url.searchParams.set('driveReturnTo', safeReturnPath(params.get('returnTo')));
  return url;
}

function authHandoffRequest(): { input: string; create: boolean } | { error: string } | undefined {
  const params = new URLSearchParams(window.location.search);
  if (params.get('auto') !== '1') return undefined;
  const handle = (params.get('handle') || '').trim();
  const provider = (params.get('provider') || '').trim().toLowerCase();
  const create = ['1', 'true', 'yes'].includes((params.get('create') || '').toLowerCase());
  if (provider) {
    if (!['coffee', 'coffeencode', 'account.coffeencode.cc'].includes(provider)) {
      return { error: 'That sign-in provider is not supported for C&C Notes.' };
    }
    return { input: 'https://account.coffeencode.cc', create };
  }
  if (handle) return { input: handle, create };
  return { error: 'The drive sign-in handoff did not include an account.' };
}

function qs<T extends HTMLElement>(selector: string, root: ParentNode = document): T | undefined {
  return root.querySelector<T>(selector) || undefined;
}

function setText(selector: string, value: string) {
  const element = qs<HTMLElement>(selector);
  if (element) element.textContent = value;
}

const loopbackHost = window.location.hostname === 'localhost'
  || window.location.hostname === '127.0.0.1'
  || window.location.hostname === '[::1]';

function loopbackClientMetadata() {
  const origin = new URL(window.location.origin);
  if (origin.hostname === 'localhost') origin.hostname = '127.0.0.1';
  const redirectUri = `${origin.origin}${base}/auth`;
  return buildAtprotoLoopbackClientMetadata({
    scope: typeof clientMetadata.scope === 'string' ? clientMetadata.scope : 'atproto',
    redirect_uris: [redirectUri],
  });
}

try {
  client = new BrowserOAuthClient({
    // AT Protocol OAuth servers supply deterministic loopback client metadata
    // for local development. Build it explicitly: the library's inferred value
    // includes the current path in the client ID, which loopback client IDs do
    // not allow. Production uses the deployed discoverable client.
    clientMetadata: loopbackHost ? loopbackClientMetadata() : clientMetadata,
    handleResolver: 'https://bsky.social',
    onSessionDeleted: (did) => {
      if (session?.did === did) session = undefined;
      renderAuthState();
    },
  });
} catch (error) {
  initializationError = error;
}

const oauthReady = (async () => {
  if (!client) return;
  try {
    const initialized = await client.init();
    if (initialized) {
      session = initialized.session;
      if ('state' in initialized) callbackState = initialized.state;
    }
  } catch (error) {
    initializationError = error;
  }
})();

function renderAuthState() {
  const signedIn = qs<HTMLElement>('[data-auth-signed-in]');
  const form = qs<HTMLFormElement>('[data-auth-form]');
  const error = qs<HTMLElement>('[data-auth-error]');
  const notice = qs<HTMLElement>('[data-auth-notice]');
  if (signedIn) signedIn.hidden = !session;
  if (form) form.hidden = Boolean(session);
  if (session) setText('[data-auth-account-name]', session.did);
  if (initializationError && error) {
    error.hidden = false;
    error.textContent = `Sign-in could not initialize: ${errorMessage(initializationError)}`;
  }
  if (notice && clientMetadata.client_id) {
    try {
      const expectedOrigin = new URL(clientMetadata.client_id).origin;
      if (!loopbackHost && window.location.origin !== expectedOrigin) {
        notice.hidden = false;
        notice.textContent = `OAuth is configured for ${expectedOrigin}. The editor interface can be previewed here, but sign-in requires the deployed origin.`;
      }
    } catch { /* invalid metadata is surfaced by initialization */ }
  }
}

async function signOut() {
  const active = session;
  session = undefined;
  if (active) await active.signOut().catch(() => undefined);
  if (appPath.startsWith('/app')) window.location.assign(`${base}/auth?state=signed-out`);
  else window.location.reload();
}

async function initializeAuthPage() {
  const form = qs<HTMLFormElement>('[data-auth-form]');
  if (!form) return;
  await oauthReady;
  renderAuthState();

  if (callbackState !== undefined && session) {
    window.location.replace(safeReturnPath(callbackState));
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const handoff = authHandoffRequest();

  // Production authentication starts on the central Coffee & Code auth page.
  // This page remains the OAuth callback and the secure handoff endpoint; the
  // callback itself is already complete by the time `oauthReady` resolves.
  if (productionDriveHost()
    && !session
    && !initializationError
    && params.get('direct') !== '1'
    && params.get('auto') !== '1') {
    window.location.replace(centralAuthUrl().toString());
    return;
  }

  const startSignIn = async (identifier: string, create = false, button?: HTMLButtonElement | null) => {
    if (!client) return;
    const error = qs<HTMLElement>('[data-auth-error]');
    if (error) { error.hidden = true; error.textContent = ''; }
    if (button) { button.disabled = true; button.textContent = 'Redirecting…'; }
    try {
      const returnTo = safeReturnPath(new URLSearchParams(window.location.search).get('returnTo'));
      await client.signInRedirect(identifier, {
        state: returnTo,
        scope: typeof clientMetadata.scope === 'string' ? clientMetadata.scope : undefined,
        ...(create ? { prompt: 'create' as const } : {}),
      });
    } catch (error) {
      if (error instanceof Error && /redirect/i.test(error.message)) {
        // signInRedirect is typed as never; some browsers surface navigation as
        // an interruption rather than a clean promise rejection.
        return;
      }
      const target = qs<HTMLElement>('[data-auth-error]');
      if (target) {
        target.hidden = false;
        target.textContent = errorMessage(error);
      }
      if (button) { button.disabled = false; button.textContent = 'Continue'; }
    }
  };

  const input = qs<HTMLInputElement>('#auth-handle', form);
  const handedHandle = new URLSearchParams(window.location.search).get('handle')?.trim();
  if (input && handedHandle) input.value = handedHandle;

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    const identifier = input?.value.trim() || '';
    if (!identifier) return;
    await startSignIn(identifier, false, button);
  });

  if (handoff && !session) {
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if ('error' in handoff) {
      const target = qs<HTMLElement>('[data-auth-error]');
      if (target) {
        target.hidden = false;
        target.textContent = handoff.error;
      }
    } else {
      await startSignIn(handoff.input, handoff.create, button);
    }
  }

  document.querySelectorAll<HTMLButtonElement>('[data-sign-out]').forEach((button) => {
    button.addEventListener('click', () => void signOut());
  });
}

type CurrentNote = {
  rkey: string;
  cid: string;
  createdAt: string;
  updatedAt?: string;
  title: string;
  editor: MarkdownDocumentEditor;
  version: number;
  dirty: boolean;
  deleted: boolean;
};

let notes: NoteRecord[] = [];
let current: CurrentNote | undefined;
let openToken = 0;
let openChain: Promise<unknown> = Promise.resolve();
let saveTimer: number | undefined;
let saveChain: Promise<void> = Promise.resolve();

function elements() {
  return {
    loading: qs<HTMLElement>('[data-app-loading]'),
    gate: qs<HTMLElement>('[data-app-gate]'),
    shell: qs<HTMLElement>('[data-notes-shell]'),
    list: qs<HTMLElement>('[data-note-list]'),
    sidebarStatus: qs<HTMLElement>('[data-sidebar-status]'),
    empty: qs<HTMLElement>('[data-empty-workspace]'),
    workspace: qs<HTMLElement>('[data-document-workspace]'),
    title: qs<HTMLInputElement>('[data-document-title]'),
    crumb: qs<HTMLElement>('[data-crumb-title]'),
    saveStatus: qs<HTMLElement>('[data-save-status]'),
    editorMount: qs<HTMLElement>('[data-editor-mount]'),
    editorNotice: qs<HTMLElement>('[data-editor-notice]'),
    search: qs<HTMLInputElement>('[data-note-search]'),
    accountLabel: qs<HTMLElement>('[data-account-label]'),
    accountChip: qs<HTMLElement>('[data-account-chip]'),
    sidebar: qs<HTMLElement>('[data-sidebar]'),
    scrim: qs<HTMLElement>('[data-sidebar-scrim]'),
  };
}

function backupKey(did: string, rkey: string) {
  return `cc-notes:backup:${did}:${rkey}`;
}

function writeBackup() {
  if (!session || !current) return;
  try {
    localStorage.setItem(backupKey(session.did, current.rkey), JSON.stringify({
      savedAt: Date.now(),
      title: current.title,
      content: current.editor.markdown(),
    }));
  } catch { /* local backup is best-effort */ }
}

function clearBackup(rkey: string) {
  if (!session) return;
  try { localStorage.removeItem(backupKey(session.did, rkey)); } catch { /* cache only */ }
}

function readBackup(rkey: string) {
  if (!session) return undefined;
  try {
    const parsed = JSON.parse(localStorage.getItem(backupKey(session.did, rkey)) || 'null') as {
      savedAt?: unknown; title?: unknown; content?: unknown;
    } | null;
    if (!parsed || typeof parsed.savedAt !== 'number' || typeof parsed.content !== 'string') return undefined;
    return {
      savedAt: parsed.savedAt,
      title: typeof parsed.title === 'string' ? parsed.title : undefined,
      content: parsed.content,
    };
  } catch {
    return undefined;
  }
}

function setSaveStatus(text: string, state?: 'saving' | 'saved' | 'error' | 'dirty') {
  const { saveStatus } = elements();
  if (!saveStatus) return;
  saveStatus.textContent = text;
  if (state) saveStatus.dataset.state = state;
  else delete saveStatus.dataset.state;
}

function noteUpdatedTime(note: NoteRecord) {
  return Date.parse(note.value.updatedAt || note.value.createdAt) || 0;
}

function formatNoteDate(value: string) {
  const time = Date.parse(value);
  if (!time) return 'Undated';
  const date = new Date(time);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

function renderNoteList() {
  const { list, sidebarStatus, search } = elements();
  if (!list) return;
  const filter = (search?.value || '').trim().toLowerCase();
  const visible = notes.filter((note) => {
    if (!filter) return true;
    return note.value.title.toLowerCase().includes(filter) || note.value.content.toLowerCase().includes(filter);
  });
  list.replaceChildren();
  for (const note of visible) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.rkey = note.rkey;
    if (current?.rkey === note.rkey) button.setAttribute('aria-current', 'page');
    const title = document.createElement('strong');
    title.textContent = note.value.title || 'Untitled note';
    const detail = document.createElement('small');
    const plain = note.value.content.replace(/[#*_`>\[\]()!-]/g, '').replace(/\s+/g, ' ').trim();
    detail.textContent = `${formatNoteDate(note.value.updatedAt || note.value.createdAt)} — ${plain.slice(0, 70) || 'Empty note'}`;
    button.append(title, detail);
    button.addEventListener('click', () => {
      void requestOpenNote(note.rkey).then((opened) => {
        if (opened) history.pushState({}, '', appUrl(note.rkey));
      });
      closeSidebar();
    });
    list.append(button);
  }
  if (sidebarStatus) {
    sidebarStatus.textContent = visible.length
      ? `${visible.length} note${visible.length === 1 ? '' : 's'}`
      : filter ? 'No notes match that search.' : 'No notes yet.';
  }
}

function upsertNoteInList(rkey: string, title: string, content: string, createdAt: string, updatedAt: string, cid?: string) {
  const existing = notes.find((note) => note.rkey === rkey);
  const value = {
    $type: 'cc.coffeencode.drive.doc' as const,
    title,
    content,
    createdAt: createdAt as never,
    updatedAt: updatedAt as never,
  };
  if (existing) {
    existing.value = value;
    if (cid) existing.cid = cid;
  } else {
    notes.unshift({
      rkey,
      cid: cid || '',
      value,
    });
  }
  notes.sort((a, b) => noteUpdatedTime(b) - noteUpdatedTime(a));
  renderNoteList();
}

async function refreshNotes() {
  if (!session) return;
  const { sidebarStatus } = elements();
  if (sidebarStatus) sidebarStatus.textContent = 'Loading notes…';
  try {
    notes = await listNotes(session);
    renderNoteList();
  } catch (error) {
    if (sidebarStatus) sidebarStatus.textContent = errorMessage(error);
  }
}

function showEditorNotice(message?: string) {
  const { editorNotice } = elements();
  if (!editorNotice) return;
  editorNotice.hidden = !message;
  editorNotice.textContent = message || '';
}

async function prepareEditorWithImages(noteContent: string, editor: MarkdownDocumentEditor) {
  if (!session) return noteContent;
  const canonicalUris = editor.canonicalImageUris(noteContent);
  const blobs = new Map<string, Blob>();
  await Promise.all(canonicalUris.map(async (uri) => {
    try {
      blobs.set(uri, await fetchImageBlob(session!, uri));
    } catch {
      // Keep the canonical reference in the document even when the image cannot
      // currently be fetched; a broken image is preferable to data loss.
    }
  }));
  return editor.prepareMarkdownForDisplay(noteContent, (uri) => {
    const blob = blobs.get(uri);
    return blob ? editor.displayUrlForCanonical(uri, blob) : undefined;
  });
}

function restoreNoteUrl(note: CurrentNote) {
  const path = appUrl(note.rkey);
  if (window.location.pathname !== path) history.pushState({}, '', path);
}

async function openNote(rkey: string): Promise<boolean> {
  if (!session) return false;
  const token = ++openToken;
  const el = elements();
  if (!el.editorMount || !el.title || !el.workspace || !el.empty) return false;
  setSaveStatus('Opening…', 'saving');
  showEditorNotice();
  try {
    const record = await getNote(session, rkey);
    if (token !== openToken || !session) return false;
    if (!record) {
      if (current) restoreNoteUrl(current);
      setSaveStatus('Not found', 'error');
      showEditorNotice('That note could not be found in your drive.');
      return false;
    }

    const previous = current;
    if (previous) {
      // Detach the editor before flushing so late change events cannot enqueue
      // another save, then flush that exact note object rather than whichever
      // note happens to be current when the chained save runs.
      current = undefined;
      const flushed = await flushSave(previous);
      if (!flushed) {
        // Do not destroy the only in-memory copy of unsaved work. Keep the note
        // active, restore its URL if navigation already changed it, and retry
        // while the editor remains available.
        current = previous;
        restoreNoteUrl(previous);
        setSaveStatus('Save failed — staying on this note', 'error');
        if (previous.dirty && !previous.deleted) queueSave(5000, previous);
        return false;
      }
      await previous.editor.destroy();
    }
    if (token !== openToken) return false;

    const editor = new MarkdownDocumentEditor(el.editorMount, {
      onMarkdownChanged: () => {
        if (!current || current.rkey !== rkey) return;
        current.version += 1;
        current.dirty = true;
        setSaveStatus('Unsaved changes', 'dirty');
        writeBackup();
        queueSave();
      },
    });

    let content = record.value.content;
    let title = record.value.title;
    const backup = readBackup(rkey);
    const recordTime = Date.parse(record.value.updatedAt || record.value.createdAt) || 0;
    const restoredBackup = Boolean(
      backup && backup.savedAt > recordTime
      && (backup.content !== record.value.content || (typeof backup.title === 'string' && backup.title !== record.value.title)),
    );
    if (backup && restoredBackup) {
      content = backup.content;
      title = typeof backup.title === 'string' ? backup.title : title;
      showEditorNotice('Restored an unsaved local backup from this browser. It will sync automatically.');
    }

    const displayContent = await prepareEditorWithImages(content, editor);
    if (token !== openToken) {
      await editor.destroy();
      return false;
    }
    await editor.create(displayContent);
    if (token !== openToken) {
      await editor.destroy();
      return false;
    }

    current = {
      rkey,
      cid: record.cid,
      createdAt: record.value.createdAt,
      updatedAt: record.value.updatedAt,
      title,
      editor,
      version: 0,
      dirty: restoredBackup,
      deleted: false,
    };
    el.empty.hidden = true;
    el.workspace.hidden = false;
    el.title.value = title;
    if (el.crumb) el.crumb.textContent = title || 'Untitled note';
    setSaveStatus(restoredBackup ? 'Restored backup' : 'Saved', restoredBackup ? 'dirty' : 'saved');
    renderNoteList();
    if (restoredBackup) queueSave();
    return true;
  } catch (error) {
    if (current) restoreNoteUrl(current);
    setSaveStatus('Could not open note', 'error');
    showEditorNotice(errorMessage(error));
    return false;
  }
}

// Serialize note switches. Concurrent opens can otherwise interleave around
// the asynchronous flush/destroy steps and destroy an editor belonging to a
// newer navigation.
function requestOpenNote(rkey: string) {
  const run = openChain.then(() => openNote(rkey));
  openChain = run.catch(() => undefined);
  return run;
}

function requestCloseNote() {
  const run = openChain.then(async () => {
    const note = current;
    current = undefined;
    if (note) {
      const flushed = await flushSave(note);
      if (!flushed) {
        // Keep the editor alive when its final flush fails. Restoring the note
        // (and its URL, when close came from browser navigation) is safer than
        // depending solely on best-effort localStorage backup.
        current = note;
        restoreNoteUrl(note);
        setSaveStatus('Save failed — staying on this note', 'error');
        if (note.dirty && !note.deleted) queueSave(5000, note);
        return;
      }
      await note.editor.destroy();
    }
    const el = elements();
    if (el.workspace) el.workspace.hidden = true;
    if (el.empty) el.empty.hidden = false;
    if (el.crumb) el.crumb.textContent = 'Notes';
    renderNoteList();
  });
  openChain = run.catch(() => undefined);
  return run;
}

async function saveNote(note: CurrentNote) {
  if (!session || note.deleted || !note.dirty) return;
  const version = note.version;
  const title = note.title.trim() || 'Untitled note';
  const content = note.editor.markdown();
  const updatedAt = new Date().toISOString();
  if (current === note) setSaveStatus('Saving…', 'saving');
  try {
    const result = await putNote(session, note.rkey, {
      title,
      content,
      createdAt: note.createdAt,
    });
    note.cid = result.cid;
    note.updatedAt = updatedAt;
    note.dirty = note.version !== version;
    if (current === note) {
      if (!note.dirty) setSaveStatus('Saved', 'saved');
      else setSaveStatus('Unsaved changes', 'dirty');
    }
    if (!note.dirty) clearBackup(note.rkey);
    upsertNoteInList(note.rkey, title, content, note.createdAt, updatedAt, result.cid);
  } catch (error) {
    if (current === note) setSaveStatus('Save failed — will retry', 'error');
    throw error;
  }
}

function enqueueSave(note: CurrentNote) {
  const run = saveChain.then(() => saveNote(note));
  // Keep the queue alive after a failure while still letting the caller observe
  // the rejection and decide whether a retry is appropriate.
  saveChain = run.catch(() => undefined);
  return run;
}

function queueSave(delay = 850, note = current) {
  if (!note || note.deleted) return;
  if (saveTimer) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = undefined;
    enqueueSave(note).catch((error) => {
      console.error('Could not save note:', error);
      // Retry only the same still-active note. In particular, never let a failed
      // save for one document turn into a later write to whatever document the
      // user opened next.
      if (current === note && !note.deleted) queueSave(5000, note);
    });
  }, delay);
}

async function flushSave(note = current): Promise<boolean> {
  if (saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = undefined;
  }
  if (!note) {
    await saveChain;
    return true;
  }
  try {
    await enqueueSave(note);
    return true;
  } catch (error) {
    console.error('Could not flush note save:', error);
    return false;
  }
}

async function createNewNote() {
  if (!session) return;
  setSaveStatus('Creating…', 'saving');
  try {
    const created = await createNote(session, { title: 'Untitled note', content: '' });
    if (!created.rkey) throw new Error('The account provider did not return the new note key.');
    notes.unshift({
      rkey: created.rkey,
      cid: created.cid,
      value: {
        $type: 'cc.coffeencode.drive.doc',
        title: 'Untitled note',
        content: '',
        createdAt: created.createdAt as never,
        updatedAt: created.createdAt as never,
      },
    });
    const opened = await requestOpenNote(created.rkey);
    if (opened) {
      history.pushState({}, '', appUrl(created.rkey));
      qs<HTMLInputElement>('[data-document-title]')?.select();
    }
  } catch (error) {
    setSaveStatus('Could not create note', 'error');
    window.alert(errorMessage(error));
  }
}

async function deleteCurrentNote() {
  if (!session || !current) return;
  const note = current;
  const activeSession = session;
  if (!window.confirm(`Delete “${note.title || 'Untitled note'}”? This cannot be undone.`)) return;
  setSaveStatus('Deleting…', 'saving');
  note.deleted = true;
  openToken += 1;

  const run = openChain.then(async () => {
    try {
      if (saveTimer) {
        window.clearTimeout(saveTimer);
        saveTimer = undefined;
      }
      // A save request may already be in flight. Let the serialized save queue
      // settle before deleting; newly queued writes for this note observe
      // note.deleted and become no-ops. This ordering prevents a late putRecord
      // from recreating the document after deleteRecord succeeds.
      await saveChain;
      await deleteNote(activeSession, note.rkey);
      clearBackup(note.rkey);

      const wasCurrent = current === note;
      if (wasCurrent) current = undefined;
      await note.editor.destroy();
      notes = notes.filter((item) => item.rkey !== note.rkey);

      if (wasCurrent) {
        history.pushState({}, '', appUrl());
        const el = elements();
        if (el.workspace) el.workspace.hidden = true;
        if (el.empty) el.empty.hidden = false;
        if (el.crumb) el.crumb.textContent = 'Notes';
        setSaveStatus('Ready');
      }
      renderNoteList();
    } catch (error) {
      note.deleted = false;
      if (current === note) {
        if (note.dirty) queueSave(0, note);
        setSaveStatus('Could not delete note', 'error');
      }
      window.alert(errorMessage(error));
    }
  });
  openChain = run.catch(() => undefined);
  await run;
}

function openSidebar() {
  const { sidebar, scrim } = elements();
  if (!sidebar || !scrim) return;
  sidebar.dataset.open = 'true';
  scrim.hidden = false;
}

function closeSidebar() {
  const { sidebar, scrim } = elements();
  if (!sidebar || !scrim) return;
  sidebar.dataset.open = 'false';
  scrim.hidden = true;
}

function wireAppControls() {
  document.querySelectorAll<HTMLButtonElement>('[data-new-note], [data-empty-new-note]').forEach((button) => {
    button.addEventListener('click', () => void createNewNote());
  });
  qs<HTMLButtonElement>('[data-delete-note]')?.addEventListener('click', () => void deleteCurrentNote());
  qs<HTMLInputElement>('[data-document-title]')?.addEventListener('input', (event) => {
    if (!current || !(event.target instanceof HTMLInputElement)) return;
    current.title = event.target.value;
    current.version += 1;
    current.dirty = true;
    const listed = notes.find((note) => note.rkey === current?.rkey);
    if (listed) listed.value = { ...listed.value, title: current.title };
    const { crumb } = elements();
    if (crumb) crumb.textContent = current.title || 'Untitled note';
    setSaveStatus('Unsaved changes', 'dirty');
    writeBackup();
    queueSave();
    renderNoteList();
  });
  qs<HTMLInputElement>('[data-note-search]')?.addEventListener('input', renderNoteList);
  document.querySelectorAll<HTMLButtonElement>('[data-command]').forEach((button) => {
    button.addEventListener('click', () => current?.editor.run(button.dataset.command || ''));
  });
  qs<HTMLSelectElement>('[data-block-format]')?.addEventListener('change', (event) => {
    if (!(event.target instanceof HTMLSelectElement)) return;
    current?.editor.run(event.target.value);
    event.target.value = 'paragraph';
  });
  qs<HTMLButtonElement>('[data-insert-link]')?.addEventListener('click', () => current?.editor.insertLink());
  qs<HTMLButtonElement>('[data-insert-embed]')?.addEventListener('click', () => current?.editor.insertEmbed());
  qs<HTMLButtonElement>('[data-insert-image]')?.addEventListener('click', () => qs<HTMLInputElement>('[data-image-input]')?.click());
  qs<HTMLInputElement>('[data-image-input]')?.addEventListener('change', async (event) => {
    if (!(event.target instanceof HTMLInputElement)) return;
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !session || !current) return;
    const note = current;
    setSaveStatus('Uploading image…', 'saving');
    try {
      const uploaded = await uploadImage(session, file);
      if (current !== note) {
        // Navigation may merely be waiting on this note's final flush. If that
        // flush fails, the navigation is aborted and this editor becomes active
        // again, so wait for the serialized lifecycle operation before deciding
        // whether the image genuinely has no destination.
        await openChain.catch(() => undefined);
      }
      if (current !== note) return;
      const objectUrl = URL.createObjectURL(file);
      note.editor.registerObjectUrl(objectUrl, uploaded.canonicalUri);
      note.editor.insertImage(objectUrl, file.name.replace(/\.[^.]+$/, '') || 'Image');
      note.version += 1;
      note.dirty = true;
      writeBackup();
      setSaveStatus('Unsaved changes', 'dirty');
      queueSave(850, note);
    } catch (error) {
      setSaveStatus('Image upload failed', 'error');
      window.alert(errorMessage(error));
    }
  });
  qs<HTMLButtonElement>('[data-sidebar-open]')?.addEventListener('click', openSidebar);
  qs<HTMLButtonElement>('[data-sidebar-close]')?.addEventListener('click', closeSidebar);
  qs<HTMLElement>('[data-sidebar-scrim]')?.addEventListener('click', closeSidebar);
  document.querySelectorAll<HTMLButtonElement>('[data-sign-out]').forEach((button) => {
    button.addEventListener('click', () => void signOut());
  });
  window.addEventListener('beforeunload', () => {
    if (current && saveTimer) writeBackup();
  });
  window.addEventListener('popstate', () => {
    const match = window.location.pathname.match(/\/app\/([^/]+)$/);
    if (match) void requestOpenNote(decodeURIComponent(match[1]));
    else {
      openToken += 1;
      void requestCloseNote();
    }
  });
}

async function initializeAppPage() {
  const el = elements();
  if (!el.shell) return;
  wireAppControls();
  await oauthReady;
  if (el.loading) el.loading.hidden = true;
  if (!session) {
    if (el.gate) el.gate.hidden = false;
    return;
  }
  if (el.shell) el.shell.hidden = false;
  if (el.accountLabel) el.accountLabel.textContent = session.did;
  if (el.accountChip) el.accountChip.textContent = `${session.did.slice(0, 18)}…`;
  await refreshNotes();
  const initialRkey = el.shell.dataset.initialRkey;
  if (initialRkey) await requestOpenNote(initialRkey);
}

renderAuthState();
void initializeAuthPage();
void initializeAppPage();
