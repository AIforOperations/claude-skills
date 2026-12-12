---
name: reddit-to-ad-copy
description: Mine Reddit for the exact words a target audience uses about a problem, turn them into ad concepts, and write long-form story ads, headlines and image prompts from them. Use when asked to "mine Reddit", "scrape Reddit for ad angles", research customer language for ads, or write Facebook or native ads from real customer complaints.
argument-hint: <topic or audience> [subreddits] [product]
allowed-tools: Bash, Read, Write, Edit, Glob, Grep, WebSearch
---

# Reddit to ad copy

Five stages: scrape, concepts, ad copy, headlines, image prompts. Every stage saves a file, so the user can stop after any of them.

Input `$ARGUMENTS`: a topic or audience, and optionally subreddits and the product. If the topic is missing, ask and stop.

## Before stage 1

1. Product facts: read `product.md` in the working folder if it exists. Otherwise ask for name, what it is, price, guarantee, the main difference from other options and the claims the user is allowed to make. Save the answers to `product.md`. Never invent a product fact or a claim.
2. Apify token: the scraper reads `APIFY_TOKEN` from the environment. If it is not set, tell the user to create a token at Apify Console > Settings > API & Integrations and export it. The actor used is `trudax~reddit-scraper-lite`; a small scrape costs a few cents.
3. Output folder: `reddit_to_ad_copy/<topic_slug>/`. If it exists, add `_2`, `_3`.

## Stage 1: scrape

1. Pick subreddits. Use the user's, else an entry in `subreddit_map.md` in the working folder or in `references/subreddit_map.md`, else web search "best subreddits for <topic>" and pick 2 to 4 active ones.
2. Pick keywords: short words people really type, 1 to 3 words each, for example `sleep,melatonin,3am`. No jargon. Keep subreddits x keywords at 6 or fewer, or the Apify run can time out.
3. Show the subreddits and keywords and wait for the user's yes.
4. Run:

```bash
python3 scripts/reddit_scraper.py --subreddits "A,B" --keywords "k1,k2" --output-dir <folder>
```

Add `--search` (and no `--subreddits`) for a site-wide search. Defaults: 5 posts per search, 10 comments per post, sort relevance, past month. Change them with `--max-posts`, `--comments-per-post`, `--sort`, `--time-filter`, never by editing the script.

5. Zero posts: say so, drop modifiers from the keywords, then try `--search`. After two failed tries, ask the user which words their audience uses. Never repeat a keyword that failed.
6. If the scrape worked on a new topic, add it to `subreddit_map.md` in the working folder (create it from `references/subreddit_map.md` the first time). Do not edit the installed skill folder; updates overwrite it.

The script writes `01_raw_data.md` (posts sorted by upvotes, each tagged HIGH, MEDIUM or LOW ENGAGEMENT), `01_raw_data.json` and `metadata.json`.

## Stage 2: concepts (no pause after stage 1)

Read `references/concepts.md`, then `01_raw_data.md`. Write the concept bank to `02_concepts.md` and show the user the top 10. Then stop and ask which concept to write.

## Stage 3: ad copy

Read `references/ad_copy.md` and the chosen concept. Show 8 to 10 hooks, let the user pick, then write the ad to `03_ad_copy_v<N>.md`. Report the file path, narrator, hook and word count. Then ask whether to make headlines and image prompts.

## Stage 4: headlines

Read `references/headlines.md` and the ad. Write 3 to 5 headlines to `04_headlines.md`.

## Stage 5: image prompts

Read `references/image_prompts.md` and the ad. Write 8 to 12 prompts to `05_image_prompts.md`.

## Rules

1. Quote Reddit words exactly. The value is in the real phrasing. Never fix their grammar.
2. Do not copy a Reddit post into an ad as if it were the ad's own story, and never name a real Reddit user in an ad.
3. Claims: only what `product.md` allows. No cure or treatment claims for a disease, no invented studies, experts, testimonials or numbers. A fictional narrator needs a dramatization line. Ads must follow the ad platform's policies and endorsement law.
4. Read each reference file fresh at its stage. Do not work from memory of an earlier run.

---

Made by AIforOperations (https://aiforoperations.io).
