import { NextResponse } from "next/server";
import { hasRole } from "@/lib/session";
import { contentDisposition, parseUploadPath } from "@/lib/files";
import { checkRateLimit, clientAddress, FILE_READ_LIMIT } from "@/lib/rate_limit";
import { openUpload, readFiles } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

// Streams one listed file to a signed-in client or reviewer, always as an attachment under
// its original name. Only files listed in files.json can be fetched, never a store path
// picked by the caller.
export async function GET(req: Request) {
  if (!(await hasRole("client")) && !(await hasRole("review"))) {
    return NextResponse.json({ error: "Sign in first" }, { status: 401, headers: noStore });
  }
  const limit = checkRateLimit(`files_read:${clientAddress(req)}`, Date.now(), FILE_READ_LIMIT);
  if (!limit.allowed) return NextResponse.json({ error: "Too many requests." }, { status: 429, headers: noStore });
  const pathname = new URL(req.url).searchParams.get("pathname");
  if (!parseUploadPath(pathname)) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });
  try {
    const doc = await readFiles();
    const entry = doc.files.find((f) => f.pathname === pathname);
    if (!entry) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });
    const file = await openUpload(entry.pathname);
    if (!file) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });
    return new Response(file.stream, {
      headers: {
        "Content-Type": entry.type || "application/octet-stream",
        "Content-Length": String(file.size),
        "Content-Disposition": contentDisposition(entry.name),
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("files.download", err);
    return NextResponse.json({ error: "Could not load the file." }, { status: 503, headers: noStore });
  }
}
