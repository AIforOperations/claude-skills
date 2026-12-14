// Decides whether scripts/check_site.mjs may write test files to an address. The decision reads
// the address's own hostname, never a pattern, so no pattern can widen it to a live alias.
// tests/check_site_guard.test.ts covers it.

export function hostOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

// localhost, 127.0.0.1, or a hostname with "staging" as a whole part between dashes or dots
// (acme-setup-staging.vercel.app, staging.example.com), never "mystaging" or "staging2".
export function isStagingHost(host) {
  if (host === "localhost" || host === "127.0.0.1") return true;
  return host.split(/[.-]/).includes("staging");
}

// Returns { ok: true, mode } with mode null (no upload checks), "staging" or "first-deploy",
// or { ok: false, reason }.
export function uploadMode({ base, siteUrl, staging = false, firstDeploy = false, force = false }) {
  if (!staging && !firstDeploy) return { ok: true, mode: null };
  if (staging && firstDeploy) return { ok: false, reason: "pass --staging or --first-deploy, not both" };
  const host = hostOf(base);
  if (!host) return { ok: false, reason: `${base} is not an http or https address` };
  const liveHost = siteUrl ? hostOf(siteUrl) : null;
  if (staging) {
    if (liveHost && host === liveHost) return { ok: false, reason: `${host} is the live site_url in content/site.json; use a staging address` };
    if (!isStagingHost(host)) {
      return { ok: false, reason: `${host} is not marked as staging: it needs "staging" as a whole part of the hostname, or localhost` };
    }
    return { ok: true, mode: "staging" };
  }
  if (!liveHost) return { ok: false, reason: "--first-deploy needs site_url in content/site.json" };
  if (host !== liveHost) return { ok: false, reason: `--first-deploy runs only on the live site_url (${liveHost}), not on ${host}` };
  if (force) return { ok: false, reason: "--first-deploy never runs with --force: it is only for a store that holds nothing yet" };
  return { ok: true, mode: "first-deploy" };
}
