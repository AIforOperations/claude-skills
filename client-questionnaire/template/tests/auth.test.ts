import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { cookieNameFor, createSessionToken, passwordMatches, readSessionToken, verifySessionToken, SESSION_TTL_SECONDS } from "@/lib/auth";
import { checkRateLimit, resetRateLimits } from "@/lib/rate_limit";

const KEY = "0123456789abcdef0123456789abcdef0123456789abcdef";
const OTHER = "ffffffffffffffffffffffffffffffffffffffffffffffff";

const NAME = "Jane Smith";
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const mac = (payload: string, key: string = KEY) => createHmac("sha256", key).update(payload).digest("base64url");

describe("session tokens", () => {
  const now = new Date("2026-09-26T10:00:00Z");

  it("round-trips a role, and the name for the client", () => {
    const token = createSessionToken("client", NAME, now, KEY);
    expect(verifySessionToken(token, "client", now, KEY)).toBe(true);
    expect(readSessionToken(token, "client", now, KEY)).toEqual({ role: "client", name: NAME });
    const review = createSessionToken("review", null, now, KEY);
    expect(verifySessionToken(review, "review", now, KEY)).toBe(true);
    expect(readSessionToken(review, "review", now, KEY)).toEqual({ role: "review", name: null });
  });

  it("puts the name in the payload as base64url, under the MAC", () => {
    const name = "Zo\u00eb \u0639\u0644\u064a";
    const token = createSessionToken("client", `  ${name}  `, now, KEY);
    const parts = token.split(".");
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe("client");
    expect(parts[2]).toBe(b64(name));
    expect(parts[3]).toBe(mac(parts.slice(0, 3).join(".")));
    expect(readSessionToken(token, "client", now, KEY)?.name).toBe(name);
    expect(createSessionToken("review", "ignored", now, KEY).split(".")).toHaveLength(3);
  });

  it("makes no client session without a valid name", () => {
    for (const bad of [null, "", " ", "A", "x".repeat(61)]) {
      expect(() => createSessionToken("client", bad, now, KEY), String(bad)).toThrow("needs a name");
    }
  });

  it("keeps the roles apart", () => {
    const client = createSessionToken("client", NAME, now, KEY);
    expect(verifySessionToken(client, "review", now, KEY)).toBe(false);
    expect(verifySessionToken(createSessionToken("review", null, now, KEY), "client", now, KEY)).toBe(false);
    expect(cookieNameFor("client")).not.toBe(cookieNameFor("review"));
  });

  it("rejects a tampered role, a bad signature and a wrong key", () => {
    const token = createSessionToken("client", NAME, now, KEY);
    const [, expires, name, sig] = token.split(".");
    expect(verifySessionToken(`review.${expires}.${name}.${sig}`, "review", now, KEY)).toBe(false);
    expect(verifySessionToken(`client.${expires}.${name}.${sig.slice(0, -1)}x`, "client", now, KEY)).toBe(false);
    expect(verifySessionToken(`client.${expires}9.${name}.${sig}`, "client", now, KEY)).toBe(false);
    expect(verifySessionToken(token, "client", now, OTHER)).toBe(false);
    expect(verifySessionToken(undefined, "client", now, KEY)).toBe(false);
    expect(verifySessionToken("garbage", "client", now, KEY)).toBe(false);
    expect(verifySessionToken("admin.1.abc", "client", now, KEY)).toBe(false);
    const review = createSessionToken("review", null, now, KEY);
    const [, rexp, rsig] = review.split(".");
    expect(verifySessionToken(`review.${rexp}.${rsig.slice(0, -1)}x`, "review", now, KEY)).toBe(false);
    expect(verifySessionToken(`review.${rexp}9.${rsig}`, "review", now, KEY)).toBe(false);
  });

  it("rejects a changed, swapped or removed name", () => {
    const token = createSessionToken("client", NAME, now, KEY);
    const [, expires, name, sig] = token.split(".");
    // Another person's name under the first person's signature.
    expect(readSessionToken(`client.${expires}.${b64("Alex Brown")}.${sig}`, "client", now, KEY)).toBeNull();
    // One character of the name changed.
    expect(readSessionToken(`client.${expires}.${name.slice(0, -1)}B.${sig}`, "client", now, KEY)).toBeNull();
    // The name taken out: the old three-part shape, even with a signature that fits it.
    expect(readSessionToken(`client.${expires}.${sig}`, "client", now, KEY)).toBeNull();
    expect(readSessionToken(`client.${expires}.${mac(`client.${expires}`)}`, "client", now, KEY)).toBeNull();
    // A name added to a review token, and extra parts.
    const review = createSessionToken("review", null, now, KEY);
    const [, rexp, rsig] = review.split(".");
    expect(readSessionToken(`review.${rexp}.${name}.${rsig}`, "review", now, KEY)).toBeNull();
    expect(readSessionToken(`review.${rexp}.${name}.${mac(`review.${rexp}.${name}`)}`, "review", now, KEY)).toBeNull();
    expect(readSessionToken(`${token}.x`, "client", now, KEY)).toBeNull();
    expect(readSessionToken(`client.${expires}..${mac(`client.${expires}.`)}`, "client", now, KEY)).toBeNull();
  });

  it("rejects a correctly signed token whose name is not a valid sign-in name", () => {
    // Only someone with the key could sign these; the name is still checked after the MAC.
    const signed = (rawName: string) => {
      const payload = `client.${Math.floor(now.getTime() / 1000) + 60}.${rawName}`;
      return `${payload}.${mac(payload)}`;
    };
    expect(readSessionToken(signed(b64(NAME)), "client", now, KEY)?.name).toBe(NAME);
    expect(readSessionToken(signed(b64("A")), "client", now, KEY)).toBeNull();
    expect(readSessionToken(signed(b64("x".repeat(61))), "client", now, KEY)).toBeNull();
    expect(readSessionToken(signed(b64(" Jane Smith")), "client", now, KEY)).toBeNull();
    expect(readSessionToken(signed(b64(`Jane${String.fromCharCode(7)}Smith`)), "client", now, KEY)).toBeNull();
    // The same bytes in a second base64 spelling (standard alphabet padding) are refused.
    expect(readSessionToken(signed(`${b64(NAME)}=`), "client", now, KEY)).toBeNull();
    expect(readSessionToken(signed("!!!!"), "client", now, KEY)).toBeNull();
  });

  it("expires", () => {
    const token = createSessionToken("client", NAME, now, KEY);
    const later = new Date(now.getTime() + (SESSION_TTL_SECONDS + 1) * 1000);
    expect(verifySessionToken(token, "client", later, KEY)).toBe(false);
    expect(verifySessionToken(token, "client", new Date(later.getTime() - 5000), KEY)).toBe(true);
  });

  it("derives the key from the secret and the role's password", async () => {
    process.env.SESSION_SECRET = KEY;
    process.env.INTAKE_PASSWORD = "one-two-three-four-11";
    process.env.REVIEW_PASSWORD = "five-six-seven-eight-22";
    const { signingKeyFor } = await import("@/lib/auth");
    const before = signingKeyFor("client");
    expect(before).not.toBe(signingKeyFor("review"));
    const token = createSessionToken("client", NAME, now);
    expect(verifySessionToken(token, "client", now)).toBe(true);
    process.env.INTAKE_PASSWORD = "changed-changed-changed-changed-33";
    expect(verifySessionToken(token, "client", now)).toBe(false);
  });
});

describe("passwordMatches", () => {
  it("compares exactly", () => {
    expect(passwordMatches("calm-river-stone-42", "calm-river-stone-42")).toBe(true);
    expect(passwordMatches("calm-river-stone-42", "calm-river-stone-43")).toBe(false);
    expect(passwordMatches("calm-river-stone-42", "calm-river-stone-4")).toBe(false);
    expect(passwordMatches("", "")).toBe(false);
    expect(passwordMatches("x", undefined)).toBe(false);
  });
});

describe("rate limit", () => {
  it("allows ten attempts in a window, then blocks until it resets", () => {
    resetRateLimits();
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) expect(checkRateLimit("ip:client", t0 + i).allowed).toBe(true);
    const blocked = checkRateLimit("ip:client", t0 + 11);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(checkRateLimit("other:client", t0 + 12).allowed).toBe(true);
    expect(checkRateLimit("ip:client", t0 + 15 * 60 * 1000 + 1).allowed).toBe(true);
  });
});
