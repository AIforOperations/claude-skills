# Deploying a questionnaire site to Vercel

Run every command from the site folder. No command here prints a secret. Keep it that way.

Before you start: `npm i -g vercel`, then the user runs `vercel login`. For deploys on push, also the GitHub CLI and
`gh auth login`. Written against Vercel CLI 54; on a newer version check `vercel blob --help` when a command is refused.
Add `--scope <team>` to each `vercel` command when the project belongs to a team.

Below, `<slug>` is the company slug with each underscore turned into a hyphen. Vercel names take no underscores.

## 1. Project

```
vercel project add <slug>-setup
vercel link --yes --project <slug>-setup
```

Two things a new project can get wrong. Check both before the first deploy:

1. **Framework preset.** `project add` sets "Other", which gives 404 on every route. The template's `vercel.json` sets
   `"framework": "nextjs"`. Confirm that the file is in the site folder.
2. **Deployment protection.** With Vercel Authentication on, the client gets a Vercel login page. Ask the user to
   switch it off: project, Settings, Deployment Protection. The site has its own password.

## 2. Private store

Answers (`answers.json`), the file list (`files.json`) and uploads (`uploads/<item id>/`) live in one private Blob store.

```
vercel blob create-store <slug>-setup-store --access private --yes
vercel env pull .env.vercel --environment production --yes
grep '^BLOB_READ_WRITE_TOKEN=' .env.vercel >> .env
rm -f .env.vercel .env.local
```

Then delete the empty `BLOB_READ_WRITE_TOKEN=` line that `new_site.mjs` left in `.env`. If the pull gave no token, the
store is not connected to the project: connect it in the dashboard (Storage, the store, Projects) and pull again.

`npm run dev` keeps using the local `.data/` folder even with the token in `.env`, so a test on your computer never changes
the client's answers. Only `USE_LIVE_STORE=yes npm run dev` opens the live store.

Test the token:

```
(export BLOB_READ_WRITE_TOKEN="$(grep '^BLOB_READ_WRITE_TOKEN=' .env | tail -1 | cut -d= -f2- | tr -d '"')"; vercel blob list) >/dev/null && echo token ok
```

## 3. Environment variables

```
for k in INTAKE_PASSWORD REVIEW_PASSWORD SESSION_SECRET; do
  val=$(grep "^$k=" .env | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//')
  [ ${#val} -ge 16 ] || { echo "$k is missing or under 16 characters"; break; }
  printf '%s' "$val" | vercel env add "$k" production --yes
done
vercel env ls
```

`env ls` shows names only. The two passwords must be different. A password that starts with `#` or holds a space must be in quotes in `.env`
(`INTAKE_PASSWORD="#secret"`). Without quotes it reads as a comment and the sign-in fails.

## 4. Deploy

Run `git status` first: no `.env`, `.vercel/` or `shots/`. Then:

```
git add -A && git commit -m "Questionnaire site"
gh repo create <owner>/<slug>-questionnaire --private --source . --push
vercel git connect --yes
git commit --allow-empty -m "First deploy" && git push
```

From then on, each push to `main` goes live. Without GitHub, use `vercel deploy --prod --yes`.

## 5. Check, then empty the store

```
npm run check_site -- https://<slug>-setup.vercel.app --first-deploy
```

A 404 means the preset is "Other" (step 1). A 401 or a redirect means that deployment protection is on.

The check leaves test answers behind. Empty the store **before** the client gets the link, and only then:

```
(export BLOB_READ_WRITE_TOKEN="$(grep '^BLOB_READ_WRITE_TOKEN=' .env | tail -1 | cut -d= -f2- | tr -d '"')"
 vercel blob empty-store --yes)
```

Reload `/review`. It must say "Nothing saved yet".

**Never empty the store after the client has the link.** It deletes their answers and files.

## Changing a site the client already uses

1. Back up the store before and after the deploy, into the gitignored `.data/`. Delete the copies when you are done:

   ```
   export BLOB_READ_WRITE_TOKEN="$(grep '^BLOB_READ_WRITE_TOKEN=' .env | tail -1 | cut -d= -f2- | tr -d '"')"
   vercel blob get answers.json --access private --output .data/answers_before.json
   vercel blob get files.json --access private --output .data/files_before.json
   ```

2. Do not rename an item code or an answer label. Answers are stored under ids made from them, so a renamed one looks empty.
3. Do not add a key to `answers.json`. A tab that was open before the deploy still runs the old code, and the old code
   drops keys it does not know. Put new data in its own file.
4. Test on a second project, `<slug>-setup-staging`, with its own store and passwords:
   `npm run check_site -- <staging url> --force --staging`. Never connect staging to the live store.
