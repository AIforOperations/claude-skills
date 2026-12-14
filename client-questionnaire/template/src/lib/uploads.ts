// Server side of an upload: checks a stored file against the rules and lists it in
// files.json. Called by the browser after its upload returns and by the blob store's
// completion callback; both calls are safe together because adding is idempotent by path.

import {
  ALLOWED_TYPES,
  FileCapError,
  LIMIT_TEXT,
  MAX_FILE_BYTES,
  MAX_FILES_PER_ITEM,
  cleanDisplayName,
  filesForItem,
  extensionOf,
  parseUploadPath,
  sniffMatches,
  type FilesDocument,
  type StoredFile,
} from "@/lib/files";
import { storedPersonName } from "@/lib/person_name";
import { UPLOAD_TOKEN_MS } from "@/lib/upload_limits";
import { addFileEntry, deleteUpload, inspectUpload, readFiles, removeFileEntry, uploadExists } from "@/lib/storage";

export class UploadRefused extends Error {
  constructor(
    message: string,
    readonly status: number = 400,
  ) {
    super(message);
  }
}

// The display name keeps the person's own spelling, but must end in the stored file's
// extension, so a download is never saved under a different type.
export function displayNameFor(rawName: unknown, fileName: string, ext: string): string {
  const name = typeof rawName === "string" ? cleanDisplayName(rawName) : "";
  if (name && extensionOf(name) === ext) return name;
  return fileName;
}

// deleteOnRefuse: the browser's own call deletes a refused file and shows the reason. The
// store's callback passes false, so when it arrives first the file is still there for the
// browser's call to inspect, refuse with the real reason, and delete.
// by: the uploader's sign-in name. The browser's call takes it from the session; the store's
// callback has no session and takes it from the token payload this server wrote.
export async function recordUpload(
  pathname: unknown,
  rawName: unknown,
  { deleteOnRefuse = true, now = new Date(), by = null }: { deleteOnRefuse?: boolean; now?: Date; by?: string | null } = {},
): Promise<FilesDocument> {
  const parsed = parseUploadPath(pathname);
  if (!parsed) throw new UploadRefused("Unknown file.");
  const path = pathname as string;
  const refuse = async (message: string, status = 400): Promise<never> => {
    if (deleteOnRefuse) await deleteUpload(path);
    throw new UploadRefused(message, status);
  };
  const stored = await inspectUpload(path);
  if (!stored) throw new UploadRefused("The file did not arrive. Try again.", 404);
  if (stored.size <= 0) await refuse("This file is empty.");
  if (stored.size > MAX_FILE_BYTES) {
    // The real size cap: always deleted, whoever reports it, the store's callback included.
    // The browser refuses files over the cap before they leave the page, so an oversize blob
    // only comes from a client that skipped that check, and nobody waits for its reason.
    await deleteUpload(path);
    throw new UploadRefused(LIMIT_TEXT.tooBig);
  }
  if (!sniffMatches(parsed.ext, stored.head)) {
    await refuse("The contents of this file do not match its type. Save it again as the type it says and retry.");
  }
  const entry: StoredFile = {
    itemId: parsed.itemId,
    name: displayNameFor(rawName, parsed.fileName, parsed.ext),
    size: stored.size,
    type: ALLOWED_TYPES[parsed.ext],
    pathname: path,
    uploadedAt: now.toISOString(),
  };
  const uploader = storedPersonName(by);
  if (uploader) entry.by = uploader;
  let doc: FilesDocument;
  try {
    doc = await addFileEntry(entry, now);
  } catch (err) {
    if (err instanceof FileCapError) await refuse(LIMIT_TEXT.itemFull, 409);
    throw err;
  }
  // A Remove can delete the bytes between the check above and the add (a late callback).
  // If the file is gone now, take the entry out again so no row points at nothing.
  if (!(await uploadExists(path))) {
    await removeFileEntry(path, now);
    throw new UploadRefused("This file was removed.", 410);
  }
  return doc;
}

export function parseJson(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// Checks run before the browser may upload straight to the store. The store itself then
// enforces the size cap and the one content type the token allows.
// First line only. The store does not apply the token's size cap to a multipart upload, so
// a multipart request is refused here and the page always sends one put. The flag is not
// signed into the token, though, so a client can still upload multipart with a single-put
// token. The real cap is in recordUpload: the completion callback deletes any stored blob
// over the cap and never lists it (on staging a deliberate bypass 1 MB over the cap was gone
// in 1.7 s).
export async function checkBeforeToken(pathname: string, clientPayload: string | null, multipart = false, by: string | null = null) {
  const parsed = parseUploadPath(pathname);
  if (!parsed) throw new UploadRefused("Unknown file.");
  if (multipart) throw new UploadRefused("Upload the file in one piece.");
  const payload = parseJson(clientPayload);
  const size = payload.size;
  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) throw new UploadRefused("This file is empty.");
  if (size > MAX_FILE_BYTES) throw new UploadRefused(LIMIT_TEXT.tooBig);
  const doc = await readFiles();
  if (filesForItem(doc.files, parsed.itemId).length >= MAX_FILES_PER_ITEM) {
    throw new UploadRefused(LIMIT_TEXT.itemFull, 409);
  }
  return {
    allowedContentTypes: [ALLOWED_TYPES[parsed.ext]],
    maximumSizeInBytes: MAX_FILE_BYTES,
    addRandomSuffix: false,
    allowOverwrite: false,
    validUntil: Date.now() + UPLOAD_TOKEN_MS,
    // The store hands this back, signed, to the completion callback, which has no session.
    tokenPayload: JSON.stringify({ name: typeof payload.name === "string" ? payload.name.slice(0, 300) : "", ...(by ? { by } : {}) }),
  };
}
