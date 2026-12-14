// Ids taken from the site's own questionnaire, so the file tests hold for any client.
import { allItems, flatFields, type Item } from "@/content/questions";
import { progressUnitsForItem } from "@/lib/answers";
import { FILE_ANSWER_ITEMS, type StoredFile } from "@/lib/files";

export const items: Item[] = allItems().map(({ item }) => item);
export const itemIds = items.map((i) => i.id);
export const ITEM_A = itemIds[0];
export const ITEM_B = itemIds[1] ?? itemIds[0];
// Items marked "Upload: main", items marked "Upload: optional", and items with no box.
export const mainIds = itemIds.filter((id) => FILE_ANSWER_ITEMS.has(id));
export const MAIN: string | null = mainIds[0] ?? null;
export const optionalIds = items.filter((i) => i.upload === "optional").map((i) => i.id);
export const boxIds = items.filter((i) => i.upload).map((i) => i.id);
export const plainIds = items.filter((i) => !i.upload).map((i) => i.id);
export const textIds = flatFields.filter((f) => f.kind === "text" && !f.boxesId).map((f) => f.id);
export const toggleIds = flatFields.filter((f) => f.kind === "toggle").map((f) => f.id);

export const itemById = (id: string): Item => items.find((i) => i.id === id)!;

// Progress units a file can complete: the toggles of a main item, or its own file unit.
export function fileUnits(id: string) {
  return progressUnitsForItem(itemById(id)).filter((u) => u.kind === "toggle" || u.kind === "file");
}

export const uploadPath = (itemId: string, tag: string, name: string) => `uploads/${itemId}/0123456789${tag}-${name}`;

export function storedFile(itemId: string, n = 1, extra: Partial<StoredFile> = {}): StoredFile {
  return {
    itemId,
    name: `list_${n}.xlsx`,
    size: 2_200_000,
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pathname: `uploads/${itemId}/abcdef12${String(n).padStart(4, "0")}-list_${n}.xlsx`,
    uploadedAt: "2026-10-06T08:00:00.000Z",
    ...extra,
  };
}
