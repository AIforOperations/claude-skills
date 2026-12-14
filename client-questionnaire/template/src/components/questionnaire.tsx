"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ConfidentialTag, Wordmark } from "@/components/brand";
import { AddedBy, CheckIcon, DoneButton, GrowingTextarea, SecretField, ShortInput, StatusPill } from "@/components/fields";
import { FileBox, type UploadMode } from "@/components/file_box";
import { Inline } from "@/components/inline";
import { PrintView, SignOff } from "@/components/print_view";
import { useAutosave, type SaveStatus } from "@/components/use_autosave";
import { allItems, fieldById, questionnaire, type Block, type Field, type Item, type Section } from "@/content/questions";
import { site } from "@/content/site";
import {
  activityOf,
  computeProgress,
  describeEvent,
  isFileOnly,
  isItemComplete,
  mergeValues,
  type Activity,
  type AnswerBy,
  type AnswersBy,
  type AnswersDocument,
  type AnswerValues,
} from "@/lib/answers";
import { FILE_ANSWER_ITEMS, filesForItem, replaceItemFiles, type StoredFile } from "@/lib/files";
import { samePerson } from "@/lib/person_name";

type Mode = "edit" | "review";

const HEARTBEAT_MS = 2 * 60 * 1000;

function logActivity(kind: "seen" | "pdf"): void {
  fetch("/api/activity", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind }), keepalive: true }).catch(() => {});
}

function formatTeamTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: site.time_zone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }).format(d);
}

// The review page's short account of what the client did: visits, last seen, the last events.
function ActivityBlock({ activity, mounted }: { activity: Activity; mounted: boolean }) {
  if (!mounted) return null;
  if (activity.visits === 0 && activity.events.length === 0) {
    return (
      <div className="activity">
        <p className="activity_line">Not opened yet.</p>
      </div>
    );
  }
  return (
    <div className="activity">
      <p className="activity_line">
        Opened {activity.visits} {activity.visits === 1 ? "time" : "times"}. First {formatTeamTime(activity.firstSeen)}. Last opened {formatTeamTime(activity.lastOpened)}.
        Last active {formatTeamTime(activity.lastActive)}.
      </p>
      <ul className="activity_events">
        {activity.events.slice(0, 8).map((e, i) => (
          <li key={i}>
            <span className="num">{formatTeamTime(e.at)}</span> {describeEvent(e)}
          </li>
        ))}
      </ul>
    </div>
  );
}

const subscribeNoop = () => () => {};

// What the "who added this" lines need: the stored names, the person looking, and the page.
// review: every entry, as "<name>, <time>". Otherwise only another person's entry, as
// "Added by <name>", never the viewer's own. Times are formatted after mount, like the
// activity block, so the server never formats one.
type Who = { by: AnswersBy; viewer: string | null; review: boolean; mounted: boolean };

function ByLine({ entry, who, className }: { entry: AnswerBy | undefined; who: Who; className?: string }) {
  if (!entry || !entry.name) return null;
  if (who.review) return <AddedBy name={entry.name} at={who.mounted ? formatTeamTime(entry.at) : ""} className={className} />;
  if (!who.viewer || samePerson(entry.name, who.viewer)) return null;
  return <AddedBy name={entry.name} className={className} />;
}

function isAnswered(values: AnswerValues, id: string): boolean {
  const v = values[id];
  return v === true || (typeof v === "string" && v.trim().length > 0);
}

const itemById = new Map(allItems().map(({ item }) => [item.id, item]));

// Only items with a Done toggle, or answered by a file alone, collapse to one line; items
// answered by typing stay open.
function hasToggle(item: Item): boolean {
  return item.fields.some((f) => f.type === "toggle") || isFileOnly(item);
}

function initiallyCollapsed(values: AnswerValues, files: StoredFile[]): Set<string> {
  return new Set(
    allItems()
      .filter(({ item }) => hasToggle(item) && isItemComplete(values, item, files))
      .map(({ item }) => item.id),
  );
}

export function formatTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

