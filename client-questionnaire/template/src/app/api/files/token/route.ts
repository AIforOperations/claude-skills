import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { clientName } from "@/lib/session";
import { checkRateLimit, clientAddress, FILE_WRITE_LIMIT } from "@/lib/rate_limit";
import { localFileMode } from "@/lib/storage";
import { checkBeforeToken, parseJson, recordUpload, UploadRefused } from "@/lib/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

export async function POST(req: Request) {
  if (localFileMode()) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });
  let body: HandleUploadBody;
  try {
    body = (await req.json()) as HandleUploadBody;
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400, headers: noStore });
  }
  // A token needs the client's session. The completion callback comes from the blob store
  // without a cookie; handleUpload verifies its signature instead.
  let by: string | null = null;
  if (body?.type === "blob.generate-client-token") {
    by = await clientName();
    if (!by) return NextResponse.json({ error: "Sign in first" }, { status: 401, headers: noStore });
    const limit = checkRateLimit(`files_write:${clientAddress(req)}`, Date.now(), FILE_WRITE_LIMIT);
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Too many requests. Try again in a few minutes." },
        { status: 429, headers: { ...noStore, "Retry-After": String(limit.retryAfterSeconds) } },
      );
    }
  } else if (body?.type !== "blob.upload-completed") {
    return NextResponse.json({ error: "Bad request" }, { status: 400, headers: noStore });
  }
  try {
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: (pathname, clientPayload, multipart) => checkBeforeToken(pathname, clientPayload, multipart, by),
      onUploadCompleted: async ({ blob, tokenPayload }) => {
        const payload = parseJson(tokenPayload);
        try {
          await recordUpload(blob.pathname, payload.name, { deleteOnRefuse: false, by: typeof payload.by === "string" ? payload.by : null });
        } catch (err) {
          // A refused file is already deleted; the browser shows the reason from its own call.
          if (!(err instanceof UploadRefused)) throw err;
        }
      },
    });
    return NextResponse.json(result, { headers: noStore });
  } catch (err) {
    if (err instanceof UploadRefused) return NextResponse.json({ error: err.message }, { status: err.status, headers: noStore });
    console.error("files.token", err);
    return NextResponse.json({ error: "Could not start the upload. Try again." }, { status: 400, headers: noStore });
  }
}
