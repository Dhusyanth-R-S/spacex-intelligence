# SpaceX: Company Intelligence Dashboard

An interactive company intelligence website for **SpaceX (NASDAQ: SPCX)**. Every fact on the site was collected from public sources by scripts and AI agents, checked against those sources, and presented in a dashboard.

**Built by [Dhusyanth R S](https://www.linkedin.com/in/dhusyanth-r-s-)**

| # | Submission item | Where to find it |
|---|---|---|
| 1 | Live website | https://dhusyanth-r-s.github.io/spacex-intelligence/site/ |
| 2 | GitHub repository | https://github.com/Dhusyanth-R-S/spacex-intelligence |
| 3 | Structured dataset | [`data/`](data) (JSON) |
| 4 | Scraping and automation | [How the data was collected](#how-the-data-was-collected) |
| 5 | AI tools used | [AI tools and how I used them](#ai-tools-and-how-i-used-them) |
| 6 | Dashboard screenshots | [Screenshots](#screenshots) |
| 7 | Challenges and solutions | [Challenges and how I solved them](#challenges-and-how-i-solved-them) |

## What the website shows

| Section | Content |
|---|---|
| Overview | Company profile, key facts, IPO status, subsidiaries |
| Leadership | 9 leaders (executives and board) with profile pop-ups |
| Careers | Education and career timelines |
| Analytics | Insights generated from the collected data |
| Charts | Charts built from the dataset |
| Network | Relationship map: subsidiaries, investors and people-to-company links |
| Locations | Interactive map of company locations |

A command-palette search jumps to any section or item. Dark (platinum black) and light (pearl) themes switch from the sidebar, with frosted glass tiles throughout.

## Screenshots

| | |
|---|---|
| ![Overview](screenshots/01-overview.png) **Overview** | ![Leadership](screenshots/02-leadership.png) **Leadership** |
| ![Analytics](screenshots/03-analytics.png) **Analytics** | ![Charts and insights](screenshots/04-analytics-insights.png) **Charts and AI insights** |
| ![Network](screenshots/05-network.png) **Network** | ![Locations](screenshots/06-locations.png) **Locations map** |

## How the data was collected

1. **`scripts/fetch_sec.py`**: Python script that calls the public SEC EDGAR system for SpaceX (CIK 0001181412). It downloaded **94 filings with 0 failures** (S-1, S-1/A, 424B4, 8-K, 10-Q) into `raw/sec/` and found 4 subsidiaries. Log: `raw/sec_run_log.txt`.
2. **`scripts/scraper.py`**: fetches 5 official pages (spacex.com, spacex.com/updates, starlink.com, ir.spacex.com, ir.spacex.com/leadership), all HTTP 200. Outputs: `raw/web/`, `data/fetch_log.json`, `data/web_scrape.json`.
3. **AI-assisted research**: leadership, career histories, locations, network links, entity descriptions and coordinates, each with a source URL.
4. **Data processing**: records were cleaned and merged in Python into `data/` and then into `site/data.js`, which the site reads.
5. **AI insights**: the Analytics section's insights were drafted by AI from the collected data.

## Dataset

Stored in `data/` as JSON, including `sec_filings.json` (94 filings), `subsidiaries.json` (4), `ipo_status.json`, `leaders_clean.json` (9 people), `locations.json`, `network.json` (10 relationships), `company.json`, `insights.json` and `analytics.json`. Raw SEC filings and scraped pages are in `raw/`.

## Accuracy and verification

- Every record carries `source_url`, `source_type`, `retrieved_at` and `confidence`. Unknown values are `null`; nothing is invented.
- **Checked against the SEC filings (424B4 and 8-K):**
  - Ticker **SPCX** on Nasdaq; the IPO closed on **June 15, 2026** (8-K 0001628280-26-043288).
  - FY2025 revenue of **$18,674 million** and net loss of **$(4,937) million**, found in the statement of operations in the final prospectus (424B4 0001628280-26-042639).
  - More than **22,000 full-time employees** as of March 31, 2026.
  - Principal office: 1 Rocket Road, Starbase, TX 78521.
- **Shown honestly instead of filled in:**
  - Q3 2026 figures from the 10-Q are not shown, because they were not verified.
  - Cursor and Gigafund years are blank because they could not be verified.
  - Photos exist for 4 of 9 leaders; the others show initials.
  - The network data (10 relationships) relies partly on weaker secondary sources.
  - LinkedIn was deliberately not scraped.

## AI tools and how I used them

| Tool | Used for |
|---|---|
| **ChatGPT** | Building the site, drafting the SEC fetcher, leadership and career research |
| **Gemini** | Scraper, insights, code fixes, map and network research |
| **Claude** | Coordination, task briefs, review and verification of facts against the SEC filings |

I ran this as a multi-agent workflow with 7 agents (3 ChatGPT, 3 Gemini, 1 Claude coordinator). I split the project into separate jobs (SEC automation, scraping, research, site build, charts and map, insights), gave each agent one bounded job, and fixed one rule up front: no row without a source URL. I merged the outputs myself and checked the key figures against the SEC filings. Several agents ran out of usage limits mid-project, so work was reassigned to the agents with capacity left.

## Challenges and how I solved them

| Challenge | Solution |
|---|---|
| The first SEC request failed | Found a bad Host header and a wrong index URL in the script, fixed both, and re-ran it: 94 filings, 0 failures |
| One AI agent could not browse, so it could not read sec.gov | Gave it small processing jobs on files I had already downloaded and sent research to the other agents |
| Chart.js did not load (404 on the cdnjs `.min.js` link) | Switched to the jsDelivr link and confirmed it returned HTTP 200 |
| Map tiles failed in turn: CARTO needed an API key, OpenStreetMap returned 403 | Switched to Esri World Dark Gray tiles and confirmed the map works on the live site |
| spacex.com, /updates and starlink.com are JavaScript pages and returned no headings | Kept the page title and meta description, took real content from ir.spacex.com, and documented the limit |
| GitHub push protection blocked the push because the saved Starlink HTML contained a Mapbox secret token | Did not bypass the block. Reset the commit, removed the file from version control, added it to `.gitignore`, and pushed cleanly |
| The IPO status file had no closing date or ticker | Read the 8-K, confirmed June 15, 2026, SPCX and Nasdaq, and updated the data files |
| Some revenue and net-loss figures on the site were unverified | Searched the 424B4 and confirmed both figures in the statement of operations |
| Re-running the analytics script would wipe the merged data | Marked it as run-once and made all later merges small inline edits to `data.js` |
| Agents ran out of usage limits mid-project | Kept a full handover document and reassigned the work |

## Project structure

```
spacex-intelligence/
  data/         JSON dataset
  raw/          downloaded SEC filings and scraped pages
  scripts/      fetch_sec.py, scraper.py, build_analytics.py (run once; do not re-run)
  site/         index.html, style.css, app.js, data.js
  screenshots/  dashboard screenshots
```

Open `site/index.html` to view the dashboard locally. No server or database is needed.

Note: the raw Starlink HTML is not published in this repo, because it contained a Mapbox secret token. It is listed in `.gitignore`.