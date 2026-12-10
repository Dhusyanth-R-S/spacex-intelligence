# \# SpaceX Intelligence Dashboard

# 

# A company intelligence dashboard and website for SpaceX, built from public data collected by AI agents and automated scripts.

# 

# \*\*Live site:\*\* https://dhusyanth-r-s.github.io/spacex-intelligence/site/

# \*\*Repo:\*\* https://github.com/Dhusyanth-R-S/spacex-intelligence

# 

# \## What it is

# 

# A "Mission Glass" themed site (platinum black and silver, frosted glass tiles, dark / light-pearl toggle) with these sections: Overview, Leadership, Careers, Analytics, Charts, Network, Locations, plus a command-palette search.

# 

# \## How the data was collected

# 

# \- \*\*SEC EDGAR automation (`scripts/fetch\_sec.py`):\*\* downloads SpaceX filings by CIK 0001181412. It retrieved 94 filings with 0 failures (S-1, S-1/A, 424B4, 8-K, 10-Q) into `raw/sec/` and found 4 subsidiaries. Log: `raw/sec\_run\_log.txt`.

# \- \*\*Official-site scraper (`scripts/scraper.py`):\*\* fetched 5 pages (spacex.com, spacex.com/updates, starlink.com, ir.spacex.com, ir.spacex.com/leadership), all HTTP 200. Outputs: `data/web\_scrape.json`, `data/fetch\_log.json`, `raw/scraper\_run\_log.txt`.

# \- \*\*AI research agents:\*\* gathered leadership, locations, network links, career histories, entity descriptions and coordinates. AI was also used to draft the insights.

# \- \*\*Data processing:\*\* merging, cleaning and analytics were done in Python and written into `data.js`, which the site reads.

# 

# \## Data quality policy

# 

# \- Nothing is invented. Unknown values are `null`.

# \- Every record carries `source\_url`, `source\_type`, `retrieved\_at` and `confidence`.

# \- LinkedIn was deliberately not scraped.

# 

# \## Verified against SEC filings

# 

# \- Ticker SPCX on Nasdaq; the IPO closed on June 15, 2026 (8-K 0001628280-26-043288).

# \- FY2025 revenue of $18,674 million and net loss of $(4,937) million (424B4 0001628280-26-042639).

# \- More than 22,000 full-time employees as of March 31, 2026 (424B4).

# \- Principal office: 1 Rocket Road, Starbase, TX 78521.

# 

# \## Known limitations

# 

# \- spacex.com, spacex.com/updates and starlink.com are JavaScript-rendered, so the scraper only captured the page title and meta description there. ir.spacex.com returned real headings and links.

# \- The raw Starlink HTML is not published in this repo. It contained a Mapbox secret token, which GitHub push protection blocked. The file was removed from version control and added to `.gitignore`.

# \- Network relationships (`data/network.json`, 10 edges) rely partly on weaker secondary sources.

# \- Photos are available for 4 of 9 leaders (Musk, Shotwell, Jurvetson, Botha); the others show initials.

# \- Cursor and Gigafund years are blank because they could not be verified.

# \- Q3 2026 results from the 10-Q are not shown on the site because they were not verified.

# \- Financial data coverage beyond the verified figures above is limited.

# 

# \## Project structure

# 

# \- `data/`: JSON datasets (filings, subsidiaries, IPO status, leaders, locations, network, insights, analytics)

# \- `raw/`: downloaded SEC filings and scraped pages

# \- `scripts/`: the SEC fetcher, the web scraper and the analytics builder

# \- `site/`: `index.html`, `style.css`, `app.js` and the generated `data.js`

# 

# \## Tools

# 

# Python 3.13, Chart.js, Leaflet (Esri dark gray tiles), GitHub Pages, Git Bash.

# 

# \## Note on `scripts/build\_analytics.py`

# 

# This script was run once to generate the first `data.js`. Later merges (careers, coordinates, entity info, IPO status) were applied by inline Python edits to `data.js`, so re-running the script would overwrite them.

