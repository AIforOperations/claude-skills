import { BlobError, BlobNotFoundError, BlobPreconditionFailedError, del, get, head, put } from "@vercel/blob";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import path from "node:path";
import {
  emptyDocument,
  mergeDocument,
  parseDocument,
  recordActivity,
  recordAnswered,
  type AnswersDocument,
  type AnswerValues,
} from "@/lib/answers";
import {
  MAX_FILES_PER_ITEM,
  addFileToDocument,
  emptyFilesDocument,
  parseFilesDocument,
  parseUploadPath,
  removeFileFromDocument,
  type FilesDocument,
  type StoredFile,
} from "@/lib/files";

// Two JSON documents, each written on its own: answers.json (the answers and the activity
// log, in the shape it had before attachments) and files.json (the list of attached files).
// Code older than attachments only knows answers.json, so it can never drop the file list,
// and an answer save never contends with a file write. Think twice before adding a key to
// answers.json: old code still running behind Skew Protection rewrites it without unknown
// keys. `by` (who saved each answer) lives there all the same, because it has to change in
// the same conditional write as the value it describes; a save from a tab still on older
// code drops it, and each later save writes it again for the fields it touches.

// `valid` is the minimum shape a stored document must have; anything less is an error.
type JsonDoc<T> = {
  pathname: string;
  parse: (input: unknown) => T;
  empty: () => T;
  valid: (input: Record<string, unknown>) => boolean;
};

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const ANSWERS: JsonDoc<AnswersDocument> = {
  pathname: "answers.json",
  parse: parseDocument,
  empty: emptyDocument,
  valid: (d) => isPlainObject(d.values),
};
const FILES: JsonDoc<FilesDocument> = {
  pathname: "files.json",
  parse: parseFilesDocument,
  empty: emptyFilesDocument,
  valid: (d) => Array.isArray(d.files),
};

// A stored document that exists but cannot be read. Thrown instead of treating it as empty,
// so a write can never replace every answer with one new value.
export class UnreadableDocumentError extends Error {}

// Without a blob token, a development server keeps the documents in .data/ and uploaded
// files under .data/uploads/ (gitignored). Production always uses the private blob store
// and fails loudly when the token is missing.
export function localFileMode(): boolean {
  // `npm run dev` never touches the client's answers, even with the live token in .env.
  if (process.env.NODE_ENV === "development" && process.env.USE_LIVE_STORE !== "yes") return true;
  if (process.env.BLOB_READ_WRITE_TOKEN) return false;
  if (process.env.NODE_ENV === "production" && process.env.VERCEL) {
    throw new Error("BLOB_READ_WRITE_TOKEN is not set");
  }
  return true;
}

function dataDir(): string {
  return path.join(process.cwd(), ".data");
}

function parseStrict<T>(doc: JsonDoc<T>, text: string): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new UnreadableDocumentError(`${doc.pathname} is not valid JSON`);
  }
  if (!isPlainObject(parsed) || !doc.valid(parsed)) {
    throw new UnreadableDocumentError(`${doc.pathname} is not a document`);
  }
  return doc.parse(parsed);
}

