// Turns the agreed markdown (content/questionnaire.md) into the typed questionnaire.
// The conventions it understands are listed in the skill's references/markdown_format.md.
// The parser is strict: a line it cannot place stops the build with its line number, so a
// typo in the markdown never reaches the client as a silently dropped question.

import type { Block, Field, Item, Questionnaire, Section, TextField, ToggleField } from "./types";

const BLANK = /\s*_{3,}\s*$/;
const H1 = /^#\s+(.+)$/;
const H2 = /^##\s+(.+)$/;
const H3 = /^###\s+(.+)$/;
const CHECK = /^-\s+\[ \]\s+(.+)$/;
const DASH = /^-\s+(.+)$/;
const NUM = /^(\d+)\.\s+(.+)$/;
const SECTION_HEAD = /^([A-Z]{1,2}|\d{1,2})\.\s+(.+)$/;
const ITEM_HEAD = /^([A-Z]{1,2}\d{1,2})\.\s+(.+)$/;
const LABELLED = /^\*\*(.+?)\*\*\s*(.*)$/;
const CODED_QUESTION = /^\*\*([A-Z]{1,2}\d{1,2})\.\s+(.+?):?\*\*\s*(.*)$/;
const TOGGLE_WITH_TEXT = /^(.+?)\.\s+(.+?):\s*_{3,}$/;
const EXCLUSIVE = /,\s*or:\s+/;
const OPTIONAL_MARK = /\s*\((optional)\)\s*$/i;
// "Upload: main" or "Upload: optional" on its own line inside a ### item gives the item a file
// box: main, the file is the item's answer; optional, an attach box that never counts. Case-sensitive,
// as references/markdown_format.md writes it. A line starting "Upload:" is always its own line,
// even straight after text with no blank line between, so it is never lost inside a paragraph.
const UPLOAD = /^Upload:\s*(.*)$/;
const UPLOAD_FORM = 'an upload line reads "Upload: main" or "Upload: optional", on its own line inside a ### item';

const STOP_WORDS = new Set([
  "the", "a", "an", "of", "and", "or", "to", "with", "your", "our", "its", "is", "are", "for", "in", "on",
  "at", "by", "from", "if", "we", "you", "us", "it", "that", "this", "please",
]);

type Token =
  | { kind: "h1" | "h2" | "h3" | "check" | "dash" | "hr"; text: string; line: number }
  | { kind: "num"; text: string; line: number; number: number }
  | { kind: "para"; text: string; line: number };

export class MarkdownError extends Error {
  constructor(line: number, message: string) {
    super(`questionnaire.md line ${line}: ${message}`);
    this.name = "MarkdownError";
  }
}

function tokenize(markdown: string): Token[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const tokens: Token[] = [];
  let para: { parts: string[]; line: number } | null = null;
  const flush = () => {
    if (para) tokens.push({ kind: "para", text: para.parts.join(" "), line: para.line });
    para = null;
  };
  const push = (token: Token) => {
    flush();
    tokens.push(token);
  };
  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    const n = i + 1;
    if (line.trim() === "") return flush();
    if (/^-{3,}$/.test(line.trim())) return push({ kind: "hr", text: "", line: n });
    let m: RegExpMatchArray | null;
    if ((m = line.match(H3))) return push({ kind: "h3", text: m[1].trim(), line: n });
    if ((m = line.match(H2))) return push({ kind: "h2", text: m[1].trim(), line: n });
    if ((m = line.match(H1))) return push({ kind: "h1", text: m[1].trim(), line: n });
    if ((m = line.match(CHECK))) return push({ kind: "check", text: m[1].trim(), line: n });
    if ((m = line.match(DASH))) return push({ kind: "dash", text: m[1].trim(), line: n });
    if ((m = line.match(NUM))) return push({ kind: "num", text: m[2].trim(), line: n, number: Number(m[1]) });
    if (line.startsWith("#")) throw new MarkdownError(n, "only #, ## and ### headings are supported");
    if (/^\s+(?:[-*+]|\d+\.)\s/.test(line)) throw new MarkdownError(n, "list lines start at the left margin, without indentation");
    if (/^[*+]\s/.test(line)) throw new MarkdownError(n, 'bullets use "- "; "* " and "+ " are not read');
    if (/_{3,}/.test(line)) throw new MarkdownError(n, 'a blank (______) belongs on a "- " or numbered answer line, not in a paragraph');
    if (UPLOAD.test(line.trim())) return push({ kind: "para", text: line.trim(), line: n });
    if (para) para.parts.push(line.trim());
    else para = { parts: [line.trim()], line: n };
  });
  flush();
  return tokens;
}

