import { allItems, fieldById, flatFields, questionnaire, type FlatField, type Item } from "@/content/questions";
import { FILE_ANSWER_ITEMS, itemsWithFiles, type StoredFile } from "@/lib/files";
import { storedPersonName } from "@/lib/person_name";

export type AnswerValue = string | boolean;
export type AnswerValues = Record<string, AnswerValue>;

export type ActivityKind = "opened" | "answered" | "pdf";
// `by`: the name given at the sign-in an "opened" event stands for.
export type ActivityEvent = { at: string; kind: ActivityKind; id?: string; by?: string };

// Who last saved a field, and when: the name from that person's sign-in.
export type AnswerBy = { name: string; at: string };
export type AnswersBy = Record<string, AnswerBy>;
export type Activity = {
  firstSeen: string | null;
  lastOpened: string | null;
  lastActive: string | null;
  visits: number;
  events: ActivityEvent[];
};

// The shape of answers.json. Attached files live in their own document (files.json, see
// lib/files.ts), so code that predates them never touches the list. `by` holds, per answered
// field id, who saved it last; it is absent until a named sign-in saves something.
export type AnswersDocument = {
  version: 1;
  updatedAt: string | null;
  values: AnswerValues;
  by?: AnswersBy;
  activity?: Activity;
};

export const MAX_EVENTS = 40;
const REPEAT_WINDOW_MS = 10 * 60 * 1000;

export function emptyActivity(): Activity {
  return { firstSeen: null, lastOpened: null, lastActive: null, visits: 0, events: [] };
}

export function activityOf(doc: AnswersDocument): Activity {
  if (!doc.activity) return emptyActivity();
  return { ...emptyActivity(), ...doc.activity, events: [...(doc.activity.events ?? [])] };
}

function pushEvent(a: Activity, e: ActivityEvent): Activity {
  return { ...a, events: [e, ...a.events].slice(0, MAX_EVENTS) };
}

// Sign-ins, heartbeats and PDF downloads. "seen" only moves lastActive; it is not an event.
export function recordActivity(
  doc: AnswersDocument,
  kind: "opened" | "seen" | "pdf",
  now: Date,
  name: string | null = null,
): AnswersDocument {
  const a = activityOf(doc);
  const at = now.toISOString();
  let next: Activity;
  if (kind === "opened") {
    next = pushEvent({ ...a, firstSeen: a.firstSeen ?? at, lastOpened: at, lastActive: at, visits: a.visits + 1 }, name ? { at, kind: "opened", by: name } : { at, kind: "opened" });
  } else if (kind === "pdf") {
    next = pushEvent({ ...a, lastActive: at }, { at, kind: "pdf" });
  } else {
    next = { ...a, lastActive: at };
  }
  return { ...doc, activity: next };
}

// The document as the client's team may see it: the visit log without the names of who signed
// in. Their page does not show the log; only /review does, and it gets the names.
export function withoutActivityNames(doc: AnswersDocument): AnswersDocument {
  if (!doc.activity || !doc.activity.events.some((e) => e.by !== undefined)) return doc;
  const events = doc.activity.events.map((e) => {
    const rest: ActivityEvent = { ...e };
    delete rest.by;
    return rest;
  });
  return { ...doc, activity: { ...doc.activity, events } };
}

// One event per answered field; repeated edits of the same field inside ten minutes only
// move the event's time, so typing does not flood the list.
export function recordAnswered(doc: AnswersDocument, patch: AnswerValues, now: Date): AnswersDocument {
  let a = activityOf(doc);
  const at = now.toISOString();
  a = { ...a, firstSeen: a.firstSeen ?? at, lastActive: at };
  for (const id of Object.keys(patch)) {
    const last = a.events[0];
    if (last && last.kind === "answered" && last.id === id && now.getTime() - Date.parse(last.at) < REPEAT_WINDOW_MS) {
      a = { ...a, events: [{ ...last, at }, ...a.events.slice(1)] };
    } else {
      a = pushEvent(a, { at, kind: "answered", id });
    }
  }
  return { ...doc, activity: a };
}

