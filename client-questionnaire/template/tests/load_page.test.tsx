import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeProgress } from "@/lib/answers";
import { ITEM_B, items } from "./helpers/content_ids";

const roles = { client: true, review: true };
const readAnswers = vi.fn();
const readFiles = vi.fn();

vi.mock("@/lib/session", () => ({
  hasRole: async (role: "client" | "review") => roles[role],
  clientName: async () => (roles.client ? "Jane Smith" : null),
}));
vi.mock("@/lib/storage", () => ({ readAnswers, readFiles, localFileMode: () => true }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

// A plain text answer that renders as a growing textarea.
const textId = items.flatMap((i) => i.fields).find((f) => f.type === "text" && !f.secret && !f.short)!.id;
const answers = { version: 1, updatedAt: "2026-10-06T08:00:00.000Z", values: { [textId]: "SAP B1 stored answer" } };
const files = {
  version: 1,
  updatedAt: null,
  files: [{ itemId: ITEM_B, name: "export.csv", size: 5000, type: "text/csv", pathname: `uploads/${ITEM_B}/0123456789ab-export.csv`, uploadedAt: "x" }],
};

async function render(page: "home" | "review") {
  const mod = page === "home" ? await import("@/app/page") : await import("@/app/review/page");
  return renderToStaticMarkup(await mod.default());
}

beforeEach(() => {
  readAnswers.mockReset();
  readFiles.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("page load when the file list fails", () => {
  it("keeps the stored answers editable and turns the file boxes off", async () => {
    readAnswers.mockResolvedValue(answers);
    readFiles.mockRejectedValue(new Error("blob 503"));
    const html = await render("home");
    expect(html).toMatch(new RegExp(`<textarea[^>]*id="${textId}"[^>]*>SAP B1 stored answer</textarea>`));
    expect(html).toContain("Files could not be loaded just now. Reload the page to see or add files.");
    expect(html).not.toContain("Choose files");
    expect(html).not.toContain("editing is off");
    expect(html).toContain("Download PDF");
    // Units a file could complete are unknown, not open: they are left out of the count.
    const p = computeProgress(answers.values, [], { filesUnknown: true });
    expect(p.total).toBeLessThanOrEqual(computeProgress(answers.values).total);
    expect(html).toContain(`${p.percent}% done, ${p.left} ${p.left === 1 ? "item" : "items"} left`);
    const print = html.slice(html.indexOf('class="print_only"'));
    expect(print.split("Files could not be loaded").length - 1).toBe(items.length);
    expect(print).not.toContain("Attached:");
  });
});

describe("page load when the answers fail", () => {
  for (const page of ["home", "review"] as const) {
    it(`${page}: no inputs at all and a reload banner`, async () => {
      readAnswers.mockRejectedValue(new Error("answers.json is not valid JSON"));
      readFiles.mockResolvedValue(files);
      const html = await render(page);
      expect(html).not.toMatch(/<textarea|<input/);
      expect(html).not.toContain("Choose files");
      expect(html).not.toContain("done_btn");
      expect(html).toContain("Saved answers could not be loaded just now, so editing is off to keep them safe. Reload the page to continue.");
      const screen = html.slice(0, html.indexOf('class="print_only"'));
      expect(screen).not.toContain("Download PDF");
      expect(screen).not.toMatch(/% done|save_status/);
      expect(screen).toContain('<span class="progress_text">Not loaded</span>');
      expect(screen).not.toContain("chip_count");
      expect(screen).not.toContain("Next unanswered");
      expect(screen).not.toContain('role="progressbar"');
      expect(screen).not.toContain('class="activity"');
      const print = html.slice(html.indexOf('class="print_only"'));
      expect(print).toContain("Answers could not be loaded. Reload the page.");
      expect(print).not.toContain("print_item");
    });
  }
});

describe("page load when both work", () => {
  it("shows inputs and the file boxes", async () => {
    readAnswers.mockResolvedValue(answers);
    readFiles.mockResolvedValue(files);
    const html = await render("home");
    expect(html).toContain("Choose files");
    expect(html).toContain("export.csv");
    expect(html).not.toContain("could not be loaded");
  });
});