async function readLocal<T>(doc: JsonDoc<T>): Promise<T> {
  let text: string;
  try {
    text = await readFile(path.join(dataDir(), doc.pathname), "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return doc.empty();
    throw err;
  }
  return parseStrict(doc, text);
}

// Write to a temporary file and rename, so a reader never sees half a document.
async function writeLocal<T>(doc: JsonDoc<T>, value: T): Promise<void> {
  const full = path.join(dataDir(), doc.pathname);
  await mkdir(path.dirname(full), { recursive: true });
  const tmp = `${full}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), "utf8");
  await rename(tmp, full);
}

// Local mode runs in one process, so a promise chain per document serializes every
// read-change-write.
const localQueues = new Map<string, Promise<unknown>>();
function withLocalLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = localQueues.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  localQueues.set(key, run.catch(() => undefined));
  return run;
}

// A cached read comes back with a weak tag (W/"..."); the conditional write only accepts the
// strong form, so every save after the first cached read failed until this strip.
function strongEtag(etag: string | null | undefined): string | null {
  if (!etag) return null;
  const strong = etag.replace(/^W\//, "");
  return strong || null;
}

async function readStored<T>(doc: JsonDoc<T>): Promise<{ value: T; etag: string | null }> {
  let result;
  try {
    result = await get(doc.pathname, { access: "private", useCache: false });
  } catch (err) {
    if (err instanceof BlobNotFoundError) return { value: doc.empty(), etag: null };
    throw err;
  }
  if (!result) return { value: doc.empty(), etag: null };
  if (result.statusCode !== 200) throw new UnreadableDocumentError(`${doc.pathname} read returned ${result.statusCode}`);
  const text = await new Response(result.stream).text();
  return { value: parseStrict(doc, text), etag: strongEtag(result.blob.etag) };
}

async function readDoc<T>(doc: JsonDoc<T>): Promise<T> {
  if (localFileMode()) return readLocal(doc);
  return (await readStored(doc)).value;
}

// A conditional write that lost to another writer. Under load the store sometimes answers
// "The conditional request cannot succeed due to a conflicting operation against this
// resource" instead of a precondition failure; it means the same thing, so it is retried.
function isClash(err: unknown): boolean {
  if (err instanceof BlobPreconditionFailedError) return true;
  return err instanceof BlobError && /already exists|conflicting operation/i.test(err.message);
}

// The browser's file record and the store's upload callback can arrive together, so a
// write may clash a few times before it lands.
const MAX_ATTEMPTS = 6;

// Read, change, write. A conditional write (ifMatch, or no-overwrite for the first write)
// catches a concurrent writer; on a clash the change is applied again to the fresh copy,
// so neither side loses anything. When the change returns the same object, nothing is
// written.
async function updateDoc<T>(doc: JsonDoc<T>, change: (current: T) => T): Promise<T> {
  if (localFileMode()) {
    return withLocalLock(doc.pathname, async () => {
      const current = await readLocal(doc);
      const next = change(current);
      if (next !== current) await writeLocal(doc, next);
      return next;
    });
  }
  let lastError: unknown = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    // After a clash, wait a short random time so writers that clashed do not meet again.
    if (attempt > 0) await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 60 * attempt) + 10));
    const { value, etag } = await readStored(doc);
    const next = change(value);
    if (next === value) return value;
    try {
      await put(doc.pathname, JSON.stringify(next), {
        access: "private",
        addRandomSuffix: false,
        contentType: "application/json",
        cacheControlMaxAge: 60,
        ...(etag ? { ifMatch: etag, allowOverwrite: true } : { allowOverwrite: false }),
      });
      return next;
    } catch (err) {
      if (isClash(err)) {
        lastError = err;
        continue;
      }
      throw err;
    }
  }
  throw lastError ?? new Error(`Could not save ${doc.pathname}`);
}

export async function readAnswers(): Promise<AnswersDocument> {
  return readDoc(ANSWERS);
}

// Activity rides in the same document. It is carried across saves and, when the route asks
// for it (track), the answered fields are logged too.
// `name` is the signed-in person; it is written beside each saved field (see mergeBy), inside
// the same read-change-write, so a clash redoes values and names together on the fresh copy.
export async function saveAnswers(
  patch: AnswerValues,
  now: Date = new Date(),
  track = false,
  name: string | null = null,
): Promise<AnswersDocument> {
  return updateDoc(ANSWERS, (doc) => {
    const merged = mergeDocument(doc, patch, now, name);
    const carried = doc.activity ? { ...merged, activity: doc.activity } : merged;
    return track ? recordAnswered(carried, patch, now) : carried;
  });
}

export async function saveActivity(
  kind: "opened" | "seen" | "pdf",
  now: Date = new Date(),
  name: string | null = null,
): Promise<AnswersDocument> {
  return updateDoc(ANSWERS, (doc) => recordActivity(doc, kind, now, name));
}

export async function readFiles(): Promise<FilesDocument> {
  return readDoc(FILES);
}

export async function addFileEntry(file: StoredFile, now: Date = new Date()): Promise<FilesDocument> {
  return updateDoc(FILES, (doc) => addFileToDocument(doc, file, MAX_FILES_PER_ITEM, now));
}

export async function removeFileEntry(pathname: string, now: Date = new Date()): Promise<FilesDocument> {
  return updateDoc(FILES, (doc) => removeFileFromDocument(doc, pathname, now));
}

// File bytes. Every function below takes a pathname that parseUploadPath accepted; the
// local helpers check that again before touching the disk.

function localUploadPath(pathname: string): string {
  if (!parseUploadPath(pathname)) throw new Error("Bad upload path");
  const uploads = path.join(dataDir(), "uploads");
  const full = path.resolve(dataDir(), pathname);
  if (!full.startsWith(uploads + path.sep)) throw new Error("Bad upload path");
  return full;
}

export async function writeLocalUpload(pathname: string, bytes: Uint8Array): Promise<void> {
  const full = localUploadPath(pathname);
  await mkdir(path.dirname(full), { recursive: true });
  // "wx": never replace a file that is already there.
  await writeFile(full, bytes, { flag: "wx" });
}

export type StoredObject = { size: number; head: Uint8Array };

// Enough to find the table in an HTML export that opens with a long style block.
const SNIFF_BYTES = 64 * 1024;

async function readHead(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < SNIFF_BYTES) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(Math.min(total, SNIFF_BYTES));
  let offset = 0;
  for (const c of chunks) {
    const take = Math.min(c.length, out.length - offset);
    out.set(c.subarray(0, take), offset);
    offset += take;
    if (offset >= out.length) break;
  }
  return out;
}

// The real size and first bytes of a stored file, from the store itself, never from the
// browser. Null when there is no such file.
export async function inspectUpload(pathname: string): Promise<StoredObject | null> {
  if (localFileMode()) {
    const full = localUploadPath(pathname);
    try {
      const info = await stat(full);
      const fh = await open(full, "r");
      try {
        const buf = new Uint8Array(Math.min(SNIFF_BYTES, info.size));
        await fh.read(buf, 0, buf.length, 0);
        return { size: info.size, head: buf };
      } finally {
        await fh.close();
      }
    } catch {
      return null;
    }
  }
  let result;
  try {
    result = await get(pathname, { access: "private", useCache: false });
  } catch (err) {
    if (err instanceof BlobNotFoundError) return null;
    throw err;
  }
  if (!result || result.statusCode !== 200) return null;
  return { size: result.blob.size, head: await readHead(result.stream) };
}

export async function uploadExists(pathname: string): Promise<boolean> {
  if (localFileMode()) {
    try {
      await stat(localUploadPath(pathname));
      return true;
    } catch {
      return false;
    }
  }
  try {
    await head(pathname);
    return true;
  } catch (err) {
    if (err instanceof BlobNotFoundError) return false;
    throw err;
  }
}

export async function deleteUpload(pathname: string): Promise<void> {
  if (!parseUploadPath(pathname)) return;
  if (localFileMode()) {
    await rm(localUploadPath(pathname), { force: true });
    return;
  }
  try {
    await del(pathname);
  } catch (err) {
    if (err instanceof BlobNotFoundError) return;
    throw err;
  }
}

export async function openUpload(pathname: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number } | null> {
  if (localFileMode()) {
    const full = localUploadPath(pathname);
    try {
      const info = await stat(full);
      const stream = Readable.toWeb(createReadStream(full)) as ReadableStream<Uint8Array>;
      return { stream, size: info.size };
    } catch {
      return null;
    }
  }
  let result;
  try {
    result = await get(pathname, { access: "private", useCache: false });
  } catch (err) {
    if (err instanceof BlobNotFoundError) return null;
    throw err;
  }
  if (!result || result.statusCode !== 200) return null;
  return { stream: result.stream, size: result.blob.size };
}
