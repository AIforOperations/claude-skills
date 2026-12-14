import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PasswordGate } from "@/components/password_gate";

// The gate only needs router.refresh() after a sign-in; there is no app router in a test.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
import { PrintView } from "@/components/print_view";
import { Questionnaire } from "@/components/questionnaire";
import { allItems, flatFields, questionnaire } from "@/content/questions";
import { site } from "@/content/site";

// Add words or names here that must never reach a client (a former brand, an internal code name).
const NEVER: string[] = [];
// Template placeholders ("<client name>") must be filled in before a client sees the page.
const PLACEHOLDER = /<(your company|your product or service name|client name|month year)>/i;

function text(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

const filled: Record<string, string | boolean> = {};
for (const f of flatFields) filled[f.id] = f.kind === "toggle" ? true : `Answer for ${f.id}`;
const doc = { version: 1 as const, updatedAt: "2026-09-27T08:00:00.000Z", values: filled };
const itemId = allItems()[0].item.id;
const files = [
  { itemId, name: "Supplier list.xlsx", size: 2_202_010, type: "text/csv", pathname: `uploads/${itemId}/0123456789ab-Supplier_list.xlsx`, uploadedAt: "2026-09-27T08:00:00.000Z" },
];

// Answers and a file added by two people, so the "who added this" lines are in the text too.
const by = Object.fromEntries(flatFields.map((f, i) => [f.id, { name: i % 2 ? "Jane Smith" : "Alex Brown", at: "2026-09-27T08:00:00.000Z" }]));
const signed = { ...doc, by };
const signedFiles = files.map((f) => ({ ...f, by: "Jane Smith" }));

const pages = {
  gate_client: renderToStaticMarkup(<PasswordGate role="client" />),
  gate_review: renderToStaticMarkup(<PasswordGate role="review" />),
  form_empty: renderToStaticMarkup(<Questionnaire mode="edit" initial={{ version: 1, updatedAt: null, values: {} }} loadFailed={false} />),
  form_done: renderToStaticMarkup(<Questionnaire mode="edit" initial={doc} initialFiles={files} loadFailed={true} />),
  form_files: renderToStaticMarkup(<Questionnaire mode="edit" initial={{ version: 1, updatedAt: null, values: {} }} initialFiles={files} loadFailed={false} />),
  form_files_off: renderToStaticMarkup(<Questionnaire mode="edit" initial={doc} loadFailed={false} filesUnavailable={true} />),
  form_names: renderToStaticMarkup(<Questionnaire mode="edit" viewer="Alex Brown" initial={signed} initialFiles={signedFiles} loadFailed={false} />),
  review_names: renderToStaticMarkup(<Questionnaire mode="review" initial={signed} initialFiles={signedFiles} loadFailed={false} />),
  review: renderToStaticMarkup(<Questionnaire mode="review" initial={doc} initialFiles={files} loadFailed={false} />),
  blank_pdf: renderToStaticMarkup(<PrintView values={{}} updatedAt={null} blank />),
};

describe("text the client reads", () => {
  for (const [name, html] of Object.entries(pages)) {
    it(`${name}: no unfilled placeholder, no blocked word`, () => {
      const t = text(html).replace(/&lt;/g, "<").replace(/&gt;/g, ">");
      expect(t).not.toMatch(PLACEHOLDER);
      for (const w of NEVER) expect(t.toLowerCase(), w).not.toContain(w.toLowerCase());
    });
  }

  it("the sign-in cards carry the wordmark, the client, the hint and no footer line", () => {
    expect(pages.gate_client).toContain(site.wordmark);
    expect(pages.gate_client).toContain(site.client);
    expect(pages.gate_client).toContain(site.password_hint);
    expect(pages.gate_client).toContain(questionnaire.title);
    expect(pages.gate_review).toContain("Team sign-in");
    expect(pages.gate_client).not.toContain(site.month);
    expect(pages.gate_review).not.toContain(site.month);
    expect(pages.gate_client).toContain("Your name");
    expect(pages.form_names).toContain("Added by Jane Smith");
    expect(pages.review_names).toContain("Jane Smith");
  });
});
