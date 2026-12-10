import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

import requests
from bs4 import BeautifulSoup

TARGET_URLS = [
    "https://www.spacex.com/",
    "https://www.spacex.com/updates",
    "https://www.starlink.com/",
    "https://ir.spacex.com/",
    "https://ir.spacex.com/leadership/",
]

USER_AGENT = "SpaceXIntelligenceBot/1.0 (+https://example.local/bot; public-research)"
DELAY_SECONDS = 1.5
REQUEST_TIMEOUT = 20

SOCIAL_DOMAINS = (
    "x.com",
    "twitter.com",
    "instagram.com",
    "facebook.com",
    "youtube.com",
    "youtu.be",
    "tiktok.com",
    "threads.net",
    "discord.gg",
    "discord.com",
    "reddit.com",
    "github.com",
    "flickr.com",
)


def make_slug(url: str) -> str:
    parsed = urlparse(url)
    host = parsed.netloc.lower()
    if host.startswith("www."):
        host = host[4:]
    domain_part = re.sub(r"[^a-z0-9]+", "-", host).strip("-") or "site"
    path_part = parsed.path.strip("/")
    if not path_part:
        slug_part = "home"
    else:
        slug_part = re.sub(r"[^a-z0-9]+", "-", path_part.lower()).strip("-") or "index"
    return f"{domain_part}_{slug_part}"


def can_fetch_url(url: str, parsers: dict[str, RobotFileParser]) -> tuple[bool, str | None]:
    parsed = urlparse(url)
    base_key = f"{parsed.scheme}://{parsed.netloc}"
    if base_key not in parsers:
        rp = RobotFileParser()
        robots_url = f"{base_key}/robots.txt"
        try:
            resp = requests.get(
                robots_url,
                headers={"User-Agent": USER_AGENT},
                timeout=REQUEST_TIMEOUT,
            )
            if resp.status_code == 200 and resp.text:
                rp.parse(resp.text.splitlines())
            elif resp.status_code in (401, 403, 404, 410):
                # Treat missing or restricted robots.txt as no disallow rules parsed
                rp.allow_all = True
            else:
                rp.allow_all = False
        except Exception as exc:
            parsers[base_key] = rp
            return False, f"robots.txt fetch error: {exc}"
        parsers[base_key] = rp

    rp = parsers[base_key]
    try:
        allowed = rp.can_fetch(USER_AGENT, url)
        if not allowed:
            return False, "Disallowed by robots.txt"
        return True, None
    except Exception as exc:
        return False, f"robots.txt evaluation error: {exc}"


def extract_page_data(html: str, url: str, retrieved_at: str) -> dict:
    soup = BeautifulSoup(html, "html.parser")

    title_tag = soup.find("title")
    title = title_tag.get_text(" ", strip=True) if title_tag and title_tag.get_text(strip=True) else None

    meta_desc = None
    for meta in soup.find_all("meta"):
        name_attr = (meta.get("name") or "").strip().lower()
        prop_attr = (meta.get("property") or "").strip().lower()
        if name_attr == "description" or prop_attr == "og:description":
            content = (meta.get("content") or "").strip()
            if content:
                meta_desc = content
                break

    h1_headings = [
        h.get_text(" ", strip=True)
        for h in soup.find_all("h1")
        if h.get_text(" ", strip=True)
    ]
    h2_headings = [
        h.get_text(" ", strip=True)
        for h in soup.find_all("h2")
        if h.get_text(" ", strip=True)
    ]

    social_links = []
    seen_links = set()
    for anchor in soup.find_all("a", href=True):
        href = anchor["href"].strip()
        if not href or href.startswith("#") or href.lower().startswith(("mailto:", "tel:", "javascript:")):
            continue
        parsed_href = urlparse(href)
        link_host = parsed_href.netloc.lower()
        if link_host.startswith("www."):
            link_host = link_host[4:]
        # Never scrape or include LinkedIn profile scraping; skip linkedin.com links as well
        if "linkedin.com" in link_host:
            continue
        if any(link_host == dom or link_host.endswith("." + dom) for dom in SOCIAL_DOMAINS):
            if href not in seen_links:
                seen_links.add(href)
                social_links.append(href)

    has_core = bool(title or meta_desc or h1_headings or h2_headings)
    confidence = "high" if (title and (meta_desc or h1_headings or h2_headings)) else ("medium" if has_core else "low")

    return {
        "source_url": url,
        "source_type": "official",
        "retrieved_at": retrieved_at,
        "confidence": confidence,
        "title": title,
        "meta_description": meta_desc,
        "headings": {
            "h1": h1_headings,
            "h2": h2_headings,
        },
        "social_links": social_links,
    }


