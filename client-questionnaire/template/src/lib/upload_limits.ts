// Every limit on attached files, in one place. The browser's pre-check, the upload token,
// the server's checks after upload, the local upload route and the messages people read all
// take their numbers from here.

export const MAX_FILE_MB = 20;
export const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;
export const MAX_FILES_PER_ITEM = 10;
// Longest display name kept in files.json.
export const MAX_NAME_LENGTH = 200;
// How long an upload token stays valid.
export const UPLOAD_TOKEN_MS = 15 * 60 * 1000;

// Every accepted extension: the content type the file is stored and served with, and the plain
// name the drop box uses for it. The browser's own type is never used: it varies by system (a
// csv can arrive as application/vnd.ms-excel).
const FILE_TYPES: Readonly<Record<string, { type: string; name: string }>> = {
  xlsx: { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", name: "Excel" },
  xls: { type: "application/vnd.ms-excel", name: "Excel" },
  csv: { type: "text/csv", name: "CSV" },
  pdf: { type: "application/pdf", name: "PDF" },
  doc: { type: "application/msword", name: "Word" },
  docx: { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", name: "Word" },
  txt: { type: "text/plain", name: "text" },
  png: { type: "image/png", name: "images" },
  jpg: { type: "image/jpeg", name: "images" },
  jpeg: { type: "image/jpeg", name: "images" },
  webp: { type: "image/webp", name: "images" },
  zip: { type: "application/zip", name: "zip" },
};

export const ALLOWED_TYPES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(FILE_TYPES).map(([ext, t]) => [ext, t.type]),
);

const listed = Object.keys(ALLOWED_TYPES).filter((e) => e !== "jpeg");
const kinds = [...new Set(Object.values(FILE_TYPES).map((t) => t.name))];
const orList = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`);

// Messages built from the numbers above, so a changed cap never leaves an old number on screen.
export const LIMIT_TEXT = {
  tooBig: `This file is larger than ${MAX_FILE_MB} MB.`,
  itemFull: `This item already has ${MAX_FILES_PER_ITEM} files. Remove one to add another.`,
  itemFullNote: `This item has ${MAX_FILES_PER_ITEM} files, the most it can take. Remove one to add another.`,
  wrongType: `This type of file is not accepted. Use ${orList(listed)}.`,
  dropMeta: `${orList(kinds)}. Up to ${MAX_FILE_MB} MB each.`,
};