// A readable, stable id fragment from a label: lower case, stop words dropped, four words at most.
export function slugFromLabel(label: string): string {
  const words = label
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w));
  const kept = words.length > 0 ? words.slice(0, 4) : label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).slice(0, 4);
  return kept.join("_") || "field";
}

function fieldSlug(label: string): string {
  const l = label.trim();
  if (/^anything to add/i.test(l)) return "notes";
  if (/^sign-in details/i.test(l)) return "signin";
  return slugFromLabel(l);
}

function stripBlank(text: string): string {
  return text.replace(BLANK, "").replace(/:\s*$/, "").trim();
}

function paragraphBlock(text: string): Block {
  const m = text.match(LABELLED);
  if (!m) return { type: "text", text };
  return { type: "labelled", label: m[1].trim(), text: m[2].trim() };
}

class IdSet {
  private used = new Set<string>();
  claim(base: string, line: number): string {
    let id = base;
    let n = 2;
    while (this.used.has(id)) id = `${base}_${n++}`;
    if (!/^[a-z0-9_]+$/.test(id)) throw new MarkdownError(line, `cannot make an id from "${base}"`);
    this.used.add(id);
    return id;
  }
}

function textField(itemId: string, raw: string, ids: IdSet, line: number): TextField {
  let label = stripBlank(raw);
  let required = true;
  if (OPTIONAL_MARK.test(label)) {
    label = label.replace(OPTIONAL_MARK, "").trim();
    required = false;
  }
  if (/^anything to add/i.test(label) || /if different from/i.test(label)) required = false;
  const signin = /^sign-in details/i.test(label);
  const secret = signin || /password/i.test(label);
  const field: TextField = { type: "text", id: ids.claim(`${itemId}_${fieldSlug(label)}`, line), label, required };
  if (secret) field.secret = true;
  if (secret && !signin) field.short = true;
  return field;
}

function toggleFields(itemId: string, raw: string, ids: IdSet, line: number, group: string): ToggleField[] {
  if (EXCLUSIVE.test(raw)) {
    return raw.split(EXCLUSIVE).map((part) => {
      const label = part.trim().replace(/\.$/, "");
      if (!label) throw new MarkdownError(line, "empty label in an exclusive toggle line");
      if (BLANK.test(part) || /:$/.test(label)) throw new MarkdownError(line, "an exclusive toggle line cannot carry a blank; add the blank as its own answer line");
      return { type: "toggle", id: ids.claim(`${itemId}_${slugFromLabel(label)}`, line), label, group };
    });
  }
  const withText = raw.match(TOGGLE_WITH_TEXT);
  if (withText) {
    const label = withText[1].trim();
    const inlineLabel = withText[2].trim();
    return [
      {
        type: "toggle",
        id: ids.claim(`${itemId}_${slugFromLabel(label)}`, line),
        label,
        inlineText: { id: ids.claim(`${itemId}_${slugFromLabel(inlineLabel)}`, line), label: inlineLabel },
      },
    ];
  }
  if (BLANK.test(raw)) throw new MarkdownError(line, 'a checkbox with a blank must read "Done. The label is: ______"');
  const label = raw.trim().replace(/\.$/, "");
  return [{ type: "toggle", id: ids.claim(`${itemId}_${slugFromLabel(label)}`, line), label }];
}

type Pending = { label: string; line: number } | null;
function noPending(): Pending {
  return null;
}

