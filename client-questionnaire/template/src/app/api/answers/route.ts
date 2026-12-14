import { NextResponse } from "next/server";
import { clientName, hasRole } from "@/lib/session";
import { sanitizePatch, withoutActivityNames } from "@/lib/answers";
import { readAnswers, saveAnswers } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

export async function GET() {
  const review = await hasRole("review");
  if (!review && !(await hasRole("client"))) {
    return NextResponse.json({ error: "Sign in first" }, { status: 401, headers: noStore });
  }
  try {
    const doc = await readAnswers();
    // Only the team sees who signed in and when; the client's team gets the log without names.
    return NextResponse.json(review ? doc : withoutActivityNames(doc), { headers: noStore });
  } catch (err) {
    console.error("answers.read", err);
    return NextResponse.json({ error: "Could not load answers" }, { status: 503, headers: noStore });
  }
}

export async function PUT(req: Request) {
  // A client session always carries the person's name; without one there is no session.
  const name = await clientName();
  if (!name) return NextResponse.json({ error: "Sign in first" }, { status: 401, headers: noStore });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400, headers: noStore });
  }
  const patch = sanitizePatch((body as { values?: unknown } | null)?.values);
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "Nothing to save" }, { status: 400, headers: noStore });
  }
  try {
    const doc = await saveAnswers(patch, new Date(), true, name);
    return NextResponse.json(withoutActivityNames(doc), { headers: noStore });
  } catch (err) {
    console.error("answers.save", err);
    return NextResponse.json({ error: "Could not save" }, { status: 503, headers: noStore });
  }
}