export function describeEvent(e: ActivityEvent): string {
  if (e.kind === "opened") return e.by ? `Opened the page, ${e.by}` : "Opened the page";
  if (e.kind === "pdf") return "Downloaded the PDF";
  const f = e.id ? (fieldById.get(e.id) as { label?: string; itemId?: string } | undefined) : undefined;
  const code = (f?.itemId ?? (e.id ?? "").split("_")[0]).toUpperCase();
  const label = f?.label ?? e.id ?? "";
  return label ? `${code}: ${label}` : code;
}

export const MAX_TEXT_LENGTH = 20000;

export function emptyDocument(): AnswersDocument {
  return { version: 1, updatedAt: null, values: {} };
}

// Accepts only known field ids with a value of the right type. Anything else is dropped.
export function sanitizePatch(input: unknown): AnswerValues {
  const out: AnswerValues = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [id, raw] of Object.entries(input as Record<string, unknown>)) {
    const field = fieldById.get(id);
    if (!field) continue;
    if (field.kind === "toggle") {
      if (typeof raw === "boolean") out[id] = raw;
    } else if (typeof raw === "string") {
      out[id] = raw.length > MAX_TEXT_LENGTH ? raw.slice(0, MAX_TEXT_LENGTH) : raw;
    }
  }
  return out;
}

// Merges a sanitized patch into the current values. Toggles in an exclusive group clear
// their siblings when switched on. Empty strings are stored as absent.
export function mergeValues(current: AnswerValues, patch: AnswerValues): AnswerValues {
  const next: AnswerValues = { ...current };
  for (const [id, value] of Object.entries(patch)) {
    const field = fieldById.get(id);
    if (!field) continue;
    if (field.kind === "toggle") {
      if (value === true && field.group) {
        for (const sibling of flatFields) {
          if (sibling.group === field.group && sibling.id !== id) delete next[sibling.id];
        }
      }
      if (value === true) next[id] = true;
      else delete next[id];
    } else {
      const text = typeof value === "string" ? value : "";
      if (text.trim() === "") delete next[id];
      else next[id] = text;
    }
  }
  return next;
}

// Who added what, kept in step with the values. Every id in the patch that holds a value
// after the merge is stamped with this save's name and time; an id the save left empty, or
// that an exclusive toggle cleared, loses its entry. A save without a name cannot say who
// wrote the value, so it drops the old entry instead of leaving another person's name on it.
export function mergeBy(
  current: AnswersBy | undefined,
  patch: AnswerValues,
  nextValues: AnswerValues,
  name: string | null,
  at: string,
): AnswersBy {
  const next: AnswersBy = {};
  for (const [id, entry] of Object.entries(current ?? {})) {
    if (Object.hasOwn(nextValues, id)) next[id] = entry;
  }
  for (const id of Object.keys(patch)) {
    if (!fieldById.has(id)) continue;
    if (name && Object.hasOwn(nextValues, id)) next[id] = { name, at };
    else delete next[id];
  }
  return next;
}

// `name` is the signed-in person's name. Values and `by` are merged in the same step from the
// same stored copy, so a retried save (see lib/storage.ts) redoes both together.
export function mergeDocument(current: AnswersDocument, patch: AnswerValues, now: Date, name: string | null = null): AnswersDocument {
  const at = now.toISOString();
  const values = mergeValues(current.values, patch);
  const by = mergeBy(current.by, patch, values, name, at);
  return Object.keys(by).length > 0 ? { version: 1, updatedAt: at, values, by } : { version: 1, updatedAt: at, values };
}

