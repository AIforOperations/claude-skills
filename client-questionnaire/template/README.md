# <company_slug> setup questionnaire

A small password-protected site where the client fills in the agreed questionnaire. Answers
save as they type, a progress bar shows what is left, and Download PDF prints the whole
questionnaire with the answers. The same app prints the static PDF that is shared with the
client before they start.

- `/` is the client's page: the person's name and one password, then the form. The name says
  who in the client's team added which answer.
- `/review` is our team's page: a second password (no name), the same form read-only, who
  added each answer and file and when, the time of the last save, and the same Download PDF
  button.
- `/print/blank?key=...` is the blank print view used by `scripts/make_static_pdf.mjs`. It
  answers 404 without the one-off key the script sets.
- Answers live in one private Vercel Blob object, `answers.json`. Attached files live beside
  it as private blobs under `uploads/<item id>/`, listed in a second object, `files.json`.

## Content

`content/questionnaire.md` is the single source of the questionnaire text. `npm run encode`
(run automatically before dev, build, test, typecheck and lint) parses it with
`src/content/parse_markdown.ts` and writes `src/content/questions.generated.ts`. The
conventions the parser understands are in the skill's `references/markdown_format.md`.
Change the markdown, never the generated file.

`content/site.json` holds what is not in the document: the wordmark, the team and client
names, the byline (overrides the markdown's), the sign-off month, the site address printed
in the static PDF, the Confidential tag switch, the password hint and the sentences left out
of the static PDF (`blank_omit`).

- Text in backticks is an example address and renders in monospace with the accent colour.
- Any answer line whose label contains "password", or starts with "Sign-in details", is
  masked on screen with a Show toggle, saved like every other answer, shown masked on
  `/review`, and printed in plain text in the PDF.
- An item has an Attach files box only when the markdown asks for one: `Upload: optional`, or
  `Upload: main`, which makes the file its answer: an attached file counts for the item's checkboxes (or for the item, when it
  has no answer lines) without writing a value.

## Run locally

```
npm install
npx playwright install chromium   # once per machine, for the two scripts below
npm run dev
```

`.env` holds the two passwords, the session secret and the blob token; `.env.example` lists
them. Open http://localhost:3000. A development server keeps answers in `.data/answers.json`, the file list in
`.data/files.json` and the files under `.data/uploads/` (all gitignored), and the browser
uploads through `/api/files/local`, which refuses to run on the live store. `USE_LIVE_STORE=yes` makes the development
server use the store of `BLOB_READ_WRITE_TOKEN` instead. On Vercel the token is required.

## Checks

```
npm run typecheck
npm run lint
npm test
npm run build
```

## Scripts

- `npm run static_pdf -- <output.pdf>` builds the app, starts it on a free port with a one-off
  key, prints the blank view to A4 and stops the server. `content/site.json` needs `site_url`.
- `npm run check_site -- <url>` runs the browser check against a deployed or local site:
  sign-in (the name box, the Show button), a Done click, a typed answer, reload, progress, the
  review page with who added the answer, phone width and the print view. It signs in as
  `Site check`; that name is stored only in `answers.json` and on the test file's row, so
  emptying the store removes it. It reads the passwords from `.env` and never prints them. It refuses to run
  when the store already holds answers (`--force` overrides) and leaves test answers behind:
  empty the store afterwards. `--staging` adds an upload, two downloads, the PDF line and a
  remove; it runs only when the hostname has "staging" as a whole dash- or dot-separated part
  (or is localhost) and is not the live `site_url`'s hostname. `--first-deploy` runs the same
  pass on the live `site_url`, only while the store holds no answers and no files, never with
  `--force`. The rule is in `scripts/check_site_guard.mjs`.

## Deploy

See the skill's `references/deploy.md`: the project name, the private blob
store and how it is connected, the environment variables, the browser check and emptying the
store.

## Passwords and secrets

The two passwords (client and review), the session secret and the blob token live in `.env`,
and in the Vercel project's environment variables. Nowhere else. `.env` is gitignored.

## How it works

- Sign-in posts the password to `/api/login`. The compare is constant-time, sign-in is
  rate-limited per address, and a valid password sets an HMAC-signed httpOnly cookie that
  carries the role (client or review) and an expiry of 30 days. Both sign-in cards have a
  Show / Hide button in the password box.