// The time alone, for the phone bar.
export function formatClock(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

function saveLabel(status: SaveStatus, updatedAt: string | null, mounted: boolean, short: boolean): string {
  const time = mounted ? (short ? formatClock(updatedAt) : formatTime(updatedAt)) : "";
  switch (status) {
    case "saving":
      return "Saving";
    case "error":
      return short ? "Retrying" : "Not saved yet, retrying";
    case "signed_out":
      return short ? "Session ended" : "Your session ended. Reload the page to sign in again.";
    case "saved":
      return time ? `Saved ${time}` : "Saved";
    default:
      return time ? `Saved ${time}` : short ? "Not saved" : "Nothing saved yet";
  }
}

function reviewLabel(updatedAt: string | null, mounted: boolean, short: boolean): string {
  const time = mounted ? (short ? formatClock(updatedAt) : formatTime(updatedAt)) : "";
  if (!time) return short ? "Not saved" : "Nothing saved yet";
  return short ? `Saved ${time}` : `Last saved ${time}`;
}

export function Questionnaire({
  mode,
  initial,
  initialFiles = [],
  loadFailed,
  filesUnavailable = false,
  uploadMode = "blob",
  viewer = null,
}: {
  mode: Mode;
  // The signed-in person's name on the client's page; /review has none.
  viewer?: string | null;
  initial: AnswersDocument;
  initialFiles?: StoredFile[];
  loadFailed: boolean;
  filesUnavailable?: boolean;
  uploadMode?: UploadMode;
}) {
  // When saved answers could not be read, the page is read-only: no inputs, no autosave and
  // no heartbeat, so typing into a field that only looks empty can never replace a stored answer.
  const readOnly = mode === "review" || loadFailed;
  const [values, setValues] = useState<AnswerValues>(initial.values);
  const [files, setFiles] = useState<StoredFile[]>(initialFiles);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => initiallyCollapsed(initial.values, initialFiles));
  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  // Who added what follows the server: it changes only when a save returns the stored document.
  const [by, setBy] = useState<AnswersBy>(initial.by ?? {});
  // Two saves can be in flight together (a flush as the page hides runs beside a normal one)
  // and the older answer can land second; a document older than the last one applied is ignored.
  const appliedAt = useRef<string | null>(initial.updatedAt);
  const onSaved = useCallback((doc: AnswersDocument) => {
    const at = Date.parse(doc.updatedAt ?? "");
    const last = Date.parse(appliedAt.current ?? "");
    if (!Number.isNaN(at) && !Number.isNaN(last) && at < last) return;
    appliedAt.current = doc.updatedAt;
    setBy(doc.by ?? {});
  }, []);
  const { status, updatedAt, queue, markSaved } = useAutosave(!readOnly, initial.updatedAt, onSaved);
  const who = useMemo<Who>(() => ({ by, viewer, review: mode === "review", mounted }), [by, viewer, mode, mounted]);
  const progress = useMemo(
    () => computeProgress(values, files, { filesUnknown: filesUnavailable }),
    [values, files, filesUnavailable],
  );

  // File changes are saved by their own requests. A response replaces only its own item's
  // entries, so a slow answer for one item never undoes a newer change on another.
  const onFiles = useCallback(
    (itemId: string, result: { updatedAt: string | null; files: StoredFile[] }) => {
      setFiles((prev) => replaceItemFiles(prev, itemId, result.files));
      markSaved(result.updatedAt);
    },
    [markSaved],
  );
  const print = useCallback(() => {
    if (!readOnly) logActivity("pdf");
    window.print();
  }, [readOnly]);

  // While the client's page is open, a heartbeat every two minutes keeps "last active" honest.
  useEffect(() => {
    if (readOnly) return;
    const tick = () => {
      if (document.visibilityState === "visible") logActivity("seen");
    };
    const id = setInterval(tick, HEARTBEAT_MS);
    return () => clearInterval(id);
  }, [readOnly]);

  // Keeps the sticky header's height available to CSS for scroll offsets.
  useEffect(() => {
    const el = document.querySelector<HTMLElement>(".topbar");
    if (!el) return;
    const apply = () => document.documentElement.style.setProperty("--topbar_h", `${el.offsetHeight}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Text is kept as typed on screen (a leading space or newline stays); the server drops
  // blank values when it stores them.
  const change = useCallback(
    (patch: AnswerValues) => {
      if (readOnly) return;
      setValues((v) => ({ ...v, ...patch }));
      queue(patch);
    },
    [queue, readOnly],
  );

  // A toggle click is the one change that collapses or reopens its item.
  const toggle = useCallback(
    (id: string) => {
      if (readOnly) return;
      const patch = { [id]: values[id] !== true };
      const next = mergeValues(values, patch);
      setValues(next);
      queue(patch);
      const itemId = fieldById.get(id)?.itemId;
      const item = itemId ? itemById.get(itemId) : undefined;
      if (!item || !itemId) return;
      const complete = isItemComplete(next, item, files);
      setCollapsed((prev) => {
        const s = new Set(prev);
        if (complete) s.add(itemId);
        else s.delete(itemId);
        return s;
      });
    },
    [files, queue, readOnly, values],
  );

  const scrollToItem = useCallback((itemId: string) => {
    const el = document.getElementById(`item-${itemId}`);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    const control = el.querySelector<HTMLElement>("textarea, input, button.done_btn");
    if (control) window.setTimeout(() => control.focus({ preventScroll: true }), 350);
  }, []);

  const scrollToSection = useCallback((key: string) => {
    document.getElementById(`section-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const setOpen = useCallback((itemId: string, open: boolean) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (open) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }, []);

  const allDone = progress.left === 0;
  const statusText = readOnly ? reviewLabel(updatedAt, mounted, false) : saveLabel(status, updatedAt, mounted, false);
  const statusShort = readOnly ? reviewLabel(updatedAt, mounted, true) : saveLabel(status, updatedAt, mounted, true);

  return (
    <>
      <div className="screen_only">
        <header className="topbar">
          <div className="topbar_inner">
            <div className="topbar_left">
              <Wordmark />
              <ConfidentialTag />
            </div>
            <nav className="chips" aria-label="Sections">
              {progress.sections.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className={`chip ${s.done === s.total ? "is_done" : ""}`.trim()}
                  onClick={() => scrollToSection(s.key)}
                  title={s.title}
                >
                  <span className="chip_key">{s.key}</span>
                  {loadFailed ? null : (
                    <span className="chip_count num">
                      {s.done}/{s.total}
                    </span>
                  )}
                </button>
              ))}
              {progress.nextUnansweredItemId && !loadFailed ? (
                <button type="button" className="chip chip_next" onClick={() => scrollToItem(progress.nextUnansweredItemId!)}>
                  Next unanswered
                </button>
              ) : null}
            </nav>
            <div className="topbar_right">
              {/* With the answers not loaded there is nothing true to show: no save time, no
                  progress, and no PDF, which would come out blank. */}
              {loadFailed ? (
                <span className="progress_text">Not loaded</span>
              ) : (
                <>
                  <span className={`save_status is_${status}`} aria-live="polite">
                    <span className="save_status_full">{statusText}</span>
                    <span className="save_status_short">{statusShort}</span>
                  </span>
                  <span className="progress_text num" aria-label={`${progress.percent}% done, ${progress.left} items left`}>
                    <span className="progress_text_full">
                      {progress.percent}% done, {progress.left} {progress.left === 1 ? "item" : "items"} left
                    </span>
                    <span className="progress_text_short">{progress.percent}%</span>
                  </span>
                  <button type="button" className="btn btn_ghost btn_pdf" onClick={print}>
                    Download PDF
                  </button>
                </>
              )}
            </div>
          </div>
          {loadFailed ? null : (
            <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.percent}>
              <div className="bar_fill" style={{ width: `${progress.percent}%` }} />
            </div>
          )}
        </header>

        <main className="page">
          {loadFailed ? (
            <div className="notice notice_warn" role="alert">
              Saved answers could not be loaded just now, so editing is off to keep them safe. Reload the page to continue.
            </div>
          ) : null}
          {mode === "review" ? <div className="notice">Review view. Answers are shown as saved and cannot be edited here.</div> : null}
          {mode === "review" && !loadFailed ? <ActivityBlock activity={activityOf(initial)} mounted={mounted} /> : null}

          <div className="page_head">
            <h1 className="title">{questionnaire.title}</h1>
            <p className="byline">{questionnaire.byline}</p>
          </div>
          <div className="intro">
            {questionnaire.intro.map((b, i) => (
              <BlockView key={i} block={b} className="lead" />
            ))}
          </div>

          {allDone && !readOnly ? (
            <div className="complete_panel" role="status">
              <div className="complete_mark">
                <CheckIcon />
              </div>
              <div>
                <p className="complete_title">All done. Download the PDF and send it to us.</p>
                <button type="button" className="btn btn_primary" onClick={print}>
                  Download PDF
                </button>
              </div>
            </div>
          ) : null}

          {questionnaire.sections.map((section) => (
            <SectionView
              key={section.key}
              section={section}
              values={values}
              files={files}
              who={who}
              readOnly={readOnly}
              filesUnavailable={filesUnavailable}
              uploadMode={uploadMode}
              collapsed={collapsed}
              onToggle={toggle}
              onChange={change}
              onSetOpen={setOpen}
              onFiles={onFiles}
            />
          ))}

          <div className="closing_card">
            {questionnaire.closing.map((c, n) => (
              <p key={n} className="closing">{c}</p>
            ))}
            <SignOff />
            {loadFailed ? null : (
              <button type="button" className="btn btn_outline" onClick={print}>
                Download PDF
              </button>
            )}
          </div>
        </main>

        <footer className="page_foot">
          <span>{questionnaire.footer}</span>
          <ConfidentialTag />
        </footer>
      </div>

      <PrintView
        values={values}
        files={files}
        filesUnavailable={filesUnavailable}
        answersUnavailable={loadFailed}
        updatedAt={mounted ? updatedAt : null}
      />
    </>
  );
}

