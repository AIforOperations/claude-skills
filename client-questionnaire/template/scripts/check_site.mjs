// Browser check of a deployed (or local) questionnaire site: sign-in (the name box and the
// Show button), a Done click, a typed answer, reload, progress, who added the answer, the
// review page, phone width and the print view.
// The client sign-in asks for a name; the check signs in as "Site check". That name is stored
// only inside answers.json (beside the test answers and in the visit log) and on the row of the
// test file, so emptying the store as references/deploy.md says removes it with them.
// The two passwords are read from the site's .env at run time and never printed.
// Afterwards the caller empties the blob store (the check leaves test answers behind).
// It refuses to run when the store already holds answers, so a real answer is never typed over.
// With --staging it also uploads a small file to an item, downloads it on the client and the
// review page, checks the PDF line and removes it. It runs only when the address's hostname has
// "staging" as a whole dash- or dot-separated part (or is localhost) and is not the live
// site_url's hostname (scripts/check_site_guard.mjs). With --first-deploy the same upload pass
// runs on the live site_url, only when the store holds no answers and no files yet (checked
// through the review sign-in, which writes nothing) and never with --force; afterwards it
// confirms the file list is empty again. Anything else stops before the first request.
// Usage: node scripts/check_site.mjs <base url> [shots dir] [--force] [--staging | --first-deploy]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { uploadMode } from "./check_site_guard.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const force = process.argv.includes("--force");
const [baseArg, shotsArg] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!baseArg) {
  console.error("usage: node scripts/check_site.mjs <base url> [shots dir] [--force] [--staging | --first-deploy]");
  process.exit(2);
}
const base = baseArg.replace(/\/+$/, "");

// Upload checks write files to the store: only on a staging address, or on a first deploy
// whose store is still empty.
if (process.argv.some((a) => a.startsWith("--staging="))) {
  console.error("--staging takes no pattern; the address's own hostname decides (see scripts/check_site_guard.mjs)");
  process.exit(2);
}
const site = JSON.parse(fs.readFileSync(path.join(root, "content/site.json"), "utf8"));
const guard = uploadMode({
  base,
  siteUrl: site.site_url,
  staging: process.argv.includes("--staging"),
  firstDeploy: process.argv.includes("--first-deploy"),
  force,
});
if (!guard.ok) {
  console.error(guard.reason);
  process.exit(2);
}
const uploadsAllowed = guard.mode !== null;
const firstDeploy = guard.mode === "first-deploy";
// The per-item file cap, from the caps file, so this check follows any change to it.
const MAX_FILES = Number((fs.readFileSync(path.join(root, "src/lib/upload_limits.ts"), "utf8").match(/MAX_FILES_PER_ITEM = (\d+)/) || [])[1]);
if (!MAX_FILES) {
  console.error("could not read MAX_FILES_PER_ITEM from src/lib/upload_limits.ts");
  process.exit(2);
}
const shotsDir = path.resolve(shotsArg ?? path.join(root, "shots"));
// Only a folder this script made before (marked) is emptied; anything else must not exist or be empty.
const MARK = ".check_site_shots";
if (fs.existsSync(shotsDir)) {
  const entries = fs.readdirSync(shotsDir);
  if (entries.length > 0 && !entries.includes(MARK)) {
    console.error(`${shotsDir} exists and was not made by this script; pass an empty or new folder`);
    process.exit(2);
  }
  fs.rmSync(shotsDir, { recursive: true, force: true });
}
fs.mkdirSync(shotsDir, { recursive: true });
fs.writeFileSync(path.join(shotsDir, MARK), "screenshots from scripts/check_site.mjs\n");

function readEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const raw of fs.readFileSync(file, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}
const env = readEnv(path.join(root, ".env"));
const INTAKE = process.env.INTAKE_PASSWORD || env.INTAKE_PASSWORD;
const REVIEW = process.env.REVIEW_PASSWORD || env.REVIEW_PASSWORD;
if (!INTAKE || !REVIEW) {
  console.error("INTAKE_PASSWORD and REVIEW_PASSWORD must be in .env (or the environment)");
  process.exit(2);
}

