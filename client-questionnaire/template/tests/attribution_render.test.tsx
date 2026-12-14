import { site } from "@/content/site";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PasswordGate } from "@/components/password_gate";
import { Questionnaire } from "@/components/questionnaire";
import { fieldById, flatFields } from "@/content/questions";
import { isFileOnly, isItemComplete, type AnswersBy, type AnswerValues } from "@/lib/answers";
import { MAX_PERSON_NAME } from "@/lib/person_name";
import { boxIds, itemById, items, optionalIds } from "./helpers/content_ids";
import { createFakeBlob, FakeBlobError, FakeNotFound, FakePrecondition } from "./helpers/fake_blob";
import { fire, hasClass, mount, textOf, type Host, type Root } from "./helpers/mini_react";

// The pages as they render for a person, from what the store holds: the real page modules,
// the real storage code and the real answers route; the session, the blob store and the
// browser are stand-ins. Clicks and typing run through tests/helpers/mini_react.ts.
// These tests need one field of every kind (a Done tick, an exclusive pair, a masked box, an
// inline box, a numbered box list, a file box), so they run on the fixture questionnaire in
// tests/fixtures, never on the site's own content/questionnaire.md: a client site keeps these
// tests and replaces the content.
vi.mock("@/content/questions.generated", async () => ({ questionnaire: (await import("./fixtures/example.expected.json")).default }));
vi.mock("react", async (orig) => {
  const actual = await orig<typeof import("react")>();
  const { hooksOver } = await import("./helpers/mini_react");
  return { ...actual, ...hooksOver(actual as unknown as Record<string, unknown>) };
});
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const session: { viewer: string | null; review: boolean } = { viewer: null, review: false };
vi.mock("@/lib/session", () => ({
  hasRole: async (role: "client" | "review") => (role === "client" ? session.viewer !== null : session.review),
  clientName: async () => session.viewer,
}));

let fake = createFakeBlob();
vi.mock("@vercel/blob", () => ({
  BlobError: FakeBlobError,
  BlobNotFoundError: FakeNotFound,
  BlobPreconditionFailedError: FakePrecondition,
  get: (...a: Parameters<typeof fake.get>) => fake.get(...a),
  put: (...a: Parameters<typeof fake.put>) => fake.put(...a),
  del: (...a: Parameters<typeof fake.del>) => fake.del(...a),
  head: (...a: Parameters<typeof fake.head>) => fake.head(...a),
}));

const JANE = "Jane Smith";
const ALEX = "Alex Brown";
const AT = "2026-10-06T08:00:00.000Z";
const FILE_AT = "2026-10-07T09:15:00.000Z";
// What /review prints for a time: the page's own format, in its own time zone.
const when = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: site.time_zone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }).format(new Date(iso));

// One field of each kind, taken from the fixture questionnaire.
const plain = items.flatMap((i) => i.fields).filter((f) => f.type === "text");
const TEXT = plain.find((f) => !f.secret && !f.short)!.id;
const SECRET = plain.find((f) => f.secret)?.id;
const BOX = flatFields.find((f) => f.boxesId)?.id;
const INLINE = items.flatMap((i) => i.fields).flatMap((f) => (f.type === "toggle" && f.inlineText ? [f.inlineText.id] : []))[0];
const group = flatFields.find((f) => f.group)?.group;
const PAIR = group ? flatFields.filter((f) => f.group === group).map((f) => f.id) : [];
// A file box on an item that stays open when it holds a file, when the content has one.
const FILE_ITEM = optionalIds[0] ?? boxIds[0];

const base: AnswerValues = { [TEXT]: "SAP B1", ...(SECRET ? { [SECRET]: "secret-value-1" } : {}), ...(BOX ? { [BOX]: "Returns" } : {}), ...(INLINE ? { [INLINE]: "ops@example.test" } : {}) };
// A Done tick on an item that stays open afterwards, so its line is on the page.
const TOGGLE = flatFields.find((f) => f.kind === "toggle" && !f.group && !isItemComplete({ ...base, [f.id]: true }, itemById(f.itemId)))!.id;
const values: AnswerValues = { ...base, [TOGGLE]: true, ...(PAIR.length ? { [PAIR[0]]: true } : {}) };
// Jane added everything, except the box, which Alex added.
const by: AnswersBy = Object.fromEntries(Object.keys(values).map((id) => [id, { name: id === BOX ? ALEX : JANE, at: AT }]));
const file = FILE_ITEM
  ? { itemId: FILE_ITEM, name: "Supplier list.xlsx", size: 2_202_010, type: "text/csv", pathname: `uploads/${FILE_ITEM}/0123456789ab-Supplier_list.xlsx`, uploadedAt: FILE_AT, by: JANE }
  : null;