type FilesHandler = (itemId: string, result: { updatedAt: string | null; files: StoredFile[] }) => void;

function SectionView({
  section,
  values,
  files,
  who,
  readOnly,
  filesUnavailable,
  uploadMode,
  collapsed,
  onToggle,
  onChange,
  onSetOpen,
  onFiles,
}: {
  section: Section;
  values: AnswerValues;
  files: StoredFile[];
  who: Who;
  readOnly: boolean;
  filesUnavailable: boolean;
  uploadMode: UploadMode;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  onChange: (patch: AnswerValues) => void;
  onSetOpen: (itemId: string, open: boolean) => void;
  onFiles: FilesHandler;
}) {
  return (
    <section className="section" id={`section-${section.key}`}>
      <h2 className="section_title">
        <span className="section_key">{section.key}</span>
        <span>{section.title}</span>
      </h2>
      {section.intro.map((b, i) => (
        <BlockView key={i} block={b} className="section_intro" />
      ))}
      <div className="items">
        {section.items.map((item) => (
          <ItemView
            key={item.id}
            item={item}
            values={values}
            files={files}
            who={who}
            readOnly={readOnly}
            filesUnavailable={filesUnavailable}
            uploadMode={uploadMode}
            collapsed={collapsed.has(item.id)}
            onToggle={onToggle}
            onChange={onChange}
            onSetOpen={onSetOpen}
            onFiles={onFiles}
          />
        ))}
      </div>
    </section>
  );
}

