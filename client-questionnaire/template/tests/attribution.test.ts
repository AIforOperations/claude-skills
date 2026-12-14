import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flatFields } from "@/content/questions";
import { as, jarFrom, useJar } from "./helpers/cookie_jar";
import { createFakeBlob, FakeBlobError, FakeNotFound, FakePrecondition, XLSX_BYTES } from "./helpers/fake_blob";
import { ITEM_A, textIds } from "./helpers/content_ids";

// Who added what, through the real routes: two people sign in through /api/login, and each
// request below carries that person's own cookie. Only the framework's cookie store and the
// blob store are stand-ins.
// These tests need one field of every kind (a Done tick, an exclusive pair, a masked box, an
// inline box, a numbered box list, a file box), so they run on the fixture questionnaire in
// tests/fixtures, never on the site's own content/questionnaire.md: a client site keeps these
// tests and replaces the content.
vi.mock("@/content/questions.generated", async () => ({ questionnaire: (await import("./fixtures/example.expected.json")).default }));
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
vi.mock("next/headers", async () => ({ cookies: (await import("./helpers/cookie_jar")).cookies }));
vi.mock("@vercel/blob/client", () => ({
  handleUpload: async ({ body, onBeforeGenerateToken, onUploadCompleted }: {
    body: { type: string; payload: { pathname?: string; clientPayload?: string | null; blob?: { pathname: string }; tokenPayload?: string } };
    onBeforeGenerateToken: (p: string, c: string | null, m: boolean) => Promise<unknown>;
    onUploadCompleted?: (b: unknown) => Promise<void>;
  }) => {
    if (body.type === "blob.generate-client-token") {
      return { type: body.type, clientToken: "token", options: await onBeforeGenerateToken(body.payload.pathname!, body.payload.clientPayload ?? null, false) };
    }
    await onUploadCompleted?.({ blob: body.payload.blob, tokenPayload: body.payload.tokenPayload });
    return { type: body.type, response: "ok" };
  },
}));

const env = { ...process.env };
const INTAKE = "calm-river-stone-42";
const REVIEW = "five-six-seven-eight-22";
const [T1, T2, T3, T4, T5, T6] = textIds;
const TOGGLE = flatFields.find((f) => f.kind === "toggle" && !f.group)!.id;
const group = flatFields.find((f) => f.group)?.group;
const [G1, G2] = group ? flatFields.filter((f) => f.group === group).map((f) => f.id) : [];
const FILE_PATH = `uploads/${ITEM_A}/0123456789ab-Supplier_list.xlsx`;

type Jar = Map<string, string>;
type By = Record<string, { name: string; at: string }>;
type Doc = { updatedAt: string; values: Record<string, unknown>; by?: By };

