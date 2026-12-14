import { describe, expect, it } from "vitest";
import { computeProgress, isItemComplete, mergeDocument, parseDocument, progressUnitsForItem, recordAnswered } from "@/lib/answers";
import {
  FileCapError,
  LIMIT_TEXT,
  MAX_FILE_BYTES,
  MAX_FILES_PER_ITEM,
  addFileToDocument,
  emptyFilesDocument,
  parseFilesDocument,
  removeFileFromDocument,
  replaceItemFiles,
  buildUploadPath,
  contentDisposition,
  formatSize,
  parseUploadPath,
  precheckFile,
  safeFileName,
  sniffMatches,
} from "@/lib/files";
import type { Item } from "@/content/questions";
import { flatFields } from "@/content/questions";
import { ITEM_A, ITEM_B, MAIN, fileUnits, itemById, mainIds, plainIds, storedFile as file, textIds, toggleIds } from "./helpers/content_ids";
import { PDF_BYTES, PNG_BYTES, XLSX_BYTES } from "./helpers/fake_blob";

const now = new Date("2026-10-06T08:00:00Z");

describe("answers.json keeps its shape", () => {
  it("an answers document never carries files", () => {
    const doc = parseDocument({ version: 1, updatedAt: null, values: { [textIds[0]]: "SAP" }, files: [file(ITEM_A)] });
    expect(Object.keys(doc)).toEqual(["version", "updatedAt", "values"]);
  });

  it("an answer save writes only the keys it had before attachments", () => {
    const stored = { version: 1, updatedAt: "2026-10-01T00:00:00.000Z", values: { [textIds[0]]: "SAP", [toggleIds[0]]: true } };
    const doc = parseDocument(JSON.parse(JSON.stringify(stored)));
    const saved = recordAnswered(mergeDocument(doc, { [textIds[1]]: "Excel" }, now), { [textIds[1]]: "Excel" }, now);
    expect(Object.keys(saved)).toEqual(["version", "updatedAt", "values", "activity"]);
    expect(saved.values).toEqual({ ...stored.values, [textIds[1]]: "Excel" });
  });
});

describe("files document", () => {
  it(`adding is idempotent by pathname and capped at ${MAX_FILES_PER_ITEM} per item`, () => {
    let doc = emptyFilesDocument();
    doc = addFileToDocument(doc, file(ITEM_A, 1), MAX_FILES_PER_ITEM, now);
    expect(addFileToDocument(doc, file(ITEM_A, 1), MAX_FILES_PER_ITEM, now)).toBe(doc);
    for (let i = 2; i <= MAX_FILES_PER_ITEM; i++) doc = addFileToDocument(doc, file(ITEM_A, i), MAX_FILES_PER_ITEM, now);
    expect(doc.files).toHaveLength(MAX_FILES_PER_ITEM);
    expect(() => addFileToDocument(doc, file(ITEM_A, 99), MAX_FILES_PER_ITEM, now)).toThrow(FileCapError);
    if (ITEM_B !== ITEM_A) expect(addFileToDocument(doc, file(ITEM_B, 99), MAX_FILES_PER_ITEM, now).files).toHaveLength(MAX_FILES_PER_ITEM + 1);
  });

  it("removes one file and nothing else", () => {
    let doc = emptyFilesDocument();
    doc = addFileToDocument(addFileToDocument(doc, file(ITEM_A, 1), 10, now), file(ITEM_A, 2), 10, now);
    const next = removeFileFromDocument(doc, file(ITEM_A, 1).pathname, now);
    expect(next.files).toEqual([file(ITEM_A, 2)]);
    expect(removeFileFromDocument(next, `uploads/${ITEM_A}/nope0000-x.xlsx`, now)).toBe(next);
  });

  it("drops malformed entries and duplicates when parsing", () => {
    const doc = parseFilesDocument({ version: 1, updatedAt: null, files: [file(ITEM_A), file(ITEM_A), { name: 3 }, null, "x"] });
    expect(doc.files).toEqual([file(ITEM_A)]);
    expect(parseFilesDocument(null)).toEqual(emptyFilesDocument());
  });

  it("replaces only one item's entries", () => {
    if (ITEM_A === ITEM_B) return;
    const current = [file(ITEM_A, 1), file(ITEM_B, 2), file(ITEM_A, 3)];
    const fresh = [file(ITEM_A, 1), file(ITEM_B, 9)];
    expect(replaceItemFiles(current, ITEM_A, fresh)).toEqual([file(ITEM_B, 2), file(ITEM_A, 1)]);
  });
});