function ItemView({
  item,
  values,
  files,
  who,
  readOnly,
  filesUnavailable,
  uploadMode,
  collapsed,
  onToggle,
  onChange,
  onSetOpen,
  onFiles,
}: {
  item: Item;
  values: AnswerValues;
  files: StoredFile[];
  who: Who;
  readOnly: boolean;
  filesUnavailable: boolean;
  uploadMode: UploadMode;
  collapsed: boolean;
  onToggle: (id: string) => void;
  onChange: (patch: AnswerValues) => void;
  onSetOpen: (itemId: string, open: boolean) => void;
  onFiles: FilesHandler;
}) {
  const complete = isItemComplete(values, item, files);
  const itemFiles = filesForItem(files, item.id);
  const toggleItem = hasToggle(item);
  const state = complete ? (toggleItem ? "done" : "answered") : "open";
  const isCollapsed = !readOnly && complete && collapsed;

  return (
    <article className={`item ${complete ? "is_complete" : ""} ${isCollapsed ? "is_collapsed" : ""}`.trim()} id={`item-${item.id}`}>
      <div className="item_head">
        <span className="item_code">{item.code}</span>
        <h3 className="item_title">{item.title}</h3>
        <div className="item_status">
          <StatusPill state={state} />
          {isCollapsed ? (
            <button type="button" className="link_btn" onClick={() => onSetOpen(item.id, true)} aria-expanded={false}>
              Edit
            </button>
          ) : null}
          {!isCollapsed && !readOnly && complete && toggleItem ? (
            <button type="button" className="link_btn" onClick={() => onSetOpen(item.id, false)} aria-expanded={true}>
              Collapse
            </button>
          ) : null}
        </div>
      </div>
      {isCollapsed && itemFiles.length > 0 ? (
        <p className="item_files_summary">
          {itemFiles.length === 1 ? "1 file attached" : `${itemFiles.length} files attached`}:{" "}
          <span className="item_files_names">{itemFiles.map((f) => f.name).join(", ")}</span>
        </p>
      ) : null}
      {isCollapsed ? null : (
        <>
          <div className="item_body">
            {item.blocks.map((b, i) => (
              <BlockView key={i} block={b} />
            ))}
          </div>
          <div className="item_answers">
            {item.fields.map((field) => (
              <FieldView key={field.id} field={field} values={values} who={who} readOnly={readOnly} onToggle={onToggle} onChange={onChange} />
            ))}
            {item.upload ? (
              <FileBox
                itemId={item.id}
                files={itemFiles}
                readOnly={readOnly}
                unavailable={filesUnavailable}
                primary={FILE_ANSWER_ITEMS.has(item.id)}
                mode={uploadMode}
                onFiles={(result) => onFiles(item.id, result)}
                byLine={(f) => <ByLine entry={f.by ? { name: f.by, at: f.uploadedAt } : undefined} who={who} className="file_by" />}
              />
            ) : null}
          </div>
        </>
      )}
    </article>
  );
}