const activity = { firstSeen: AT, lastOpened: AT, lastActive: AT, visits: 1, events: [{ at: AT, kind: "opened", by: JANE }] };

const collapses = (itemId: string) => {
  const item = itemById(itemId);
  return (item.fields.some((f) => f.type === "toggle") || isFileOnly(item)) && isItemComplete(values, item, file ? [file] : []);
};
// Ids whose field is on the open page (a finished Done item is folded to one line).
const onPage = (name: string) => Object.keys(by).filter((id) => by[id].name === name && !collapses(fieldById.get(id)!.itemId));

async function seed(over: { by?: unknown } = {}) {
  await fake.put("answers.json", JSON.stringify({ version: 1, updatedAt: AT, values, by: "by" in over ? over.by : by, activity }), { allowOverwrite: true });
  await fake.put("files.json", JSON.stringify({ version: 1, updatedAt: FILE_AT, files: file ? [file] : [] }), { allowOverwrite: true });
}

async function page(route: "home" | "review") {
  const mod = route === "home" ? await import("@/app/page") : await import("@/app/review/page");
  return mod.default();
}

// 1 when the file's row is on the open page.
const fileOnPage = () => (file && !collapses(file.itemId) ? 1 : 0);

// The field (label, control, line) that holds the control with this id.
const fieldOf = (root: Root, id: string) => root.all((n) => hasClass(n, "field") && root.all((c) => c.props.id === id, n.children).length > 0)[0];
// A second answer of Jane's, on the open page.
const SECOND = INLINE ?? SECRET;

const lines = (root: Root, from?: Host) => root.byClass("added_by", from).map((n) => textOf(n.children.filter((c) => typeof c !== "string" && hasClass(c, "added_by_text"))));
const screen = (html: string) => html.slice(0, html.indexOf('class="print_only"'));
const printed = (html: string) => html.slice(html.indexOf('class="print_only"'));
const lineHtml = (text: string, extra = "") =>
  `<p class="added_by${extra}"><span class="added_by_chip" aria-hidden="true">${text.replace(/^Added by /, "")[0]}</span><span class="added_by_text">${text}</span></p>`;

const roots: Root[] = [];
const mounted = (root: Root) => {
  roots.push(root);
  return root;
};

beforeEach(() => {
  fake = createFakeBlob();
  session.viewer = null;
  session.review = false;
  refresh.mockReset();
  process.env.BLOB_READ_WRITE_TOKEN = "test_token";
  // The little of a browser the page's effects touch.
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, print() {} });
  vi.stubGlobal("document", { querySelector: () => null, getElementById: () => null, addEventListener() {}, removeEventListener() {}, visibilityState: "visible" });
});

afterEach(() => {
  for (const r of roots.splice(0)) r.unmount();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env.BLOB_READ_WRITE_TOKEN;
});

