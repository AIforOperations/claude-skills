import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeBlob, FakeBlobError, FakeNotFound, FakePrecondition, PDF_BYTES, PNG_BYTES, XLSX_BYTES } from "./helpers/fake_blob";
import { ITEM_A, ITEM_B, itemIds, textIds, toggleIds } from "./helpers/content_ids";

const roles = { client: false, review: false };
vi.mock("@/lib/session", () => ({
  hasRole: async (role: "client" | "review") => roles[role],
  clientName: async () => (roles.client ? "Jane Smith" : null),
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

// handleUpload is the SDK's; here it runs our checks the way the SDK does, without network.
vi.mock("@vercel/blob/client", () => ({
  handleUpload: async ({ body, onBeforeGenerateToken, onUploadCompleted }: {
    body: { type: string; payload: { pathname?: string; clientPayload?: string | null; multipart?: boolean; blob?: { pathname: string }; tokenPayload?: string } };
    onBeforeGenerateToken: (p: string, c: string | null, m: boolean) => Promise<unknown>;
    onUploadCompleted?: (b: unknown) => Promise<void>;
  }) => {
    if (body.type === "blob.generate-client-token") {
      const options = await onBeforeGenerateToken(body.payload.pathname!, body.payload.clientPayload ?? null, body.payload.multipart === true);
      return { type: body.type, clientToken: "token", options };
    }
    await onUploadCompleted?.({ blob: body.payload.blob, tokenPayload: body.payload.tokenPayload });
    return { type: body.type, response: "ok" };
  },
}));

const env = { ...process.env };
const B1_PATH = `uploads/${ITEM_A}/0123456789ab-Supplier_list.xlsx`;
const B2_PATH = `uploads/${ITEM_B}/0123456789ac-SKU_master.pdf`;
const [T1, T2] = textIds;

function json(method: string, url: string, body: unknown) {
  return new Request(`http://localhost${url}`, {
    method,
    headers: { "Content-Type": "application/json", "x-forwarded-for": "10.0.0.1" },
    body: JSON.stringify(body),
  });
}

async function storeFile(pathname: string, bytes: Uint8Array) {
  await fake.put(pathname, bytes, { allowOverwrite: false });
}

beforeEach(async () => {
  vi.resetModules();
  fake = createFakeBlob();
  roles.client = false;
  roles.review = false;
  process.env.BLOB_READ_WRITE_TOKEN = "test_token";
  (await import("@/lib/rate_limit")).resetRateLimits();
});

afterEach(() => {
  process.env = { ...env };
  vi.restoreAllMocks();
});

// A stored answers.json as a site writes it before attachments: values plus the activity log.
async function seedLiveDoc() {
  const seed = JSON.stringify({
    version: 1,
    updatedAt: "2026-10-06T04:39:29.081Z",
    values: { [T1]: "SAP", [toggleIds[0]]: true },
    activity: {
      firstSeen: "2026-10-05T04:00:00.000Z",
      lastOpened: "2026-10-06T04:30:00.000Z",
      lastActive: "2026-10-06T04:39:29.081Z",
      visits: 2,
      events: [{ at: "2026-10-06T04:30:00.000Z", kind: "opened" }],
    },
  });
  await fake.put("answers.json", seed, { allowOverwrite: false });
  return JSON.parse(seed) as { values: Record<string, unknown> };
}

describe("recording a file (blob mode)", () => {
  it("lists an uploaded file, idempotently, without touching values", async () => {
    const seed = await seedLiveDoc();
    await storeFile(B1_PATH, XLSX_BYTES);
    roles.client = true;
    const { POST } = await import("@/app/api/files/route");
    const res = await POST(json("POST", "/api/files", { pathname: B1_PATH, name: "Supplier list.xlsx" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.files).toHaveLength(1);
    expect(body.files[0]).toMatchObject({ itemId: ITEM_A, name: "Supplier list.xlsx", size: XLSX_BYTES.length, pathname: B1_PATH });
    expect((await POST(json("POST", "/api/files", { pathname: B1_PATH, name: "Supplier list.xlsx" }))).status).toBe(200);
    expect((fake.json("files.json") as { files: unknown[] }).files).toHaveLength(1);
    expect(JSON.stringify((fake.json("answers.json") as { values: unknown }).values)).toBe(JSON.stringify(seed.values));
    expect(Object.keys(fake.json("answers.json") as object)).toEqual(Object.keys(seed));
  });

  it("the store callback and the browser both record: one entry", async () => {
    await seedLiveDoc();
    await storeFile(B1_PATH, XLSX_BYTES);
    roles.client = true;
    const token = await import("@/app/api/files/token/route");
    const files = await import("@/app/api/files/route");
    roles.client = false; // the callback carries no cookie
    const cb = await token.POST(
      json("POST", "/api/files/token", { type: "blob.upload-completed", payload: { blob: { pathname: B1_PATH }, tokenPayload: JSON.stringify({ name: "Suppliers.xlsx" }) } }),
    );
    expect(cb.status).toBe(200);
    roles.client = true;
    await files.POST(json("POST", "/api/files", { pathname: B1_PATH, name: "Suppliers.xlsx" }));
    expect((fake.json("files.json") as { files: unknown[] }).files).toHaveLength(1);
  });

  it("callback first, then the browser: the browser gets the real reason and the file is deleted", async () => {
    const p = `uploads/${ITEM_B}/0123456789ab-skus.csv`;
    await storeFile(p, new TextEncoder().encode("<!doctype html><script>alert(1)</script>"));
    const token = await import("@/app/api/files/token/route");
    const files = await import("@/app/api/files/route");
    const cb = await token.POST(
      json("POST", "/api/files/token", { type: "blob.upload-completed", payload: { blob: { pathname: p }, tokenPayload: JSON.stringify({ name: "skus.csv" }) } }),
    );
    expect(cb.status).toBe(200);
    expect(fake.store.has(p)).toBe(true);
    roles.client = true;
    const res = await files.POST(json("POST", "/api/files", { pathname: p, name: "skus.csv" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/contents of this file do not match its type/);
    expect(fake.store.has(p)).toBe(false);
  });

  it("a file removed while it is being recorded leaves no row", async () => {
    roles.client = true;
    await storeFile(B1_PATH, XLSX_BYTES);
    const realPut = fake.put;
    fake.put = async (pathname: string, body: string | Uint8Array, opts: { ifMatch?: string; allowOverwrite?: boolean }) => {
      // A Remove lands between the check and the add: the bytes go just before the list write.
      if (pathname === "files.json") fake.store.delete(B1_PATH);
      return realPut(pathname, body, opts);
    };
    const { POST } = await import("@/app/api/files/route");
    const res = await POST(json("POST", "/api/files", { pathname: B1_PATH, name: "a.xlsx" }));
    expect(res.status).toBe(410);
    expect((fake.json("files.json") as { files: unknown[] }).files).toEqual([]);
  });

  it("the store callback deletes an oversize blob and does not list it", async () => {
    const p = `uploads/${ITEM_B}/0123456789ab-big.pdf`;
    const big = new Uint8Array(20 * 1024 * 1024 + 1);
    big.set(PDF_BYTES);
    await storeFile(p, big);
    const token = await import("@/app/api/files/token/route");
    const cb = await token.POST(
      json("POST", "/api/files/token", { type: "blob.upload-completed", payload: { blob: { pathname: p }, tokenPayload: JSON.stringify({ name: "big.pdf" }) } }),
    );
    expect(cb.status).toBe(200);
    expect(fake.store.has(p)).toBe(false);
    expect(fake.store.has("files.json")).toBe(false);
  });

  it("refuses bad item ids, traversal and unknown paths", async () => {
    roles.client = true;
    const { POST } = await import("@/app/api/files/route");
    for (const pathname of ["uploads/zz/0123456789ab-a.xlsx", `uploads/${ITEM_A}/../answers.json`, "answers.json", "files.json", `uploads/${ITEM_A}/0123456789ab-a.svg`]) {
      expect((await POST(json("POST", "/api/files", { pathname }))).status, pathname).toBe(400);
    }
  });

  it("refuses a file whose bytes are a web page and deletes it", async () => {
    roles.client = true;
    const p = `uploads/${ITEM_B}/0123456789ab-skus.csv`;
    await storeFile(p, new TextEncoder().encode("<html><body>hi</body></html>"));
    const { POST } = await import("@/app/api/files/route");
    const res = await POST(json("POST", "/api/files", { pathname: p, name: "skus.csv" }));
    expect(res.status).toBe(400);
    expect(fake.store.has(p)).toBe(false);
  });

  it("refuses a stored file over the cap, whatever the browser said", async () => {
    roles.client = true;
    const big = new Uint8Array(20 * 1024 * 1024 + 1);
    big.set(PDF_BYTES);
    await storeFile(B2_PATH, big);
    const { POST } = await import("@/app/api/files/route");
    const res = await POST(json("POST", "/api/files", { pathname: B2_PATH, name: "SKU master.pdf", size: 10 }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/20 MB/);
    expect(fake.store.has(B2_PATH)).toBe(false);
  });

  it("caps an item at 10 files and deletes the eleventh", async () => {
    roles.client = true;
    const { POST } = await import("@/app/api/files/route");
    for (let i = 0; i < 11; i++) {
      const p = `uploads/${ITEM_A}/0123456789${String(i).padStart(2, "0")}-f${i}.png`;
      await storeFile(p, PNG_BYTES);
      const res = await POST(json("POST", "/api/files", { pathname: p, name: `f${i}.png` }));
      expect(res.status, `file ${i}`).toBe(i < 10 ? 200 : 409);
      if (i === 10) expect(fake.store.has(p)).toBe(false);
    }
  });

  it("keeps the person's file name only when its extension matches", async () => {
    roles.client = true;
    await storeFile(B1_PATH, XLSX_BYTES);
    const { POST } = await import("@/app/api/files/route");
    const body = await (await POST(json("POST", "/api/files", { pathname: B1_PATH, name: "evil.html" }))).json();
    expect(body.files[0].name).toBe("Supplier_list.xlsx");
  });

  it("needs the client session", async () => {
    roles.review = true;
    const { POST, DELETE } = await import("@/app/api/files/route");
    expect((await POST(json("POST", "/api/files", { pathname: B1_PATH }))).status).toBe(401);
    expect((await DELETE(json("DELETE", "/api/files", { pathname: B1_PATH }))).status).toBe(401);
  });

  it("rate-limits the write routes", async () => {
    roles.client = true;
    const { POST } = await import("@/app/api/files/route");
    let last = 0;
    for (let i = 0; i < 201; i++) last = (await POST(json("POST", "/api/files", { pathname: "bad" }))).status;
    expect(last).toBe(429);
  });
});

describe("reading the file list", () => {
  const list = () => new Request("http://localhost/api/files", { headers: { "x-forwarded-for": "10.0.0.2" } });

  it("needs a session, and serves the client and the review role", async () => {
    const { GET } = await import("@/app/api/files/route");
    expect((await GET(list())).status).toBe(401);
    roles.review = true;
    expect(await (await GET(list())).json()).toEqual({ version: 1, updatedAt: null, files: [] });
    roles.review = false;
    roles.client = true;
    await storeFile(B1_PATH, XLSX_BYTES);
    const { POST } = await import("@/app/api/files/route");
    await POST(json("POST", "/api/files", { pathname: B1_PATH, name: "a.xlsx" }));
    expect((await (await GET(list())).json()).files.map((f: { pathname: string }) => f.pathname)).toEqual([B1_PATH]);
  });

  it("answers 503, never an empty list, when files.json is unreadable", async () => {
    roles.review = true;
    await fake.put("files.json", "{ broken", { allowOverwrite: false });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { GET } = await import("@/app/api/files/route");
    expect((await GET(list())).status).toBe(503);
    spy.mockRestore();
  });
});

describe("removing a file", () => {
  it("deletes the bytes before it takes the row out", async () => {
    roles.client = true;
    await storeFile(B1_PATH, XLSX_BYTES);
    const { POST, DELETE } = await import("@/app/api/files/route");
    await POST(json("POST", "/api/files", { pathname: B1_PATH, name: "a.xlsx" }));
    const order: string[] = [];
    const realDel = fake.del;
    const realPut = fake.put;
    fake.del = async (pathname: string) => {
      order.push(`del ${pathname}`);
      return realDel(pathname);
    };
    fake.put = async (pathname: string, body: string | Uint8Array, opts: { ifMatch?: string; allowOverwrite?: boolean }) => {
      order.push(`put ${pathname}`);
      return realPut(pathname, body, opts);
    };
    expect((await DELETE(json("DELETE", "/api/files", { pathname: B1_PATH }))).status).toBe(200);
    expect(order).toEqual([`del ${B1_PATH}`, "put files.json"]);
  });

  it("removes the entry and the stored bytes, values untouched", async () => {
    const seed = await seedLiveDoc();
    roles.client = true;
    await storeFile(B1_PATH, XLSX_BYTES);
    await storeFile(B2_PATH, PDF_BYTES);
    const { POST, DELETE } = await import("@/app/api/files/route");
    await POST(json("POST", "/api/files", { pathname: B1_PATH, name: "a.xlsx" }));
    await POST(json("POST", "/api/files", { pathname: B2_PATH, name: "b.pdf" }));
    const res = await DELETE(json("DELETE", "/api/files", { pathname: B1_PATH }));
    expect(res.status).toBe(200);
    expect((await res.json()).files.map((f: { pathname: string }) => f.pathname)).toEqual([B2_PATH]);
    expect(fake.store.has(B1_PATH)).toBe(false);
    expect(fake.store.has(B2_PATH)).toBe(true);
    expect(JSON.stringify((fake.json("answers.json") as { values: unknown }).values)).toBe(JSON.stringify(seed.values));
  });
});

describe("old page code and concurrent writes", () => {
  it("an old-style answers write after a file was added leaves files.json untouched", async () => {
    const seed = await seedLiveDoc();
    roles.client = true;
    await storeFile(B1_PATH, XLSX_BYTES);
    const files = await import("@/app/api/files/route");
    const answers = await import("@/app/api/answers/route");
    await files.POST(json("POST", "/api/files", { pathname: B1_PATH, name: "a.xlsx" }));
    const filesBefore = fake.text("files.json");
    const etagBefore = fake.store.get("files.json")!.etag;
    const res = await answers.PUT(json("PUT", "/api/answers", { values: { [T2]: "Typed by the old page" } }));
    expect(res.status).toBe(200);
    expect(fake.text("files.json")).toBe(filesBefore);
    expect(fake.store.get("files.json")!.etag).toBe(etagBefore);
    // Even a body that sends its own file list cannot reach it.
    await answers.PUT(json("PUT", "/api/answers", { values: { [T1]: "x" }, files: [] }));
    expect(fake.text("files.json")).toBe(filesBefore);
    const stored = fake.json("answers.json") as Record<string, unknown>;
    // The keys it had, plus `by` (who saved each answer). Never a file list.
    expect(Object.keys(stored).filter((k) => k !== "by")).toEqual(Object.keys(seed));
    expect(stored).not.toHaveProperty("files");
    expect((stored.values as Record<string, unknown>)[T2]).toBe("Typed by the old page");
  });

  it("answers.json written by the new code has the old keys plus by, and no file list", async () => {
    roles.client = true;
    const answers = await import("@/app/api/answers/route");
    await answers.PUT(json("PUT", "/api/answers", { values: { [T1]: "SAP" } }));
    const stored = fake.json("answers.json") as Record<string, unknown>;
    expect(Object.keys(stored)).toEqual(["version", "updatedAt", "values", "by", "activity"]);
    expect(stored.values).toEqual({ [T1]: "SAP" });
    expect(stored.by).toEqual({ [T1]: { name: "Jane Smith", at: stored.updatedAt } });
  });

  it("an autosave and a file add at the same moment both land", async () => {
    await seedLiveDoc();
    roles.client = true;
    await storeFile(B1_PATH, XLSX_BYTES);
    const files = await import("@/app/api/files/route");
    const answers = await import("@/app/api/answers/route");
    const [a, b] = await Promise.all([
      answers.PUT(json("PUT", "/api/answers", { values: { [T2]: "Concurrent answer" } })),
      files.POST(json("POST", "/api/files", { pathname: B1_PATH, name: "a.xlsx" })),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect((fake.json("answers.json") as { values: Record<string, unknown> }).values[T2]).toBe("Concurrent answer");
    expect((fake.json("files.json") as { files: unknown[] }).files).toHaveLength(1);
  });

  it("two file records at the same moment clash, retry and both land", async () => {
    roles.client = true;
    await storeFile(B1_PATH, XLSX_BYTES);
    await storeFile(B2_PATH, PDF_BYTES);
    await fake.put("files.json", JSON.stringify({ version: 1, updatedAt: null, files: [] }), { allowOverwrite: false });
    // Hold the first two reads of the list until both have started, so both writers see the
    // same version and one must clash and apply its change again.
    const realGet = fake.get;
    const held: (() => void)[] = [];
    fake.get = async (pathname: string) => {
      if (pathname === "files.json" && held.length < 2) {
        await new Promise<void>((resolve) => {
          held.push(resolve);
          if (held.length === 2) held.forEach((r) => r());
        });
      }
      return realGet(pathname);
    };
    const files = await import("@/app/api/files/route");
    const before = fake.calls.clashes;
    const [a, b] = await Promise.all([
      files.POST(json("POST", "/api/files", { pathname: B1_PATH, name: "a.xlsx" })),
      files.POST(json("POST", "/api/files", { pathname: B2_PATH, name: "b.pdf" })),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(fake.calls.clashes).toBeGreaterThan(before);
    expect((fake.json("files.json") as { files: unknown[] }).files).toHaveLength(2);
  });

  it("browser report and store callback for the same file, 10 files at once: each listed once, no 503", async () => {
    fake.options.clashStyle = "conflicting";
    await seedLiveDoc();
    const paths = Array.from({ length: 10 }, (_, i) => `uploads/${itemIds[i % itemIds.length]}/abcdef01234${i}-file${i}.png`);
    for (const p of paths) await storeFile(p, PNG_BYTES);
    roles.client = true;
    const files = await import("@/app/api/files/route");
    const token = await import("@/app/api/files/token/route");
    const before = fake.calls.clashes;
    const responses = await Promise.all(
      paths.flatMap((p, i) => [
        files.POST(json("POST", "/api/files", { pathname: p, name: `file${i}.png` })),
        token.POST(
          json("POST", "/api/files/token", { type: "blob.upload-completed", payload: { blob: { pathname: p }, tokenPayload: JSON.stringify({ name: `file${i}.png` }) } }),
        ),
      ]),
    );
    expect(responses.map((r) => r.status)).toEqual(new Array(20).fill(200));
    expect(fake.calls.clashes).toBeGreaterThan(before);
    const listed = (fake.json("files.json") as { files: { pathname: string }[] }).files.map((f) => f.pathname);
    expect([...listed].sort()).toEqual([...paths].sort());
  });

  it("an autosave racing file writes lands on the 'conflicting operation' answer too", async () => {
    fake.options.clashStyle = "conflicting";
    await seedLiveDoc();
    roles.client = true;
    const answers = await import("@/app/api/answers/route");
    const ids = textIds.slice(0, 6);
    const results = await Promise.all(ids.map((id, i) => answers.PUT(json("PUT", "/api/answers", { values: { [id]: `answer ${i}` } }))));
    expect(results.map((r) => r.status)).toEqual(new Array(ids.length).fill(200));
    const values = (fake.json("answers.json") as { values: Record<string, unknown> }).values;
    ids.forEach((id, i) => expect(values[id]).toBe(`answer ${i}`));
  });

  it("many concurrent writes of both kinds all land", async () => {
    await seedLiveDoc();
    roles.client = true;
    const paths = Array.from({ length: 3 }, (_, i) => `uploads/${ITEM_A}/abcdef0123${i}0-logo${i}.png`);
    for (const p of paths) await storeFile(p, PNG_BYTES);
    const { saveAnswers, addFileEntry } = await import("@/lib/storage");
    await Promise.all([
      saveAnswers({ [T1]: "one" }),
      ...paths.map((p, i) => addFileEntry({ itemId: ITEM_A, name: `logo${i}.png`, size: 12, type: "image/png", pathname: p, uploadedAt: "x" })),
      saveAnswers({ [T2]: "two" }),
    ]);
    expect((fake.json("answers.json") as { values: Record<string, unknown> }).values).toMatchObject({ [T1]: "one", [T2]: "two" });
    expect((fake.json("files.json") as { files: unknown[] }).files).toHaveLength(3);
  });
});

describe("unreadable documents", () => {
  it("an answers.json that does not parse stops the write instead of replacing every answer", async () => {
    await fake.put("answers.json", "{ not json", { allowOverwrite: false });
    roles.client = true;
    const { saveAnswers, readAnswers } = await import("@/lib/storage");
    await expect(saveAnswers({ [T1]: "SAP" })).rejects.toThrow(/not valid JSON/);
    await expect(readAnswers()).rejects.toThrow(/not valid JSON/);
    expect(fake.text("answers.json")).toBe("{ not json");
    const { PUT } = await import("@/app/api/answers/route");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await PUT(json("PUT", "/api/answers", { values: { [T1]: "SAP" } }))).status).toBe(503);
    spy.mockRestore();
    expect(fake.text("answers.json")).toBe("{ not json");
  });

  it("a document missing its main key is unreadable, a missing blob is empty", async () => {
    const { saveAnswers, readAnswers, readFiles, addFileEntry } = await import("@/lib/storage");
    expect(await readAnswers()).toEqual({ version: 1, updatedAt: null, values: {} });
    expect(await readFiles()).toEqual({ version: 1, updatedAt: null, files: [] });
    for (const bad of ['{"version":1,"updatedAt":null}', '{"version":1,"values":[]}', '{"version":1,"values":"x"}']) {
      fake.store.delete("answers.json");
      await fake.put("answers.json", bad, { allowOverwrite: false });
      await expect(saveAnswers({ [T1]: "SAP" }), bad).rejects.toThrow(/not a document/);
      expect(fake.text("answers.json")).toBe(bad);
    }
    for (const bad of ['{"version":1}', '{"version":1,"files":{}}']) {
      fake.store.delete("files.json");
      await fake.put("files.json", bad, { allowOverwrite: false });
      await expect(addFileEntry({ itemId: ITEM_A, name: "a.xlsx", size: 1, type: "x", pathname: B1_PATH, uploadedAt: "x" }), bad).rejects.toThrow(/not a document/);
      expect(fake.text("files.json")).toBe(bad);
    }
  });

  it("a files.json that is not a document stops a file write", async () => {
    await fake.put("files.json", "[]", { allowOverwrite: false });
    const { addFileEntry } = await import("@/lib/storage");
    await expect(addFileEntry({ itemId: ITEM_A, name: "a.xlsx", size: 1, type: "x", pathname: B1_PATH, uploadedAt: "x" })).rejects.toThrow(/not a document/);
    expect(fake.text("files.json")).toBe("[]");
  });
});

describe("download", () => {
  async function withFile() {
    await seedLiveDoc();
    roles.client = true;
    await storeFile(B1_PATH, XLSX_BYTES);
    const { POST } = await import("@/app/api/files/route");
    await POST(json("POST", "/api/files", { pathname: B1_PATH, name: "Lista de proveedores ñ.xlsx" }));
    roles.client = false;
    return (await import("@/app/api/files/download/route")).GET;
  }
  const req = (p: string) => new Request(`http://localhost/api/files/download?pathname=${encodeURIComponent(p)}`);

  it("refuses without a session", async () => {
    const GET = await withFile();
    expect((await GET(req(B1_PATH))).status).toBe(401);
  });

  it("serves the client and the review role, as an attachment with the original name", async () => {
    const GET = await withFile();
    for (const role of ["client", "review"] as const) {
      roles.client = role === "client";
      roles.review = role === "review";
      const res = await GET(req(B1_PATH));
      expect(res.status, role).toBe(200);
      expect(res.headers.get("content-disposition")).toBe(
        `attachment; filename="Lista de proveedores _.xlsx"; filename*=UTF-8''Lista%20de%20proveedores%20%C3%B1.xlsx`,
      );
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(XLSX_BYTES);
    }
  });

  it("serves only listed files, never answers.json or a guessed path", async () => {
    const GET = await withFile();
    roles.review = true;
    await storeFile(`uploads/${ITEM_B}/0123456789ff-x.pdf`, PDF_BYTES);
    expect((await GET(req(`uploads/${ITEM_B}/0123456789ff-x.pdf`))).status).toBe(404);
    expect((await GET(req("answers.json"))).status).toBe(404);
    expect((await GET(req("files.json"))).status).toBe(404);
    expect((await GET(req(`uploads/${ITEM_A}/../../answers.json`))).status).toBe(404);
  });
});

describe("upload token", () => {
  const tokenReq = (pathname: string, clientPayload: unknown) =>
    json("POST", "/api/files/token", { type: "blob.generate-client-token", payload: { pathname, multipart: false, clientPayload: JSON.stringify(clientPayload) } });

  it("needs the client session", async () => {
    roles.review = true;
    const { POST } = await import("@/app/api/files/token/route");
    expect((await POST(tokenReq(B1_PATH, { name: "a.xlsx", size: 10 }))).status).toBe(401);
  });

  it("pins the type, the size cap and no overwrite", async () => {
    roles.client = true;
    const { POST } = await import("@/app/api/files/token/route");
    const res = await POST(tokenReq(B1_PATH, { name: "a.xlsx", size: 6_000_000 }));
    expect(res.status).toBe(200);
    expect((await res.json()).options).toMatchObject({
      allowedContentTypes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
      maximumSizeInBytes: 20 * 1024 * 1024,
      addRandomSuffix: false,
      allowOverwrite: false,
    });
  });

  it("refuses a multipart upload, which the store would not cap", async () => {
    roles.client = true;
    const { POST } = await import("@/app/api/files/token/route");
    const res = await POST(
      json("POST", "/api/files/token", { type: "blob.generate-client-token", payload: { pathname: B1_PATH, multipart: true, clientPayload: JSON.stringify({ name: "a.xlsx", size: 1000 }) } }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Upload the file in one piece.");
  });

  it("refuses bad items, bad types, sizes over the cap and a full item", async () => {
    roles.client = true;
    const { POST } = await import("@/app/api/files/token/route");
    expect((await POST(tokenReq("uploads/zz/0123456789ab-a.xlsx", { size: 10 }))).status).toBe(400);
    expect((await POST(tokenReq(`uploads/${ITEM_A}/0123456789ab-a.html`, { size: 10 }))).status).toBe(400);
    expect((await POST(tokenReq(B1_PATH, { size: 20 * 1024 * 1024 + 1 }))).status).toBe(400);
    const { addFileEntry } = await import("@/lib/storage");
    for (let i = 0; i < 10; i++) {
      await addFileEntry({ itemId: ITEM_A, name: "x.png", size: 1, type: "image/png", pathname: `uploads/${ITEM_A}/aaaaaaaa${i}0-x.png`, uploadedAt: "x" });
    }
    expect((await POST(tokenReq(B1_PATH, { size: 10 }))).status).toBe(409);
  });
});

describe("local file mode", () => {
  let dir = "";
  beforeEach(() => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    dir = mkdtempSync(path.join(tmpdir(), "questionnaire_files_"));
    vi.spyOn(process, "cwd").mockReturnValue(dir);
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const putLocal = (pathname: string, bytes: Uint8Array) =>
    new Request(`http://localhost/api/files/local?pathname=${encodeURIComponent(pathname)}`, { method: "PUT", body: bytes as BodyInit });

  it("stores bytes under .data/uploads, records, downloads and removes", async () => {
    roles.client = true;
    const local = await import("@/app/api/files/local/route");
    const files = await import("@/app/api/files/route");
    const download = await import("@/app/api/files/download/route");
    expect((await local.PUT(putLocal(B1_PATH, XLSX_BYTES))).status).toBe(200);
    expect(existsSync(path.join(dir, ".data", B1_PATH))).toBe(true);
    expect((await local.PUT(putLocal(B1_PATH, XLSX_BYTES))).status).toBe(409);
    expect((await files.POST(json("POST", "/api/files", { pathname: B1_PATH, name: "a.xlsx" }))).status).toBe(200);
    const res = await download.GET(new Request(`http://localhost/api/files/download?pathname=${B1_PATH}`));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(XLSX_BYTES);
    expect((await files.DELETE(json("DELETE", "/api/files", { pathname: B1_PATH }))).status).toBe(200);
    expect(existsSync(path.join(dir, ".data", B1_PATH))).toBe(false);
  });

  it("refuses traversal and oversize bodies, and serializes concurrent writes", async () => {
    roles.client = true;
    const local = await import("@/app/api/files/local/route");
    expect((await local.PUT(putLocal(`uploads/${ITEM_A}/../../x.xlsx`, XLSX_BYTES))).status).toBe(400);
    expect((await local.PUT(putLocal(`uploads/${ITEM_A}/0123456789ab-big.pdf`, new Uint8Array(20 * 1024 * 1024 + 1)))).status).toBe(413);
    const { saveAnswers, addFileEntry, readAnswers, readFiles } = await import("@/lib/storage");
    await Promise.all([
      saveAnswers({ [T1]: "one" }),
      addFileEntry({ itemId: ITEM_A, name: "a.xlsx", size: 1, type: "x", pathname: B1_PATH, uploadedAt: "x" }),
      saveAnswers({ [T2]: "two" }),
    ]);
    expect((await readAnswers()).values).toEqual({ [T1]: "one", [T2]: "two" });
    expect((await readFiles()).files).toHaveLength(1);
  });

  it("a local answers.json that does not parse stops the write", async () => {
    const { mkdirSync, writeFileSync } = await import("node:fs");
    mkdirSync(path.join(dir, ".data"), { recursive: true });
    writeFileSync(path.join(dir, ".data", "answers.json"), "garbage");
    const { saveAnswers } = await import("@/lib/storage");
    await expect(saveAnswers({ [T1]: "SAP" })).rejects.toThrow(/not valid JSON/);
    expect(readFileSync(path.join(dir, ".data", "answers.json"), "utf8")).toBe("garbage");
  });

  it("the token route does not exist in local mode", async () => {
    roles.client = true;
    const { POST } = await import("@/app/api/files/token/route");
    expect((await POST(json("POST", "/api/files/token", { type: "blob.generate-client-token", payload: {} }))).status).toBe(404);
  });
});