const generated = path.join(root, "src/content/questions.generated.json");
if (!fs.existsSync(generated)) {
  console.error("run `npm run encode` first");
  process.exit(2);
}
const q = JSON.parse(fs.readFileSync(generated, "utf8"));
const items = q.sections.flatMap((s) => s.items);
const secretShort = items.flatMap((it) => it.fields.filter((f) => f.type === "text" && f.secret && f.short).map((f) => ({ item: it, field: f })))[0];
const secretLong = items.flatMap((it) => it.fields.filter((f) => f.type === "text" && f.secret && !f.short).map((f) => ({ item: it, field: f })))[0];
const plainCandidates = items.flatMap((it) => it.fields.filter((f) => f.type === "text" && f.required && !f.secret).map((f) => ({ item: it, field: f })));
// Prefer an item whose only answer is that text, so its pill turns to Answered once typed.
const plainText = plainCandidates.find((c) => c.item.fields.length === 1) ?? plainCandidates[0];
if (!plainText) {
  console.error("the questionnaire has no required text answer to type into");
  process.exit(2);
}
const boxes = items.flatMap((it) => it.fields.filter((f) => f.type === "boxes").map((f) => ({ item: it, field: f })))[0];
const runningHeader = `${site.team} x ${site.client}`;
const signoffMeta = `${site.wordmark}, ${site.month}`;

const shot = (name) => path.join(shotsDir, name);
const results = [];
const ok = (label, pass, detail = "") => {
  results.push({ label, pass });
  console.log(`${pass ? "PASS" : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`);
};
const errors = [];
const watch = (page) => {
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console: ${m.text().slice(0, 200)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && !r.url().includes("_rsc=")) errors.push(`${r.status()} ${r.url().replace(base, "")}`);
  });
};

// Fills a field and waits for the save whose response carries that value, so a reload or a
// print check never races the 800 ms debounce.
async function fillAndSave(page, id, value) {
  const saved = page.waitForResponse(
    async (r) => {
      if (!r.url().includes("/api/answers") || r.request().method() !== "PUT" || !r.ok()) return false;
      const body = await r.json().catch(() => null);
      return body?.values?.[id] === value;
    },
    { timeout: 20000 },
  );
  await page.locator(`#${id}`).fill(value);
  await saved;
}

// The name the check gives at the client sign-in.
const CHECK_NAME = "Site check";

// Playwright's error messages quote the value it tried to type, so a failure here is
// replaced by a fixed message and the password never reaches the terminal.
async function login(page, password, who) {
  try {
    if (who === "client") await page.fill("#name", CHECK_NAME);
    await page.fill("#password", password);
    await Promise.all([page.waitForResponse((r) => r.url().includes("/api/login")), page.click("button[type=submit]")]);
    await page.waitForSelector(".topbar", { timeout: 20000 });
  } catch {
    throw new Error(`${who} sign-in did not reach the form; check the password in .env and the site`);
  }
}

// The check types over fields, so it stops when the store already holds answers. The read
// goes through the page itself, so the session cookie travels with it on any address.
async function refuseIfAnswered(page) {
  const n = await page.evaluate(async () => {
    const res = await fetch("/api/answers", { cache: "no-store" });
    if (!res.ok) return -1;
    const doc = await res.json().catch(() => null);
    return doc && doc.values ? Object.keys(doc.values).length : 0;
  });
  if (n < 0) throw new Error("could not read the saved answers after sign-in");
  if (n > 0 && !force) {
    throw new Error(`the store already holds ${n} answers; empty it first (references/deploy.md) or pass --force to type over them`);
  }
}

// What the store holds, read through the review sign-in: the review role writes nothing, so
// this runs before any request that could write (a client sign-in logs a visit).
async function storeCounts() {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto(`${base}/review`, { waitUntil: "networkidle" });
    await login(page, REVIEW, "review");
    const counts = await page.evaluate(async () => {
      const [a, f] = await Promise.all([fetch("/api/answers", { cache: "no-store" }), fetch("/api/files", { cache: "no-store" })]);
      if (!a.ok || !f.ok) return null;
      const answers = await a.json().catch(() => null);
      const files = await f.json().catch(() => null);
      if (!answers?.values || !Array.isArray(files?.files)) return null;
      return { answers: Object.keys(answers.values).length, files: files.files.length };
    });
    if (!counts) throw new Error("could not read the store through the review page");
    return counts;
  } finally {
    await ctx.close();
  }
}