describe("the client's page", () => {
  it("shows Added by under another person's answers and files, and not under the viewer's own", async () => {
    await seed();
    session.viewer = ALEX;
    const html = renderToStaticMarkup(await page("home"));
    const s = screen(html);
    expect(s.split("Added by Jane Smith").length - 1).toBe(onPage(JANE).length + fileOnPage());
    expect(s).not.toContain("Added by Alex Brown");
    // Right under the control, inside the field.
    expect(s).toMatch(new RegExp(`<textarea[^>]*id="${TEXT}"[^>]*>SAP B1</textarea>${lineHtml("Added by Jane Smith")}</div>`));
    expect(s).toMatch(new RegExp(`<div class="field field_toggle"><button[^>]*aria-pressed="true"[^>]*>.*?</button>${lineHtml("Added by Jane Smith")}</div>`));
    if (SECRET) expect(s).toMatch(new RegExp(`id="${SECRET}".*?class="show_btn"[^>]*>Show</button></div>${lineHtml("Added by Jane Smith")}`));
    if (INLINE) expect(s).toMatch(new RegExp(`<input[^>]*id="${INLINE}"[^>]*/>${lineHtml("Added by Jane Smith")}`));
    if (BOX) expect(s).toMatch(new RegExp(`<textarea[^>]*id="${BOX}"[^>]*>Returns</textarea></li>`));
    if (fileOnPage()) expect(s).toMatch(new RegExp(`<li class="file_row">.*?Remove</button>${lineHtml("Added by Jane Smith", " file_by").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</li>`));
    // No time on the client's page.
    expect(s).not.toContain(when(AT));
  });

  it("shows the other person's box to the one who did not add it", async () => {
    await seed();
    session.viewer = JANE;
    const s = screen(renderToStaticMarkup(await page("home")));
    expect(s).not.toContain("Added by Jane Smith");
    expect(s.split("Added by Alex Brown").length - 1).toBe(onPage(ALEX).length);
    if (BOX) expect(s).toMatch(new RegExp(`<textarea[^>]*id="${BOX}"[^>]*>Returns</textarea>${lineHtml("Added by Alex Brown")}</li>`));
  });

  it("knows the viewer's own name in any case and spacing", async () => {
    await seed();
    for (const viewer of ["jane smith", "JANE SMITH", "Jane Smith"]) {
      session.viewer = viewer;
      const s = screen(renderToStaticMarkup(await page("home")));
      expect(s, viewer).not.toContain("Added by Jane Smith");
      expect(s.split('<p class="added_by').length - 1, viewer).toBe(onPage(ALEX).length);
    }
    // Stored with other spacing and case than the sign-in gave.
    await seed({ by: { [TEXT]: { name: "  jANE   smith ", at: AT } } });
    session.viewer = JANE;
    expect(screen(renderToStaticMarkup(await page("home")))).not.toContain("added_by");
  });

  it("renders a name as text, never as markup, and cut to the cap", async () => {
    const hostile = '<img src=x onerror="alert(1)">';
    await seed({ by: { [TEXT]: { name: hostile, at: AT }, ...(BOX ? { [BOX]: { name: "N".repeat(500), at: AT } } : {}) } });
    session.viewer = ALEX;
    const html = renderToStaticMarkup(await page("home"));
    expect(html).not.toContain("<img");
    expect(html).toContain("Added by &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    if (BOX) expect(html).toContain(`Added by ${"N".repeat(MAX_PERSON_NAME)}</span>`);
    expect(html).not.toContain("N".repeat(MAX_PERSON_NAME + 1));
  });

  it("keeps the names out of the print view", async () => {
    await seed();
    session.viewer = ALEX;
    const html = renderToStaticMarkup(await page("home"));
    expect(printed(html)).toContain("SAP B1");
    expect(printed(html)).not.toContain("Added by");
    expect(printed(html)).not.toContain(JANE);
    expect(printed(html)).not.toContain("added_by");
  });

  it.skipIf(PAIR.length < 2)("shows the line under the ticked half of an exclusive pair once the item is opened", async () => {
    await seed();
    session.viewer = ALEX;
    const root = mounted(mount(await page("home")));
    const item = () => root.byId(`item-${fieldById.get(PAIR[0])!.itemId}`);
    if (collapses(fieldById.get(PAIR[0])!.itemId)) {
      expect(lines(root, item())).toEqual([]);
      fire(root, root.all((n) => n.type === "button" && textOf(n) === "Edit", item().children)[0], "onClick");
    }
    expect(lines(root, item())).toEqual(["Added by Jane Smith"]);
    const fields = root.byClass("field_toggle", item());
    expect(fields.map((f) => lines(root, f).length)).toEqual([1, 0]);
  });

  it("takes the line away once the viewer's own edit is saved, following the server's answer", async () => {
    await seed();
    session.viewer = ALEX;
    const puts: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url !== "/api/answers") return new Response("{}");
      puts.push(String(init?.body));
      const { PUT } = await import("@/app/api/answers/route");
      return PUT(new Request(`http://localhost${url}`, { method: init?.method, headers: init?.headers, body: init?.body }));
    });
    const root = mounted(mount(await page("home")));
    const field = () => root.all((n) => hasClass(n, "field") && n.children.some((c) => typeof c !== "string" && c.props.id === TEXT))[0];
    const before = lines(root).length;
    expect(lines(root, field())).toEqual(["Added by Jane Smith"]);

    fire(root, root.byId(TEXT), "onChange", { target: { value: "Oracle" } });
    expect(root.byId(TEXT).props.value).toBe("Oracle");
    // Typed, not saved yet: the store still says Jane, and so does the page.
    expect(puts).toEqual([]);
    expect(lines(root, field())).toEqual(["Added by Jane Smith"]);

    await vi.waitFor(
      () => {
        root.update();
        expect(lines(root, field())).toEqual([]);
      },
      { timeout: 5000, interval: 25 },
    );
    expect(puts).toEqual([JSON.stringify({ values: { [TEXT]: "Oracle" } })]);
    const stored = fake.json("answers.json") as { values: AnswerValues; by: AnswersBy };
    expect(stored.values[TEXT]).toBe("Oracle");
    expect(stored.by[TEXT].name).toBe(ALEX);
    // Only that field's line went; the others are still Jane's.
    expect(lines(root)).toHaveLength(before - 1);
  });

  it("shows no line under a box the viewer has emptied, before any save", async () => {
    await seed();
    session.viewer = ALEX;
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 503 }));
    const root = mounted(mount(await page("home")));
    expect(lines(root, fieldOf(root, TEXT))).toEqual(["Added by Jane Smith"]);
    fire(root, root.byId(TEXT), "onChange", { target: { value: "  " } });
    expect(lines(root, fieldOf(root, TEXT))).toEqual([]);
    // A name the store holds for a field this screen shows empty is not shown either.
    const stale = renderToStaticMarkup(
      <Questionnaire mode="edit" viewer={ALEX} initial={{ version: 1, updatedAt: AT, values: { [TOGGLE]: false }, by: { [TEXT]: { name: JANE, at: AT }, [TOGGLE]: { name: JANE, at: AT } } }} loadFailed={false} />,
    );
    expect(stale).not.toContain("added_by");
  });

  it.skipIf(!SECOND)("ignores an older save's answer that lands after a newer one", async () => {
    await seed();
    session.viewer = ALEX;
    const B = SECOND!;
    const listeners: Record<string, () => void> = {};
    vi.stubGlobal("window", { addEventListener: (type: string, fn: () => void) => (listeners[type] = fn), removeEventListener() {}, setTimeout, clearTimeout, print() {} });
    const calls: ((doc: unknown) => void)[] = [];
    vi.stubGlobal("fetch", (url: string) => (url === "/api/answers" ? new Promise<Response>((resolve) => calls.push((doc) => resolve(new Response(JSON.stringify(doc))))) : Promise.resolve(new Response("{}"))));
    const root = mounted(mount(await page("home")));
    expect(lines(root, fieldOf(root, B))).toEqual(["Added by Jane Smith"]);

    // A normal save of the first field is in flight when the page hides with a second edit.
    fire(root, root.byId(TEXT), "onChange", { target: { value: "Oracle" } });
    await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: 5000, interval: 25 });
    fire(root, root.byId(B), "onChange", { target: { value: "edited by Alex" } });
    listeners.pagehide();
    expect(calls).toHaveLength(2);

    const t1 = "2026-10-08T10:00:00.000Z";
    const t2 = "2026-10-08T10:00:01.000Z";
    const older = { version: 1, updatedAt: t1, values, by: { ...by, [TEXT]: { name: ALEX, at: t1 } } };
    const newer = { version: 1, updatedAt: t2, values, by: { ...by, [TEXT]: { name: ALEX, at: t1 }, [B]: { name: ALEX, at: t2 } } };
    const settle = async () => {
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
      root.update();
    };
    calls[1](newer);
    await settle();
    expect(lines(root, fieldOf(root, B))).toEqual([]);
    // The first save's answer arrives last. It still says Jane for the second field; it is ignored.
    calls[0](older);
    await settle();
    expect(lines(root, fieldOf(root, B))).toEqual([]);
    expect(lines(root, fieldOf(root, TEXT))).toEqual([]);
  });

  it("gets the visit log without the names of who signed in; /review gets them", async () => {
    await seed();
    session.viewer = ALEX;
    session.review = true;
    type Props = { props: { initial: { by: AnswersBy; activity: { visits: number; events: { kind: string; by?: string }[] } } } };
    const home = (await page("home")) as unknown as Props;
    expect(home.props.initial.activity.visits).toBe(1);
    expect(home.props.initial.activity.events).toEqual([{ at: AT, kind: "opened" }]);
    expect(home.props.initial.by[TEXT].name).toBe(JANE);
    const review = (await page("review")) as unknown as Props;
    expect(review.props.initial.activity.events).toEqual([{ at: AT, kind: "opened", by: JANE }]);
  });

  it("keeps the line while the save keeps failing", async () => {
    await seed();
    session.viewer = ALEX;
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls += 1;
      return new Response("{}", { status: 503 });
    });
    const root = mounted(mount(await page("home")));
    fire(root, root.byId(TEXT), "onChange", { target: { value: "Oracle" } });
    await vi.waitFor(() => expect(calls).toBeGreaterThan(0), { timeout: 5000, interval: 25 });
    await new Promise((r) => setTimeout(r, 20));
    root.update();
    expect(lines(root)).toContain("Added by Jane Smith");
    expect(lines(root).filter((l) => l === "Added by Jane Smith")).toHaveLength(onPage(JANE).length + fileOnPage());
  });
});

