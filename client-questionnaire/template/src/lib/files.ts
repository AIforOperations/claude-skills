// Attached files: what may be uploaded, how a stored file is named, and the checks that
// run on the server before a file is listed in files.json. Shared by the client (to name and
// pre-check a file) and the server (to decide). The numbers live in lib/upload_limits.ts.

import { allItems } from "@/content/questions";
import { storedPersonName } from "@/lib/person_name";
import { ALLOWED_TYPES, LIMIT_TEXT, MAX_FILE_BYTES, MAX_FILES_PER_ITEM, MAX_NAME_LENGTH } from "@/lib/upload_limits";

export { ALLOWED_TYPES, LIMIT_TEXT, MAX_FILE_BYTES, MAX_FILE_MB, MAX_FILES_PER_ITEM, MAX_NAME_LENGTH } from "@/lib/upload_limits";

export type StoredFile = {
  itemId: string;
  name: string;
  size: number;
  type: string;
  pathname: string;
  uploadedAt: string;
  // The sign-in name of the person who attached the file.
  by?: string;
};

// files.json: the list of attached files, a document of its own beside answers.json.
export type FilesDocument = {
  version: 1;
  updatedAt: string | null;
  files: StoredFile[];
};

export const ACCEPT_ATTRIBUTE = Object.keys(ALLOWED_TYPES)
  .map((e) => `.${e}`)
  .join(",");

// Items whose answer is the file itself ("Upload: main" in the markdown): an upload counts
// as done for the item's progress without writing any value.
export const FILE_ANSWER_ITEMS: ReadonlySet<string> = new Set(
  allItems()
    .filter(({ item }) => item.upload === "main")
    .map(({ item }) => item.id),
);

export const ITEM_IDS: ReadonlySet<string> = new Set(allItems().map(({ item }) => item.id));

export function extensionOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name.trim());
  return m ? m[1].toLowerCase() : "";
}

export function typeForName(name: string): string | null {
  return ALLOWED_TYPES[extensionOf(name)] ?? null;
}

// The display name kept in the document: no path, no control characters, bounded length.
export function cleanDisplayName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (clean.length <= MAX_NAME_LENGTH) return clean;
  const ext = extensionOf(clean);
  const keep = MAX_NAME_LENGTH - (ext ? ext.length + 1 : 0);
  return ext ? `${clean.slice(0, keep)}.${ext}` : clean.slice(0, MAX_NAME_LENGTH);
}

// The name used inside the storage path: ASCII letters, digits, dot, dash, underscore.
export function safeFileName(raw: string): string {
  const name = cleanDisplayName(raw);
  const ext = extensionOf(name);
  const stem = (ext ? name.slice(0, -(ext.length + 1)) : name)
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_{2,}/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 80);
  return `${stem || "file"}${ext ? `.${ext}` : ""}`;
}

const PATH_RE = /^uploads\/([a-z][a-z0-9]{0,7})\/([a-z0-9]{8,32})-([A-Za-z0-9_][A-Za-z0-9._-]{0,79}\.([a-z0-9]{1,8}))$/;

export type ParsedPath = { itemId: string; id: string; fileName: string; ext: string };

// Accepts only uploads/<known item>/<random id>-<safe name>.<allowed ext>. Anything else,
// including "..", answers.json, or an unknown item, is refused.
export function parseUploadPath(pathname: unknown): ParsedPath | null {
  if (typeof pathname !== "string" || pathname.length > 160) return null;
  const m = PATH_RE.exec(pathname);
  if (!m) return null;
  const [, itemId, id, fileName, ext] = m;
  if (!ITEM_IDS.has(itemId)) return null;
  if (!ALLOWED_TYPES[ext]) return null;
  if (fileName.includes("..")) return null;
  return { itemId, id, fileName, ext };
}