// Stored values are kept even when their id is unknown to the current content, so a
// renamed id never deletes an answer. Only the value types are checked.
export function parseDocument(input: unknown): AnswersDocument {
  if (!input || typeof input !== "object") return emptyDocument();
  const doc = input as Partial<AnswersDocument>;
  const values: AnswerValues = {};
  if (doc.values && typeof doc.values === "object" && !Array.isArray(doc.values)) {
    for (const [id, raw] of Object.entries(doc.values as Record<string, unknown>)) {
      if (typeof raw === "boolean" || typeof raw === "string") values[id] = raw;
    }
  }
  const updatedAt = typeof doc.updatedAt === "string" ? doc.updatedAt : null;
  const by = parseBy(doc.by, values);
  const activity = parseActivity(doc.activity);
  return { version: 1, updatedAt, values, ...(by ? { by } : {}), ...(activity ? { activity } : {}) };
}

const MAX_TIME_LENGTH = 40;

function parseTime(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > MAX_TIME_LENGTH || Number.isNaN(Date.parse(raw))) return null;
  return raw;
}

// `by` is as untrusted as the values. Kept: an entry for a field of the current content that
// holds a stored value, with a name (cleaned, cut to the cap) and a time that parses. Anything
// else is dropped, entry by entry; a bad `by` never makes the document unreadable.
function parseBy(input: unknown, values: AnswerValues): AnswersBy | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const out: AnswersBy = {};
  for (const [id, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!fieldById.has(id) || !Object.hasOwn(values, id)) continue;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const name = storedPersonName(entry.name);
    const at = parseTime(entry.at);
    if (name && at) out[id] = { name, at };
  }
  return Object.keys(out).length > 0 ? out : null;
}

const KINDS = new Set(["opened", "answered", "pdf"]);

function parseActivity(input: unknown): Activity | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const a = input as Partial<Activity>;
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  const events: ActivityEvent[] = [];
  if (Array.isArray(a.events)) {
    for (const raw of a.events) {
      if (!raw || typeof raw !== "object") continue;
      const e = raw as Partial<ActivityEvent>;
      if (typeof e.at !== "string" || typeof e.kind !== "string" || !KINDS.has(e.kind)) continue;
      const by = e.kind === "opened" ? storedPersonName(e.by) : null;
      const event: ActivityEvent = typeof e.id === "string" ? { at: e.at, kind: e.kind, id: e.id } : { at: e.at, kind: e.kind };
      events.push(by ? { ...event, by } : event);
      if (events.length >= MAX_EVENTS) break;
    }
  }
  return {
    firstSeen: str(a.firstSeen),
    lastOpened: str(a.lastOpened),
    lastActive: str(a.lastActive),
    visits: typeof a.visits === "number" && a.visits >= 0 ? Math.floor(a.visits) : 0,
    events,
  };
}

// Progress: one unit per Done toggle, one per required text answer, one for a list of
// answer boxes together, which is complete once at least one box has text.
// Toggles in an exclusive group ("Not needed, or: Done") count as one unit, complete when
// either is on.
// On an "Upload: main" item an attached file also completes its toggle units, without writing
// the toggle. Such an item with no answer lines at all gets one unit of its own, complete once
// a file is attached. Text answers always need text.

export type ProgressUnit = {
  id: string;
  itemId: string;
  sectionKey: string;
  done: boolean;
};

export type SectionProgress = { key: string; title: string; done: number; total: number };

export type Progress = {
  total: number;
  done: number;
  left: number;
  percent: number;
  sections: SectionProgress[];
  units: ProgressUnit[];
  nextUnansweredItemId: string | null;
};

export function isTextAnswered(values: AnswerValues, id: string): boolean {
  const v = values[id];
  return typeof v === "string" && v.trim().length > 0;
}

export function isToggleOn(values: AnswerValues, id: string): boolean {
  return values[id] === true;
}

export type UnitKind = "toggle" | "text" | "boxes" | "file";
export type ItemUnit = { id: string; itemId: string; fields: FlatField[]; kind: UnitKind };

