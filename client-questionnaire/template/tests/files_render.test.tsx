import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PrintView } from "@/components/print_view";
import { Questionnaire } from "@/components/questionnaire";
import { allItems } from "@/content/questions";
import { computeProgress, progressUnitsForItem } from "@/lib/answers";
import type { StoredFile } from "@/lib/files";
import { MAIN, boxIds, fileUnits, itemById, items, mainIds, optionalIds, plainIds, textIds } from "./helpers/content_ids";

// An item with a box that is not the answer, else a main one: files in these tests sit on it.
// A questionnaire with no box at all skips these blocks.
const PLAIN = optionalIds[0] ?? mainIds[0];
const fileOn = (itemId: string, name: string, size: number, tag: string): StoredFile => ({
  itemId,
  name,
  size,
  type: "application/octet-stream",
  pathname: `uploads/${itemId}/0123456789${tag}-${name.replace(/ /g, "_")}`,
  uploadedAt: "2026-10-06T08:00:00.000Z",
});
const doc = { version: 1 as const, updatedAt: "2026-10-06T08:00:00.000Z", values: { [textIds[0]]: "SAP" } };
const count = (html: string, s: string) => html.split(s).length - 1;
// The <article> of one item, from the rendered page.
function article(html: string, itemId: string): string {
  const at = html.indexOf(`id="item-${itemId}"`);
  const start = html.lastIndexOf("<article", at);
  return html.slice(start, html.indexOf("</article>", at));
}
// Items whose every unit a file completes collapse once a file is there.
const fileCompletes = (id: string) => progressUnitsForItem(itemById(id)).length === fileUnits(id).length;

describe.skipIf(!PLAIN)("attach files box", () => {
  // Files on an item that stays open.
  const openFiles = [fileOn(PLAIN, "Supplier list.xlsx", 2_202_010, "ab"), fileOn(PLAIN, "export sample.csv", 5_000, "ac")];
  const edit = renderToStaticMarkup(<Questionnaire mode="edit" initial={doc} initialFiles={openFiles} loadFailed={false} uploadMode="local" />);

  it("appears once on every item with an Upload line, and nowhere else", () => {
    expect(boxIds.length).toBeGreaterThan(0);
    for (const id of boxIds) expect(edit, id).toContain(`data-item="${id}"`);
    for (const id of plainIds) expect(article(edit, id)).not.toContain("files_field");
    expect(count(edit, 'class="field files_field"')).toBe(boxIds.length);
    expect(count(edit, "Choose files")).toBe(boxIds.length);
  });

  it("says the file is the answer on Upload: main items, and optional on Upload: optional items", () => {
    expect(count(edit, "Upload the file here. Raw exports are fine.")).toBe(mainIds.length);
    for (const id of optionalIds) expect(article(edit, id)).toContain('Attach files<span class="optional"> (optional)</span>');
    for (const id of mainIds) expect(article(edit, id)).not.toContain("Attach files<span");
  });

  it("lists stored files with size, a download link and Remove", () => {
    expect(edit).toContain("Supplier list.xlsx");
    expect(edit).toContain("2.1 MB");
    expect(edit).toContain(`href="/api/files/download?pathname=uploads%2F${PLAIN}%2F0123456789ab-Supplier_list.xlsx"`);
    expect(edit).toContain('aria-label="Remove Supplier list.xlsx"');
  });

  it("works with a document saved before files existed", () => {
    const html = renderToStaticMarkup(<Questionnaire mode="edit" initial={{ version: 1, updatedAt: null, values: {} }} loadFailed={false} />);
    expect(count(html, 'class="field files_field"')).toBe(boxIds.length);
  });
});

describe.skipIf(!MAIN)("an Upload: main item", () => {
  const main = MAIN!;
  const files = [fileOn(main, "Supplier list.xlsx", 2_202_010, "ab")];

  it("is marked done from the file alone, with no tick written", () => {
    const html = renderToStaticMarkup(<Questionnaire mode="edit" initial={doc} initialFiles={files} loadFailed={false} />);
    const a = article(html, main);
    if (fileCompletes(main)) {
      expect(a).toContain("item is_complete");
      expect(a).toContain(">Done</span>");
    }
    expect(a).not.toContain('aria-pressed="true"');
    const section = allItems().find(({ item }) => item.id === main)!.section.key;
    const s = computeProgress(doc.values, files).sections.find((x) => x.key === section)!;
    const without = computeProgress(doc.values).sections.find((x) => x.key === section)!;
    expect(s.done - without.done).toBe(fileUnits(main).length);
    expect(html).toContain(`chip_key">${section}</span><span class="chip_count num">${s.done}/${s.total}`);
  });

  it("names its files when collapsed", () => {
    if (!fileCompletes(main)) return;
    const two = [...files, fileOn(main, "Second list.csv", 5_000, "ad")];
    const html = renderToStaticMarkup(<Questionnaire mode="edit" initial={doc} initialFiles={two} loadFailed={false} />);
    const a = article(html, main);
    expect(a).toContain("is_collapsed");
    expect(a).toContain("2 files attached");
    expect(a).toContain("Supplier list.xlsx, Second list.csv");
  });
});

describe.skipIf(!PLAIN)("review page", () => {
  const files = [...(MAIN ? [fileOn(MAIN, "Supplier list.xlsx", 2_202_010, "ab")] : []), fileOn(PLAIN, "export sample.csv", 5_000, "ac")];
  const review = renderToStaticMarkup(<Questionnaire mode="review" initial={doc} initialFiles={files} loadFailed={false} />);

  it("lists each item's files with a download link and no upload or remove", () => {
    expect(count(review, ">Download<")).toBe(files.length);
    expect(review).toContain("export sample.csv");
    expect(review).toContain("5 KB");
    expect(review).not.toContain("Choose files");
    expect(review).not.toContain("Remove");
    const screen = review.slice(0, review.indexOf('class="print_only"'));
    expect(count(screen, "No file attached")).toBe(mainIds.filter((id) => !files.some((f) => f.itemId === id)).length);
  });
});

describe.skipIf(!PLAIN)("print view", () => {
  const files = [fileOn(PLAIN, "Supplier list.xlsx", 2_202_010, "ab"), fileOn(PLAIN, "export sample.csv", 5_000, "ac")];

  it("lists file names and sizes under their item", () => {
    const html = renderToStaticMarkup(<PrintView values={{}} files={files} updatedAt={null} />);
    expect(html).toContain("Attached: Supplier list.xlsx, 2.1 MB");
    expect(html).toContain("Attached: export sample.csv, 5 KB");
    const item = itemById(PLAIN);
    const at = html.indexOf(`>${item.code}<`);
    const block = html.slice(at, html.indexOf("</article>", at));
    expect(block).toContain("Attached: Supplier list.xlsx");
  });

  it("says No file attached under an item answered by a file alone, and nothing in the blank PDF", () => {
    const fileOnly = items.filter((i) => i.upload === "main" && i.fields.length === 0);
    const html = renderToStaticMarkup(<PrintView values={{}} files={[]} updatedAt={null} />);
    for (const i of fileOnly) {
      const at = html.indexOf(`>${i.code}<`);
      expect(html.slice(at, html.indexOf("</article>", at))).toContain("No file attached");
    }
    const blank = renderToStaticMarkup(<PrintView values={{}} files={files} updatedAt={null} blank />);
    expect(blank).not.toContain("Attached:");
    expect(blank).not.toContain("No file attached");
  });
});