export function randomId(): string {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function buildUploadPath(itemId: string, originalName: string, id: string = randomId()): string {
  return `uploads/${itemId}/${id}-${safeFileName(originalName)}`;
}

// A check the browser runs before sending, so the person sees the reason at once.
// The server repeats every check; this one is only for speed.
export function precheckFile(itemId: string, name: string, size: number, countInItem: number): string | null {
  if (!ITEM_IDS.has(itemId)) return "This item does not take files.";
  const ext = extensionOf(name);
  if (ext === "svg") return "SVG files are not accepted. Use PNG or JPG.";
  if (ext === "html" || ext === "htm") return "Web pages are not accepted. Save the page as PDF, or export the data as xlsx or csv.";
  if (!typeForName(name)) return LIMIT_TEXT.wrongType;
  if (size <= 0) return "This file is empty.";
  if (size > MAX_FILE_BYTES) return LIMIT_TEXT.tooBig;
  if (countInItem >= MAX_FILES_PER_ITEM) return LIMIT_TEXT.itemFull;
  return null;
}

// Content check on the first bytes of the stored file. The extension must match what the
// bytes are, and nothing that a browser could treat as a web page or an SVG is accepted.
export function sniffMatches(ext: string, head: Uint8Array): boolean {
  const starts = (sig: number[], at = 0) => sig.every((b, i) => head[at + i] === b);
  const ascii = (s: string, at = 0) => starts(Array.from(s, (c) => c.charCodeAt(0)), at);
  switch (ext) {
    case "docx":
    case "zip":
      return starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06]);
    case "xlsx":
      return starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06]) || isSpreadsheetMarkup(head);
    case "xls":
      // Many ERPs export "xls" as tab-separated text or as an HTML table. Both are kept as
      // download-only files (always sent as an attachment, never shown in the browser).
      return starts([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) || isPlainText(head) || isSpreadsheetMarkup(head);
    case "doc":
      return starts([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case "pdf": {
      const window = new TextDecoder("latin1").decode(head.subarray(0, 1024));
      return window.includes("%PDF-");
    }
    case "png":
      return starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "jpg":
    case "jpeg":
      return starts([0xff, 0xd8, 0xff]);
    case "webp":
      return ascii("RIFF") && ascii("WEBP", 8);
    case "csv":
    case "txt":
      return isPlainText(head);
    default:
      return false;
  }
}

function decodeText(head: Uint8Array): string | null {
  try {
    if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder("utf-16le").decode(head.subarray(2));
    if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder("utf-16be").decode(head.subarray(2));
  } catch {
    return null;
  }
  const body = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? head.subarray(3) : head;
  if (body.includes(0)) return null;
  return new TextDecoder("utf-8").decode(body);
}

// An HTML table or an Excel XML workbook saved under a spreadsheet name: the common ERP
// "Export to Excel". Anything that opens as SVG is refused.
export function isSpreadsheetMarkup(head: Uint8Array): boolean {
  const text = decodeText(head);
  if (text === null) return false;
  const start = text.replace(/^[\s\u00a0\ufeff]+/, "").slice(0, 256).toLowerCase();
  if (!start.startsWith("<")) return false;
  if (/<\s*svg\b/i.test(text)) return false;
  return /<\s*table\b/i.test(text) || /urn:schemas-microsoft-com:office:spreadsheet/i.test(text);
}

// Plain text that does not open like markup (<html, <!doctype, <svg, <?xml, <script ...).
export function isPlainText(head: Uint8Array): boolean {
  const text = decodeText(head);
  if (text === null) return false;
  const start = text.replace(/^[\s\u00a0\ufeff]+/, "").slice(0, 64).toLowerCase();
  if (/^<\s*[a-z!?/]/.test(start)) return false;
  return !/<\s*(svg|html|script|body|head|iframe)\b/i.test(text.slice(0, 4096));
}

// Keeps only well-formed entries; never throws. Entries are kept even when their item no
// longer exists in the content, the same way stored values are kept.
export function parseFiles(input: unknown): StoredFile[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const out: StoredFile[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const f = raw as Record<string, unknown>;
    if (
      typeof f.itemId !== "string" ||
      typeof f.name !== "string" ||
      typeof f.size !== "number" ||
      !Number.isFinite(f.size) ||
      typeof f.type !== "string" ||
      typeof f.pathname !== "string" ||
      typeof f.uploadedAt !== "string"
    )
      continue;
    if (seen.has(f.pathname)) continue;
    seen.add(f.pathname);
    const by = storedPersonName(f.by);
    const file: StoredFile = { itemId: f.itemId, name: f.name, size: f.size, type: f.type, pathname: f.pathname, uploadedAt: f.uploadedAt };
    out.push(by ? { ...file, by } : file);
  }
  return out;
}

export function emptyFilesDocument(): FilesDocument {
  return { version: 1, updatedAt: null, files: [] };
}

export function parseFilesDocument(input: unknown): FilesDocument {
  if (!input || typeof input !== "object") return emptyFilesDocument();
  const doc = input as Partial<FilesDocument>;
  return {
    version: 1,
    updatedAt: typeof doc.updatedAt === "string" ? doc.updatedAt : null,
    files: parseFiles(doc.files) ?? [],
  };
}

export class FileCapError extends Error {}

// Adds a file entry. Idempotent by pathname: a second record of the same upload (the
// store's callback and the browser both report it) returns the document unchanged.
export function addFileToDocument(current: FilesDocument, file: StoredFile, maxPerItem: number, now: Date): FilesDocument {
  if (current.files.some((f) => f.pathname === file.pathname)) return current;
  if (current.files.filter((f) => f.itemId === file.itemId).length >= maxPerItem) throw new FileCapError("Too many files for this item");
  return { version: 1, updatedAt: now.toISOString(), files: [...current.files, file] };
}

export function removeFileFromDocument(current: FilesDocument, pathname: string, now: Date): FilesDocument {
  if (!current.files.some((f) => f.pathname === pathname)) return current;
  return { version: 1, updatedAt: now.toISOString(), files: current.files.filter((f) => f.pathname !== pathname) };
}

// Replaces one item's entries in a list, keeping every other item's entries as they are.
export function replaceItemFiles(current: readonly StoredFile[], itemId: string, fresh: readonly StoredFile[]): StoredFile[] {
  return [...current.filter((f) => f.itemId !== itemId), ...fresh.filter((f) => f.itemId === itemId)];
}

export function filesForItem(files: readonly StoredFile[] | undefined, itemId: string): StoredFile[] {
  return (files ?? []).filter((f) => f.itemId === itemId);
}

export function itemsWithFiles(files: readonly StoredFile[] | undefined): Set<string> {
  return new Set((files ?? []).map((f) => f.itemId));
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Content-Disposition for a download: an ASCII fallback plus the UTF-8 original (RFC 6266).
export function contentDisposition(name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\;]/g, "_") || "file";
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