function BlockView({ block, className }: { block: Block; className?: string }) {
  if (block.type === "text")
    return (
      <p className={className}>
        <Inline text={block.text} />
      </p>
    );
  if (block.type === "labelled")
    return (
      <p className={className}>
        <strong>{block.label}</strong> <Inline text={block.text} />
      </p>
    );
  return (
    <div className={className}>
      {block.label ? (
        <p>
          <strong>{block.label}</strong>
        </p>
      ) : null}
      <ol className="steps">
        {block.items.map((s, i) => (
          <li key={i}>
            <Inline text={s} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function FieldView({
  field,
  values,
  who,
  readOnly,
  onToggle,
  onChange,
}: {
  field: Field;
  values: AnswerValues;
  who: Who;
  readOnly: boolean;
  onToggle: (id: string) => void;
  onChange: (patch: AnswerValues) => void;
}) {
  const text = (id: string) => (typeof values[id] === "string" ? (values[id] as string) : "");
  // A name shows only under a field that holds an answer on this screen, on both pages: a box
  // the viewer has emptied, or one this screen still shows empty, never says who added it.
  const byLine = (id: string) => (isAnswered(values, id) ? <ByLine entry={who.by[id]} who={who} /> : null);

  if (field.type === "toggle") {
    return (
      <>
        <div className="field field_toggle">
          <DoneButton label={field.label} on={values[field.id] === true} onToggle={() => onToggle(field.id)} readOnly={readOnly} />
          {byLine(field.id)}
        </div>
        {field.inlineText ? (
          <div className="field">
            <label className="field_label" htmlFor={field.inlineText.id}>
              {field.inlineText.label}
            </label>
            <ShortInput
              id={field.inlineText.id}
              value={text(field.inlineText.id)}
              onChange={(v) => onChange({ [field.inlineText!.id]: v })}
              readOnly={readOnly}
              ariaLabel={field.inlineText.label}
            />
            {byLine(field.inlineText.id)}
          </div>
        ) : null}
      </>
    );
  }

  if (field.type === "text") {
    const label = field.label || "Answer";
    return (
      <div className="field">
        <label className="field_label" htmlFor={field.id}>
          {label}
          {field.required ? null : <span className="optional"> (optional)</span>}
        </label>
        {field.secret ? (
          <SecretField
            id={field.id}
            value={text(field.id)}
            onChange={(v) => onChange({ [field.id]: v })}
            readOnly={readOnly}
            ariaLabel={label}
            multiline={!field.short}
          />
        ) : field.short ? (
          <ShortInput id={field.id} value={text(field.id)} onChange={(v) => onChange({ [field.id]: v })} readOnly={readOnly} ariaLabel={label} />
        ) : (
          <GrowingTextarea id={field.id} value={text(field.id)} onChange={(v) => onChange({ [field.id]: v })} readOnly={readOnly} ariaLabel={label} />
        )}
        {byLine(field.id)}
      </div>
    );
  }

  return (
    <ol className="boxes">
      {field.boxes.map((box, i) => (
        <li key={box.id} className="field box">
          <label className="field_label" htmlFor={box.id}>
            <span className="box_num num">{i + 1}</span>
            {box.label}
          </label>
          <GrowingTextarea
            id={box.id}
            value={text(box.id)}
            onChange={(v) => onChange({ [box.id]: v })}
            readOnly={readOnly}
            placeholder="Leave empty and we draft it"
            compact
          />
          {byLine(box.id)}
        </li>
      ))}
    </ol>
  );
}
