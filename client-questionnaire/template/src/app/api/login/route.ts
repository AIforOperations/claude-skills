import { NextResponse } from "next/server";
import { cookieNameFor, createSessionToken, passwordForRole, passwordMatches, sessionCookieOptions, type Role } from "@/lib/auth";
import { cleanPersonName } from "@/lib/person_name";
import { checkRateLimit, clearRateLimit } from "@/lib/rate_limit";
import { saveActivity } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clientKey(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  const ip = (fwd ? fwd.split(",")[0] : req.headers.get("x-real-ip")) ?? "unknown";
  return ip.trim();
}

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const { role, password, name } = (body ?? {}) as { role?: unknown; password?: unknown; name?: unknown };
  if ((role !== "client" && role !== "review") || typeof password !== "string" || password.length > 200) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  // The client's sign-in needs a name. It is checked here, before the password is looked at,
  // so the answer to a bad name never says whether the password was right.
  const person = role === "client" ? cleanPersonName(name) : null;
  if (role === "client" && !person) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }

  const key = `${clientKey(req)}:${role}`;
  const limit = checkRateLimit(key);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many attempts. Try again in a few minutes." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  if (!passwordMatches(password, passwordForRole(role as Role))) {
    // A short pause makes guessing slower without hurting a real sign-in.
    await new Promise((r) => setTimeout(r, 400));
    return NextResponse.json({ error: "That password is not right." }, { status: 401 });
  }

  clearRateLimit(key);
  if (role === "client") {
    try {
      await saveActivity("opened", new Date(), person);
    } catch (err) {
      console.error("activity.opened", err);
    }
  }
  const res = NextResponse.json({ ok: true, role });
  res.cookies.set(cookieNameFor(role as Role), createSessionToken(role as Role, person), sessionCookieOptions());
  return res;
}
