import { NextResponse } from "next/server";
import { hasRole } from "@/lib/session";
import { saveActivity } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

// Heartbeats ("seen") and PDF downloads from the client's page. Sign-ins are logged by the login route.
export async function POST(req: Request) {
  if (!(await hasRole("client"))) return NextResponse.json({ error: "Sign in first" }, { status: 401, headers: noStore });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400, headers: noStore });
  }
  const kind = (body as { kind?: unknown } | null)?.kind;
  if (kind !== "seen" && kind !== "pdf") return NextResponse.json({ error: "Bad request" }, { status: 400, headers: noStore });
  try {
    await saveActivity(kind);
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (err) {
    console.error("activity.save", err);
    return NextResponse.json({ error: "Could not save" }, { status: 503, headers: noStore });
  }
}