export function parseMarkdown(markdown: string): Questionnaire {
  const tokens = tokenize(markdown);
  if (tokens.length < 4) throw new MarkdownError(1, "the document is too short");
  if (tokens[0].kind !== "h1") throw new MarkdownError(tokens[0].line, "the first line must be the # title");
  if (tokens.some((t, i) => i > 0 && t.kind === "h1")) throw new MarkdownError(tokens.find((t, i) => i > 0 && t.kind === "h1")!.line, "only one # title");

  // The file ends with the closing paragraph and then the footer line. Several closing
  // paragraphs are allowed when a --- line separates them from the last item.
  const footerTok = tokens.pop()!;
  if (footerTok.kind !== "para" || tokens[tokens.length - 1]?.kind !== "para") {
    throw new MarkdownError(footerTok.line, "the document must end with the closing paragraph and the footer line");
  }
  let hrAt = -1;
  for (let k = tokens.length - 1; k > 0; k -= 1) if (tokens[k].kind === "hr") { hrAt = k; break; }
  const closingToks = [] as typeof tokens;
  if (hrAt > 0 && tokens.slice(hrAt + 1).every((t) => t.kind === "para")) {
    closingToks.push(...tokens.splice(hrAt + 1));
    tokens.pop();
  } else {
    closingToks.push(tokens.pop()!);
  }
  const strayHr = tokens.find((t) => t.kind === "hr");
  if (strayHr) throw new MarkdownError(strayHr.line, "a --- line is only allowed before the closing paragraphs");

  const ids = new IdSet();
  const q: Questionnaire = { title: tokens[0].text, byline: "", intro: [], sections: [], closing: closingToks.map((t) => t.text), footer: footerTok.text };

  let i = 1;
  // Byline: the line right after the title.
  if (tokens[i]?.kind !== "para" || tokens[i].text.startsWith("**")) throw new MarkdownError(tokens[i]?.line ?? 2, "the byline line must follow the title");
  q.byline = tokens[i].text;
  i += 1;

  // Intro: paragraphs (and numbered lists) before the first section.
  // Initialised through a call so the type stays the union; the closures below assign it.
  let pendingLabel = noPending();
  const assertNoPending = () => {
    if (pendingLabel) throw new MarkdownError(pendingLabel.line, `"${pendingLabel.label}" has nothing after it; add text on the same line or a numbered list below`);
  };
  const pushPara = (blocks: Block[], text: string, line: number) => {
    if (UPLOAD.test(text)) throw new MarkdownError(line, UPLOAD_FORM);
    if (pendingLabel) throw new MarkdownError(line, `"${pendingLabel.label}" has nothing after it; add text on the same line or a numbered list below`);
    const block = paragraphBlock(text);
    if (block.type === "labelled" && block.text === "") pendingLabel = { label: block.label, line };
    else blocks.push(block);
  };
  const takeSteps = (blocks: Block[]): void => {
    const items: string[] = [];
    while (tokens[i]?.kind === "num" && !BLANK.test(tokens[i].text)) items.push((tokens[i++] as Token).text);
    if (pendingLabel) {
      blocks.push({ type: "steps", label: pendingLabel.label, items });
      pendingLabel = null;
    } else {
      blocks.push({ type: "steps", items });
    }
  };
  while (i < tokens.length && tokens[i].kind !== "h2") {
    const t = tokens[i];
    if (t.kind === "para") {
      pushPara(q.intro, t.text, t.line);
      i += 1;
    } else if (t.kind === "num" && !BLANK.test(t.text)) {
      takeSteps(q.intro);
    } else {
      throw new MarkdownError(t.line, "only paragraphs and numbered steps belong between the byline and the first ## section");
    }
  }
  assertNoPending();

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind !== "h2") throw new MarkdownError(t.line, "expected a ## section");
    const head = t.text.match(SECTION_HEAD);
    if (!head) throw new MarkdownError(t.line, 'a section heading reads "## A. Title"');
    const section: Section = { key: head[1], title: head[2].trim(), intro: [], items: [] };
    if (q.sections.some((s) => s.key === section.key)) throw new MarkdownError(t.line, `section ${section.key} appears twice`);
    q.sections.push(section);
    i += 1;

    // Section intro: paragraphs before the first item.
    while (i < tokens.length && tokens[i].kind === "para") {
      const p = tokens[i];
      pushPara(section.intro, p.text, p.line);
      i += 1;
    }
    assertNoPending();

    while (i < tokens.length && tokens[i].kind !== "h2") {
      const s = tokens[i];
      if (s.kind === "h3") {
        const ih = s.text.match(ITEM_HEAD);
        if (!ih) throw new MarkdownError(s.line, 'an item heading reads "### A1. Title"');
        const item: Item = { id: ih[1].toLowerCase(), code: ih[1], title: ih[2].trim(), blocks: [], fields: [] };
        i += 1;
        while (i < tokens.length && tokens[i].kind !== "h2" && tokens[i].kind !== "h3") {
          const b = tokens[i];
          if (b.kind === "para" && UPLOAD.test(b.text)) {
            // The marker may sit anywhere in the item; it adds no text and no answer line.
            const value = b.text.match(UPLOAD)![1].trim();
            if (value !== "main" && value !== "optional") throw new MarkdownError(b.line, UPLOAD_FORM);
            if (item.upload) throw new MarkdownError(b.line, `an Upload line appears twice in ${item.code}`);
            assertNoPending();
            item.upload = value;
            i += 1;
          } else if (b.kind === "para") {
            if (item.fields.length > 0) throw new MarkdownError(b.line, "text after the answer lines; put the answer lines last in the item");
            pushPara(item.blocks, b.text, b.line);
            i += 1;
          } else if (b.kind === "num" && !BLANK.test(b.text)) {
            if (item.fields.length > 0) throw new MarkdownError(b.line, "steps after the answer lines; put the answer lines last in the item");
            takeSteps(item.blocks);
          } else if (b.kind === "num") {
            assertNoPending();
            const boxes: { id: string; label: string }[] = [];
            while (tokens[i]?.kind === "num" && BLANK.test(tokens[i].text)) {
              const n = tokens[i] as Token & { kind: "num" };
              boxes.push({ id: ids.claim(`${item.id}_${String(boxes.length + 1).padStart(2, "0")}`, n.line), label: stripBlank(n.text) });
              i += 1;
            }
            item.fields.push({ type: "boxes", id: item.id, boxes });
          } else if (b.kind === "check") {
            assertNoPending();
            // Each exclusive line is its own group: the first keeps the item id, later ones get a number.
            const groups = item.fields.filter((f) => f.type === "toggle" && f.group).map((f) => (f as ToggleField).group);
            const group = new Set(groups).size === 0 ? item.id : `${item.id}_g${new Set(groups).size + 1}`;
            item.fields.push(...toggleFields(item.id, b.text, ids, b.line, group));
            i += 1;
          } else if (b.kind === "dash") {
            assertNoPending();
            if (!BLANK.test(b.text)) throw new MarkdownError(b.line, 'a "- " line is an answer and must end with ______ (use a numbered list for steps; put "(optional)" before the colon)');
            item.fields.push(textField(item.id, b.text, ids, b.line));
            i += 1;
          } else {
            throw new MarkdownError(b.line, "unexpected line inside an item");
          }
        }
        assertNoPending();
        section.items.push(item);
      } else if (s.kind === "num") {
        // Numbered questions: "1. **C1. Label:** text ______".
        if (section.items.some((it) => it.ordinal === undefined)) throw new MarkdownError(s.line, "a section holds either ### items or numbered questions, not both");
        const m = s.text.match(CODED_QUESTION);
        if (!m) throw new MarkdownError(s.line, 'a numbered question reads "1. **C1. Label:** text ______"');
        const code = m[1];
        const item: Item = { id: code.toLowerCase(), code, title: m[2].trim(), ordinal: s.number, blocks: [], fields: [] };
        const body = m[3].trim();
        if (!BLANK.test(body)) throw new MarkdownError(s.line, "a numbered question ends with its blank: ... ______");
        const text = stripBlank(body);
        if (text) item.blocks.push({ type: "text", text });
        item.fields.push({ type: "text", id: ids.claim(item.id, s.line), label: "", required: true });
        section.items.push(item);
        i += 1;
      } else if (s.kind === "para") {
        if (UPLOAD.test(s.text)) throw new MarkdownError(s.line, `${UPLOAD_FORM}; a numbered question cannot take it`);
        throw new MarkdownError(s.line, "a paragraph after the questions; section text goes before the first question");
      } else {
        throw new MarkdownError(s.line, "unexpected line in a section");
      }
    }
    if (section.items.length === 0) throw new MarkdownError(t.line, `section ${section.key} has no items`);
  }

  if (q.sections.length === 0) throw new MarkdownError(1, "no ## sections found");
  const itemIds = q.sections.flatMap((s) => s.items.map((it) => it.id));
  const dup = itemIds.find((id, k) => itemIds.indexOf(id) !== k);
  if (dup) throw new MarkdownError(1, `item ${dup.toUpperCase()} appears twice`);
  return q;
}

// Every field id in document order, for checks that need a flat list without the app's helpers.
export function fieldIds(q: Questionnaire): string[] {
  const out: string[] = [];
  for (const s of q.sections)
    for (const it of s.items)
      for (const f of it.fields as Field[]) {
        if (f.type === "boxes") out.push(...f.boxes.map((b) => b.id));
        else {
          out.push(f.id);
          if (f.type === "toggle" && f.inlineText) out.push(f.inlineText.id);
        }
      }
  return out;
}
