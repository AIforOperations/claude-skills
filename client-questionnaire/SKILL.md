---
name: client-questionnaire
description: Turns a markdown questionnaire into a password-protected website that a client fills in (autosave, progress bar, file uploads, PDF download), plus a matching PDF and a private page where your team reads the answers. Use when the user needs a client onboarding form, intake form, discovery questionnaire, requirements form or setup checklist to send to a client.
license: MIT
allowed-tools: Bash, Read, Write, Edit, Glob, Grep
---

# Client questionnaire

One markdown file makes both the site and the PDF. The site is a Next.js app copied from `template/`, hosted on the
user's own Vercel account, so the answers stay with them.

What the client gets: one link, one password, answers that save as they type, a progress bar, and a PDF at the end.
What the team gets: `/review`, a read-only page with each answer, who wrote it and when.

Needs: Node 22.18 or later. To go live: a Vercel account, and GitHub for deploys on push.

## 1. Agree the questions

1. Ask the user what the project is, what is already known, and who at the client will fill this in.
2. Draft the questions, then go through them with the user until each item, label and answer type is settled.
   - Ask for one thing once. Do not ask what the user already knows.
   - Give a proposal with each design choice, so the client can answer "OK".
   - Ask which software they use before you ask about a specific one.
   - Put an `Upload:` line only where a file makes sense.
   - Use the client's own words for labels.
3. Read `references/markdown_format.md` before you write the file. The parser is strict. `template/content/questionnaire.md`
   is a full example.

**Passwords.** The form can collect sign-in details. They are masked on screen, but they are stored as text in the
private store and printed as text in the PDF. Prefer an invite to the client's account, or a password manager. Ask for a
password only when the user wants it, and tell them this first.

## 2. Create the site

```
node <this skill>/scripts/new_site.mjs <target folder> <company_slug>
```

`<company_slug>` is lowercase with underscores (`acme_trading`). The script copies the template, writes `.env` with a new
session secret, runs `git init` and `npm install`. Once per computer: `npx playwright install chromium`.

## 3. Fill in the settings

1. `content/site.json`: `wordmark` (the name in the top bar), `team` (the user's company), `client`, `byline`, `month`,
   `site_url`, `time_zone` (for the times on `/review`), `confidential`. A placeholder left in this file stops the build.
2. The two passwords in `.env`: `INTAKE_PASSWORD` for the client and `REVIEW_PASSWORD` for the team. Ask the user to set
   them. Use a new pair for each client, 16 random characters or more, and never the same one for both: the site is on a
   public address and the password is its only lock. Never print them or write them in any other file.

## 4. Build and check

```
cp <the agreed markdown> content/questionnaire.md
npm run typecheck && npm run lint && npm test && npm run build
```

A markdown mistake stops the build with its line number. Change the markdown, never `src/content/questions.generated.ts`.
Then run `npm run dev` and look at the page at desktop and phone width.

## 5. Put it online

Read `references/deploy.md` and follow it in order. Ask the user before the first deploy. Empty the test answers before
the client gets the link, and never after.

## 6. Make the PDF

```
npm run static_pdf -- <output.pdf>
```

Open the PDF and check it. If a sentence makes sense only on the web page, add it to `blank_omit` in `content/site.json`.

## 7. Hand over

Give the user the site link, the `/review` link, the PDF path, the check results, and where the passwords are (`.env` and
the Vercel project). Draft the message to the client. The user sends it.

## References

- `references/markdown_format.md`: before you write or edit the markdown.
- `references/deploy.md`: before any Vercel step, and before any change to a site that a client already uses.

Made by AIforOperations (https://aiforoperations.io).
