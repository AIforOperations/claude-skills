// The name a person of the client's team gives at sign-in. It is user input everywhere it
// goes (the session cookie, answers.json, files.json, the page): plain text, bounded, and
// only ever rendered as text. Shared by the browser and the server.

export const MIN_PERSON_NAME = 2;
export const MAX_PERSON_NAME = 60;

// Control characters, line and paragraph separators, and the bidi overrides that could make
// one name read as another. Joiners that Arabic and Indic names need are kept.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;

function tidy(raw: string): string {
  return raw.normalize("NFC").replace(UNSAFE, "").replace(/\s+/g, " ").trim();
}

// A name must have something to read: at least one letter or digit. Without this a name made
// only of invisible characters (zero-width spaces, soft hyphens, direction marks) would pass
// the length check and show as an empty line. Joiners inside a real name are untouched.
const READABLE = /[\p{L}\p{N}]/u;

// Cuts to the cap without splitting a character that takes two code units.
function cut(name: string): string {
  if (name.length <= MAX_PERSON_NAME) return name;
  let out = name.slice(0, MAX_PERSON_NAME);
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  return out;
}

// A name as typed at sign-in: cleaned, then 2 to 60 characters with a letter or digit, or null.
export function cleanPersonName(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 400) return null;
  const name = tidy(raw);
  return name.length >= MIN_PERSON_NAME && name.length <= MAX_PERSON_NAME && READABLE.test(name) ? name : null;
}

// A name read back from a stored document: cleaned and cut to the cap, or null. A stored
// document is untrusted too, so nothing longer or stranger than a sign-in name gets through.
export function storedPersonName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = cut(tidy(raw.slice(0, 400))).trim();
  return READABLE.test(name) ? name : null;
}

// Two spellings of one person: compared trimmed and without case.
export function samePerson(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return tidy(a).toLowerCase() === tidy(b).toLowerCase();
}

// The letter in the small chip beside a name.
export function initialOf(name: string): string {
  return (Array.from(name.trim())[0] ?? "").toUpperCase();
}