describe.skipIf(!MAIN)("progress with files on an Upload: main item", () => {
  const main = MAIN!;
  const units = fileUnits(main).length;

  it("a file completes the item's checkbox units without writing a value", () => {
    const values = {};
    const p = computeProgress(values, [file(main)]);
    expect(p.done).toBe(units);
    expect(p.units.filter((u) => u.itemId === main && u.done)).toHaveLength(units);
    expect(values).toEqual({});
    const item = itemById(main);
    const onlyFileUnits = progressUnitsForItem(item).length === units;
    expect(isItemComplete({}, item, [file(main)])).toBe(onlyFileUnits);
    expect(isItemComplete({}, item)).toBe(false);
  });

  it("leaves file-completable units out when the file list is unknown", () => {
    const all = computeProgress({}, []);
    const allMainUnits = mainIds.reduce((n, id) => n + fileUnits(id).length, 0);
    const unknown = computeProgress({}, [], { filesUnknown: true });
    expect(unknown.total).toBe(all.total - allMainUnits);
    expect(unknown.units.some((u) => mainIds.includes(u.itemId) && fileUnits(u.itemId).some((f) => f.id === u.id))).toBe(false);
    const firstToggle = fileUnits(main).find((u) => u.kind === "toggle");
    if (firstToggle) {
      const ticked = computeProgress({ [firstToggle.fields[0].id]: true }, [], { filesUnknown: true });
      expect(ticked.total).toBe(unknown.total + 1);
      expect(ticked.done).toBe(1);
    }
    // Everything answered except what a file could complete: with the list unknown, nothing is open.
    const fileToggleIds = new Set(mainIds.flatMap((id) => fileUnits(id).flatMap((u) => u.fields.map((f) => f.id))));
    const allButFiles: Record<string, string | boolean> = {};
    const seenGroups = new Set<string>();
    for (const f of flatFields) {
      if (fileToggleIds.has(f.id)) continue;
      if (f.kind === "toggle") {
        if (f.group && seenGroups.has(f.group)) continue;
        if (f.group) seenGroups.add(f.group);
        allButFiles[f.id] = true;
      } else if (f.required || f.boxesId) allButFiles[f.id] = "answer";
    }
    const rest = computeProgress(allButFiles, [], { filesUnknown: true });
    expect(rest.nextUnansweredItemId).toBeNull();
    expect(rest.left).toBe(0);
    expect(computeProgress(allButFiles, []).nextUnansweredItemId).toBe(mainIds[0]);
  });

  it("counts every main item the same way, and nothing else", () => {
    const allMainUnits = mainIds.reduce((n, id) => n + fileUnits(id).length, 0);
    expect(computeProgress({}, mainIds.map((id) => file(id))).done).toBe(allMainUnits);
    expect(computeProgress({}, plainIds.map((id) => file(id))).done).toBe(0);
  });
});

describe("an item answered by a file alone", () => {
  const logo: Item = { id: "zz1", code: "ZZ1", title: "Your logo", blocks: [], fields: [], upload: "main" };

  it("has one unit of its own, done once a file is attached", () => {
    const units = progressUnitsForItem(logo);
    expect(units).toEqual([{ id: "file:zz1", itemId: "zz1", fields: [], kind: "file" }]);
    expect(isItemComplete({}, logo)).toBe(false);
    expect(isItemComplete({}, logo, [file("zz1")])).toBe(true);
    expect(isItemComplete({}, logo, [file("zz2")])).toBe(false);
  });

  it("without the marker, an item with no answer lines has no unit", () => {
    expect(progressUnitsForItem({ ...logo, upload: undefined })).toEqual([]);
  });
});

