import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "@/content/parse_markdown";
import { allItems, flatFields, questionnaire } from "@/content/questions";
import { omitForBlank, site } from "@/content/site";

// These checks run against the site's own content/questionnaire.md, whatever it holds, so
// they hold for every client.
const MD_PATH = new URL("../content/questionnaire.md", import.meta.url).pathname;
const md = readFileSync(MD_PATH, "utf8");

describe("the encoded content", () => {
  it("is what the parser makes of content/questionnaire.md, with the site.json byline applied", () => {
    const fresh = parseMarkdown(md);
    expect(questionnaire).toEqual({ ...fresh, byline: site.byline || fresh.byline });
  });

  it("has sections with items and unique field ids", () => {
    expect(questionnaire.sections.length).toBeGreaterThan(0);
    for (const s of questionnaire.sections) expect(s.items.length, s.key).toBeGreaterThan(0);
    const ids = flatFields.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^[a-z0-9_]+$/.test(id))).toBe(true);
  });

  it("marks every password and sign-in field as secret and required, and only those", () => {
    for (const f of flatFields) {
      const expected = f.kind === "text" && /password|^sign-in details/i.test(f.label);
      expect(f.secret, f.id).toBe(expected);
      if (f.secret) expect(f.required, f.id).toBe(true);
    }
  });

  // Both directions: every line of the markdown appears in the encoded content, and every
  // piece of encoded prose appears in the markdown.
  it("carries every line of the document", () => {
    const encoded = JSON.stringify({ ...questionnaire, byline: parseMarkdown(md).byline });
    const has = (needle: string) => encoded.includes(JSON.stringify(needle).slice(1, -1));
    const missing: string[] = [];
    for (const raw of md.split("\n")) {
      const line = raw.trim();
      if (!line || /^-{3,}$/.test(line)) continue;
      // An upload marker is not text; the next test checks it is encoded.
      if (/^Upload:\s*(main|optional)$/.test(line)) continue;
      const text = line
        .replace(/^#+\s*/, "")
        .replace(/^-\s*\[ \]\s*/, "")
        .replace(/^-\s*/, "")
        .replace(/^\d+\.\s*/, "")
        .replace(/:?\s*_{3,}$/, "")
        .replace(/\s*\(optional\)$/i, "")
        .trim();
      const needles: string[] = [];
      const bold = text.match(/^\*\*(.+?)\*\*\s*(.*)$/);
      if (bold) {
        const coded = bold[1].match(/^([A-Z]{1,2}\d{1,2})\.\s+(.*?):?$/);
        if (coded) needles.push(coded[1], coded[2]);
        else needles.push(bold[1]);
        if (bold[2]) needles.push(bold[2]);
      } else {
        for (const part of text.split(/,\s*or:\s+/)) {
          let t = part.replace(/\.$/, "");
          const doneWith = t.match(/^(.+?)\.\s+(.+)$/);
          if (doneWith && line.startsWith("- [ ]")) t = doneWith[2];
          const heading = t.match(/^([A-Z]{1,2}\d{0,2})\.\s+(.*)$/);
          needles.push(heading ? heading[2] : t);
        }
      }
      if (!needles.every(has)) missing.push(line);
    }
    expect(missing).toEqual([]);
  });

  it("marks exactly the items that carry an Upload: main line, and the optional ones", () => {
    const optional: string[] = [];
    let cur = "";
    for (const raw of md.split("\n")) {
      const head = raw.match(/^###\s+([A-Z]{1,2}\d{1,2})\./);
      if (head) cur = head[1].toLowerCase();
      else if (/^##?\s/.test(raw)) cur = "";
      if (/^Upload:\s*optional$/.test(raw.trim())) optional.push(cur);
    }
    expect(allItems().filter(({ item }) => item.upload === "optional").map(({ item }) => item.id)).toEqual(optional);
    const marked: string[] = [];
    let current = "";
    for (const raw of md.split("\n")) {
      const head = raw.match(/^###\s+([A-Z]{1,2}\d{1,2})\./);
      if (head) current = head[1].toLowerCase();
      else if (/^##?\s/.test(raw)) current = "";
      if (/^Upload:\s*main$/.test(raw.trim())) marked.push(current);
    }
    expect(allItems().filter(({ item }) => item.upload === "main").map(({ item }) => item.id)).toEqual(marked);
  });

  it("adds nothing the document does not say", () => {
    const skipKeys = new Set(["id", "code", "key", "group", "type", "boxesId", "byline", "upload"]);
    const strings: string[] = [];
    const walk = (node: unknown, key: string) => {
      if (typeof node === "string") {
        if (!skipKeys.has(key) && node.length > 0) strings.push(node);
      } else if (Array.isArray(node)) {
        node.forEach((n) => walk(n, key));
      } else if (node && typeof node === "object") {
        for (const [k, v] of Object.entries(node)) walk(v, k);
      }
    };
    walk(questionnaire, "");
    const invented = strings.filter((s) => !md.includes(s));
    expect(invented).toEqual([]);
  });

  it("orders the flat fields as the document does", () => {
    const order = allItems().map(({ item }) => item.id);
    const seen = flatFields.map((f) => f.itemId);
    const firstIndex = seen.map((id) => order.indexOf(id));
    expect(firstIndex).toEqual([...firstIndex].sort((a, b) => a - b));
  });
});

describe("blank_omit", () => {
  it("removes the listed sentences and tidies the spaces", () => {
    const [first] = site.blank_omit;
    if (!first) return;
    expect(omitForBlank(`${first} Kept sentence.`)).toBe("Kept sentence.");
    expect(omitForBlank(`Kept. ${first}`)).toBe("Kept.");
    expect(omitForBlank("Nothing to remove.")).toBe("Nothing to remove.");
  });
});
