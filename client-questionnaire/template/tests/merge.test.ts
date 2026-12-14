import { describe, expect, it } from "vitest";
import { mergeDocument, mergeValues, parseDocument, sanitizePatch, MAX_TEXT_LENGTH } from "@/lib/answers";
import { flatFields } from "@/content/questions";

const toggle = flatFields.find((f) => f.kind === "toggle" && !f.group)!.id;
const [text, text2] = flatFields.filter((f) => f.kind === "text").map((f) => f.id);
const group = flatFields.find((f) => f.group)?.group;
const groupIds = group ? flatFields.filter((f) => f.group === group).map((f) => f.id) : [];

describe("sanitizePatch", () => {
  it("keeps only known ids with the right type", () => {
    const out = sanitizePatch({ [toggle]: true, [text]: "note", not_a_field: "x", [text2]: 42, [`${toggle}_x`]: "yes" });
    expect(out).toEqual({ [toggle]: true, [text]: "note" });
    expect(sanitizePatch({ [toggle]: "yes" })).toEqual({});
  });

  it("caps long text and rejects non-objects", () => {
    const long = "x".repeat(MAX_TEXT_LENGTH + 50);
    expect(sanitizePatch({ [text]: long })[text]).toHaveLength(MAX_TEXT_LENGTH);
    expect(sanitizePatch(null)).toEqual({});
    expect(sanitizePatch([1, 2])).toEqual({});
    expect(sanitizePatch(text)).toEqual({});
  });
});

describe("mergeValues", () => {
  it("merges a partial patch over existing values", () => {
    const current = { [toggle]: true, [text]: "SAP" };
    expect(mergeValues(current, { [text2]: "Excel" })).toEqual({ [toggle]: true, [text]: "SAP", [text2]: "Excel" });
  });

  it("drops toggles switched off and empty text", () => {
    const current = { [toggle]: true, [text]: "SAP" };
    expect(mergeValues(current, { [toggle]: false, [text]: "   " })).toEqual({});
  });

  it.skipIf(groupIds.length < 2)("keeps an exclusive group exclusive", () => {
    const [a, b] = groupIds;
    const first = mergeValues({}, { [a]: true });
    expect(first).toEqual({ [a]: true });
    expect(mergeValues(first, { [b]: true })).toEqual({ [b]: true });
  });

  it("does not mutate the input", () => {
    const current = { [text]: "SAP" };
    mergeValues(current, { [text]: "Oracle" });
    expect(current).toEqual({ [text]: "SAP" });
  });
});

describe("mergeDocument and parseDocument", () => {
  it("stamps updatedAt", () => {
    const now = new Date("2026-09-26T10:00:00Z");
    const doc = mergeDocument({ version: 1, updatedAt: null, values: {} }, { [text]: "SAP" }, now);
    expect(doc).toEqual({ version: 1, updatedAt: "2026-09-26T10:00:00.000Z", values: { [text]: "SAP" } });
  });

  it("parses a stored document defensively", () => {
    expect(parseDocument(null)).toEqual({ version: 1, updatedAt: null, values: {} });
    expect(parseDocument({ updatedAt: "2026-09-26T10:00:00.000Z", values: { [text]: "SAP", nope: 1 } })).toEqual({
      version: 1,
      updatedAt: "2026-09-26T10:00:00.000Z",
      values: { [text]: "SAP" },
    });
  });
});
