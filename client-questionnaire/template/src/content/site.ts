// Branding and per-client settings, read from content/site.json and checked once at import.
// Everything the client sees that is not in the questionnaire markdown comes from here.

import raw from "../../content/site.json";

export type SiteConfig = {
  // Short name used for cookie names and the Vercel project: lowercase letters, digits, underscores.
  slug: string;
  // The product line in the bar and on the sign-in card ("Onboarding by Northwind").
  wordmark: string;
  // Who the client is dealing with ("Northwind"): the running header, the sign-off, the hint.
  team: string;
  // The client's name, on the sign-in card and in the running header.
  client: string;
  // Overrides the byline line of the markdown when set.
  byline: string;
  // Month of the sign-off line ("September 2026").
  month: string;
  // Public address of the site, printed in the static PDF's callout.
  site_url: string;
  // Time zone of the times on /review, for example "Europe/London". UTC when left out.
  time_zone: string;
  // Shows the Confidential tag in the bar, the footer and on every printed page.
  confidential: boolean;
  // The line under the title on the client's sign-in card.
  password_hint: string;
  // Sentences left out of the byline and the intro in the static (blank) PDF only, because they
  // speak about the web page ("It saves as you go").
  blank_omit: string[];
};

function str(value: unknown, key: string, fallback?: string): string {
  if (typeof value === "string") {
    if (/^<.+>$/.test(value.trim())) throw new Error(`content/site.json: "${key}" is still the placeholder ${value.trim()}; set it`);
    if (value.trim() === "" && fallback === undefined) throw new Error(`content/site.json: "${key}" is empty; set it`);
    return value.trim();
  }
  if (fallback !== undefined) return fallback;
  throw new Error(`content/site.json: "${key}" must be a string`);
}

function zone(value: string): string {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return value;
  } catch {
    throw new Error(`content/site.json: "time_zone" ${value} is not a time zone name such as "Europe/London"`);
  }
}

function check(input: unknown): SiteConfig {
  const o = (input ?? {}) as Record<string, unknown>;
  const slug = str(o.slug, "slug");
  if (!/^[a-z][a-z0-9_]*$/.test(slug)) throw new Error('content/site.json: "slug" must be lowercase letters, digits and underscores');
  const blank_omit = Array.isArray(o.blank_omit) ? o.blank_omit.filter((s): s is string => typeof s === "string" && s.trim() !== "") : [];
  return {
    slug,
    wordmark: str(o.wordmark, "wordmark"),
    team: str(o.team, "team"),
    client: str(o.client, "client"),
    byline: str(o.byline, "byline", ""),
    month: str(o.month, "month"),
    site_url: str(o.site_url, "site_url", ""),
    time_zone: zone(str(o.time_zone, "time_zone", "UTC") || "UTC"),
    confidential: o.confidential !== false,
    password_hint: str(o.password_hint, "password_hint", `Enter the password ${str(o.team, "team")} shared with you.`),
    blank_omit,
  };
}

export const site: SiteConfig = check(raw);

// Derived lines, so every page and both PDFs say the same thing.
export const runningHeader = `${site.team} x ${site.client}`;
export const signOff = { thanks: "Thank you,", who: `The ${site.team} team`, meta: `${site.wordmark}, ${site.month}` };
export const callout = {
  lead: "Fill this in online:",
  text: "Enter the password we sent you. It saves as you go. Download the PDF at the end and send it to us.",
};

// Applies blank_omit to one line of text and tidies the spaces left behind.
export function omitForBlank(text: string): string {
  let out = text;
  for (const s of site.blank_omit) out = out.split(s).join(" ");
  return out.replace(/\s{2,}/g, " ").replace(/\s+([.,;:])/g, "$1").trim();
}