describe("the review page", () => {
  it("shows the name and the time under every answered field and every file", async () => {
    await seed();
    session.review = true;
    const root = mounted(mount(await page("review")));
    const all = lines(root);
    const expected = [...Object.values(by).map((e) => `${e.name}, ${when(e.at)}`), ...(file ? [`${JANE}, ${when(FILE_AT)}`] : [])];
    expect([...all].sort()).toEqual([...expected].sort());
    // 08:00 UTC is 13:30 in the review page's zone.
    expect(when(AT)).toContain("6 Oct");
    expect(all).toContain(`${JANE}, ${when(AT)}`);
    if (BOX) expect(all).toContain(`${ALEX}, ${when(AT)}`);
    expect(all.join(" ")).not.toContain("Added by");
    // Under its own field.
    const field = root.all((n) => hasClass(n, "field") && n.children.some((c) => typeof c !== "string" && c.props.id === TEXT))[0];
    expect(lines(root, field)).toEqual([`${JANE}, ${when(AT)}`]);
    if (file) expect(lines(root, root.byClass("file_row")[0])).toEqual([`${JANE}, ${when(FILE_AT)}`]);
    const print = root.byClass("print_only")[0];
    expect(textOf(print)).not.toContain(JANE);
    // The activity block names who signed in.
    expect(textOf(root.byClass("activity")[0])).toContain(`${when(AT)} Opened the page, ${JANE}`);
  });

  it("shows nothing under unanswered fields, and nothing at all for a store without names", async () => {
    session.review = true;
    const stale: AnswersBy = { [TEXT]: { name: JANE, at: AT }, [TOGGLE]: { name: JANE, at: AT } };
    const root = mounted(mount(<Questionnaire mode="review" initial={{ version: 1, updatedAt: AT, values: { [TEXT]: "SAP B1", [TOGGLE]: false }, by: stale }} loadFailed={false} />));
    expect(lines(root)).toEqual([`${JANE}, ${when(AT)}`]);
    await fake.put("answers.json", JSON.stringify({ version: 1, updatedAt: AT, values }), { allowOverwrite: true });
    const html = renderToStaticMarkup(await page("review"));
    expect(html).toContain("SAP B1");
    expect(html).not.toContain("added_by");
  });

  it("carries the names in the server-rendered page, with the time added after mount", async () => {
    await seed();
    session.review = true;
    const s = screen(renderToStaticMarkup(await page("review")));
    expect(s.split('<p class="added_by').length - 1).toBe(Object.keys(by).length + (file ? 1 : 0));
    expect(s).toContain('<span class="added_by_text">Jane Smith</span>');
    expect(s).not.toContain("Added by");
  });
});

