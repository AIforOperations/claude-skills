// An in-memory stand-in for the private blob store with the same conditional-write rules:
// ifMatch must equal the current ETag, and a write without allowOverwrite fails when the
// blob exists. Reads yield to the event loop first, so two writers really interleave.

export class FakeBlobError extends Error {}
export class FakeNotFound extends FakeBlobError {}
export class FakePrecondition extends FakeBlobError {}

type Obj = { body: Uint8Array; etag: string; contentType: string };

export function createFakeBlob() {
  const store = new Map<string, Obj>();
  let n = 0;
  const calls = { put: 0, clashes: 0 };
  // How a lost conditional write is reported. The real store sometimes uses the second form.
  const options = { clashStyle: "precondition" as "precondition" | "conflicting" };
  const CONFLICT = "Vercel Blob: The conditional request cannot succeed due to a conflicting operation against this resource.";
  const tick = () => new Promise((r) => setImmediate(r));

  async function get(pathname: string) {
    await tick();
    const o = store.get(pathname);
    if (!o) throw new FakeNotFound("not found");
    return {
      statusCode: 200 as const,
      stream: new Blob([o.body as BlobPart]).stream(),
      headers: new Headers(),
      blob: { etag: `W/${o.etag}`, contentType: o.contentType, size: o.body.length },
    };
  }

  async function put(pathname: string, body: string | Uint8Array, opts: { ifMatch?: string; allowOverwrite?: boolean; contentType?: string }) {
    await tick();
    calls.put += 1;
    const cur = store.get(pathname);
    if (opts.ifMatch !== undefined && (!cur || cur.etag !== opts.ifMatch)) {
      calls.clashes += 1;
      if (options.clashStyle === "conflicting") throw new FakeBlobError(CONFLICT);
      throw new FakePrecondition("precondition failed");
    }
    if (!opts.allowOverwrite && cur) {
      calls.clashes += 1;
      throw new FakeBlobError("This blob already exists");
    }
    n += 1;
    const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
    store.set(pathname, { body: bytes, etag: `"e${n}"`, contentType: opts.contentType ?? "application/octet-stream" });
    return { pathname };
  }

  async function head(pathname: string) {
    await tick();
    const o = store.get(pathname);
    if (!o) throw new FakeNotFound("not found");
    return { size: o.body.length, contentType: o.contentType, pathname };
  }

  async function del(pathname: string) {
    store.delete(pathname);
  }

  function json(pathname: string): unknown {
    const o = store.get(pathname);
    return o ? JSON.parse(new TextDecoder().decode(o.body)) : undefined;
  }

  function text(pathname: string): string | undefined {
    const o = store.get(pathname);
    return o ? new TextDecoder().decode(o.body) : undefined;
  }

  return { store, calls, options, get, put, head, del, json, text };
}

export const XLSX_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00, 1, 2, 3]);
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
export const PDF_BYTES = new TextEncoder().encode("%PDF-1.4\n%dummy\n");
