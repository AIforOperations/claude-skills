import { describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs script without type declarations
import { isStagingHost, uploadMode } from "../scripts/check_site_guard.mjs";

const live = "https://acme-setup.vercel.app";
const mode = (base: string, flags: { staging?: boolean; firstDeploy?: boolean; force?: boolean } = {}) =>
  uploadMode({ base, siteUrl: live, ...flags }) as { ok: boolean; mode?: string | null; reason?: string };

describe("check_site upload guard", () => {
  it("runs no upload checks without a flag", () => {
    expect(mode(live)).toEqual({ ok: true, mode: null });
  });

  it("allows --staging only on a hostname with staging as a whole part, or localhost", () => {
    for (const base of ["https://acme-setup-staging.vercel.app", "https://acme-setup-staging-abc123-team.vercel.app", "https://staging.acme.example", "http://localhost:3482", "http://127.0.0.1:3000"]) {
      expect(mode(base, { staging: true }), base).toEqual({ ok: true, mode: "staging" });
    }
    for (const base of [
      "https://acme-setup.vercel.app",
      "https://acme-setup-git-main-team.vercel.app",
      "https://acme-setup-mystaging.vercel.app",
      "https://acme-setup-staging2.vercel.app",
      "https://acme-setup.vercel.app/?staging",
      "https://acme-setup.vercel.app/staging",
      "ftp://staging.acme.example",
    ]) {
      expect(mode(base, { staging: true }).ok, base).toBe(false);
    }
    expect(isStagingHost("staging")).toBe(true);
  });

  it("refuses --staging on the live hostname, even when that hostname says staging", () => {
    const r = uploadMode({ base: "https://acme-staging.vercel.app/", siteUrl: "https://acme-staging.vercel.app", staging: true });
    expect(r.ok).toBe(false);
  });

  it("allows --first-deploy only on the live hostname, never with --force or with --staging", () => {
    expect(mode(`${live}/`, { firstDeploy: true })).toEqual({ ok: true, mode: "first-deploy" });
    expect(mode(live, { firstDeploy: true, force: true }).ok).toBe(false);
    expect(mode("https://acme-setup-staging.vercel.app", { firstDeploy: true }).ok).toBe(false);
    expect(mode(live, { firstDeploy: true, staging: true }).ok).toBe(false);
    expect(uploadMode({ base: live, siteUrl: "", firstDeploy: true }).ok).toBe(false);
  });
});
