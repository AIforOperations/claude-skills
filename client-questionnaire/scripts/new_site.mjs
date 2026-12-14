// Creates a client questionnaire site from the template.
// Usage: node new_site.mjs <target folder> <company_slug> [--no-install]
// Copies the template, names the package, writes .env (password lines left empty for you
// to fill, a fresh session secret), .env.example, README.md and .gitignore, runs git init
// and npm install.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const template = resolve(here, "../template");
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const noInstall = process.argv.includes("--no-install");
const [targetArg, slug] = args;

if (!targetArg || !slug) {
  console.error("usage: node new_site.mjs <target folder> <company_slug> [--no-install]");
  process.exit(2);
}
if (!/^[a-z][a-z0-9_]*$/.test(slug)) {
  console.error("company_slug: lowercase letters, digits and underscores, starting with a letter");
  process.exit(2);
}
const target = resolve(targetArg);
if (existsSync(target) && readdirSync(target).length > 0) {
  console.error(`${target} exists and is not empty`);
  process.exit(2);
}

// What never leaves the template: dependencies, builds, local answers, generated content, secrets.
const SKIP = new Set(["node_modules", ".next", ".data", "shots", ".env", ".git", ".vercel", "tsconfig.tsbuildinfo", "next-env.d.ts", ".DS_Store"]);
const skipFile = (src) => {
  const name = basename(src);
  return SKIP.has(name) || name.startsWith("questions.generated.");
};
mkdirSync(target, { recursive: true });
cpSync(template, target, { recursive: true, filter: (src) => !skipFile(src) });

// package.json: the site's own name.
const pkgPath = join(target, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
pkg.name = `${slug.replace(/_/g, "-")}-setup`;
pkg.description = `Setup questionnaire site for ${slug}`;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");

// site.json: the slug and the site address filled in, the rest left to set by hand.
const siteJson = {
  slug,
  wordmark: "<your product or service name>",
  team: "<your company>",
  client: "<client name>",
  byline: "",
  month: "<Month Year>",
  site_url: `https://${slug.replace(/_/g, "-")}-setup.vercel.app`,
  time_zone: "UTC",
  confidential: true,
  blank_omit: [
    "Fill this in at your own pace on this page. It saves as you go, and you can download it as a PDF at the end.",
    "Confidential.",
  ],
};
writeFileSync(join(target, "content/site.json"), JSON.stringify(siteJson, null, 2) + "\n");

// README: the slug in place of the placeholder.
const readmePath = join(target, "README.md");
writeFileSync(readmePath, readFileSync(readmePath, "utf8").replaceAll("<company_slug>", slug));

// .env: the two passwords left empty (choose a new pair for every site),
// a fresh session secret, the blob token left for env pull.
const envPath = join(target, ".env");
if (!existsSync(envPath)) {
  writeFileSync(
    envPath,
    [
      "# Client password for the home page.",
      "INTAKE_PASSWORD=",
      "# Team password for /review.",
      "REVIEW_PASSWORD=",
      "# Signs the session cookie.",
      `SESSION_SECRET=${randomBytes(32).toString("hex")}`,
      "# Private Vercel Blob store token, filled in by `vercel env pull` once the store is connected.",
      "BLOB_READ_WRITE_TOKEN=",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
}

const run = (cmd, cmdArgs) => {
  const r = spawnSync(cmd, cmdArgs, { cwd: target, stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`${cmd} ${cmdArgs.join(" ")} failed`);
    process.exit(r.status ?? 1);
  }
};
if (!existsSync(join(target, ".git"))) run("git", ["init", "-q", "-b", "main"]);
if (!noInstall) run("npm", ["install", "--no-audit", "--no-fund"]);

console.log(`site created in ${target}`);
console.log("next: drop the agreed markdown into content/questionnaire.md, set content/site.json (wordmark, team, client, byline, month, site_url),");
console.log("then npm run typecheck && npm run lint && npm test && npm run build");
console.log(".env holds a fresh session secret. INTAKE_PASSWORD and REVIEW_PASSWORD are empty: set both.");
