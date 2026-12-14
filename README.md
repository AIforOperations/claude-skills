# Claude Code skills

Made by [AIforOperations](https://aiforoperations.io). Skills we use in real client work, cleaned up for anyone to use with [Claude Code](https://claude.com/claude-code) and other agents that read Agent Skills (`SKILL.md`).

## Skills

| Skill | What it does |
|---|---|
| [visual-feedback](visual-feedback/) | Click anywhere on an HTML page and leave a comment, like in Figma or Google Docs. Claude reads every comment, makes the fixes and hands back a clean page. Runs on your own computer. |
| [client-questionnaire](client-questionnaire/) | Turns a list of questions into a password-protected website your client fills in, with autosave, a progress bar, file uploads and a PDF. Your team reads the answers on a private page. |
| [sales-intelligence](sales-intelligence/) | Researches a prospect before a sales call: bad reviews, website gaps and sector numbers, each matched to what you sell, in a one-page call brief with discovery questions. |
| [n8n-builder](n8n-builder/) | Builds, deploys and fixes n8n workflows through the n8n API, from 89 tested node snippets. Includes a deploy script and the API rules that break most builds. |
| [reddit-to-ad-copy](reddit-to-ad-copy/) | Scrapes Reddit with Apify for the exact words your audience uses, then writes ad concepts, a long-form story ad, headlines and image prompts from them. |

## Install

All skills, with the [skills](https://skills.sh) CLI:

```bash
npx skills add AIforOperations/claude-skills
```

One skill:

```bash
npx skills add AIforOperations/claude-skills --skill sales-intelligence
```

Or copy a folder by hand into `~/.claude/skills/` (all projects) or `.claude/skills/` (one project):

```bash
git clone https://github.com/AIforOperations/claude-skills && cp -r claude-skills/sales-intelligence ~/.claude/skills/
```

Then ask Claude Code in plain words, for example "research acme.com before my sales call". The skill loads by itself.

## What each skill needs

| Skill | Keys (environment variables) |
|---|---|
| sales-intelligence | `APIFY_API_TOKEN`, optional, for review scraping |
| n8n-builder | `N8N_BASE_URL`, `N8N_API_KEY` |
| reddit-to-ad-copy | `APIFY_TOKEN` (or `APIFY_API_TOKEN`) |
| visual-feedback | None. Python 3, plus Node and Playwright |
| client-questionnaire | None to try it locally. A Vercel account to put it online |

No skill stores a key in its files. Each reads keys from your environment or `.env`.

## How a skill is laid out

1. `SKILL.md`: the workflow, with a short description that tells the agent when to use it.
2. `references/`: longer rules and examples, read only when a step needs them.
3. `scripts/`: code the skill runs.

## About

Built by [AIforOperations](https://aiforoperations.io). We build AI systems for small businesses and show each one working at [aiforoperations.io/work](https://aiforoperations.io/work). Free n8n templates: [AIforOperations/n8n-workflows](https://github.com/AIforOperations/n8n-workflows).

Issues and pull requests are welcome.

## License

MIT
