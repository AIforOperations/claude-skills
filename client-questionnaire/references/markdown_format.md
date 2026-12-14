# Markdown format the generator understands

`content/questionnaire.md` is plain markdown with a fixed set of blocks. The parser
(`template/src/content/parse_markdown.ts`) is strict: a line it cannot place stops
`npm run encode` with the line number. Blank lines separate blocks; a paragraph may wrap over
several lines. Only `#`, `##` and `###` headings exist.

## The document, top to bottom

| Order | Block | Form | Becomes |
|---|---|---|---|
| 1 | Title | `# Setting up your WhatsApp assistant` | Page title, sign-in card title, print title, browser tab |
| 2 | Byline | one line right after the title, no bold | Under the title on the page and in the PDF (`site.json` `byline` overrides it) |
| 3 | Intro | paragraphs; `**How this works.** text` for a labelled one | The lead paragraphs. Labelled ones render the label in bold |
| 4 | Sections | `## A. Accounts and credentials` | A section with key `A`. Keys: one or two capitals, or a number |
| 5 | Section intro | paragraphs right after `##` | Grey text under the section title |
| 6 | Items | `### A1. WhatsApp Business account`, or numbered questions (below) | A card on the page, a block in the PDF |
| 7 | Closing | the second-to-last paragraph; or several paragraphs after a `---` line that follows the last item | The closing card on the page (one paragraph each), the last paragraphs of the PDF |
| 8 | Footer | the last paragraph of the file, one line | The page footer line (`Onboarding by Northwind, September 2026. Confidential.`) |

The file must end with the closing paragraph and then the footer line. For more than one closing paragraph, put a `---` line after the last item's answer lines; every paragraph after it, up to the footer, is a closing paragraph. The sign-off block
("Thank you," / "The Northwind team" / "Onboarding by Northwind, <Month>") is not in the markdown; it
comes from `site.json` (`team`, `wordmark`, `month`).

## Inside a `###` item

Explanation blocks come first, answer lines last. Text after an answer line is an error.

| Block | Form | Notes |
|---|---|---|
| Paragraph | `Create one dedicated company email address...` | Plain text |
| Label paragraph | `**What:** an account in ...` | Label kept as written, with its colon: `What:`, `How:`, `Why:`, `Our proposal:`, `Good to know:` |
| Steps under a label | `**How:**` alone, blank line, then `1.` `2.` `3.` lines | A numbered list with the label above it |
| Steps without a label | `1.` `2.` lines after a paragraph | A numbered list (the A2 address list) |
| Backtick address | `` `hello@orders.<yourdomain.com>` `` | Monospace in the accent colour, on the page and in the PDF |
| Arrow | `→` inside any text | Kept as is |
| Bold inside text | `**word**` | Bold |

Bullet lists (`- text` without a blank) are not supported inside an item: use a numbered list.

## Answer lines

Every answer line ends with `______` (three or more underscores), except a bare checkbox.

| Line | Result | Progress |
|---|---|---|
| `- [ ] Done` | one Done toggle (any label works: `Shared with Northwind`, `Verification started`) | counts |
| `- [ ] Not needed, or: Done` | two toggles that exclude each other | one unit for the pair |
| `- [ ] Done. The mailbox address is: ______` | a toggle plus a short single-line input labelled `The mailbox address is` | two units |
| `- Who manages your domain's DNS records: ______` | a text answer in a growing box, labelled as written | counts |
| `- The mailbox password: ______` | label contains "password": masked on screen with Show, single line | counts |
| `- Sign-in details (email and password): ______` | label starts with "Sign-in details": masked, multi-line | counts |
| `- Anything to add: ______` | optional, labelled "(optional)" on the page | does not count |
| `- Sub-domain names, if different from our proposal: ______` | label contains "if different from": optional | does not count |
| `- Photos (optional): ______` | the mark is stripped from the label; optional | does not count |
| `- Answer: ______` | a text answer labelled Answer | counts |
| `1. The greeting: ______` … `3. The out-of-stock reply: ______` (numbered lines with blanks inside an item) | a list of answer boxes, one per line (B2) | one unit for the whole list, done once any box has text |

Masked answers are saved like every other answer, shown masked on `/review`, and printed in
plain text in the PDF.

## Attached files: the `Upload: main` and `Upload: optional` lines

An item has no file box unless the markdown asks for one. Two lines add it, each on its own
line inside the `###` item, with a blank line before and after; the line can sit anywhere in
the item, last is clearest:

| Line | When | On the page | Progress |
|---|---|---|---|
| `Upload: main` | the file is the answer (a supplier list, an export, a logo) | "Attach files" with the hint "Upload the file here. Raw exports are fine." | a file counts as every checkbox unit of the item without writing a tick; an item with no answer lines gets one unit of its own, done once a file is there, and opens collapsed on the next visit |
| `Upload: optional` | a file may help but is not the answer (photos, bios, screenshots, a contract) | "Attach files (optional)" | never counts |
| no line | a file makes no sense (a confirmation, a name, a sign-in) | no box | |

