# Claude Code Skills

Production-tested skills for [Claude Code](https://claude.ai/claude-code). Drop into your `.claude/skills/` directory and go.

## Available Skills

| Skill | Description |
|---|---|
| [n8n-builder](n8n-builder/) | Build, deploy, and manage n8n workflows via the REST API. Includes 89 pre-built node snippets, a deploy script, and API rules. |
| [sales_intelligence](sales_intelligence/) | Research a prospect before a sales call: negative reviews, website gaps and sector benchmarks, each mapped to what you sell, written up as a one-page call brief with discovery questions. |
| [reddit-to-ad-copy](reddit-to-ad-copy/) | Scrape Reddit via Apify, generate ad concepts through a Concept Engine, and write full Native MSL Facebook ad copy. Includes headline and image prompt generation. |

## Installation

```bash
git clone https://github.com/AIforOperations/claude-skills && cp -r claude-skills/sales_intelligence ~/.claude/skills/
```

Swap `sales_intelligence` for any skill folder above. Use `.claude/skills/` inside a project instead of `~/.claude/skills/` to keep a skill to that project. Then ask Claude Code, for example: "research acme.com before my sales call".

## What are Claude Code skills?

Skills are markdown files that teach Claude Code domain-specific knowledge and workflows. When you invoke a skill (e.g., `/n8n-workflow`), Claude loads the skill file and its references, giving it the context to perform specialized tasks without you explaining the details every time.

Each skill in this repo includes:
- **SKILL.md** - the main skill file with frontmatter, loaded by Claude Code
- **references/** - supporting docs, scripts, and templates the skill pulls in as needed

## Contributing

Found a bug or want to add a skill? Open an issue or PR.

## About

Built by [AIforOperations](https://aiforoperations.io). We build AI systems for small businesses and show each one working at [aiforoperations.io/work](https://aiforoperations.io/work). Free n8n templates: [AIforOperations/n8n-workflows](https://github.com/AIforOperations/n8n-workflows).

## License

MIT
