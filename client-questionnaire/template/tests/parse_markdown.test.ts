import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MarkdownError, fieldIds, parseMarkdown, slugFromLabel } from "@/content/parse_markdown";

const FIXTURES = new URL("./fixtures/", import.meta.url).pathname;
const example = readFileSync(join(FIXTURES, "example.md"), "utf8");
const q = parseMarkdown(example);
const items = q.sections.flatMap((s) => s.items);
const item = (code: string) => {
  const found = items.find((i) => i.code === code);
  if (!found) throw new Error(`no item ${code}`);
  return found;
};

describe("parseMarkdown on the example questionnaire", () => {
  it("reads the title, the byline, the intro, the closing and the footer", () => {
    expect(q.title).toBe("Setting up your WhatsApp assistant");
    expect(q.byline).toBe("Northwind x Example Trading LLC. For Jane Miller. Confidential.");
    expect(q.intro).toEqual([
      {
        type: "text",
        text: "Fill this in at your own pace on this page. It saves as you go, and you can download it as a PDF at the end. We need all of this to get started, so please complete every item. Anything unclear, ask us and our team will guide you.",
      },
      {
        type: "labelled",
        label: "How this works.",
        text: "The assistant runs on accounts in Example Trading's name, so you own everything. Your team creates each account below with one company email (A0). After handover, you change the passwords and we are out.",
      },
    ]);
    expect(q.closing[0].startsWith("That is everything.")).toBe(true);
    expect(q.footer).toBe("Onboarding by Northwind, October 2026. Confidential.");
  });

  it("reads the sections with their keys, titles and intro paragraphs", () => {
    expect(q.sections.map((s) => [s.key, s.title])).toEqual([
      ["A", "Accounts and credentials"],
      ["B", "Data to hand over"],
      ["C", "How you want it to work"],
    ]);
    expect(q.sections[0].intro).toEqual([]);
    expect(q.sections[1].intro).toEqual([{ type: "text", text: "Upload these files here, in any format. We map the columns." }]);
    expect(q.sections[2].intro).toEqual([{ type: "text", text: "We set these as defaults you can change any time in Settings." }]);
  });

  it("reads every item code, title and ordinal in order", () => {
    expect(items.map((i) => [i.code, i.id, i.title, i.ordinal ?? null])).toEqual([
      ["A0", "a0", "One company email for all accounts", null],
      ["A1", "a1", "WhatsApp Business account", null],
      ["A2", "a2", "Email through Resend", null],
      ["A3", "a3", "One new SIM and a spare phone", null],
      ["A4", "a4", "Instagram, if you need it", null],
      ["B1", "b1", "Product list", null],
      ["B2", "b2", "The messages you send to customers today", null],
      ["B3", "b3", "Opening hours", null],
      ["B4", "b4", "Your logo", null],
      ["C1", "c1", "Tone", 1],
      ["C2", "c2", "Escalation", 2],
      ["C3", "c3", "Instagram", 3],
    ]);
  });

  it("keeps text, labelled paragraphs and numbered steps as blocks, with backticks and arrows intact", () => {
    expect(item("A0").blocks).toEqual([
      {
        type: "text",
        text: "Create one dedicated company email address, for example `assistant@<yourdomain.com>`, and use it to sign up for every account below. Give us access to that mailbox while we build. After handover, you change its password and keep full control.",
      },
    ]);
    expect(item("A1").blocks).toEqual([
      { type: "labelled", label: "What:", text: "the official WhatsApp Business API on a new number. This is the line the assistant answers from." },
      {
        type: "steps",
        label: "How:",
        items: [
          "Start the Meta business verification now; it takes a few days.",
          "Sign up at the provider with the A0 email and take the plan for one number.",
          "Register the new number from A3 and connect it.",
        ],
      },
      {
        type: "labelled",
        label: "Good to know:",
        text: "messages the assistant starts use templates that Meta approves once. Free text is allowed in the 24 hours after a customer writes.",
      },
    ]);
    expect(item("A2").blocks).toEqual([
      {
        type: "labelled",
        label: "What:",
        text: "the assistant sends order confirmations from a sub-domain of your own domain. Your existing mailboxes are not touched.",
      },
      { type: "labelled", label: "Our proposal:", text: "the sub-domain `orders.<yourdomain.com>`, with one address on it:" },
      { type: "steps", items: ["`hello@orders.<yourdomain.com>` → for confirmations and receipts"] },
      {
        type: "labelled",
        label: "How:",
        text: "sign up at resend.com with the A0 email. We add the sub-domain and send 3 DNS records to whoever manages your domain.",
      },
    ]);
    expect(item("A3").blocks).toEqual([
      { type: "labelled", label: "Why:", text: "the assistant writes from this number. A new number keeps your existing numbers out of it." },
    ]);
  });

  it("turns a checkbox with a blank into a toggle plus a short input, and a password line into a masked short field", () => {
    expect(item("A0").fields).toEqual([
      { type: "toggle", id: "a0_done", label: "Done", inlineText: { id: "a0_mailbox_address", label: "The mailbox address is" } },
      { type: "text", id: "a0_mailbox_password", label: "The mailbox password", required: true, secret: true, short: true },
    ]);
    expect(item("A3").fields).toEqual([{ type: "toggle", id: "a3_done", label: "Done", inlineText: { id: "a3_number", label: "The number is" } }]);
  });

  it("reads several toggles, sign-in details as a masked multi-line field, and Anything to add as optional", () => {
    expect(item("A1").fields).toEqual([
      { type: "toggle", id: "a1_verification_started", label: "Verification started" },
      { type: "toggle", id: "a1_account_created_number_connected", label: "Account created and number connected" },
      { type: "text", id: "a1_signin", label: "Sign-in details (email and password)", required: true, secret: true },
      { type: "text", id: "a1_notes", label: "Anything to add", required: false },
    ]);
  });

  it("marks 'if different from' as optional and everything else as required", () => {
    expect(item("A2").fields).toEqual([
      { type: "toggle", id: "a2_account_created", label: "Account created" },
      { type: "text", id: "a2_address_name_different_proposal", label: "Address name, if different from our proposal", required: false },
      { type: "text", id: "a2_who_manages_domains_dns", label: "Who manages your domain's DNS records (name and contact)", required: true },
    ]);
  });

  it("turns 'Not needed, or: Done' into two exclusive toggles", () => {
    expect(item("A4").fields).toEqual([
      { type: "toggle", id: "a4_not_needed", label: "Not needed", group: "a4" },
      { type: "toggle", id: "a4_done", label: "Done", group: "a4" },
    ]);
  });

  it("reads a Shared toggle, a boxes list and an Answer line", () => {
    expect(item("B1").fields).toEqual([{ type: "toggle", id: "b1_shared_northwind", label: "Shared with Northwind" }]);
    expect(item("B4")).toMatchObject({ fields: [], blocks: [{ type: "text", text: "A PNG or JPG, for the sign-in page of your dashboard." }] });
    expect(item("B2").fields).toEqual([
      {
        type: "boxes",
        id: "b2",
        boxes: [
          { id: "b2_01", label: "The greeting" },
          { id: "b2_02", label: "The order confirmation" },
          { id: "b2_03", label: "The out-of-stock reply" },
        ],
      },
    ]);
    expect(item("B3").blocks).toEqual([{ type: "text", text: "When should the assistant hand over to a person, and to whom?" }]);
    expect(item("B3").fields).toEqual([{ type: "text", id: "b3_answer", label: "Answer", required: true }]);
  });

  it("reads numbered questions as items with an ordinal, a text block and one required answer", () => {
    expect(item("C1")).toEqual({
      id: "c1",
      code: "C1",
      title: "Tone",
      ordinal: 1,
      blocks: [{ type: "text", text: "formal or friendly? Arabic, English, or both?" }],
      fields: [{ type: "text", id: "c1", label: "", required: true }],
    });
    expect(item("C3").blocks[0]).toEqual({ type: "text", text: "needed from day one, useful later, or not needed? If needed, see A4." });
  });

  it("gives every field a unique id", () => {
    const ids = fieldIds(q);
    expect(ids).toHaveLength(22);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("id derivation", () => {
  it("drops stop words and keeps four words at most", () => {
    expect(slugFromLabel("Done")).toBe("done");
    expect(slugFromLabel("The mailbox address is")).toBe("mailbox_address");
    expect(slugFromLabel("Who manages your domain's DNS records (name and contact)")).toBe("who_manages_domains_dns");
    expect(slugFromLabel("Password of the \"northwind\" user")).toBe("password_northwind_user");
    expect(slugFromLabel("The")).toBe("the");
  });

  it("suffixes a repeated id inside one item", () => {
    const md = [
      "# T", "", "B", "", "## A. S", "", "### A1. I", "", "Text.", "",
      "- [ ] Done", "- [ ] Done", "- Note: ______", "- Note: ______", "",
      "Closing.", "", "Footer.",
    ].join("\n");
    const ids = fieldIds(parseMarkdown(md));
    expect(ids).toEqual(["a1_done", "a1_done_2", "a1_note", "a1_note_2"]);
  });

  it("marks a label ending in (optional) as optional and strips the mark", () => {
    const md = ["# T", "", "B", "", "## A. S", "", "### A1. I", "", "Text.", "", "- Photos (optional): ______", "", "Closing.", "", "Footer."].join("\n");
    const f = parseMarkdown(md).sections[0].items[0].fields[0];
    expect(f).toEqual({ type: "text", id: "a1_photos", label: "Photos", required: false });
  });
});

describe("parser errors name the line", () => {
  const base = ["# T", "", "B", "", "## A. S", "", "### A1. I", "", "Text.", "", "- [ ] Done", "", "Closing.", "", "Footer."];
  // Inserts a line so that it becomes line n.
  const withLine = (n: number, line: string) => [...base.slice(0, n - 1), line, ...base.slice(n - 1)].join("\n");

  it("rejects a bullet without a blank", () => {
    expect(() => parseMarkdown(withLine(11, "- A plain bullet"))).toThrow(MarkdownError);
    expect(() => parseMarkdown(withLine(11, "- A plain bullet"))).toThrow(/line 11/);
  });

  it("rejects a section without a key, an item without a code and a numbered question without a code", () => {
    expect(() => parseMarkdown(withLine(5, "## Section"))).toThrow(/line 5/);
    expect(() => parseMarkdown(withLine(7, "### Item"))).toThrow(/line 7/);
    expect(() => parseMarkdown(["# T", "", "B", "", "## A. S", "", "1. Question ______", "", "Closing.", "", "Footer."].join("\n"))).toThrow(/line 7/);
  });

  it("rejects a missing byline, a repeated section and a file without a closing paragraph", () => {
    expect(() => parseMarkdown(["# T", "", "## A. S", "", "### A1. I", "", "Text.", "", "Closing.", "", "Footer."].join("\n"))).toThrow(/byline/);
    expect(() => parseMarkdown([...base.slice(0, 12), "## A. Again", "", "### A2. J", "", "Text.", "", "Closing.", "", "Footer."].join("\n"))).toThrow(/twice/);
    expect(() => parseMarkdown(["# T", "", "B", "", "## A. S", "", "### A1. I", "", "- [ ] Done"].join("\n"))).toThrow(/closing paragraph/);
  });

  it("rejects a blank in a paragraph, an indented or starred list line, and a numbered question without its blank", () => {
    expect(() => parseMarkdown(withLine(10, "Your name: ______"))).toThrow(/line 10/);
    expect(() => parseMarkdown(withLine(11, "  - [ ] Done"))).toThrow(/line 11/);
    expect(() => parseMarkdown(withLine(11, "\t- Answer: ______"))).toThrow(/line 11/);
    expect(() => parseMarkdown(withLine(11, "* [ ] Done"))).toThrow(/line 11/);
    expect(() => parseMarkdown(withLine(11, "- Photos: ______ (optional)"))).toThrow(/line 11/);
    expect(() => parseMarkdown(withLine(11, "- [ ] Not needed, or: Done. The address is: ______"))).toThrow(/line 11/);
    expect(() => parseMarkdown(["# T", "", "B", "", "## C. S", "", "1. **C1. Q:** text without a blank", "", "Closing.", "", "Footer."].join("\n"))).toThrow(/line 7/);
  });

  it("gives each exclusive line its own group", () => {
    const md = ["# T", "", "B", "", "## A. S", "", "### A1. I", "", "Text.", "", "- [ ] No, or: Yes", "- [ ] Later, or: Now", "", "Closing.", "", "Footer."].join("\n");
    const groups = parseMarkdown(md).sections[0].items[0].fields.map((f) => (f.type === "toggle" ? f.group : null));
    expect(groups).toEqual(["a1", "a1", "a1_g2", "a1_g2"]);
  });

  it("reads several closing paragraphs after a --- line, and rejects a --- elsewhere", () => {
    const md = ["# T", "", "B", "", "## A. S", "", "### A1. I", "", "Text.", "", "- [ ] Done", "", "---", "", "First closing.", "", "Second closing.", "", "Footer."].join("\n");
    expect(parseMarkdown(md).closing).toEqual(["First closing.", "Second closing."]);
    expect(parseMarkdown(md).footer).toBe("Footer.");
    expect(() => parseMarkdown(["# T", "", "B", "", "---", "", "## A. S", "", "### A1. I", "", "Text.", "", "- [ ] Done", "", "Closing.", "", "Footer."].join("\n"))).toThrow(/---/);
  });

  it("rejects text after the answer lines and a label with nothing after it", () => {
    expect(() => parseMarkdown(withLine(12, "More text."))).toThrow(/line 12/);
    expect(() => parseMarkdown(withLine(11, "**How:**"))).toThrow(/nothing after it/);
  });
});

describe("the Upload: main and Upload: optional markers", () => {
  const doc = (...itemLines: string[]) =>
    ["# T", "", "B", "", "## A. S", "", "### A1. I", "", ...itemLines, "", "### A2. J", "", "Text.", "", "- [ ] Done", "", "Closing.", "", "Footer."].join("\n");
  const first = (md: string) => parseMarkdown(md).sections[0].items[0];

  it("marks the example's B1 and B4 as main, B2 as optional, and no other item", () => {
    expect(items.filter((i) => i.upload === "main").map((i) => i.code)).toEqual(["B1", "B4"]);
    expect(items.filter((i) => i.upload === "optional").map((i) => i.code)).toEqual(["B2"]);
    expect(items.filter((i) => !i.upload).length).toBe(items.length - 3);
    expect(item("B1").fields).toEqual([{ type: "toggle", id: "b1_shared_northwind", label: "Shared with Northwind" }]);
    expect(item("B4")).toMatchObject({ fields: [], blocks: [{ type: "text", text: "A PNG or JPG, for the sign-in page of your dashboard." }] });
  });

  it("adds no block and no field, after the answer lines or before them", () => {
    const after = first(doc("Text.", "", "- [ ] Done", "", "Upload: main"));
    const before = first(doc("Text.", "", "Upload: main", "", "- [ ] Done"));
    for (const it of [after, before]) {
      expect(it.upload).toBe("main");
      expect(it.blocks).toEqual([{ type: "text", text: "Text." }]);
      expect(it.fields).toEqual([{ type: "toggle", id: "a1_done", label: "Done" }]);
    }
    expect(parseMarkdown(doc("Text.", "", "- [ ] Done")).sections[0].items.every((i) => i.upload === undefined)).toBe(true);
  });

  it("reads Upload: optional as a box that is not the answer", () => {
    const it = first(doc("Text.", "", "- [ ] Done", "", "Upload: optional"));
    expect(it.upload).toBe("optional");
    expect(it.blocks).toEqual([{ type: "text", text: "Text." }]);
    expect(it.fields).toEqual([{ type: "toggle", id: "a1_done", label: "Done" }]);
  });

  it("allows an item answered by a file alone, with no answer lines", () => {
    const it = first(doc("A PNG or JPG of your logo.", "", "Upload: main"));
    expect(it).toMatchObject({ upload: "main", fields: [], blocks: [{ type: "text", text: "A PNG or JPG of your logo." }] });
  });

  it("reads the marker on the line right after text, with no blank line between, in either order", () => {
    const glued = first(doc("Text.", "Upload: main", "", "- [ ] Done"));
    expect(glued.upload).toBe("main");
    expect(glued.blocks).toEqual([{ type: "text", text: "Text." }]);
    const before = first(doc("Upload: main", "Text.", "", "- [ ] Done"));
    expect(before.upload).toBe("main");
    expect(before.blocks).toEqual([{ type: "text", text: "Text." }]);
    const wrapped = first(doc("First line of the text", "second line of the text.", "Upload: main", "", "- [ ] Done"));
    expect(wrapped.upload).toBe("main");
    expect(wrapped.blocks).toEqual([{ type: "text", text: "First line of the text second line of the text." }]);
  });

  it("is case-sensitive: lower-case upload: is plain text", () => {
    const it = first(doc("Text.", "", "upload: main", "", "- [ ] Done"));
    expect(it.upload).toBeUndefined();
    expect(it.blocks).toEqual([{ type: "text", text: "Text." }, { type: "text", text: "upload: main" }]);
  });

  it("rejects another value, a repeat, and the line outside a ### item", () => {
    expect(() => parseMarkdown(doc("Text.", "", "Upload: all"))).toThrow(/line 11.*Upload: main/);
    expect(() => parseMarkdown(doc("Text.", "", "Upload: Optional"))).toThrow(/line 11/);
    expect(() => parseMarkdown(doc("Text.", "", "Upload: main", "", "Upload: optional"))).toThrow(/line 13.*twice/);
    expect(() => parseMarkdown(doc("Text.", "", "Upload: Main"))).toThrow(/line 11/);
    expect(() => parseMarkdown(doc("Text.", "", "Upload: main", "", "Upload: main"))).toThrow(/line 13.*twice/);
    expect(() => parseMarkdown(doc("Text.", "", "- [ ] Done", "", "Upload: main", "More text after it."))).toThrow(/line 14.*text after the answer lines/);
    expect(() => parseMarkdown(["# T", "", "B", "", "Upload: main", "", "## A. S", "", "### A1. I", "", "Text.", "", "Closing.", "", "Footer."].join("\n"))).toThrow(/line 5/);
    expect(() => parseMarkdown(["# T", "", "B", "", "## A. S", "", "Upload: main", "", "### A1. I", "", "Text.", "", "Closing.", "", "Footer."].join("\n"))).toThrow(/line 7/);
    expect(() =>
      parseMarkdown(["# T", "", "B", "", "## C. S", "", "1. **C1. Q:** text ______", "", "Upload: main", "", "Closing.", "", "Footer."].join("\n")),
    ).toThrow(/line 9.*numbered question/);
  });
});

// Any fixture with a sibling .expected.json is parsed and compared whole. The skill keeps
// one example pair; a client site may add its own.
describe("fixture pairs", () => {
  const pairs = existsSync(FIXTURES)
    ? readdirSync(FIXTURES).filter((f) => f.endsWith(".md") && existsSync(join(FIXTURES, f.replace(/\.md$/, ".expected.json"))))
    : [];
  it.each(pairs)("%s matches its expected structure", (name) => {
    const md = readFileSync(join(FIXTURES, name), "utf8");
    const expected = JSON.parse(readFileSync(join(FIXTURES, name.replace(/\.md$/, ".expected.json")), "utf8"));
    expect(parseMarkdown(md)).toEqual(expected);
  });
  it("runs at least the example pair", () => {
    expect(pairs).toContain("example.md");
  });
});
