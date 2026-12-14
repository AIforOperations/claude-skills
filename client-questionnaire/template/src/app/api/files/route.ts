import { NextResponse } from "next/server";
import { clientName, hasRole } from "@/lib/session";
import { parseUploadPath } from "@/lib/files";
import { checkRateLimit, clientAddress, FILE_READ_LIMIT, FILE_WRITE_LIMIT } from "@/lib/rate_limit";
import { deleteUpload, readFiles, removeFileEntry } from "@/lib/storage";
import { recordUpload, UploadRefused } from "@/lib/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

async function guard(req: Request): Promise<NextResponse | null> {
  if (!(await hasRole("client"))) return NextResponse.json({ error: "Sign in first" }, { status: 401, headers: noStore });
  const limit = checkRateLimit(`files_write:${clientAddress(req)}`, Date.now(), FILE_WRITE_LIMIT);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Try again in a few minutes." },
      { status: 429, headers: { ...noStore, "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }
  return null;
}

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = (await req.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// The file list, for the client or the review cookie. Read-only; scripts/check_site.mjs uses it
// to see whether a store is still empty before a first-deploy check.
export async function GET(req: Request) {
  if (!(await hasRole("client")) && !(await hasRole("review"))) {
    return NextResponse.json({ error: "Sign in first" }, { status: 401, headers: noStore });
  }
  const limit = checkRateLimit(`files_read:${clientAddress(req)}`, Date.now(), FILE_READ_LIMIT);
  if (!limit.allowed) return NextResponse.json({ error: "Too many requests." }, { status: 429, headers: noStore });
  try {
    const doc = await readFiles();
    return NextResponse.json(doc, { headers: noStore });
  } catch (err) {
    console.error("files.list", err);
    return NextResponse.json({ error: "Could not load the files." }, { status: 503, headers: noStore });
  }
}

// Lists a file that has just been uploaded. Safe to call more than once for one file.
export async function POST(req: Request) {
  const refused = await guard(req);
  if (refused) return refused;
  const body = await readBody(req);
  if (!body || !parseUploadPath(body.pathname)) {
    return NextResponse.json({ error: "Unknown file." }, { status: 400, headers: noStore });
  }
  try {
    const doc = await recordUpload(body.pathname, body.name, { by: await clientName() });
    return NextResponse.json({ updatedAt: doc.updatedAt, files: doc.files }, { headers: noStore });
  } catch (err) {
    if (err instanceof UploadRefused) return NextResponse.json({ error: err.message }, { status: err.status, headers: noStore });
    console.error("files.record", err);
    return NextResponse.json({ error: "Could not save the file. Try again." }, { status: 503, headers: noStore });
  }
}

// Removes a file from storage, then from the list.
export async function DELETE(req: Request) {
  const refused = await guard(req);
  if (refused) return refused;
  const body = await readBody(req);
  const pathname = body?.pathname;
  if (!parseUploadPath(pathname)) return NextResponse.json({ error: "Unknown file." }, { status: 400, headers: noStore });
  try {
    // Bytes first: a late upload callback checks the bytes after listing a file, so with
    // them gone it takes its row out again and nothing points at a missing file.
    await deleteUpload(pathname as string);
    const doc = await removeFileEntry(pathname as string);
    return NextResponse.json({ updatedAt: doc.updatedAt, files: doc.files }, { headers: noStore });
  } catch (err) {
    console.error("files.remove", err);
    return NextResponse.json({ error: "Could not remove the file. Try again." }, { status: 503, headers: noStore });
  }
}