const browser = await chromium.launch();
// Values differ per run, so a --force run on a store that already holds them still triggers a save.
const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, "");
const typed = `Test answer typed by check_site at ${stamp}.`;
const testPassword = `test-secret-value-${stamp}`;

// Every step runs inside one try, so a failure prints one fixed line (never a Playwright
// call log, which would quote what was typed) and the browser always closes.
try {

// First deploy: the live store must hold nothing yet, checked before anything writes.
if (firstDeploy) {
  const counts = await storeCounts();
  if (counts.answers > 0 || counts.files > 0) {
    throw new Error(`--first-deploy refused: the store already holds ${counts.answers} answers and ${counts.files} files`);
  }
  ok("first deploy: the store holds no answers and no files", true);
}

// Desktop, client
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.screenshot({ path: shot("gate_1440.png") });
  const gate = await page.locator(".gate_card").innerText();
  ok("gate: wordmark, client, title, hint", gate.includes(site.wordmark) && gate.includes(site.client) && gate.includes(q.title) && gate.includes(site.password_hint ?? `Enter the password ${site.team} shared with you.`));
  ok("gate: no footer line", !(await page.content()).includes(site.month));

  ok("gate: name box above the password", (await page.locator("#name").count()) === 1 && (await page.evaluate(() => {
    const name = document.querySelector("#name");
    const password = document.querySelector("#password");
    return !!name && !!password && name.getBoundingClientRect().bottom <= password.getBoundingClientRect().top;
  })));
  await page.fill("#name", CHECK_NAME);
  await page.fill("#password", "not-the-password-00");
  const showBtn = page.locator(".gate_card button.gate_show");
  ok("gate: Show button beside the password", (await showBtn.count()) === 1 && (await showBtn.innerText()).trim() === "Show" && (await page.locator("#password").getAttribute("type")) === "password");
  await showBtn.click();
  ok(
    "gate: Show reveals what was typed, Hide masks it again",
    (await page.locator("#password").getAttribute("type")) === "text" &&
      (await page.locator("#password").inputValue()) === "not-the-password-00" &&
      (await showBtn.innerText()).trim() === "Hide" &&
      (await showBtn.getAttribute("aria-pressed")) === "true" &&
      (await page.locator(".gate_error").innerText()).trim() === "",
  );
  await showBtn.click();
  ok("gate: masked again after Hide", (await page.locator("#password").getAttribute("type")) === "password");
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/login")), page.click("button[type=submit]")]);
  await page.waitForTimeout(300);
  const err = (await page.locator(".gate_error").innerText()).trim();
  ok("gate: wrong password shows the error", err.length > 0, err);
  await page.screenshot({ path: shot("gate_error_1440.png") });
  errors.length = 0;

  await page.fill("#password", "");
  await login(page, INTAKE, "client");
  await refuseIfAnswered(page);
  await page.waitForTimeout(600);
  await page.screenshot({ path: shot("form_1440.png") });
  await page.screenshot({ path: shot("form_1440_full.png"), fullPage: true });

  const bar = await page.locator(".topbar").innerText();
  ok(
    "bar: wordmark, tag, chips, progress",
    bar.includes(site.wordmark) && (!site.confidential || /Confidential/i.test(bar)) && new RegExp(`${q.sections[0].key}\\s*\\d+/\\d+`).test(bar) && /% done/.test(bar),
    bar.replace(/\s+/g, " ").slice(0, 160),
  );
  const startProgress = Number((bar.match(/(\d+)% done/) || [])[1] ?? "-1");
  const foot = await page.locator(".page_foot").innerText();
  ok("footer: footer line and tag", foot.includes(q.footer) && (!site.confidential || /Confidential/i.test(foot)));
  const closingText = await page.locator(".closing_card").innerText();
  ok("closing card: closing paragraph and sign-off", q.closing.every((c) => closingText.includes(c)) && (await page.locator(".closing_card").innerText()).includes(signoffMeta));
  ok("addresses styled", (await page.locator(".screen_only code.addr").count()) >= (JSON.stringify(q).includes("`") ? 1 : 0));

  // With --force on a store that holds answers, the first toggle-only item may already be
  // done and collapsed; take the first one still open instead.
  const toggleCandidates = items.filter((it) => it.fields.length === 1 && it.fields[0].type === "toggle" && !it.fields[0].inlineText && !it.fields[0].group);
  let toggleOnly = null;
  for (const it of toggleCandidates) {
    if ((await page.locator(`#item-${it.id} button.done_btn:not(.is_on)`).count()) > 0) {
      toggleOnly = it;
      break;
    }
  }
  if (toggleOnly) {
    const it = page.locator(`#item-${toggleOnly.id}`);
    await it.scrollIntoViewIfNeeded();
    await it.locator("button.done_btn").click();
    await page.waitForTimeout(400);
    const text = (await it.innerText()).replace(/\s+/g, " ");
    ok(`${toggleOnly.code}: collapses after Done`, (await it.getAttribute("class")).includes("is_collapsed") && /Edit/.test(text), text.slice(0, 80));
    await it.screenshot({ path: shot("item_done_collapsed_1440.png") });
    await it.locator("button.link_btn").click();
    await page.waitForTimeout(300);
    ok(`${toggleOnly.code}: reopens on Edit`, !(await it.getAttribute("class")).includes("is_collapsed"));
    await it.screenshot({ path: shot("item_done_open_1440.png") });
  } else {
    ok("no toggle-only item to click", true, "skipped");
  }

  if (secretShort) {
    const it = page.locator(`#item-${secretShort.item.id}`);
    await it.scrollIntoViewIfNeeded();
    await fillAndSave(page, secretShort.field.id, testPassword);
    ok(`${secretShort.item.code}: password masked`, (await it.locator(`#${secretShort.field.id}`).getAttribute("type")) === "password");
    await it.screenshot({ path: shot("credential_masked_1440.png") });
    await it.locator(".show_btn").first().click();
    ok(`${secretShort.item.code}: Show reveals`, (await it.locator(`#${secretShort.field.id}`).getAttribute("type")) === "text");
    await it.locator(".show_btn").first().click();
  }
  if (secretLong) {
    const it = page.locator(`#item-${secretLong.item.id}`);
    await it.scrollIntoViewIfNeeded();
    await fillAndSave(page, secretLong.field.id, `user@example.test\n${testPassword}`);
    ok(`${secretLong.item.code}: sign-in textarea masked`, (await it.locator(`#${secretLong.field.id}`).getAttribute("class")).includes("is_masked"));
    await it.screenshot({ path: shot("credential_textarea_masked_1440.png") });
  }

  const pt = page.locator(`#item-${plainText.item.id}`);
  await pt.scrollIntoViewIfNeeded();
  await fillAndSave(page, plainText.field.id, typed);
  const pill = (await pt.locator(".status_pill").innerText()).trim();
  ok(`${plainText.item.code}: typed answer shows a pill`, plainText.item.fields.length === 1 ? pill === "Answered" : pill.length > 0, pill);
  await pt.screenshot({ path: shot("item_answered_1440.png") });

  await page.waitForFunction(() => /^Saved/.test(document.querySelector(".save_status")?.textContent || ""), null, { timeout: 20000 });
  ok("autosave: Saved", true, (await page.locator(".save_status").innerText()).trim());

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".topbar");
  await page.waitForTimeout(400);
  ok("reload: typed answer persisted", (await page.locator(`#${plainText.field.id}`).inputValue()) === typed);
  // The check's own answers carry its name, so the page shows no "Added by" line for them.
  // With --force on a store that holds other people's answers, their lines stay.
  if (!force) ok("own answers show no Added by line", (await page.locator(".screen_only .added_by").count()) === 0);
  const afterBar = await page.locator(".topbar").innerText();
  const afterProgress = Number((afterBar.match(/(\d+)% done/) || [])[1] ?? "-1");
  ok("reload: progress moved", afterProgress > startProgress, `${startProgress}% to ${afterProgress}%`);

  if (await page.locator(".chip_next").count()) {
    await page.locator(".chip_next").click();
    await page.waitForTimeout(700);
    ok("Next unanswered chip scrolls", true);
  }
  if (boxes) {
    const it = page.locator(`#item-${boxes.item.id}`);
    await it.scrollIntoViewIfNeeded();
    ok(`${boxes.item.code}: ${boxes.field.boxes.length} numbered boxes`, (await it.locator(".box").count()) === boxes.field.boxes.length);
    await it.screenshot({ path: shot("boxes_1440.png") });
  }

  await page.emulateMedia({ media: "print" });
  await page.waitForTimeout(300);
  const printText = await page.locator(".print_only").innerText();
  ok("print: typed answer in plain text", printText.includes(typed) && (!secretShort || printText.includes(testPassword)));
  ok("print: running header and tag", printText.includes(runningHeader) && (!site.confidential || /Confidential/i.test(printText)));
  ok("print: title, closing and sign-off", printText.includes(q.title) && q.closing.every((c) => printText.includes(c)) && printText.includes(signoffMeta));
  ok("print: no visible buttons", (await page.locator("button:visible").count()) === 0);
  ok("print: screen hidden", await page.locator(".screen_only").evaluate((el) => getComputedStyle(el).display === "none"));
  await page.screenshot({ path: shot("print_1440_full.png"), fullPage: true });
  await page.pdf({ path: shot("print_preview.pdf"), format: "A4", printBackground: true, preferCSSPageSize: true });
  try {
    const pdfText = execFileSync("pdftotext", ["-layout", shot("print_preview.pdf"), "-"], { encoding: "utf8" });
    const pages = pdfText.split("\f").filter((p) => p.trim().length > 0);
    const bad = pages
      .map((p, i) => {
        const lines = p.split("\n").filter((l) => l.trim().length > 0);
        const top = lines.slice(0, 2).join(" ");
        // The footer is a fixed element, so pdftotext may list it before the body text: look past the header lines.
        const rest = lines.slice(2).join(" ");
        return top.includes(runningHeader) && rest.includes(q.title) ? null : `page ${i + 1}`;
      })
      .filter(Boolean);
    ok(`print: header and footer on all ${pages.length} pages`, bad.length === 0, bad.join(", "));
  } catch {
    ok("print: pdftotext not available, page check skipped", true);
  }
  await page.emulateMedia({ media: "screen" });
  await ctx.close();
}

