---
name: sales-intelligence
description: Research a prospect company before a sales call or proposal. Finds their real operational problems (negative reviews, gaps in their website and channels, sector benchmarks), maps each problem to a service you sell, and writes a call-prep brief with positioning and discovery questions. Use before any sales or discovery call, or when asked to "research this company" for sales.
argument-hint: <business url or name> [what you sell] [minutes until the call]
allowed-tools: Bash, Read, Write, WebFetch, WebSearch, ToolSearch, Agent
---

Input `$ARGUMENTS`: a business URL or name, and optionally what you sell and how much time there is before the call. If the business is missing, ask and stop.

## Time budget first

Ask (or infer from `$ARGUMENTS`) how the output will be used:
- **Call in under 1 hour: FAST MODE.** Skip screenshots, cap research at about 15 minutes, and deliver the brief with whatever is verified by then. A brief that arrives after the call is worth nothing.
- **Proposal prep or no deadline: FULL MODE.** Everything below, including review screenshots.

## Phase 1: Ground truth (run in parallel)

Run these at the same time, not one after another:

1. **Their website:** fetch home, /about, /services and /contact. Note what they sell, branches and locations, team size signals, and every gap you can see (no online ordering, no chat or WhatsApp, contact form only, no booking, a stale blog). Gaps are problems you may fix.
2. **Maps and reviews:** pull Google Maps data with the Apify actor `compass~crawler-google-places` (`APIFY_API_TOKEN` from the workspace `.env`; never commit it). Keep spend under about $1.50 and report it:
   ```bash
   curl -sS -X POST "https://api.apify.com/v2/acts/compass~crawler-google-places/run-sync-get-dataset-items?timeout=300" \
     -H "Authorization: Bearer $APIFY_API_TOKEN" -H "Content-Type: application/json" \
     -d '{"searchStringsArray":["<business name>"],"locationQuery":"<city, country>","maxCrawledPlacesPerSearch":5,"maxReviews":40,"reviewsSort":"lowestRanking","language":"en"}'
   ```
   The caps (5 places, 40 reviews each) hold the cost. Raise them only when the user agrees to the extra spend. Get branches, ratings, review counts, popular times and the **text of negative reviews**, which is the most useful input. FAST MODE: if Apify has not returned in about 5 minutes, continue without it and use web search for review text.
3. **Company research agent** (a cheaper model, free tools only): company profile, leadership names and roles, online presence (shop, chat, WhatsApp), socials and how often they post, open roles (hiring shows problems and growth), revenue signals, recent news and awards. Cite each fact and tag it HARD (sourced) or EST (estimate).
4. **Benchmark agent** (a cheaper model, free tools only): sector order value, margins, enquiry volume, response-time norms, staffing costs and channel stats (for example, the share of sector revenue that comes through WhatsApp or online). Give low, base and high, each with a source URL and a HARD or EST tag. FULL MODE only; skip it in FAST MODE unless the pitch depends on a number.

FULL MODE extra: open Google reviews for each branch in a browser, sort lowest first and screenshot the 1-star reviews to `review-screenshots/`. Never fake a screenshot; quote the text when the page is blocked.

## Phase 2: Pain analysis (the core)

For each problem found, write a row with four fields:
- **Pain:** in their customers' words or their own where possible (quote the review).
- **Evidence:** the source: review quote and date, website gap, job post or benchmark gap.
- **Cost:** what it plausibly costs them at their scale (branches x benchmark). Mark every inferred figure EST; never present an estimate as fact.
- **Your fix:** the item from your service menu that addresses it. If you sell nothing for it, still list the pain (it builds credibility on the call) and mark it "no offer, goodwill or referral".

Rank rows by evidence strength x cost. A verified pattern of 1-star reviews beats a speculative benchmark gap every time. Keep 3 to 7 rows; drop weak ones rather than pad.

**Service menu:** take it from `$ARGUMENTS`, or ask. Never invent one.

## Phase 3: Call brief (the deliverable)

Write `work/<client>/call_brief.md` in this order. It is read top-down 5 minutes before the call:

1. **30-second read:** 3 bullets: who they are, the number one pain with its evidence, and your one-line position.
2. **Pain table:** the ranked rows from Phase 2.
3. **Positioning:** for the top 2 or 3 pains, one sentence each that links their evidence to your fix and the cost difference. Talk like a colleague, not a salesperson.
4. **Discovery questions:** 5 to 8, each tied to a specific finding ("I saw three reviews this quarter about missed callbacks. Who handles calls when the front desk is busy?"). The best questions make them say the cost number themselves; never state their cost for them on the call.
5. **Landmines:** anything that could embarrass you: recent bad press not to raise, an award to congratulate them on, a leadership change, or a company with the same name you must not confuse them with. Verify identity explicitly; research on the wrong company ruins the call.
6. **Facts file:** everything else verified, with sources, for reference during the call.

The full research dump goes to `work/<client>/intel.md`. Keep the brief under about 2 pages.

## Rules

- Every fact has a source and a HARD or EST tag. Never invent a fact, review or number.
- Wrong-company check: confirm that name, city and domain agree before deep research.
- Client research stays in `work/<client>/`. Never commit it to a public repo.
- Writing: plain and direct, no filler words. The brief should sound like a sharp colleague, not a report.
- Report Apify spend at the end of every run.

---

Made by AIforOperations (https://aiforoperations.io).
