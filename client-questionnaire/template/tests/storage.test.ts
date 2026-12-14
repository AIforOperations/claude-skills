import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { allItems, flatFields } from "@/content/questions";

// Field ids come from the live questionnaire, so the test holds for any content.
const toggle = flatFields.find((f) => f.kind === "toggle" && !f.group)!.id;
const [text, text2] = flatFields.filter((f) => f.kind === "text").map((f) => f.id);
const itemId = allItems()[0].item.id;
const CONFLICT = "Vercel Blob: The conditional request cannot succeed due to a conflicting operation against this resource.";

class FakeBlobError extends Error {}
class FakeNotFound extends FakeBlobError {}
class FakePrecondition extends FakeBlobError {}

const get = vi.fn();
const put = vi.fn();

vi.mock("@vercel/blob", () => ({
  BlobError: FakeBlobError,
  BlobNotFoundError: FakeNotFound,
  BlobPreconditionFailedError: FakePrecondition,
  get,
  put,
}));

function blob(doc: unknown, etag: string) {
  return {
    statusCode: 200,
    stream: new Blob([JSON.stringify(doc)]).stream(),
    headers: new Headers(),
    blob: { etag, contentType: "application/json", size: 1 },
  };
}

const env = { ...process.env };

beforeEach(() => {
  vi.resetModules();
  get.mockReset();
  put.mockReset();
  process.env.BLOB_READ_WRITE_TOKEN = "test_token";
});

afterEach(() => {
  process.env = { ...env };
});