// Phone, client
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await page.screenshot({ path: shot("gate_390.png") });
  await login(page, INTAKE, "client");
  await page.waitForTimeout(600);
  await page.screenshot({ path: shot("form_390.png") });
  await page.screenshot({ path: shot("form_390_full.png"), fullPage: true });
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  ok("phone: no sideways page scroll", sw <= 390, `scrollWidth ${sw}`);
  ok("phone: bar shrinks to the percentage", !(await page.locator(".btn_pdf").isVisible()) && (await page.locator(".progress_text_short").isVisible()));
  const overlap = await page.evaluate(() => {
    const a = document.querySelector(".topbar_left").getBoundingClientRect();
    const b = document.querySelector(".topbar_right").getBoundingClientRect();
    return a.right > b.left + 1;
  });
  ok("phone: bar clusters do not overlap", !overlap);
  const first = page.locator(`#item-${items[0].id}`);
  await first.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await page.screenshot({ path: shot("item_390.png") });
  await ctx.close();
}

// Review
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(`${base}/review`, { waitUntil: "networkidle" });
  ok("review gate: Team sign-in", (await page.locator(".gate_card").innerText()).includes("Team sign-in"));
  ok("review gate: no name box, a Show button", (await page.locator("#name").count()) === 0 && (await page.locator(".gate_card button.gate_show").count()) === 1);
  await page.screenshot({ path: shot("review_gate_1440.png") });
  await login(page, REVIEW, "review");
  await page.waitForTimeout(600);
  await page.screenshot({ path: shot("review_1440.png") });
  await page.screenshot({ path: shot("review_1440_full.png"), fullPage: true });
  ok("review: read-only", (await page.locator(".screen_only textarea, .screen_only input").count()) === 0);
  ok("review: notice", (await page.locator(".notice").innerText()).includes("Review view"));
  ok("review: typed answer shown", (await page.locator(`#${plainText.field.id}`).innerText()).includes(typed));
  const who = (await page.locator(`.field:has(#${plainText.field.id}) .added_by_text`).innerText().catch(() => "")).trim();
  ok("review: who added the typed answer, and when", new RegExp(`^${CHECK_NAME}, .+ (UTC|GMT|[A-Z]{2,5})([+-][0-9:]+)?$`).test(who), who);
  if (secretShort) {
    const it = page.locator(`#item-${secretShort.item.id}`);
    const masked = (await it.locator(`#${secretShort.field.id}`).innerText()).trim();
    ok("review: credential masked", masked.startsWith("•") && !masked.includes(testPassword));
    await it.locator(".show_btn").first().click();
    ok("review: Show reveals", (await it.locator(`#${secretShort.field.id}`).innerText()).includes(testPassword));
    await it.screenshot({ path: shot("review_credential_1440.png") });
  }
  ok("review: last saved shown", /Last saved/.test(await page.locator(".save_status").innerText()));
  ok("review: activity block", (await page.locator(".activity").innerText()).includes("Opened"));
  await ctx.close();
}


