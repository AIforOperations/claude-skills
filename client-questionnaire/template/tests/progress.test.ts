import { describe, expect, it } from "vitest";
import { computeProgress, isFileOnly, isItemComplete, progressUnitsForItem } from "@/lib/answers";
import { allItems, flatFields, questionnaire } from "@/content/questions";
import type { AnswerValues } from "@/lib/answers";

// Expectations are derived from the content, so the checks hold for any questionnaire.
const toggles = flatFields.filter((f) => f.kind === "toggle");
const groups = new Set(toggles.filter((f) => f.group).map((f) => f.group!));
const requiredText = flatFields.filter((f) => f.kind === "text" && f.required && !f.boxesId);
const optionalText = flatFields.filter((f) => f.kind === "text" && !f.required && !f.boxesId);
const boxGroups = new Set(flatFields.filter((f) => f.boxesId).map((f) => f.boxesId!));
// An "Upload: main" item with no answer lines is one unit of its own, done once a file is attached.
const fileOnly = allItems().filter(({ item }) => isFileOnly(item)).map(({ item }) => item.id);
const expectedTotal = toggles.filter((f) => !f.group).length + groups.size + requiredText.length + boxGroups.size + fileOnly.length;
const fileFor = (itemId: string) => ({ itemId, name: "a.png", size: 1, type: "image/png", pathname: `uploads/${itemId}/0123456789ab-a.png`, uploadedAt: "x" });

function everything(): AnswerValues {
  const values: AnswerValues = {};
  for (const f of flatFields) {
    if (f.kind === "toggle") values[f.id] = true;
    else if (f.required || f.boxesId) values[f.id] = "answer";
  }
  return values;
}

describe("progress", () => {
  it("counts one unit per toggle, exclusive group, required text, box list and file-only item", () => {
    const p = computeProgress({});
    expect(p.total).toBe(expectedTotal);
    expect(p.done).toBe(0);
    expect(p.left).toBe(expectedTotal);
    expect(p.percent).toBe(0);
    expect(p.sections.map((s) => s.key)).toEqual(questionnaire.sections.map((s) => s.key));
    expect(p.sections.reduce((n, s) => n + s.total, 0)).toBe(expectedTotal);
    expect(p.nextUnansweredItemId).toBe(allItems()[0].item.id);
  });

  it("ignores optional text and blank strings", () => {
    const values: AnswerValues = {};
    for (const f of optionalText) values[f.id] = "a note";
    values[requiredText[0].id] = "   ";
    expect(computeProgress(values).done).toBe(0);
  });

  it("counts an exclusive group once, whichever side is on", () => {
    for (const g of groups) {
      const members = toggles.filter((f) => f.group === g);
      expect(members.length).toBeGreaterThan(1);
      for (const m of members) expect(computeProgress({ [m.id]: true }).done).toBe(1);
      expect(computeProgress(Object.fromEntries(members.map((m) => [m.id, true]))).done).toBe(1);
    }
  });

  it("counts every secret field as a required unit", () => {
    const secrets = flatFields.filter((f) => f.secret);
    for (const s of secrets) expect(computeProgress({ [s.id]: "x" }).done).toBe(1);
    expect(computeProgress(Object.fromEntries(secrets.map((s) => [s.id, "x"]))).done).toBe(secrets.length);
  });

  it("counts a box list as one unit, complete once any box has text", () => {
    for (const b of boxGroups) {
      const boxes = flatFields.filter((f) => f.boxesId === b);
      expect(computeProgress({ [boxes[boxes.length - 1].id]: "Dear supplier" }).done).toBe(1);
      expect(computeProgress({ [boxes[0].id]: "   " }).done).toBe(0);
    }
  });

  it("needs every unit of an item before the item is complete", () => {
    for (const { item } of allItems()) {
      const units = progressUnitsForItem(item);
      if (units.length < 2) continue;
      const partial: AnswerValues = {};
      const first = units[0];
      for (const f of first.fields) partial[f.id] = first.kind === "toggle" ? true : "x";
      expect(isItemComplete(partial, item), item.code).toBe(false);
      expect(computeProgress(partial).nextUnansweredItemId).toBe(allItems()[0].item.id === item.id ? item.id : allItems()[0].item.id);
    }
  });

  it("counts a file-only item once a file is attached, and only then", () => {
    for (const id of fileOnly) {
      expect(computeProgress({}).units.find((u) => u.itemId === id)?.done).toBe(false);
      expect(computeProgress({}, [fileFor(id)]).done).toBe(1);
    }
  });

  it("reaches 100% when every unit is answered", () => {
    const p = computeProgress(everything(), fileOnly.map(fileFor));
    expect(p.done).toBe(p.total);
    expect(p.left).toBe(0);
    expect(p.percent).toBe(100);
    expect(p.nextUnansweredItemId).toBeNull();
  });
});
