import { SpaceClient, personalspace, type AccountAgent } from '@atproto/lex-space';
import type { DidString } from '@atproto/lex-client';
import { l } from '@atproto/lex';
import { cc } from '../lexicons/index.js';

export type NotesSession = {
  did: string;
  fetchHandler: (path: string, init?: RequestInit) => Promise<Response>;
};

export type NoteRecord = {
  rkey: string;
  cid: string;
  uri?: string;
  value: cc.coffeencode.drive.doc.Main;
};

const atDatetime = (value: string) => value as l.DatetimeString;

function agentFor(session: NotesSession): AccountAgent {
  return {
    did: session.did as DidString,
    fetchHandler: (path, init) => session.fetchHandler(path, init),
  };
}

function xrpcErrorName(error: unknown) {
  const value = error && typeof error === 'object'
    ? (error as { error?: unknown }).error
    : undefined;
  return typeof value === 'string' ? value : '';
}

function isSpaceMissing(error: unknown) {
  return xrpcErrorName(error) === 'SpaceNotFound';
}

export function openDriveSpace(session: NotesSession) {
  return SpaceClient.openSpace(
    cc.coffeencode.drive.main,
    { authority: session.did as DidString, skey: 'self' },
    { agent: agentFor(session) },
  );
}

const driveSpacePromises = new WeakMap<NotesSession, Promise<ReturnType<typeof openDriveSpace>>>();

// The first write creates the writer's personal drive Space. Cache the creation
// promise per session so a quick first autosave cannot race the creation flow.
async function ensureDriveSpace(session: NotesSession) {
  const cached = driveSpacePromises.get(session);
  if (cached) return cached;
  const pending = (async () => {
    try {
      return await SpaceClient.createSpace(agentFor(session), cc.coffeencode.drive.main, {
        policy: personalspace.policy.$build({}),
      });
    } catch (error) {
      if (xrpcErrorName(error) !== 'SpaceAlreadyExists') throw error;
      return openDriveSpace(session);
    }
  })();
  driveSpacePromises.set(session, pending);
  try {
    return await pending;
  } catch (error) {
    driveSpacePromises.delete(session);
    throw error;
  }
}

export function buildNoteRecord(input: {
  title: string;
  content: string;
  createdAt: string;
  updatedAt?: string;
}) {
  return cc.coffeencode.drive.doc.$build({
    title: input.title,
    content: input.content,
    createdAt: atDatetime(input.createdAt),
    ...(input.updatedAt ? { updatedAt: atDatetime(input.updatedAt) } : {}),
  });
}

export async function listNotes(session: NotesSession): Promise<NoteRecord[]> {
  const space = openDriveSpace(session);
  try {
    const records: NoteRecord[] = [];
    for await (const record of space.listAll(cc.coffeencode.drive.doc.$type)) {
      if (!record.valid) continue;
      records.push({
        rkey: record.rkey,
        cid: record.cid,
        uri: `at:space/${session.did}/cc.coffeencode.drive/self/${session.did}/cc.coffeencode.drive.doc/${record.rkey}`,
        value: record.value,
      });
    }
    records.sort((a, b) =>
      (Date.parse(b.value.updatedAt || b.value.createdAt) || 0)
      - (Date.parse(a.value.updatedAt || a.value.createdAt) || 0));
    return records;
  } catch (error) {
    if (isSpaceMissing(error)) return [];
    throw error;
  }
}

export async function getNote(session: NotesSession, rkey: string): Promise<NoteRecord | undefined> {
  const space = openDriveSpace(session);
  try {
    const record = await space.get(cc.coffeencode.drive.doc.$type, { rkey });
    return {
      rkey,
      cid: record.cid,
      uri: record.uri,
      value: record.value,
    };
  } catch (error) {
    if (isSpaceMissing(error) || xrpcErrorName(error) === 'RecordNotFound') return undefined;
    throw error;
  }
}

export async function createNote(session: NotesSession, input: { title: string; content: string }) {
  const space = await ensureDriveSpace(session);
  const now = new Date().toISOString();
  const result = await space.create(buildNoteRecord({
    title: input.title,
    content: input.content,
    createdAt: now,
    updatedAt: now,
  }));
  return {
    ...result,
    rkey: result.uri.split('/').pop() || '',
    createdAt: now,
  };
}

export async function putNote(session: NotesSession, rkey: string, input: {
  title: string;
  content: string;
  createdAt: string;
}) {
  const space = await ensureDriveSpace(session);
  return space.put(buildNoteRecord({
    title: input.title,
    content: input.content,
    createdAt: input.createdAt,
    updatedAt: new Date().toISOString(),
  }), { rkey });
}

export async function deleteNote(session: NotesSession, rkey: string) {
  const space = openDriveSpace(session);
  await space.delete(cc.coffeencode.drive.doc.$type, { rkey });
}

export type UploadedImage = {
  canonicalUri: string;
  cid: string;
  mimeType: string;
};

function blobCid(blob: unknown): string | undefined {
  if (!blob || typeof blob !== 'object') return undefined;
  const ref = (blob as { ref?: unknown }).ref;
  if (!ref || typeof ref !== 'object') return undefined;
  const link = (ref as { $link?: unknown }).$link;
  if (typeof link === 'string') return link;
  const slash = (ref as { '/'?: unknown })['/'];
  return typeof slash === 'string' ? slash : undefined;
}

export async function uploadImage(session: NotesSession, file: File): Promise<UploadedImage> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.');
  if (file.size > 2_000_000) throw new Error('Images must be 2 MB or smaller.');
  const response = await session.fetchHandler('/xrpc/com.atproto.repo.uploadBlob', {
    method: 'POST',
    headers: { 'Content-Type': file.type },
    body: file,
  });
  const payload = await response.json().catch(() => null) as { blob?: unknown; error?: string; message?: string } | null;
  if (!response.ok) {
    const detail = [payload?.error, payload?.message].filter(Boolean).join(': ');
    if (response.status === 401 || response.status === 403) {
      throw new Error('Your account has not granted image upload permission. Sign out and back in to approve the updated permissions.');
    }
    throw new Error(detail || `Image upload failed (${response.status}).`);
  }
  const cid = blobCid(payload?.blob);
  if (!cid) throw new Error('The account provider did not return an uploaded image.');
  return {
    canonicalUri: `atblob://${session.did}/${cid}`,
    cid,
    mimeType: file.type,
  };
}

export async function fetchImageBlob(session: NotesSession, canonicalUri: string): Promise<Blob> {
  const match = canonicalUri.match(/^atblob:\/\/(did:[^/]+)\/([^/?#]+)$/);
  if (!match || match[1] !== session.did) throw new Error('Unsupported image reference.');
  const space = openDriveSpace(session);
  const result = await space.getBlob({ cid: match[2] });
  const body = result.body as unknown;
  if (body instanceof Blob) return body;
  if (body instanceof Uint8Array) return new Blob([body as unknown as BlobPart]);
  if (body instanceof ArrayBuffer) return new Blob([body]);
  throw new Error('The account provider returned an unreadable image.');
}
