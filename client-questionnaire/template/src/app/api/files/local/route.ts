import { NextResponse } from "next/server";
import { hasRole } from "@/lib/session";
import { LIMIT_TEXT, MAX_FILE_BYTES, parseUploadPath } from "@/lib/files";
import { checkRateLimit, clientAddress, FILE_WRITE_LIMIT } from "@/lib/rate_limit";
import { localFileMode, writeLocalUpload } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

// Local file mode only (no blob token, never on Vercel): the browser sends the raw bytes
// here instead of to the blob store. The file is listed afterwards by POST /api/files,
// exactly as after a blob upload.
export async function PUT(req: Request) {
  if (!localFileMode()) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });
  if (!(await hasRole("client"))) return NextResponse.json({ error: "Sign in first" }, { status: 401, headers: noStore });
  const limit = checkRateLimit(`files_write:${clientAddress(req)}`, Date.now(), FILE_WRITE_LIMIT);
  if (!limit.allowed) return NextResponse.json({ error: "Too many requests." }, { status: 429, headers: noStore });
  const pathname = new URL(req.url).searchParams.get("pathname");
  if (!parseUploadPath(pathname)) return NextResponse.json({ error: "Unknown file." }, { status: 400, headers: noStore });
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_FILE_BYTES) return NextResponse.json({ error: LIMIT_TEXT.tooBig }, { status: 413, headers: noStore });
  if (!req.body) return NextResponse.json({ error: "This file is empty." }, { status: 400, headers: noStore });

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_FILE_BYTES) {
      await reader.cancel().catch(() => undefined);
      return NextResponse.json({ error: LIMIT_TEXT.tooBig }, { status: 413, headers: noStore });
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.length;
  }
  try {
    await writeLocalUpload(pathname as string, bytes);
  } catch (err) {
    console.error("files.local", err);
    return NextResponse.json({ error: "Could not save the file." }, { status: 409, headers: noStore });
  }
  return NextResponse.json({ ok: true, pathname }, { headers: noStore });
}
