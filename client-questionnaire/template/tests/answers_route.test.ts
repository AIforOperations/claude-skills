import { beforeEach, describe, expect, it, vi } from "vitest";

const roles = { client: false, review: false };
const readAnswers = vi.fn();
const saveAnswers = vi.fn();

vi.mock("@/lib/session", () => ({
  hasRole: async (role: "client" | "review") => roles[role],
  clientName: async () => (roles.client ? "Jane Smith" : null),
}));

vi.mock("@/lib/storage", () => ({ readAnswers, saveAnswers }));

const { flatFields } = await import("@/content/questions");
const text = flatFields.find((f) => f.kind === "text" && f.required)!.id;
const toggle = flatFields.find((f) => f.kind === "toggle")!.id;

function put(body: unknown) {
  return new Request("http://localhost/api/answers", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  roles.client = false;
  roles.review = false;
  readAnswers.mockReset();
  saveAnswers.mockReset();
});

describe("/api/answers", () => {
  it("refuses GET without a session and allows either role", async () => {
    const { GET } = await import("@/app/api/answers/route");
    expect((await GET()).status).toBe(401);
    readAnswers.mockResolvedValue({ version: 1, updatedAt: null, values: { [text]: "SAP" } });
    roles.review = true;
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ version: 1, updatedAt: null, values: { [text]: "SAP" } });
  });

  it("lets only the client write", async () => {
    const { PUT } = await import("@/app/api/answers/route");
    roles.review = true;
    expect((await PUT(put({ values: { [text]: "SAP" } }))).status).toBe(401);
    expect(saveAnswers).not.toHaveBeenCalled();
    roles.client = true;
    saveAnswers.mockResolvedValue({ version: 1, updatedAt: "2026-09-26T10:00:00.000Z", values: { [text]: "SAP" } });
    const res = await PUT(put({ values: { [text]: "SAP", bogus: "x", [toggle]: "yes" } }));
    expect(res.status).toBe(200);
    expect(saveAnswers).toHaveBeenCalledWith({ [text]: "SAP" }, expect.any(Date), true, "Jane Smith");
  });

  it("rejects bad bodies and empty patches", async () => {
    const { PUT } = await import("@/app/api/answers/route");
    roles.client = true;
    expect((await PUT(put("not json"))).status).toBe(400);
    expect((await PUT(put({ values: { bogus: "x" } }))).status).toBe(400);
    expect((await PUT(put({}))).status).toBe(400);
    expect(saveAnswers).not.toHaveBeenCalled();
  });

  it("answers 503 when the store fails", async () => {
    const { PUT } = await import("@/app/api/answers/route");
    roles.client = true;
    saveAnswers.mockRejectedValue(new Error("store down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await PUT(put({ values: { [text]: "SAP" } }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Could not save" });
    spy.mockRestore();
  });
});