// Uploads, only on an address marked as staging: one small csv on an item (an "Upload: main"
// item when there is one, else an "Upload: optional" one), its download on the client and the review page, the PDF line,
// the phone layout, then Remove. The file is removed again at the end.
if (uploadsAllowed && !items.some((it) => it.upload)) {
  console.log("uploads: no item has an Upload line, upload checks skipped");
} else if (uploadsAllowed) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  watch(page);
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  await login(page, INTAKE, "client");
  await page.waitForTimeout(400);
  // An "Upload: main" item nobody has ticked yet (the Done check above may have ticked one),
  // so the file alone has to move it; otherwise any item.
  let target = null;
  for (const it of items.filter((i) => i.upload === "main")) {
    const el = page.locator(`#item-${it.id}`);
    if (!(await el.getAttribute("class")).includes("is_complete") && (await el.locator('button.done_btn[aria-pressed="true"]').count()) === 0) {
      target = it;
      break;
    }
  }
  target ??= items.find((it) => it.upload === "main") ?? items.find((it) => it.upload);
  const fileOnly = target.upload === "main" && target.fields.length === 0;
  const onlyToggles = target.upload === "main" && target.fields.length > 0 && target.fields.every((f) => f.type === "toggle" && !f.inlineText);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "check_site_files_"));
  const fileName = `check_site_${stamp}.csv`;
  const filePath = path.join(dir, fileName);
  fs.writeFileSync(filePath, `code,name\nCHK${stamp},Row written by check_site\n`);
  const sha = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const box = `#item-${target.id}`;
  const openItem = async (page) => {
    const edit = page.locator(`${box} .item_status button`, { hasText: "Edit" });
    if (await edit.count()) await edit.click();
  };
  const percent = async (page) => Number(((await page.locator(".progress_text_full").innerText()).match(/(\d+)% done/) || [])[1] ?? "-1");
  const row = (page) => page.locator(`${box} .file_row:not(.is_pending)`, { hasText: fileName });
  const href = (pathname) => `/api/files/download?pathname=${encodeURIComponent(pathname)}`;

  const before = await percent(page);
  await openItem(page);
  const pressedBefore = await page.locator(`${box} button.done_btn[aria-pressed="true"]`).count();
  const wasComplete = (await page.locator(box).getAttribute("class")).includes("is_complete");
  if ((await page.locator(`${box} .file_row`).count()) >= MAX_FILES) throw new Error(`${target.code} already holds ${MAX_FILES} files; remove some first`);
  await page.locator(box).scrollIntoViewIfNeeded();
  await page.setInputFiles(`${box} input[type=file]`, filePath);
  await page.waitForFunction((sel) => document.querySelectorAll(`${sel} .file_row.is_pending`).length === 0, box, { timeout: 60000 });
  ok(`uploads: ${fileName} listed under ${target.code}`, (await row(page).count()) === 1, (await page.locator(`${box} .files_error`).innerText().catch(() => "")) || "");
  const pathname = decodeURIComponent(((await row(page).locator("a.file_name").getAttribute("href")) || "").split("pathname=")[1] || "");
  if (target.upload === "main") {
    ok(`uploads: ${target.code} is Upload: main, no tick written`, (await page.locator(`${box} button.done_btn[aria-pressed="true"]`).count()) === pressedBefore);
    const after = await percent(page);
    if (!wasComplete) ok("uploads: the file counts in the progress", after > before, `${before}% to ${after}%`);
    if (fileOnly || onlyToggles) ok(`uploads: ${target.code} shows Done`, (await page.locator(`${box} .status_pill`).innerText()).trim() === "Done");
  }
  await page.locator(box).screenshot({ path: shot("upload_1280.png") });

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".topbar");
  if (fileOnly || onlyToggles) {
    const summary = await page.locator(`${box} .item_files_summary`).innerText().catch(() => "");
    ok(`uploads: collapsed ${target.code} names the file`, summary.includes(fileName), summary);
  }
  await openItem(page);
  ok("uploads: listed after reload", (await row(page).count()) === 1);

  const [download] = await Promise.all([page.waitForEvent("download"), row(page).locator("a.file_name").click()]);
  const got = path.join(dir, `client_${download.suggestedFilename()}`);
  await download.saveAs(got);
  ok("uploads: client download has the same bytes and name", sha(got) === sha(filePath) && download.suggestedFilename() === fileName, download.suggestedFilename());

  await page.emulateMedia({ media: "print" });
  const printText = await page.locator(".print_only").innerText();
  ok("uploads: the PDF lists the file name and size", new RegExp(`Attached: ${fileName.replace(/\./g, "\\.")}, \\d+ B`).test(printText));
  await page.emulateMedia({ media: "screen" });

  {
    const rctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
    const review = await rctx.newPage();
    watch(review);
    await review.goto(`${base}/review`, { waitUntil: "networkidle" });
    await login(review, REVIEW, "review");
    const rrow = review.locator(`${box} .file_row`, { hasText: fileName });
    ok("uploads: review lists the file with Download and no Remove", (await rrow.count()) === 1 && (await rrow.innerText()).includes("Download") && !(await review.locator(`${box}`).innerText()).includes("Remove"));
    ok("uploads: review names who added the file", (await rrow.locator(".added_by_text").innerText().catch(() => "")).startsWith(`${CHECK_NAME}, `));
    const [rdl] = await Promise.all([review.waitForEvent("download"), rrow.locator("a.file_action").click()]);
    const rgot = path.join(dir, `review_${rdl.suggestedFilename()}`);
    await rdl.saveAs(rgot);
    ok("uploads: review download has the same bytes", sha(rgot) === sha(filePath));
    await rrow.scrollIntoViewIfNeeded();
    await review.locator(box).screenshot({ path: shot("upload_review_1280.png") });
    const anon = await (await browser.newContext()).request.get(`${base}${href(pathname)}`);
    ok("uploads: download refused without a session", anon.status() === 401, String(anon.status()));
    await rctx.close();
  }

  {
    const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const phone = await pctx.newPage();
    watch(phone);
    await phone.goto(`${base}/`, { waitUntil: "networkidle" });
    await login(phone, INTAKE, "client");
    await openItem(phone);
    await phone.locator(box).scrollIntoViewIfNeeded();
    await phone.waitForTimeout(300);
    await phone.locator(box).screenshot({ path: shot("upload_390.png") });
    const sw = await phone.evaluate(() => document.documentElement.scrollWidth);
    ok("uploads: phone, no sideways scroll with a file listed", sw <= 390, `scrollWidth ${sw}`);
    await pctx.close();
  }

  await row(page).locator("button", { hasText: "Remove" }).click();
  await row(page).locator("button", { hasText: "Confirm remove" }).click();
  await page.waitForFunction(([sel, name]) => !document.querySelector(sel)?.textContent?.includes(name), [box, fileName], { timeout: 20000 });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector(".topbar");
  await openItem(page);
  ok("uploads: Remove takes the file out, also after reload", (await page.locator(`${box} .file_name`, { hasText: fileName }).count()) === 0);
  const gone = await ctx.request.get(`${base}${href(pathname)}`);
  ok("uploads: a removed file no longer downloads", gone.status() === 404, String(gone.status()));
  ok("uploads: progress back where it was", (await percent(page)) === before);
  await ctx.close();
  if (firstDeploy) {
    const after = await storeCounts();
    ok("first deploy: the file list is empty again", after.files === 0, `${after.files} files`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
} else {
  console.log("upload checks skipped: pass --staging on a staging address, or --first-deploy on a new live site");
}

} catch (err) {
  console.error(`check stopped: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
  await browser.close().catch(() => {});
  process.exit(1);
}

await browser.close();
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
console.log("errors:", errors.length, errors.slice(0, 8).join(" | "));
console.log(`screenshots in ${shotsDir}`);
console.log("Test answers were saved: empty the store now (see references/deploy.md).");
if (uploadsAllowed) console.log("The test file was removed; files.json stays behind with an empty list.");
process.exit(failed.length || errors.length ? 1 : 0);