describe("saveAnswers against the blob store", () => {
  it("strips a weak etag before the conditional write", async () => {
    const { saveAnswers } = await import("@/lib/storage");
    get.mockResolvedValueOnce(blob({ version: 1, updatedAt: null, values: {} }, 'W/"etag9"'));
    await saveAnswers({ [text]: "SAP" }, new Date("2026-09-26T10:00:00Z"));
    expect(put).toHaveBeenLastCalledWith("answers.json", expect.any(String), expect.objectContaining({ ifMatch: '"etag9"' }));
  });

  it("creates the document without overwriting on the first write", async () => {
    get.mockResolvedValueOnce(null);
    put.mockResolvedValueOnce({});
    const { saveAnswers } = await import("@/lib/storage");
    const doc = await saveAnswers({ [text]: "SAP" }, new Date("2026-09-26T10:00:00Z"));
    expect(doc.values).toEqual({ [text]: "SAP" });
    expect(put).toHaveBeenCalledTimes(1);
    const [pathname, body, options] = put.mock.calls[0];
    expect(pathname).toBe("answers.json");
    expect(JSON.parse(body as string).values).toEqual({ [text]: "SAP" });
    expect(options).toMatchObject({ access: "private", addRandomSuffix: false, allowOverwrite: false });
    expect(options.ifMatch).toBeUndefined();
  });

  it("treats a 404 from get as an empty document", async () => {
    get.mockRejectedValueOnce(new FakeNotFound("not found"));
    const { readAnswers } = await import("@/lib/storage");
    expect(await readAnswers()).toEqual({ version: 1, updatedAt: null, values: {} });
  });

  it("merges into the stored copy with a conditional write", async () => {
    get.mockResolvedValueOnce(blob({ version: 1, updatedAt: "2026-09-25T00:00:00.000Z", values: { [toggle]: true } }, "etag1"));
    put.mockResolvedValueOnce({});
    const { saveAnswers } = await import("@/lib/storage");
    const doc = await saveAnswers({ [text]: "SAP" }, new Date("2026-09-26T10:00:00Z"));
    expect(doc.values).toEqual({ [toggle]: true, [text]: "SAP" });
    expect(doc.updatedAt).toBe("2026-09-26T10:00:00.000Z");
    expect(put.mock.calls[0][2]).toMatchObject({ ifMatch: "etag1", allowOverwrite: true, access: "private" });
    expect(get.mock.calls[0][1]).toMatchObject({ access: "private", useCache: false });
  });

  it("retries on a clash and keeps the other writer's answer", async () => {
    get
      .mockResolvedValueOnce(blob({ version: 1, updatedAt: null, values: {} }, "etag1"))
      .mockResolvedValueOnce(blob({ version: 1, updatedAt: null, values: { [text2]: "Excel" } }, "etag2"));
    put.mockRejectedValueOnce(new FakePrecondition("412")).mockResolvedValueOnce({});
    const { saveAnswers } = await import("@/lib/storage");
    const doc = await saveAnswers({ [text]: "SAP" });
    expect(doc.values).toEqual({ [text2]: "Excel", [text]: "SAP" });
    expect(put).toHaveBeenCalledTimes(2);
    expect(put.mock.calls[1][2]).toMatchObject({ ifMatch: "etag2" });
  });

  it("retries on the store's 'conflicting operation' answer and lands", async () => {
    get
      .mockResolvedValueOnce(blob({ version: 1, updatedAt: null, values: {} }, "etag1"))
      .mockResolvedValueOnce(blob({ version: 1, updatedAt: null, values: { [text2]: "Excel" } }, "etag2"));
    put.mockRejectedValueOnce(new FakeBlobError(CONFLICT)).mockResolvedValueOnce({});
    const { saveAnswers } = await import("@/lib/storage");
    const doc = await saveAnswers({ [text]: "SAP" });
    expect(doc.values).toEqual({ [text2]: "Excel", [text]: "SAP" });
    expect(put).toHaveBeenCalledTimes(2);
    expect(put.mock.calls[1][2]).toMatchObject({ ifMatch: "etag2" });
  });

  it("retries a files.json write on the same answer", async () => {
    get
      .mockResolvedValueOnce(blob({ version: 1, updatedAt: null, files: [] }, "f1"))
      .mockResolvedValueOnce(blob({ version: 1, updatedAt: null, files: [] }, "f2"));
    put.mockRejectedValueOnce(new FakeBlobError(CONFLICT)).mockResolvedValueOnce({});
    const { addFileEntry } = await import("@/lib/storage");
    const file = { itemId, name: "a.xlsx", size: 1, type: "x", pathname: `uploads/${itemId}/0123456789ab-a.xlsx`, uploadedAt: "x" };
    expect((await addFileEntry(file)).files).toEqual([file]);
    expect(put).toHaveBeenCalledTimes(2);
    expect(put.mock.calls[1][0]).toBe("files.json");
  });

  it("retries when a first write finds the blob already there", async () => {
    get.mockResolvedValueOnce(null).mockResolvedValueOnce(blob({ version: 1, updatedAt: null, values: { [text2]: "Excel" } }, "etag2"));
    put.mockRejectedValueOnce(new FakeBlobError("This blob already exists")).mockResolvedValueOnce({});
    const { saveAnswers } = await import("@/lib/storage");
    const doc = await saveAnswers({ [text]: "SAP" });
    expect(doc.values).toEqual({ [text2]: "Excel", [text]: "SAP" });
  });

  it("gives up after repeated clashes and passes other errors through", async () => {
    get.mockImplementation(async () => blob({ version: 1, updatedAt: null, values: {} }, "e"));
    put.mockRejectedValue(new FakePrecondition("412"));
    const { saveAnswers } = await import("@/lib/storage");
    await expect(saveAnswers({ [text]: "SAP" })).rejects.toBeInstanceOf(FakePrecondition);
    expect(put).toHaveBeenCalledTimes(6);
    put.mockRejectedValue(new FakeBlobError("store suspended"));
    await expect(saveAnswers({ [text]: "SAP" })).rejects.toThrow("store suspended");
  });

  it("refuses to run without a token on Vercel in production", async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    vi.stubEnv("NODE_ENV", "production");
    process.env.VERCEL = "1";
    const { readAnswers } = await import("@/lib/storage");
    await expect(readAnswers()).rejects.toThrow("BLOB_READ_WRITE_TOKEN");
    vi.unstubAllEnvs();
    delete process.env.VERCEL;
  });
});
