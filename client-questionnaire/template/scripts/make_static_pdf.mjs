// Makes the static PDF of the questionnaire: no answer lines, a callout on top with the site
// address, the sign-off at the end. Builds the app, starts it on a free port with a one-off
// STATIC_PDF_KEY, prints /print/blank?key=... to A4 with Playwright, stops the server.
// The running header and footer come from the print CSS, the same as the site's Download PDF.
// Usage: node scripts/make_static_pdf.mjs <output.pdf> [--no-build]
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const outPath = args.find((a) => !a.startsWith("--"));
const skipBuild = args.includes("--no-build");
if (!outPath) {
  console.error("usage: node scripts/make_static_pdf.mjs <output.pdf> [--no-build]");
  process.exit(2);
}

const site = JSON.parse(readFileSync(resolve(root, "content/site.json"), "utf8"));
if (!site.site_url || !/^https?:\/\//.test(site.site_url)) {
  console.error("content/site.json: set site_url to the public address first; the callout prints it.");
  process.exit(2);
}

if (!skipBuild) {
  const build = spawnSync("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
} else if (!existsSync(resolve(root, ".next/BUILD_ID"))) {
  console.error("no build found; run without --no-build");
  process.exit(2);
}

const port = await new Promise((done, fail) => {
  const srv = createServer();
  srv.once("error", fail);
  srv.listen(0, "127.0.0.1", () => {
    const { port } = srv.address();
    srv.close(() => done(port));
  });
});

const key = randomBytes(24).toString("base64url");
// The next binary directly (not through npx) and in its own process group, so stopping it
// stops every process it started, whichever signal it takes.
const nextBin = resolve(root, "node_modules/.bin/next");
const server = spawn(nextBin, ["start", "-p", String(port), "-H", "127.0.0.1"], {
  cwd: root,
  env: { ...process.env, STATIC_PDF_KEY: key, PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
  detached: true,
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));

const signalGroup = (sig) => {
  try {
    process.kill(-server.pid, sig);
  } catch {
    // The group is already gone.
  }
};
const stopServer = () =>
  new Promise((done) => {
    if (server.exitCode !== null) return done();
    server.once("exit", () => {
      signalGroup("SIGKILL");
      done();
    });
    signalGroup("SIGTERM");
    setTimeout(() => {
      if (server.exitCode === null) signalGroup("SIGKILL");
    }, 3000).unref();
  });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => stopServer().then(() => process.exit(1)));

const base = `http://127.0.0.1:${port}`;
const url = `${base}/print/blank?key=${key}`;

async function waitForServer() {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error(`server exited early\n${serverLog}`);
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status === 200) return;
      if (res.status !== 404 && res.status !== 503) throw new Error(`unexpected ${res.status} from ${url.replace(key, "<key>")}`);
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`server did not answer in time\n${serverLog}`);
}

let browser = null;
try {
  await waitForServer();
  const noKey = await fetch(`${base}/print/blank`);
  if (noKey.status !== 404) throw new Error(`/print/blank without the key answered ${noKey.status}, expected 404`);
  const wrongKey = await fetch(`${base}/print/blank?key=${key.slice(1)}x`);
  if (wrongKey.status !== 404) throw new Error(`/print/blank with a wrong key answered ${wrongKey.status}, expected 404`);

  browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.emulateMedia({ media: "print" });
  mkdirSync(dirname(resolve(outPath)), { recursive: true });
  await page.pdf({ path: resolve(outPath), format: "A4", printBackground: true, preferCSSPageSize: true });
  if (errors.length) throw new Error(`page errors: ${errors.join(" | ")}`);
  const size = statSync(resolve(outPath)).size;
  console.log(`wrote ${resolve(outPath)} (${Math.round(size / 1024)} KB)`);
} finally {
  if (browser) await browser.close();
  await stopServer();
}