def main() -> None:
    project_root = Path.cwd()
    raw_dir = project_root / "raw" / "web"
    data_dir = project_root / "data"
    raw_dir.mkdir(parents=True, exist_ok=True)
    data_dir.mkdir(parents=True, exist_ok=True)

    fetch_log = []
    scraped_records = []
    robots_parsers: dict[str, RobotFileParser] = {}

    session = requests.Session()
    session.headers.update(
        {
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9",
        }
    )

    fetched_count = 0
    failed_count = 0

    for idx, url in enumerate(TARGET_URLS):
        if idx > 0:
            time.sleep(DELAY_SECONDS)

        timestamp = datetime.now(timezone.utc).isoformat()
        iso_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        slug = make_slug(url)
        raw_path = raw_dir / f"{slug}.html"

        allowed, robots_reason = can_fetch_url(url, robots_parsers)
        if not allowed:
            failed_count += 1
            fetch_log.append(
                {
                    "url": url,
                    "status_code": None,
                    "bytes": 0,
                    "timestamp": timestamp,
                    "error": robots_reason or "Blocked by robots.txt",
                }
            )
            continue

        try:
            resp = session.get(url, timeout=REQUEST_TIMEOUT, allow_redirects=True)
            content_bytes = resp.content or b""
            byte_count = len(content_bytes)
            status_code = resp.status_code

            if status_code == 200:
                raw_path.write_bytes(content_bytes)
                encoding = resp.encoding or resp.apparent_encoding or "utf-8"
                html_text = content_bytes.decode(encoding, errors="replace")
                record = extract_page_data(html_text, url, iso_date)
                scraped_records.append(record)
                fetched_count += 1
                fetch_log.append(
                    {
                        "url": url,
                        "status_code": status_code,
                        "bytes": byte_count,
                        "timestamp": timestamp,
                        "error": None,
                    }
                )
            else:
                failed_count += 1
                fetch_log.append(
                    {
                        "url": url,
                        "status_code": status_code,
                        "bytes": byte_count,
                        "timestamp": timestamp,
                        "error": f"HTTP {status_code} {resp.reason}".strip(),
                    }
                )
        except Exception as exc:
            failed_count += 1
            fetch_log.append(
                {
                    "url": url,
                    "status_code": None,
                    "bytes": 0,
                    "timestamp": timestamp,
                    "error": str(exc),
                }
            )

    log_file = data_dir / "fetch_log.json"
    scrape_file = data_dir / "web_scrape.json"

    log_file.write_text(json.dumps(fetch_log, indent=2, ensure_ascii=False), encoding="utf-8")
    scrape_file.write_text(json.dumps(scraped_records, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"Summary: {fetched_count} fetched (HTTP 200), {failed_count} failed out of {len(TARGET_URLS)} total.")
    for entry in fetch_log:
        status_display = entry["status_code"] if entry["status_code"] is not None else "N/A"
        err_display = f" | error: {entry['error']}" if entry["error"] else ""
        print(f" - {entry['url']} -> status={status_display}, bytes={entry['bytes']}{err_display}")


if __name__ == "__main__":
    main()