function req(method: string, url: string, body?: unknown) {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json", "x-forwarded-for": "10.2.0.1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function signIn(body: Record<string, unknown>): Promise<Jar> {
  const { POST } = await import("@/app/api/login/route");
  const res = await POST(req("POST", "/api/login", body));
  expect(res.status).toBe(200);
  return jarFrom(res);
}

async function save(jar: Jar, values: Record<string, unknown>) {
  const { PUT } = await import("@/app/api/answers/route");
  return as(jar, () => PUT(req("PUT", "/api/answers", { values })));
}

const stored = () => fake.json("answers.json") as Doc;

let jane: Jar;
let alex: Jar;
let team: Jar;

beforeEach(async () => {
  vi.resetModules();
  fake = createFakeBlob();
  useJar();
  process.env.SESSION_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
  process.env.INTAKE_PASSWORD = INTAKE;
  process.env.REVIEW_PASSWORD = REVIEW;
  process.env.BLOB_READ_WRITE_TOKEN = "test_token";
  (await import("@/lib/rate_limit")).resetRateLimits();
  jane = await signIn({ role: "client", name: "Jane Smith", password: INTAKE });
  alex = await signIn({ role: "client", name: "Alex Brown", password: INTAKE });
  team = await signIn({ role: "review", password: REVIEW });
});

afterEach(() => {
  process.env = { ...env };
  vi.restoreAllMocks();
});

describe("PUT /api/answers records who added what", () => {
  it("stamps every saved field with the session's name and the save's time", async () => {
    const res = await save(jane, { [T1]: "SAP", [TOGGLE]: true, not_a_field: "x", [T2]: 42 });
    expect(res.status).toBe(200);
    const doc = (await res.json()) as Doc;
    expect(doc.by).toEqual({ [T1]: { name: "Jane Smith", at: doc.updatedAt }, [TOGGLE]: { name: "Jane Smith", at: doc.updatedAt } });
    expect(Number.isNaN(Date.parse(doc.updatedAt))).toBe(false);
    expect(stored().by).toEqual(doc.by);
  });

  it("takes the name from the session, never from the body", async () => {
    const { PUT } = await import("@/app/api/answers/route");
    const res = await as(jane, () => PUT(req("PUT", "/api/answers", { values: { [T1]: "SAP" }, name: "Alex Brown", by: { [T1]: { name: "Alex Brown", at: "2020-01-01T00:00:00.000Z" } } })));
    expect(((await res.json()) as Doc).by![T1].name).toBe("Jane Smith");
  });

  it("replaces the entry when another person saves the field, and leaves the rest", async () => {
    await save(jane, { [T1]: "SAP", [T2]: "Excel" });
    const before = stored().by!;
    const doc = (await (await save(alex, { [T1]: "Oracle" })).json()) as Doc;
    expect(doc.values).toMatchObject({ [T1]: "Oracle", [T2]: "Excel" });
    expect(doc.by![T1]).toEqual({ name: "Alex Brown", at: doc.updatedAt });
    expect(doc.by![T2]).toEqual(before[T2]);
  });

  it("removes the entry when the field is cleared, and the key when nothing is left", async () => {
    await save(jane, { [T1]: "SAP", [T2]: "Excel", [TOGGLE]: true });
    let doc = (await (await save(alex, { [T1]: "   " })).json()) as Doc;
    expect(doc.values).not.toHaveProperty(T1);
    expect(Object.keys(doc.by!).sort()).toEqual([T2, TOGGLE].sort());
    doc = (await (await save(alex, { [TOGGLE]: false })).json()) as Doc;
    expect(Object.keys(doc.by!)).toEqual([T2]);
    doc = (await (await save(jane, { [T2]: "" })).json()) as Doc;
    expect(doc).not.toHaveProperty("by");
    expect(stored()).not.toHaveProperty("by");
  });

  it.skipIf(!G2)("drops the entry of the toggle an exclusive pair switches off", async () => {
    await save(jane, { [G1]: true });
    expect(stored().by![G1].name).toBe("Jane Smith");
    const doc = (await (await save(alex, { [G2]: true })).json()) as Doc;
    expect(doc.values).toEqual({ [G2]: true });
    expect(doc.by).toEqual({ [G2]: { name: "Alex Brown", at: doc.updatedAt } });
  });

  it("refuses a save without a client session", async () => {
    expect((await save(new Map(), { [T1]: "SAP" })).status).toBe(401);
    expect((await save(team, { [T1]: "SAP" })).status).toBe(401);
    expect(stored().values).toEqual({});
  });

  it("keeps both people's answers and names when two saves meet", async () => {
    await save(jane, { [T3]: "first" });
    const clashesBefore = fake.calls.clashes;
    const [a, b] = await Promise.all([save(jane, { [T1]: "SAP" }), save(alex, { [T2]: "Excel" })]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(fake.calls.clashes).toBeGreaterThan(clashesBefore);
    const doc = stored();
    expect(doc.values).toEqual({ [T3]: "first", [T1]: "SAP", [T2]: "Excel" });
    expect(Object.fromEntries(Object.entries(doc.by!).map(([id, e]) => [id, e.name]))).toEqual({ [T3]: "Jane Smith", [T1]: "Jane Smith", [T2]: "Alex Brown" });
  });

  it("names the person whose value won when two people save the same field at once", async () => {
    for (const style of ["precondition", "conflicting"] as const) {
      fake.options.clashStyle = style;
      await Promise.all([save(jane, { [T1]: "from Jane" }), save(alex, { [T1]: "from Alex" }), save(jane, { [T2]: "x" }), save(alex, { [T4]: "y" })]);
      const doc = stored();
      expect(doc.by![T1].name).toBe(doc.values[T1] === "from Jane" ? "Jane Smith" : "Alex Brown");
      expect(doc.by![T2].name).toBe("Jane Smith");
      expect(doc.by![T4].name).toBe("Alex Brown");
    }
  });
});

describe("a stored by is read as untrusted", () => {
  const at = "2026-10-06T08:00:00.000Z";
  const seed = (by: unknown) =>
    fake.put(
      "answers.json",
      JSON.stringify({ version: 1, updatedAt: at, values: { [T1]: "a", [T2]: "b", [T3]: "c", [T4]: "d", [T5]: "e", [T6]: "f", renamed_id: "kept" }, by }),
      { allowOverwrite: true },
    );
  const read = async () => {
    const { GET } = await import("@/app/api/answers/route");
    const res = await as(team, () => GET());
    expect(res.status).toBe(200);
    return (await res.json()) as Doc;
  };

  it("keeps good entries, cuts long names, and drops everything else", async () => {
    await seed({
      [T1]: { name: "Jane Smith", at, extra: "dropped" },
      [T2]: { name: `  ${"x".repeat(200)}`, at },
      [T3]: "Jane Smith",
      [T4]: { name: 5, at },
      [T5]: { name: "Alex Brown", at: "not a time" },
      [T6]: { name: `${String.fromCharCode(0)} ${String.fromCharCode(27)}`, at },
      [TOGGLE]: { name: "Jane Smith", at },
      renamed_id: { name: "Jane Smith", at },
      not_a_field: { name: "Jane Smith", at },
      __proto__x: null,
    });
    const doc = await read();
    expect(doc.by).toEqual({ [T1]: { name: "Jane Smith", at }, [T2]: { name: "x".repeat(60), at } });
    // The values are as they were, the one under an id the content no longer has included.
    expect(Object.keys(doc.values)).toHaveLength(7);
  });

  it("drops a name with nothing to read, and cuts a long name without splitting a character", async () => {
    const ch = (...codes: number[]) => String.fromCharCode(...codes);
    const face = ch(0xd83d, 0xde00);
    await seed({
      [T1]: { name: ch(0x200b, 0x200b, 0x200b), at },
      [T2]: { name: ch(0x2060, 0xad, 0x200e, 0x200f), at },
      [T3]: { name: `${"x".repeat(59)}${face}${face}`, at },
      [T4]: { name: `${"x".repeat(58)}${face}${face}`, at },
    });
    const doc = await read();
    expect(Object.keys(doc.by!).sort()).toEqual([T3, T4].sort());
    // The 60th unit would be half of the face: the cut stops before it.
    expect(doc.by![T3].name).toBe("x".repeat(59));
    expect(doc.by![T4].name).toBe(`${"x".repeat(58)}${face}`);
  });

  it("drops a by that is not an object, and the document stays readable and writable", async () => {
    for (const bad of ["Jane Smith", ["Jane Smith"], 7, null]) {
      await seed(bad);
      const doc = await read();
      expect(doc, JSON.stringify(bad)).not.toHaveProperty("by");
      expect(doc.values[T1]).toBe("a");
    }
    const saved = (await (await save(alex, { [T1]: "Oracle" })).json()) as Doc;
    expect(saved.values[T2]).toBe("b");
    expect(saved.by).toEqual({ [T1]: { name: "Alex Brown", at: saved.updatedAt } });
  });

  it("a save by a tab on older code drops by, and the next save writes it again", async () => {
    await save(jane, { [T1]: "SAP", [T2]: "Excel" });
    const old = stored();
    delete old.by;
    await fake.put("answers.json", JSON.stringify(old), { allowOverwrite: true });
    const doc = (await (await save(alex, { [T2]: "Sheets" })).json()) as Doc;
    expect(doc.values).toMatchObject({ [T1]: "SAP", [T2]: "Sheets" });
    expect(doc.by).toEqual({ [T2]: { name: "Alex Brown", at: doc.updatedAt } });
  });
});

describe("who signed in stays with the team", () => {
  type Log = { activity: { visits: number; events: { kind: string; by?: string }[] } };
  const opened = (doc: Log) => doc.activity.events.filter((e) => e.kind === "opened");

  it("the client's saves and reads carry the visit log without names; /review's read has them", async () => {
    const { GET } = await import("@/app/api/answers/route");
    const saved = (await (await save(jane, { [T1]: "SAP" })).json()) as Log & Doc;
    expect(saved.by![T1].name).toBe("Jane Smith");
    expect(saved.activity.visits).toBe(2);
    expect(opened(saved)).toHaveLength(2);
    for (const e of saved.activity.events) expect(e).not.toHaveProperty("by");
    expect(JSON.stringify(saved.activity)).not.toMatch(/Jane Smith|Alex Brown/);

    const asClient = (await (await as(alex, () => GET())).json()) as Log;
    expect(opened(asClient)).toHaveLength(2);
    expect(JSON.stringify(asClient.activity)).not.toMatch(/Jane Smith|Alex Brown/);

    const asTeam = (await (await as(team, () => GET())).json()) as Log;
    expect(opened(asTeam).map((e) => e.by).sort()).toEqual(["Alex Brown", "Jane Smith"]);
    // Nothing was taken out of the store.
    expect(opened(fake.json("answers.json") as Log).map((e) => e.by).sort()).toEqual(["Alex Brown", "Jane Smith"]);
  });
});

describe("attached files record who added them", () => {
  const list = async (jar: Jar) => {
    const { GET } = await import("@/app/api/files/route");
    return (await (await as(jar, () => GET(req("GET", "/api/files")))).json()) as { files: { pathname: string; by?: string; name: string }[] };
  };

  it("the browser's report stamps the file with the session's name", async () => {
    await fake.put(FILE_PATH, XLSX_BYTES, { allowOverwrite: false });
    const { POST } = await import("@/app/api/files/route");
    const res = await as(alex, () => POST(req("POST", "/api/files", { pathname: FILE_PATH, name: "Supplier list.xlsx", by: "Jane Smith" })));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { files: { by?: string }[] }).files[0].by).toBe("Alex Brown");
    expect((await list(team)).files[0]).toMatchObject({ pathname: FILE_PATH, by: "Alex Brown" });
  });

  it("the store's callback has no session and takes the name the token route signed in", async () => {
    await fake.put(FILE_PATH, XLSX_BYTES, { allowOverwrite: false });
    const { POST } = await import("@/app/api/files/token/route");
    const body = { type: "blob.generate-client-token", payload: { pathname: FILE_PATH, clientPayload: JSON.stringify({ name: "Supplier list.xlsx", size: 11, by: "Alex Brown" }) } };
    expect((await as(new Map(), () => POST(req("POST", "/api/files/token", body)))).status).toBe(401);
    expect((await as(team, () => POST(req("POST", "/api/files/token", body)))).status).toBe(401);
    const token = await as(jane, () => POST(req("POST", "/api/files/token", body)));
    expect(token.status).toBe(200);
    const { tokenPayload } = ((await token.json()) as { options: { tokenPayload: string } }).options;
    expect(JSON.parse(tokenPayload)).toEqual({ name: "Supplier list.xlsx", by: "Jane Smith" });
    const done = await as(new Map(), () => POST(req("POST", "/api/files/token", { type: "blob.upload-completed", payload: { blob: { pathname: FILE_PATH }, tokenPayload } })));
    expect(done.status).toBe(200);
    expect((await list(jane)).files[0]).toMatchObject({ pathname: FILE_PATH, by: "Jane Smith" });
    // The browser's own report of the same upload changes nothing.
    const files = await import("@/app/api/files/route");
    await as(jane, () => files.POST(req("POST", "/api/files", { pathname: FILE_PATH, name: "Supplier list.xlsx" })));
    expect((await list(team)).files).toHaveLength(1);
  });

  it("reads a stored uploader name as untrusted", async () => {
    const row = (tag: string, by: unknown) => ({ itemId: ITEM_A, name: `${tag}.csv`, size: 1, type: "text/csv", pathname: `uploads/${ITEM_A}/0123456789${tag}-${tag}.csv`, uploadedAt: "2026-10-06T08:00:00.000Z", by });
    const rows = [row("aa", "Jane Smith"), row("ab", `${"y".repeat(300)}`), row("ac", 9), row("ad", { name: "Jane" }), row("ae", ` ${String.fromCharCode(1)} `), row("af", undefined)];
    await fake.put("files.json", JSON.stringify({ version: 1, updatedAt: null, files: rows }), { allowOverwrite: false });
    const { files } = await list(team);
    expect(files.map((f) => f.by)).toEqual(["Jane Smith", "y".repeat(60), undefined, undefined, undefined, undefined]);
    for (const f of files.slice(2)) expect(f).not.toHaveProperty("by");
  });
});