describe("the sign-in card", () => {
  const input = (root: Root, id: string) => root.byId(id);
  const show = (root: Root) => root.byClass("gate_show")[0];

  it("asks the client for a name above the password, and the team for the password only", () => {
    const client = renderToStaticMarkup(<PasswordGate role="client" />);
    expect(client).toMatch(/<label[^>]*for="name"[^>]*>Your name<\/label><input[^>]*id="name"[^>]*type="text"/);
    expect(client).toContain(`maxLength="${MAX_PERSON_NAME}"`);
    expect(client.indexOf('id="name"')).toBeLessThan(client.indexOf('id="password"'));
    const review = renderToStaticMarkup(<PasswordGate role="review" />);
    expect(review).not.toContain('id="name"');
    expect(review).not.toContain("Your name");
    for (const html of [client, review]) {
      expect(html).toMatch(/<input[^>]*id="password"[^>]*type="password"/);
      expect(html).toMatch(/<button type="button" class="show_btn gate_show" aria-pressed="false" aria-controls="password">Show<\/button>/);
    }
  });

  for (const role of ["client", "review"] as const) {
    it(`${role}: Show and Hide switch the password box between masked and plain text`, () => {
      const root = mounted(mount(<PasswordGate role={role} />));
      fire(root, input(root, "password"), "onChange", { target: { value: "calm-river-stone-42" } });
      expect(input(root, "password").props.type).toBe("password");
      expect(show(root).type).toBe("button");
      expect(show(root).props.type).toBe("button");
      expect(show(root).props["aria-pressed"]).toBe(false);
      expect(textOf(show(root))).toBe("Show");

      fire(root, show(root), "onClick");
      expect(input(root, "password").props.type).toBe("text");
      expect(input(root, "password").props.value).toBe("calm-river-stone-42");
      expect(show(root).props["aria-pressed"]).toBe(true);
      expect(textOf(show(root))).toBe("Hide");

      fire(root, show(root), "onClick");
      expect(input(root, "password").props.type).toBe("password");
      expect(show(root).props["aria-pressed"]).toBe(false);
      expect(textOf(show(root))).toBe("Show");
    });
  }

  it("the Show button keeps the focus in the box and never submits", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const root = mounted(mount(<PasswordGate role="client" />));
    const down = { preventDefault: vi.fn() };
    fire(root, show(root), "onMouseDown", down);
    expect(down.preventDefault).toHaveBeenCalled();
    fire(root, show(root), "onClick");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("sends the cleaned name with the password, and stops a name that is too short", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const root = mounted(mount(<PasswordGate role="client" />));
    const form = () => root.all((n) => n.type === "form")[0];
    const submit = () => root.all((n) => n.type === "button" && n.props.type === "submit")[0];
    expect(submit().props.disabled).toBe(true);
    fire(root, input(root, "password"), "onChange", { target: { value: "calm-river-stone-42" } });
    expect(submit().props.disabled).toBe(true);
    fire(root, input(root, "name"), "onChange", { target: { value: " S " } });
    expect(submit().props.disabled).toBe(false);
    await fire(root, form(), "onSubmit", { preventDefault() {} });
    root.update();
    expect(sent).toEqual([]);
    expect(textOf(root.byId("gate_error"))).toBe("Enter your name, 2 to 60 characters.");
    expect(input(root, "name").props["aria-invalid"]).toBe(true);

    fire(root, input(root, "name"), "onChange", { target: { value: "  Jane   Smith " } });
    expect(textOf(root.byId("gate_error"))).toBe("");
    await fire(root, form(), "onSubmit", { preventDefault() {} });
    root.update();
    expect(sent).toEqual([{ role: "client", name: "Jane Smith", password: "calm-river-stone-42" }]);
    expect(refresh).toHaveBeenCalledTimes(1);

    const team = mounted(mount(<PasswordGate role="review" />));
    fire(team, team.byId("password"), "onChange", { target: { value: "five-six-seven-eight-22" } });
    await fire(team, team.all((n) => n.type === "form")[0], "onSubmit", { preventDefault() {} });
    expect(sent[1]).toEqual({ role: "review", password: "five-six-seven-eight-22" });
  });
});
