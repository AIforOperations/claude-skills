import { createHmac, timingSafeEqual, createHash } from "node:crypto";
import { site } from "@/content/site";
import { cleanPersonName } from "@/lib/person_name";

export type Role = "client" | "review";

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

// One cookie per role, so a team sign-in on /review never replaces the client's session.
export function cookieNameFor(role: Role): string {
  return role === "client" ? `${site.slug}_setup_client` : `${site.slug}_setup_review`;
}

export function passwordForRole(role: Role): string | undefined {
  return role === "client" ? process.env.INTAKE_PASSWORD : process.env.REVIEW_PASSWORD;
}

// The signing key mixes the session secret with the role's password, so changing a
// password also ends every session issued for that role.
export function signingKeyFor(role: Role): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET is missing or too short");
  const pw = passwordForRole(role) ?? "";
  return `${s}:${createHash("sha256").update(pw, "utf8").digest("hex")}`;
}

function sign(payload: string, key: string): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

export type Session = { role: Role; name: string | null };

// review: `review.<expires>.<mac>`. client: `client.<expires>.<base64url name>.<mac>`, so the
// session says which person of the client's team it belongs to. The MAC covers everything
// before it. A client session cannot be made without a valid name.
export function createSessionToken(
  role: Role,
  name: string | null = null,
  now: Date = new Date(),
  key: string = signingKeyFor(role),
): string {
  const expires = Math.floor(now.getTime() / 1000) + SESSION_TTL_SECONDS;
  let payload = `${role}.${expires}`;
  if (role === "client") {
    const clean = cleanPersonName(name);
    if (!clean) throw new Error("A client session needs a name");
    payload += `.${Buffer.from(clean, "utf8").toString("base64url")}`;
  }
  return `${payload}.${sign(payload, key)}`;
}

// The session in a token, or null unless the token is a valid, unexpired session for exactly
// this role. A client token must carry a name in its one canonical spelling; a review token
// must carry none. Nothing in the token is used before the MAC has been compared.
export function readSessionToken(
  token: string | undefined,
  role: Role,
  now: Date = new Date(),
  key: string = signingKeyFor(role),
): Session | null {
  if (!token || token.length > 1024) return null;
  const named = role === "client";
  const parts = token.split(".");
  if (parts.length !== (named ? 4 : 3)) return null;
  const [tokenRole, expiresRaw] = parts;
  const nameRaw = named ? parts[2] : null;
  const mac = parts[parts.length - 1];
  if (tokenRole !== role) return null;
  if (!/^\d{1,12}$/.test(expiresRaw)) return null;
  if (nameRaw !== null && !/^[A-Za-z0-9_-]{1,400}$/.test(nameRaw)) return null;
  const payload = nameRaw === null ? `${role}.${expiresRaw}` : `${role}.${expiresRaw}.${nameRaw}`;
  const expected = sign(payload, key);
  const a = Buffer.from(mac, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (Number(expiresRaw) <= Math.floor(now.getTime() / 1000)) return null;
  if (nameRaw === null) return { role, name: null };
  const name = Buffer.from(nameRaw, "base64url").toString("utf8");
  if (cleanPersonName(name) !== name || Buffer.from(name, "utf8").toString("base64url") !== nameRaw) return null;
  return { role, name };
}

export function verifySessionToken(
  token: string | undefined,
  role: Role,
  now: Date = new Date(),
  key: string = signingKeyFor(role),
): boolean {
  return readSessionToken(token, role, now, key) !== null;
}

// Compares in constant time by hashing both sides first, so length does not leak.
export function passwordMatches(given: string, expected: string | undefined): boolean {
  if (!expected || expected.length === 0) return false;
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  };
}