```
### B1. Product list

Code, description, unit, price, and whether it is in stock.

- [ ] Shared with Northwind

Upload: main
```

Text answers still need text; a file only stands in for checkboxes. The caps (10 files per
item, 20 MB each) and the accepted types (xlsx, xls, csv, pdf, doc, docx, txt, png, jpg,
jpeg, webp, zip) live in `template/src/lib/upload_limits.ts`.

The value is exactly `main` or `optional`, capital U on `Upload`. A line starting `Upload:` is
always read as its own line, even right after text with no blank line between. Any other
value (`Upload: Main`, `Upload: all`), a second Upload line in the same item, or the line in
the intro, a section intro or a section of numbered questions stops `npm run encode` with the
line number. Lower-case `upload:` is plain text. The line adds no text: neither the page nor
either PDF shows it. The filled PDF lists each attached file under its item ("Attached: name,
size"), or "No file attached" under an item answered by a file alone; the static PDF shows
none of this. `check_site.mjs` runs its upload pass on an `Upload: main` item, else an
`Upload: optional` one, and skips it when the questionnaire has neither.

Stored files are keyed by item id (`uploads/<item id>/...` in `files.json`), so renaming an
item code after the client has started hides its files the same way it hides its answers.

## Numbered questions instead of `###` items

A section can hold numbered questions instead of `###` items (section C of the example). Each line:

```
1. **C1. ERP:** name and version; where it is hosted. ______
```

Code `C1`, title `ERP`, the text as the explanation, one required text answer with no label.
The list number becomes the item's ordinal. A section holds either `###` items or numbered
questions, not both, and a paragraph after the questions is an error.

## Ids

Ids are the keys in `answers.json`. Item ids are the lowercase code (`a1`, `c3`). Field ids
are `<item>_<slug of the label>`: lowercase, stop words dropped, four words at most, so
`Done` is `a1_done`, `The mailbox address is` is `a0_mailbox_address`, `Anything to add` is
`a1_notes`, `Sign-in details (...)` is `a3_signin`, boxes are `b2_01` to `b2_03`, a numbered
question's answer is the item id (`c1`). A repeated label in one item gets `_2`.

Changing a label after the client has started changes the id, and the stored answer stops
showing (it stays in `answers.json`). Agree the content before the site goes to the client.

## The static PDF

The same markdown makes the static PDF. The blank print drops every answer line, shows the
callout under the byline ("Fill this in online: <site_url>. Enter the password we sent
you. It saves as you go. Download the PDF at the end and send it to us."), keeps every explanation block, and ends with the closing paragraph and the
sign-off. Sentences that only make sense on the web page go in `site.json` `blank_omit`; they
are removed from the byline and the intro in the static PDF only.

## Worked example

`template/tests/fixtures/example.md` is the full worked example, covering every block above:
a title, a byline, an intro with a "How this works." paragraph, three sections, `###` items
with What/How/Why/Our proposal/Good to know labels, steps under a label and steps without one,
backtick addresses with an arrow, a Done toggle with a short input, a password line, several
toggles, sign-in details, "Anything to add", an "if different from" line, an exclusive pair,
a Shared toggle with `Upload: main` (B1), a three-box list with `Upload: optional` (B2), an Answer line, an item answered by
a file alone (B4), a section of numbered questions, a closing paragraph and a footer. `template/tests/parse_markdown.test.ts` states what each line of it
becomes. Read both when unsure how a line will be read.

Short version:

```markdown
# Setting up your WhatsApp assistant

Northwind x Example Trading LLC. For Jane Miller. Confidential.

Fill this in at your own pace on this page. It saves as you go, and you can download it as a PDF at the end. We need all of this to get started, so please complete every item.

**How this works.** The assistant runs on accounts in Example Trading's name, so you own everything.

## A. Accounts and credentials

### A0. One company email for all accounts

Create one dedicated company email address, for example `assistant@<yourdomain.com>`, and use it to sign up for every account below.

- [ ] Done. The mailbox address is: ______
- The mailbox password: ______

### A1. WhatsApp Business account

**What:** the official WhatsApp Business API on a new number.

**How:**

1. Start the Meta business verification now; it takes a few days.
2. Register the new number from A3 and connect it.

- [ ] Verification started
- [ ] Account created and number connected
- Sign-in details (email and password): ______
- Anything to add: ______

### A4. Instagram, if you need it

Only needed when customers write to you on Instagram. Your decision is C3.

- [ ] Not needed, or: Done

## B. Data to hand over

Upload these files here, in any format.

### B2. The messages you send to customers today

Paste your wording for each one you have. Leave a box empty and we draft that message for you.

1. The greeting: ______
2. The order confirmation: ______

### B3. Opening hours

When should the assistant hand over to a person, and to whom?

- Answer: ______

## C. How you want it to work

We set these as defaults you can change any time in Settings.

1. **C1. Tone:** formal or friendly? Arabic, English, or both? ______
2. **C3. Instagram:** needed from day one, useful later, or not needed? If needed, see A4. ______

That is everything. Once every item is done, download the PDF and send it to us.

Onboarding by Northwind, October 2026. Confidential.
```