- The client's sign-in also asks for "Your name": 2 to 60 characters after trimming, control
  characters removed, plain text. `/api/login` answers 400 to a client sign-in without a valid
  name before it looks at the password. The name rides in the client's cookie
  (`client.<expires>.<base64url name>.<mac>`, the MAC over everything before it); the review
  cookie stays `review.<expires>.<mac>`. A client cookie without a name is not a session, so a
  person signed in before this existed signs in once more. `clientName()` in
  `src/lib/session.ts` returns the signed-in person's name on the server.
- Who added what: `answers.json` has `by`, a map from field id to `{ name, at }`. Each save
  stamps the fields it sends with the session's name and the save's time, in the same
  conditional write as the values; a field saved empty, switched off, or cleared by its
  exclusive pair loses its entry. Each row of `files.json` has `by`, the uploader's name (the
  store's upload callback has no cookie and gets the name from the upload token's payload).
  The sign-in events in the activity log carry the name too. A stored `by` is read as
  untrusted: unknown field ids, entries without a stored value, bad shapes and bad times are
  dropped and names are cut to 60 characters.
- Where it shows: on the client's page, one small line "Added by <name>" under an answer or
  a file another person added (names compared without case), never under the viewer's own,
  and gone once the viewer's own edit of that field is saved. On `/review`, "<name>, <date
  and time>" under every answered field and every file, and the name beside each "Opened the
  page" in the activity block. Never in the print view or the PDFs. The names in the activity
  log go to `/review` only: the client's page and the client's `/api/answers` responses carry
  the log without them. A name needs at least one letter or digit.
- The form sends a partial patch to `PUT /api/answers` 800 ms after the last change. The
  server merges it into the stored document with a conditional write, stamps `updatedAt`,
  and returns the whole document. Failed saves are retried with backoff and flushed when the
  page is hidden or the connection returns.
- Progress counts every Done toggle and every required text answer, passwords and sign-in
  details included. A list of answer boxes counts as one item, complete once any box has
  text. Two exclusive toggles ("Not needed, or: Done") count as one item. "Anything to add"
  and "if different from" answers are optional and do not count.
- An item with an `Upload:` line has an Attach files box: up to 10 files per item, 20 MB each, xlsx, xls, csv,
  pdf, doc, docx, txt, png, jpg, jpeg, webp or zip. The numbers and types are constants in
  `src/lib/upload_limits.ts`. The browser uploads straight to the private store
  (`@vercel/blob/client` `upload`, token from `/api/files/token`, which needs the client cookie
  and pins the type, the size and no overwrite), then reports the file to `POST /api/files`.
  The store's completion callback reports it too; listing is idempotent by pathname.
- The size cap is enforced after upload. The store does not apply the token's cap to a
  multipart upload, and the multipart flag is not signed into the token, so the token route
  refusing multipart (and the page sending one put) is only a first line. The completion
  callback deletes any stored blob over the cap and never lists it. It deletes no other
  refused file, so the browser's own call can inspect it, show the real reason and delete it.
- Before a file is listed the server reads its real size and first bytes from the store and
  refuses a size over the cap, a type that does not match the bytes, and anything that opens
  like HTML or SVG. An xls or xlsx whose content is an HTML table or an Excel XML workbook (a
  common ERP export) is kept as a download-only file. After listing, the server checks the
  bytes are still there and takes the row out again if a Remove got in between.
- `GET /api/files` returns the file list to the client or review cookie. `DELETE /api/files`
  deletes the bytes, then the row. `/api/files/download` streams a listed
  file, as an attachment under its original name, to the client or the review cookie. The
  review page lists every file with a Download link; the PDF prints "Attached: name, size"
  under its item.
- The file list lives in `files.json`, never in `answers.json`. Code older than attachments
  (an old tab pinned to the previous deployment by Skew Protection, or a rollback) only knows
  `answers.json`, so it can never drop the list. The same old code rewrites `answers.json`
  without `by`: a save from such a tab drops the names, and each later save writes them again
  for the fields it touches.
  Each document has its own read-change-write with a conditional write and up to six tries; a
  "conflicting operation" answer from the store counts as a clash and is retried. A stored
  document that exists but does not parse, or lacks `values` or `files`, is an error, never
  read as empty, so a write can never replace every answer.
- The pages read answers and files separately. If only the file list fails, answers stay
  editable and the file boxes show a short notice. If the answers fail, the page shows no
  inputs, sends no saves, hides the progress and the Download PDF buttons, and asks to reload.
- Download PDF calls the browser's print dialog; a print stylesheet lays the questionnaire
  out on A4 with every answer. The static PDF uses the same stylesheet without the answer
  lines.