// An item answered only by a file: "Upload: main" and no answer lines.
export function isFileOnly(item: Item): boolean {
  return item.upload === "main" && item.fields.length === 0;
}

export function progressUnitsForItem(item: Item): ItemUnit[] {
  const units: ItemUnit[] = [];
  const itemId = item.id;
  const seenGroups = new Set<string>();
  for (const field of item.fields) {
    if (field.type === "toggle") {
      const flat = fieldById.get(field.id)!;
      if (field.group) {
        if (!seenGroups.has(field.group)) {
          seenGroups.add(field.group);
          const members = flatFields.filter((f) => f.group === field.group);
          units.push({ id: `group:${field.group}`, itemId, fields: members, kind: "toggle" });
        }
      } else {
        units.push({ id: field.id, itemId, fields: [flat], kind: "toggle" });
      }
      if (field.inlineText) {
        units.push({ id: field.inlineText.id, itemId, fields: [fieldById.get(field.inlineText.id)!], kind: "text" });
      }
    } else if (field.type === "text") {
      if (field.required) units.push({ id: field.id, itemId, fields: [fieldById.get(field.id)!], kind: "text" });
    } else {
      const members = field.boxes.map((b) => fieldById.get(b.id)!);
      units.push({ id: field.id, itemId, fields: members, kind: "boxes" });
    }
  }
  if (isFileOnly(item)) units.push({ id: `file:${itemId}`, itemId, fields: [], kind: "file" });
  return units;
}

export function isUnitDone(values: AnswerValues, unit: ItemUnit, fileItems: ReadonlySet<string> = new Set()): boolean {
  if (unit.kind === "file") return fileItems.has(unit.itemId);
  if (unit.kind === "toggle") {
    if (unit.fields.some((f) => isToggleOn(values, f.id))) return true;
    return FILE_ANSWER_ITEMS.has(unit.itemId) && fileItems.has(unit.itemId);
  }
  if (unit.kind === "text") return unit.fields.every((f) => isTextAnswered(values, f.id));
  return unit.fields.some((f) => isTextAnswered(values, f.id));
}

export function isItemComplete(values: AnswerValues, item: Item, files?: readonly StoredFile[]): boolean {
  const fileItems = itemsWithFiles(files);
  return progressUnitsForItem(item).every((u) => isUnitDone(values, u, fileItems));
}

// filesUnknown: the file list could not be read, so a unit a file could complete that is not
// done otherwise is neither done nor open. It is left out of the totals and of "Next unanswered".
export function computeProgress(
  values: AnswerValues,
  files?: readonly StoredFile[],
  { filesUnknown = false }: { filesUnknown?: boolean } = {},
): Progress {
  const fileItems = itemsWithFiles(files);
  const units: ProgressUnit[] = [];
  const sectionMap = new Map<string, SectionProgress>();
  for (const section of questionnaire.sections) {
    sectionMap.set(section.key, { key: section.key, title: section.title, done: 0, total: 0 });
  }
  let nextUnansweredItemId: string | null = null;
  for (const { section, item } of allItems()) {
    for (const unit of progressUnitsForItem(item)) {
      const done = isUnitDone(values, unit, fileItems);
      if (filesUnknown && !done && (unit.kind === "toggle" || unit.kind === "file") && FILE_ANSWER_ITEMS.has(item.id)) continue;
      units.push({ id: unit.id, itemId: item.id, sectionKey: section.key, done });
      const s = sectionMap.get(section.key)!;
      s.total += 1;
      if (done) s.done += 1;
      if (!done && nextUnansweredItemId === null) nextUnansweredItemId = item.id;
    }
  }
  const total = units.length;
  const done = units.filter((u) => u.done).length;
  const percent = total === 0 ? 100 : Math.round((done / total) * 100);
  return {
    total,
    done,
    left: total - done,
    percent,
    sections: Array.from(sectionMap.values()),
    units,
    nextUnansweredItemId,
  };
}
