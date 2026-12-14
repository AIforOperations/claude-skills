import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { as, jarFrom, useJar } from "./helpers/cookie_jar";
import { createFakeBlob, FakeBlobError, FakeNotFound, FakePrecondition } from "./helpers/fake_blob";
import { textIds } from "./helpers/content_ids";

// The real login route, the real session code and the real storage code; only the cookie
// store of the framework and the blob store are stand-ins.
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
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));

const env = { ...process.env };
const SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef";
const INTAKE = "calm-river-stone-42";
const REVIEW = "five-six-seven-eight-22";
const BEL = String.fromCharCode(7);

let ip = 0;
async function login(body: unknown) {
  const { POST } = await import("@/app/api/login/route");
  ip += 1;
  return POST(
    new Request("http://localhost/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": `10.1.0.${ip}` },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(async () => {
  vi.resetModules();
  fake = createFakeBlob();
  useJar();
  process.env.SESSION_SECRET = SECRET;
  process.env.INTAKE_PASSWORD = INTAKE;
  process.env.REVIEW_PASSWORD = REVIEW;
  process.env.BLOB_READ_WRITE_TOKEN = "test_token";
  (await import("@/lib/rate_limit")).resetRateLimits();
});

afterEach(() => {
  process.env = { ...env };
  vi.restoreAllMocks();
});

describe("client sign-in", () => {
  const badNames: unknown[] = [undefined, null, "", "   ", "A", ` A${BEL} `, "x".repeat(61), 42, ["Jane Smith"], { name: "Jane Smith" }];

  it("refuses a missing or bad name as a bad request, whatever the password", async () => {
    for (const name of badNames) {
      const started = Date.now();
      const right = await login({ role: "client", name, password: INTAKE });
      const wrong = await login({ role: "client", name, password: "not-the-password-00" });
      // The wrong-password answer waits 400 ms; a bad name never gets that far.
      expect(Date.now() - started, String(name)).toBeLessThan(300);
      for (const res of [right, wrong]) {
        expect(res.status, String(name)).toBe(400);
        expect(await res.json()).toEqual({ error: "Bad request" });
        expect(res.headers.getSetCookie()).toEqual([]);
      }
    }
    expect(fake.store.has("answers.json")).toBe(false);
  });

  it("refuses a name with nothing to read, and keeps a joiner inside a real name", async () => {
    const ch = (...codes: number[]) => String.fromCharCode(...codes);
    // Zero-width space, word joiner, invisible times, soft hyphen, left-to-right and right-to-left marks.
    const unseen = [ch(0x200b, 0x200b), ch(0x2060, 0x2062, 0x2064), ch(0xad, 0xad, 0xad), ch(0x200e, 0x200f), ch(0x200b, 0x20, 0x200c, 0x200d), "--", ". ."];
    for (const name of unseen) {
      const res = await login({ role: "client", name, password: INTAKE });
      expect(res.status, JSON.stringify(name)).toBe(400);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    // A Persian name written with a zero-width non-joiner, and a name that is a digit and a letter.
    const joined = `${ch(0x0645, 0x06cc)}${ch(0x200c)}${ch(0x062e, 0x0648, 0x0627, 0x0647, 0x0645)}`;
    const { clientName } = await import("@/lib/session");
    for (const name of [joined, "R2"]) {
      const res = await login({ role: "client", name, password: INTAKE });
      expect(res.status).toBe(200);
      expect(await as(jarFrom(res), clientName)).toBe(name);
    }
  });

  it("does not count a bad name as a password attempt", async () => {
    const { POST } = await import("@/app/api/login/route");
    const from = (body: unknown) =>
      POST(new Request("http://localhost/api/login", { method: "POST", headers: { "x-forwarded-for": "10.9.9.9" }, body: JSON.stringify(body) }));
    for (let i = 0; i < 15; i++) expect((await from({ role: "client", password: INTAKE })).status).toBe(400);
    expect((await from({ role: "client", name: "Jane Smith", password: INTAKE })).status).toBe(200);
  });

  it("signs in with a name and the password, and the session carries the cleaned name", async () => {
    const res = await login({ role: "client", name: `  Jane${BEL}\t  Smith \n`, password: INTAKE });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, role: "client" });
    const [line] = res.headers.getSetCookie();
    expect(res.headers.getSetCookie()).toHaveLength(1);
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/SameSite=lax/i);
    expect(line).toMatch(/Path=\//);
    expect(line).toMatch(/Max-Age=2592000/);
    const jar = jarFrom(res);
    const { cookieNameFor } = await import("@/lib/auth");
    const token = jar.get(cookieNameFor("client"))!;
    expect(token.split(".")).toHaveLength(4);
    expect(Buffer.from(token.split(".")[2], "base64url").toString("utf8")).toBe("Jane Smith");
    const { clientName, hasRole } = await import("@/lib/session");
    expect(await as(jar, clientName)).toBe("Jane Smith");
    expect(await as(jar, () => hasRole("client"))).toBe(true);
    expect(await as(jar, () => hasRole("review"))).toBe(false);
    expect(await as(new Map(), clientName)).toBeNull();
  });

  it("logs the visit with the name", async () => {
    await login({ role: "client", name: "Jane Smith", password: INTAKE });
    const stored = fake.json("answers.json") as { activity: { visits: number; events: unknown[] } };
    expect(stored.activity.visits).toBe(1);
    expect(stored.activity.events[0]).toMatchObject({ kind: "opened", by: "Jane Smith" });
  });

  it("refuses a wrong password with a valid name", async () => {
    const res = await login({ role: "client", name: "Jane Smith", password: "not-the-password-00" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "That password is not right." });
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(fake.store.has("answers.json")).toBe(false);
  });

  it("treats a client cookie from before names as signed out: the gate, and no saves", async () => {
    const { cookieNameFor, signingKeyFor } = await import("@/lib/auth");
    const payload = `client.${Math.floor(Date.now() / 1000) + 3600}`;
    const old = `${payload}.${createHmac("sha256", signingKeyFor("client")).update(payload).digest("base64url")}`;
    const jar = new Map([[cookieNameFor("client"), old]]);
    const { clientName, hasRole } = await import("@/lib/session");
    expect(await as(jar, clientName)).toBeNull();
    expect(await as(jar, () => hasRole("client"))).toBe(false);
    const { PUT } = await import("@/app/api/answers/route");
    const put = () => PUT(new Request("http://localhost/api/answers", { method: "PUT", body: JSON.stringify({ values: { [textIds[0]]: "SAP" } }) }));
    expect((await as(jar, put)).status).toBe(401);
    expect(fake.store.has("answers.json")).toBe(false);
    const { renderToStaticMarkup } = await import("react-dom/server");
    const page = await as(jar, async () => (await import("@/app/page")).default());
    const html = renderToStaticMarkup(page);
    expect(html).toContain('id="name"');
    expect(html).not.toContain("<textarea");
  });
});

describe("review sign-in", () => {
  it("needs the password only, and its session carries no name", async () => {
    for (const body of [{ role: "review", password: REVIEW }, { role: "review", name: "Jane Smith", password: REVIEW }]) {
      const res = await login(body);
      expect(res.status).toBe(200);
      const jar = jarFrom(res);
      const { cookieNameFor } = await import("@/lib/auth");
      expect([...jar.keys()]).toEqual([cookieNameFor("review")]);
      expect(jar.get(cookieNameFor("review"))!.split(".")).toHaveLength(3);
      const { clientName, hasRole } = await import("@/lib/session");
      expect(await as(jar, () => hasRole("review"))).toBe(true);
      expect(await as(jar, () => hasRole("client"))).toBe(false);
      expect(await as(jar, clientName)).toBeNull();
    }
    // A team sign-in is not a visit by the client.
    expect(fake.store.has("answers.json")).toBe(false);
  });

  it("refuses a wrong password and the client's password", async () => {
    expect((await login({ role: "review", password: "not-the-password-00" })).status).toBe(401);
    expect((await login({ role: "review", password: INTAKE })).status).toBe(401);
    expect((await login({ role: "client", name: "Jane Smith", password: REVIEW })).status).toBe(401);
  });

  it("still refuses bodies that are not a sign-in", async () => {
    expect((await login({ role: "admin", name: "Jane Smith", password: INTAKE })).status).toBe(400);
    expect((await login({ role: "client", name: "Jane Smith" })).status).toBe(400);
    expect((await login({ role: "review", password: "x".repeat(201) })).status).toBe(400);
  });
});