describe("upload paths and names", () => {
  it("builds a safe path under the item", () => {
    const p = buildUploadPath(ITEM_A, "Supplier list (Sept) 2026.xlsx", "0123456789abcdef");
    expect(p).toBe(`uploads/${ITEM_A}/0123456789abcdef-Supplier_list_Sept_2026.xlsx`);
    expect(parseUploadPath(p)).toEqual({ itemId: ITEM_A, id: "0123456789abcdef", fileName: "Supplier_list_Sept_2026.xlsx", ext: "xlsx" });
    expect(safeFileName("../../etc/passwd.csv")).toBe("passwd.csv");
    expect(safeFileName("قائمة.pdf")).toBe("file.pdf");
  });

  it("refuses unknown items, traversal, other paths and bad types", () => {
    for (const bad of [
      "uploads/zz9/0123456789-a.xlsx",
      `uploads/${ITEM_A}/../answers.json`,
      `uploads/${ITEM_A}/0123456789-..xlsx`,
      "answers.json",
      "files.json",
      `uploads/${ITEM_A}/0123456789-page.html`,
      `uploads/${ITEM_A}/0123456789-logo.svg`,
      `uploads/${ITEM_A}/0123456789-run.exe`,
      `uploads/${ITEM_A}/0123456789-a.XLSX`,
      `/uploads/${ITEM_A}/0123456789-a.xlsx`,
      `uploads/${ITEM_A}/short-a.xlsx`,
      42,
      null,
    ]) {
      expect(parseUploadPath(bad), String(bad)).toBeNull();
    }
  });

  it("prechecks type, size and the cap in the browser", () => {
    expect(precheckFile(ITEM_A, "a.xlsx", 10, 0)).toBeNull();
    expect(precheckFile(ITEM_A, "a.html", 10, 0)).toMatch(/Web pages are not accepted/);
    expect(precheckFile(ITEM_A, "a.htm", 10, 0)).toMatch(/Web pages are not accepted/);
    expect(precheckFile(ITEM_A, "logo.svg", 10, 0)).toBe("SVG files are not accepted. Use PNG or JPG.");
    expect(precheckFile(ITEM_A, "a.exe", 10, 0)).toBe("This type of file is not accepted. Use xlsx, xls, csv, pdf, doc, docx, txt, png, jpg, webp or zip.");
    expect(precheckFile(ITEM_A, "a.xlsx", MAX_FILE_BYTES + 1, 0)).toBe(LIMIT_TEXT.tooBig);
    expect(precheckFile(ITEM_A, "a.xlsx", 10, MAX_FILES_PER_ITEM)).toBe(LIMIT_TEXT.itemFull);
    expect(precheckFile("zz", "a.xlsx", 10, 0)).toMatch(/does not take files/);
  });

  it("states the caps from one place", () => {
    expect(MAX_FILE_BYTES).toBe(20 * 1024 * 1024);
    expect(LIMIT_TEXT.tooBig).toBe("This file is larger than 20 MB.");
    expect(LIMIT_TEXT.itemFull).toBe("This item already has 10 files. Remove one to add another.");
    expect(LIMIT_TEXT.dropMeta).toBe("Excel, CSV, PDF, Word, text, images or zip. Up to 20 MB each.");
  });

  it("formats sizes and a safe Content-Disposition", () => {
    expect(formatSize(2_202_010)).toBe("2.1 MB");
    expect(formatSize(5_000)).toBe("5 KB");
    expect(contentDisposition('Supplier "list".xlsx')).toBe(`attachment; filename="Supplier _list_.xlsx"; filename*=UTF-8''Supplier%20%22list%22.xlsx`);
    expect(contentDisposition("قائمة.pdf")).toMatch(/^attachment; filename="_____\.pdf"; filename\*=UTF-8''%D9%82/);
    expect(contentDisposition("a\r\nb.pdf")).not.toMatch(/[\r\n]/);
  });
});

describe("content check", () => {
  const text = (s: string) => new TextEncoder().encode(s);
  it("accepts real signatures", () => {
    expect(sniffMatches("xlsx", XLSX_BYTES)).toBe(true);
    expect(sniffMatches("png", PNG_BYTES)).toBe(true);
    expect(sniffMatches("pdf", PDF_BYTES)).toBe(true);
    expect(sniffMatches("csv", text("code,name\nA1,Bolt\n"))).toBe(true);
    expect(sniffMatches("xls", text("code\tname\nA1\tBolt\n"))).toBe(true);
    expect(sniffMatches("jpg", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(sniffMatches("webp", text("RIFF\x00\x00\x00\x00WEBPVP8 "))).toBe(true);
  });

  it("accepts an HTML table or Excel XML saved as xls or xlsx (ERP export)", () => {
    const style = "<style>" + "td{}".repeat(3000) + "</style>";
    expect(sniffMatches("xls", text(`<html><head>${style}</head><body><table><tr><td>1</td></tr></table></body></html>`))).toBe(true);
    expect(sniffMatches("xlsx", text("<!DOCTYPE html><html><table><tr><td>1</td></tr></table></html>"))).toBe(true);
    expect(sniffMatches("xls", text('<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"></Workbook>'))).toBe(true);
  });

  it("refuses web pages, SVG and mismatched bytes", () => {
    expect(sniffMatches("csv", text("<!doctype html><html><script>alert(1)</script>"))).toBe(false);
    expect(sniffMatches("txt", text("  <svg xmlns='http://www.w3.org/2000/svg'/>"))).toBe(false);
    expect(sniffMatches("xls", text("<svg><table></table></svg>"))).toBe(false);
    expect(sniffMatches("xls", text("<html><body><p>no table</p></body></html>"))).toBe(false);
    expect(sniffMatches("docx", text("<html><table></table></html>"))).toBe(false);
    expect(sniffMatches("csv", text("a,b\n1,<script>x</script>"))).toBe(false);
    expect(sniffMatches("png", text("<svg/>"))).toBe(false);
    expect(sniffMatches("pdf", PNG_BYTES)).toBe(false);
    expect(sniffMatches("xlsx", PDF_BYTES)).toBe(false);
    expect(sniffMatches("doc", text("plain"))).toBe(false);
  });
});
