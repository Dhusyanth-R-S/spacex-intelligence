#!/usr/bin/env python3
"""
Fetch SpaceX SEC filings and extract IPO, subsidiary, financial and people data.

Dependencies:
    pip install requests beautifulsoup4 lxml

Run from the project root:
    python scripts/fetch_sec.py

The script only uses SEC-hosted data. It does not invent missing values.
"""

from __future__ import annotations

import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

import requests
from bs4 import BeautifulSoup


# EDIT THIS BEFORE RUNNING. SEC requires an identifiable User-Agent.
USER_AGENT = "dhusyanth3@gmail.com"

CIK = "0001181412"
BASE_DIR = Path.cwd()

RAW_DIR = BASE_DIR / "raw" / "sec"
DATA_DIR = BASE_DIR / "data"

SUBMISSIONS_URL = (
    f"https://data.sec.gov/submissions/CIK{CIK}.json"
)
COMPANYFACTS_URL = (
    f"https://data.sec.gov/api/xbrl/companyfacts/CIK{CIK}.json"
)
SEC_ARCHIVES = "https://www.sec.gov/Archives/edgar/data/"

REQUEST_DELAY_SECONDS = 0.2
TIMEOUT_SECONDS = 40

SESSION = requests.Session()
SESSION.headers.update({
    "User-Agent": USER_AGENT,
    "Accept-Encoding": "gzip, deflate",
})

RETRIEVED_AT = datetime.now(timezone.utc).date().isoformat()

FILES_WRITTEN: list[str] = []
FAILURES: list[str] = []
NULL_REPORT: list[str] = []
REQUEST_COUNT = 0


# ---------------------------------------------------------------------------
# General utilities
# ---------------------------------------------------------------------------

def log(message: str) -> None:
    print(message, flush=True)


def record_failure(step: str, detail: str) -> None:
    message = f"{step}: {detail}"
    FAILURES.append(message)
    log(f"[FAILED] {message}")


def record_null(detail: str) -> None:
    NULL_REPORT.append(detail)
    log(f"[NULL] {detail}")


def metadata(
    source_url: str | None,
    confidence: str = "high",
) -> dict[str, Any]:
    return {
        "source_url": source_url,
        "source_type": "sec",
        "retrieved_at": RETRIEVED_AT,
        "confidence": confidence,
    }


def write_json(path: Path, value: Any) -> bool:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(
            json.dumps(value, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        FILES_WRITTEN.append(str(path.relative_to(BASE_DIR)))
        log(f"[WROTE] {path.relative_to(BASE_DIR)}")
        return True
    except Exception as exc:
        record_failure(f"Write {path}", str(exc))
        return False


def sec_get(
    url: str,
    *,
    accept: str | None = None,
) -> requests.Response | None:
    """
    Make one SEC request.

    All requests pass through this function, which enforces a minimum
    0.2-second delay between request starts and catches request exceptions.
    """
    global REQUEST_COUNT

    try:
        if REQUEST_COUNT:
            time.sleep(REQUEST_DELAY_SECONDS)

        REQUEST_COUNT += 1

        headers = {}
        if accept:
            headers["Accept"] = accept

        response = SESSION.get(
            url,
            headers=headers,
            timeout=TIMEOUT_SECONDS,
        )

        if response.status_code >= 400:
            record_failure(
                f"HTTP {response.status_code}",
                url,
            )
            return None

        return response

    except requests.RequestException as exc:
        record_failure(f"Request {url}", str(exc))
        return None
    except Exception as exc:
        record_failure(f"Unexpected request error {url}", str(exc))
        return None


def fetch_json(url: str) -> dict[str, Any] | None:
    response = sec_get(
        url,
        accept="application/json",
    )
    if response is None:
        return None

    try:
        return response.json()
    except Exception as exc:
        record_failure(f"Parse JSON {url}", str(exc))
        return None


def fetch_text(url: str) -> str | None:
    response = sec_get(
        url,
        accept="text/html,application/xhtml+xml,*/*",
    )
    if response is None:
        return None

    try:
        return response.text
    except Exception as exc:
        record_failure(f"Read response text {url}", str(exc))
        return None


def save_raw(path: Path, content: bytes) -> bool:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        FILES_WRITTEN.append(str(path.relative_to(BASE_DIR)))
        log(f"[WROTE] {path.relative_to(BASE_DIR)}")
        return True
    except Exception as exc:
        record_failure(f"Save raw file {path}", str(exc))
        return False


def clean_text(value: str | None) -> str | None:
    if value is None:
        return None
    value = re.sub(r"\s+", " ", value).strip()
    return value or None


def accession_without_dashes(accession: str) -> str:
    return accession.replace("-", "")


def filing_urls(
    accession: str,
    primary_document: str,
) -> tuple[str, str]:
    accession_clean = accession_without_dashes(accession)
    directory = (
        f"{SEC_ARCHIVES}{int(CIK)}/{accession_clean}/"
    )
    index_url = directory + f"{accession}-index.htm"
    document_url = urljoin(directory, primary_document)
    return index_url, document_url


def soup_from_html(html: str) -> BeautifulSoup:
    return BeautifulSoup(html, "lxml")


def html_to_text(html: str) -> str:
    soup = soup_from_html(html)
    for element in soup(["script", "style", "noscript"]):
        element.decompose()
    return clean_text(soup.get_text(" ", strip=True)) or ""


def safe_filename(value: str) -> str:
    value = re.sub(r"[^A-Za-z0-9._-]+", "_", value)
    return value[:180]


# ---------------------------------------------------------------------------
# SEC submissions and filing history
# ---------------------------------------------------------------------------

def get_submissions() -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    """
    Fetch the main submissions JSON and all historical submission files
    referenced by its 'files' array.
    """
    main = fetch_json(SUBMISSIONS_URL)
    if main is None:
        record_failure("Submissions", "Could not retrieve main submissions JSON")
        return None, []

    raw_response = sec_get(SUBMISSIONS_URL)
    if raw_response is not None:
        save_raw(RAW_DIR / "submissions.json", raw_response.content)
    else:
        record_failure(
            "Save submissions response",
            "Could not retrieve raw submissions response",
        )

    all_payloads = [main]

    historical_files = main.get("files") or []
    if not isinstance(historical_files, list):
        record_failure(
            "Historical submissions",
            "The submissions 'files' property was not a list",
        )
        historical_files = []

    for item in historical_files:
        try:
            filename = item.get("name")
            if not filename:
                continue

            historical_url = (
                f"https://data.sec.gov/submissions/{filename}"
            )
            payload = fetch_json(historical_url)

            if payload is None:
                record_failure(
                    "Historical submissions file",
                    f"Could not retrieve {filename}",
                )
                continue

            all_payloads.append(payload)

            # Preserve the historical SEC JSON response.
            response = sec_get(
                historical_url,
                accept="application/json",
            )
            if response is not None:
                save_raw(
                    RAW_DIR / "history" / safe_filename(filename),
                    response.content,
                )

        except Exception as exc:
            record_failure("Historical submissions processing", str(exc))

    return main, all_payloads


def get_company_metadata(
    submissions: dict[str, Any],
) -> dict[str, Any]:
    addresses = submissions.get("addresses") or {}
    business = addresses.get("business") or {}
    mailing = addresses.get("mailing") or {}

    return {
        "entity_name": submissions.get("name"),
        "cik": submissions.get("cik"),
        "tickers": submissions.get("tickers") or [],
        "exchanges": submissions.get("exchanges") or [],
        "sic": submissions.get("sic"),
        "sic_description": submissions.get("sicDescription"),
        "state_of_incorporation": submissions.get("stateOfIncorporation"),
        "fiscal_year_end": submissions.get("fiscalYearEnd"),
        "business_address": business or None,
        "mailing_address": mailing or None,
        **metadata(SUBMISSIONS_URL),
    }


def collect_filing_rows(
    payloads: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """
    Combine recent and historical filing arrays.

    Accession number is used as the unique key to avoid duplicates.
    """
    unique: dict[str, dict[str, Any]] = {}

    for payload in payloads:
        try:
            recent = (payload.get("filings") or {}).get("recent") or {}
            accessions = recent.get("accessionNumber") or []
            forms = recent.get("form") or []
            filing_dates = recent.get("filingDate") or []
            primary_docs = recent.get("primaryDocument") or []
            items_values = recent.get("items") or []

            count = min(
                len(accessions),
                len(forms),
                len(filing_dates),
                len(primary_docs),
            )

            for i in range(count):
                accession = accessions[i]
                form = forms[i]
                filing_date = filing_dates[i]
                primary_document = primary_docs[i]

                if not accession or not primary_document:
                    continue

                index_url, document_url = filing_urls(
                    accession,
                    primary_document,
                )

                items = None
                if form == "8-K":
                    items = (
                        items_values[i]
                        if i < len(items_values)
                        else None
                    )

                unique[accession] = {
                    "form": form,
                    "filing_date": filing_date,
                    "accession_number": accession,
                    "primary_document": primary_document,
                    "filing_index_url": index_url,
                    "document_url": document_url,
                    "items": items,
                    **metadata(index_url),
                }

        except Exception as exc:
            record_failure("Read filing arrays", str(exc))

    filings = list(unique.values())
    filings.sort(
        key=lambda row: row.get("filing_date") or "",
        reverse=True,
    )
    return filings


# ---------------------------------------------------------------------------
# Download selected filing documents and parse filing indexes
# ---------------------------------------------------------------------------

def download_primary_document(
    filing: dict[str, Any],
    label: str | None = None,
) -> tuple[str | None, Path | None]:
    url = filing.get("document_url")
    accession = filing.get("accession_number", "unknown")
    document = filing.get("primary_document", "document.html")

    if not url:
        record_failure("Download primary document", "Missing document URL")
        return None, None

    try:
        response = sec_get(url)
        if response is None:
            return None, None

        filename = safe_filename(
            label or f"{accession}_{document}"
        )
        if not filename.lower().endswith((".htm", ".html", ".txt", ".xml")):
            filename += ".html"

        path = RAW_DIR / filename
        save_raw(path, response.content)

        try:
            return response.content.decode(
                response.encoding or "utf-8",
                errors="replace",
            ), path
        except Exception as exc:
            record_failure(f"Decode {url}", str(exc))
            return None, path

    except Exception as exc:
        record_failure(f"Download {url}", str(exc))
        return None, None


def parse_filing_index(
    filing: dict[str, Any],
) -> list[dict[str, str]]:
    """
    Return filing-index document rows with sequence, description and URL.
    """
    index_url = filing.get("filing_index_url")
    if not index_url:
        return []

    html = fetch_text(index_url)
    if html is None:
        return []

    try:
        soup = soup_from_html(html)
        documents: list[dict[str, str]] = []

        for row in soup.select("table tr"):
            cells = row.find_all(["td", "th"])
            if len(cells) < 4:
                continue

            values = [
                clean_text(cell.get_text(" ", strip=True)) or ""
                for cell in cells
            ]

            link = row.find("a", href=True)
            href = link.get("href") if link else None
            if not href:
                continue

            documents.append({
                "sequence": values[0],
                "description": values[1],
                "document": values[2],
                "type": values[3],
                "url": urljoin(index_url, href),
            })

        return documents

    except Exception as exc:
        record_failure(f"Parse filing index {index_url}", str(exc))
        return []


def select_relevant_filings(
    filings: list[dict[str, Any]],
) -> dict[str, list[dict[str, Any]]]:
    return {
        "s1": [f for f in filings if f.get("form") == "S-1"],
        "s1_amendments": [
            f for f in filings if f.get("form") == "S-1/A"
        ],
        "prospectus_424b4": [
            f for f in filings if f.get("form") == "424B4"
        ],
        "eight_k": [f for f in filings if f.get("form") == "8-K"],
    }


# ---------------------------------------------------------------------------
# 8-K items and IPO closing evidence
# ---------------------------------------------------------------------------

def extract_8k_items(html: str) -> str | None:
    text = html_to_text(html)
    matches = re.findall(
        r"\bItem\s+\d{1,2}\.\d{2}\b",
        text,
        flags=re.IGNORECASE,
    )
    if not matches:
        return None

    # Keep first occurrence of each item, preserving filing order.
    result = []
    seen = set()
    for item in matches:
        normalized = item.upper()
        if normalized not in seen:
            seen.add(normalized)
            result.append(normalized)

    return "; ".join(result) or None


def parse_ipo_closing(
    eight_ks: list[dict[str, Any]],
) -> dict[str, Any]:
    """
    Look for an 8-K whose own text explicitly reports completion/closing
    of the IPO. Do not infer a close from an S-1, pricing announcement,
    ticker listing or third-party source.
    """
    result = {
        "ipo_closed": None,
        "closing_date": None,
        "ticker": None,
        "exchange": None,
        "evidence_url": None,
        "accession_number": None,
        **metadata(None, confidence="low"),
    }

    # Older filings first is unnecessary; the most recent relevant
    # filing is examined first.
    for filing in eight_ks:
        try:
            html, _ = download_primary_document(
                filing,
                label=f"8K_{filing['accession_number']}_{filing['primary_document']}",
            )
            if html is None:
                continue

            text = html_to_text(html)
            if not text:
                continue

            closing_patterns = [
                r"(?:completed|closed|consummated)\s+(?:the\s+)?"
                r"(?:company'?s\s+)?initial public offering",
                r"initial public offering.{0,160}"
                r"(?:was\s+)?(?:completed|closed|consummated)",
                r"(?:IPO|initial public offering).{0,160}"
                r"closing",
            ]

            match = None
            for pattern in closing_patterns:
                match = re.search(
                    pattern,
                    text,
                    flags=re.IGNORECASE,
                )
                if match:
                    break

            if not match:
                continue

            # Capture a date only when the filing text explicitly ties
            # the date to the completion/closing statement.
            context = text[
                max(0, match.start() - 250):
                min(len(text), match.end() + 350)
            ]

            date_match = re.search(
                r"(?:on\s+)?"
                r"(January|February|March|April|May|June|July|August|"
                r"September|October|November|December)\s+"
                r"(\d{1,2}),\s*(20\d{2})",
                context,
                flags=re.IGNORECASE,
            )

            closing_date = None
            if date_match:
                try:
                    parsed = datetime.strptime(
                        date_match.group(0).replace("on ", ""),
                        "%B %d, %Y",
                    )
                    closing_date = parsed.date().isoformat()
                except ValueError:
                    closing_date = None

            ticker = None
            exchange = None

            # Use the filing text only. Search a limited nearby context
            # for explicit listing/ticker statements.
            ticker_match = re.search(
                r"(?:ticker symbol|trading symbol|symbol)\s+"
                r"(?:of\s+)?([A-Z]{1,6})\b",
                text,
                flags=re.IGNORECASE,
            )
            if ticker_match:
                ticker = ticker_match.group(1).upper()

            exchange_match = re.search(
                r"\b(Nasdaq|New York Stock Exchange|NYSE)\b",
                text,
                flags=re.IGNORECASE,
            )
            if exchange_match:
                exchange = exchange_match.group(1)
                if exchange.lower() == "nyse":
                    exchange = "New York Stock Exchange"

            evidence_url = filing["document_url"]

            result = {
                "ipo_closed": True,
                "closing_date": closing_date,
                "ticker": ticker,
                "exchange": exchange,
                "evidence_url": evidence_url,
                "accession_number": filing["accession_number"],
                **metadata(
                    evidence_url,
                    confidence="high" if closing_date else "medium",
                ),
            }

            if closing_date is None:
                record_null(
                    "IPO closing statement found, but no explicit closing date parsed"
                )
            if ticker is None:
                record_null(
                    "IPO closing filing did not yield an explicit ticker symbol"
                )
            if exchange is None:
                record_null(
                    "IPO closing filing did not yield an explicit exchange"
                )

            return result

        except Exception as exc:
            record_failure(
                f"IPO closing parse {filing.get('accession_number')}",
                str(exc),
            )

    record_null("No 8-K primary document explicitly confirmed IPO completion")
    return result


# ---------------------------------------------------------------------------
# Exhibit 21 subsidiaries
# ---------------------------------------------------------------------------

def parse_exhibit21_html(
    html: str,
    source_url: str,
) -> list[dict[str, Any]]:
    soup = soup_from_html(html)
    subsidiaries: list[dict[str, Any]] = []

    # Exhibit 21 tables commonly contain entity name and jurisdiction
    # in adjacent cells. Preserve the text as presented in the filing.
    for row in soup.select("tr"):
        cells = row.find_all(["td", "th"])
        if len(cells) < 2:
            continue

        values = [
            clean_text(cell.get_text(" ", strip=True))
            for cell in cells
        ]
        values = [value for value in values if value]

        if len(values) < 2:
            continue

        name = values[0]
        jurisdiction = values[1]

        if not name or not jurisdiction:
            continue

        lowered = f"{name} {jurisdiction}".lower()
        if (
            "subsidiar" in lowered
            or "jurisdiction" in lowered
            or name.lower() in {"name", "entity"}
        ):
            continue

        subsidiaries.append({
            "name": name,
            "jurisdiction": jurisdiction,
            "source_url": source_url,
            **metadata(source_url, confidence="medium"),
        })

    # Some exhibits are plain text rather than tables.
    if not subsidiaries:
        text = html_to_text(html)
        for line in re.split(r"[;\n]", text):
            line = clean_text(line)
            if not line:
                continue

            # Only accept a clearly separated two-column-like line.
            parts = re.split(r"\s{2,}|\t|\|", line)
            if len(parts) >= 2:
                subsidiaries.append({
                    "name": parts[0].strip(),
                    "jurisdiction": parts[1].strip(),
                    "source_url": source_url,
                    **metadata(source_url, confidence="low"),
                })

    return subsidiaries


def find_subsidiaries(
    relevant: dict[str, list[dict[str, Any]]],
) -> list[dict[str, Any]]:
    candidates = (
        relevant["prospectus_424b4"]
        + relevant["s1_amendments"]
        + relevant["s1"]
    )

    seen_filings = set()

    for filing in candidates:
        accession = filing.get("accession_number")
        if accession in seen_filings:
            continue
        seen_filings.add(accession)

        documents = parse_filing_index(filing)

        for document in documents:
            description = (
                document.get("description", "")
                + " "
                + document.get("document", "")
            ).lower()

            is_exhibit21 = (
                "ex-21" in description
                or "exhibit 21" in description
                or re.search(r"\b21\b", document.get("type", "")) is not None
            )

            if not is_exhibit21:
                continue

            exhibit_url = document["url"]
            html = fetch_text(exhibit_url)
            if html is None:
                continue

            filename = safe_filename(
                f"exhibit21_{accession}_{document.get('document', 'ex21.html')}"
            )
            if not filename.lower().endswith((".htm", ".html", ".txt")):
                filename += ".html"

            save_raw(RAW_DIR / filename, html.encode("utf-8"))

            parsed = parse_exhibit21_html(html, exhibit_url)
            if parsed:
                log(
                    f"[OK] Parsed {len(parsed)} subsidiary rows "
                    f"from {exhibit_url}"
                )
                return parsed

            record_null(
                f"Exhibit 21 found but no subsidiary rows parsed: {exhibit_url}"
            )

    record_null("No parseable Exhibit 21 found in S-1 or 424B4 filing indexes")
    return []


# ---------------------------------------------------------------------------
# XBRL company facts and S-1 financial table fallback
# ---------------------------------------------------------------------------

FINANCIAL_CONCEPTS = {
    "revenue": [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "Revenues",
        "SalesRevenueNet",
    ],
    "net_income": [
        "NetIncomeLoss",
        "ProfitLoss",
    ],
    "total_assets": [
        "Assets",
    ],
    "employee_count": [
        "EntityNumberOfEmployees",
        "NumberOfEmployees",
    ],
}


def extract_companyfacts_value(
    facts: dict[str, Any],
    concept_names: list[str],
) -> list[dict[str, Any]]:
    results = []

    namespaces = facts.get("facts") or {}
    us_gaap = namespaces.get("us-gaap") or {}
    dei = namespaces.get("dei") or {}

    for concept in concept_names:
        concept_data = us_gaap.get(concept) or dei.get(concept)
        if not concept_data:
            continue

        units = concept_data.get("units") or {}
        for unit, observations in units.items():
            for observation in observations:
                value = observation.get("val")
                if value is None:
                    continue

                start = observation.get("start")
                end = observation.get("end")

                period = (
                    f"{start}/{end}"
                    if start and end
                    else end or start
                )

                results.append({
                    "value": value,
                    "period": period,
                    "start_date": start,
                    "end_date": end,
                    "unit": unit,
                    "form": observation.get("form"),
                    "filed": observation.get("filed"),
                    "fy": observation.get("fy"),
                    "fp": observation.get("fp"),
                    "frame": observation.get("frame"),
                    "concept": concept,
                })

    # Keep the newest filed observations first.
    results.sort(
        key=lambda item: (
            item.get("filed") or "",
            item.get("end_date") or "",
        ),
        reverse=True,
    )
    return results


def get_xbrl_financials() -> tuple[dict[str, Any] | None, bool]:
    response = sec_get(
        COMPANYFACTS_URL,
        accept="application/json",
    )

    if response is None:
        return None, False

    try:
        facts = response.json()
        save_raw(
            RAW_DIR / "companyfacts.json",
            response.content,
        )

        extracted = {}
        for metric, concepts in FINANCIAL_CONCEPTS.items():
            extracted[metric] = extract_companyfacts_value(
                facts,
                concepts,
            )

            if not extracted[metric]:
                record_null(
                    f"Companyfacts did not contain a usable {metric} observation"
                )

        return {
            "company": facts.get("entityName"),
            "cik": CIK,
            "metrics": extracted,
            **metadata(COMPANYFACTS_URL),
        }, True

    except Exception as exc:
        record_failure("Parse companyfacts", str(exc))
        return None, False


def parse_financial_tables_from_s1(
    s1_html: str | None,
    s1_url: str | None,
) -> dict[str, list[dict[str, Any]]]:
    """
    Conservative HTML table fallback.

    It extracts only table cells whose row labels clearly match a requested
    metric. Values and period headings are retained as displayed text.
    If a value cannot be reliably associated with a period, it is skipped.
    """
    output = {
        "revenue": [],
        "net_income": [],
        "total_assets": [],
        "employee_count": [],
    }

    if not s1_html or not s1_url:
        return output

    try:
        soup = soup_from_html(s1_html)

        label_patterns = {
            "revenue": re.compile(
                r"\b(total revenue|revenue|revenues)\b",
                re.IGNORECASE,
            ),
            "net_income": re.compile(
                r"\b(net income|net loss|net income \(loss\)|"
                r"net loss attributable)\b",
                re.IGNORECASE,
            ),
            "total_assets": re.compile(
                r"\btotal assets\b",
                re.IGNORECASE,
            ),
            "employee_count": re.compile(
                r"\b(number of employees|employees)\b",
                re.IGNORECASE,
            ),
        }

        for table in soup.find_all("table"):
            rows = table.find_all("tr")
            if not rows:
                continue

            header_cells = rows[0].find_all(["th", "td"])
            headers = [
                clean_text(cell.get_text(" ", strip=True))
                for cell in header_cells
            ]

            for row in rows:
                cells = row.find_all(["th", "td"])
                if len(cells) < 2:
                    continue

                values = [
                    clean_text(cell.get_text(" ", strip=True))
                    for cell in cells
                ]
                label = values[0] or ""

                for metric, pattern in label_patterns.items():
                    if not pattern.search(label):
                        continue

                    for index, value in enumerate(values[1:], start=1):
                        if not value:
                            continue

                        # Avoid carrying footnote markers or empty cells.
                        if not re.search(r"\d", value):
                            continue

                        period = (
                            headers[index]
                            if index < len(headers)
                            else None
                        )

                        output[metric].append({
                            "value": value,
                            "period": period,
                            "unit": None,
                            "label": label,
                            "source_url": s1_url,
                            **metadata(s1_url, confidence="low"),
                        })

    except Exception as exc:
        record_failure("Parse S-1 financial tables", str(exc))

    return output


# ---------------------------------------------------------------------------
# S-1 Management section: executive officers and directors
# ---------------------------------------------------------------------------

def parse_age(text: str) -> int | None:
    patterns = [
        r"\bAge\s*[:\-]?\s*(\d{1,3})\b",
        r"\b(\d{1,3})\s+years?\s+old\b",
    ]
    for pattern in patterns:
        match = re.search(pattern, text, flags=re.IGNORECASE)
        if match:
            age = int(match.group(1))
            if 18 <= age <= 110:
                return age
    return None


def parse_management_section(
    s1_html: str | None,
    s1_url: str | None,
) -> list[dict[str, Any]]:
    if not s1_html or not s1_url:
        log(
            "[INFO] S-1 Management section unavailable; "
            "writing an empty people draft."
        )
        return []

    try:
        soup = soup_from_html(s1_html)

        # Find a heading whose text identifies the Management section.
        heading = None
        for element in soup.find_all(
            ["h1", "h2", "h3", "h4", "b", "strong", "p", "div"]
        ):
            heading_text = clean_text(
                element.get_text(" ", strip=True)
            ) or ""

            if re.fullmatch(
                r"(?:ITEM\s+\d+\.?\s*)?MANAGEMENT",
                heading_text,
                flags=re.IGNORECASE,
            ):
                heading = element
                break

        if heading is None:
            # SEC filing HTML sometimes uses anchor names rather than
            # semantic headings. Search for a matching anchor.
            for anchor in soup.find_all("a"):
                name = (
                    anchor.get("name", "")
                    + " "
                    + anchor.get("id", "")
                )
                if "management" in name.lower():
                    heading = anchor
                    break

        if heading is None:
            log(
                "[INFO] S-1 Management section not found; "
                "writing an empty people draft."
            )
            record_null("S-1 Management section not found")
            return []

        # Collect following content until a likely next major section.
        section_parts = []
        for element in heading.find_all_next(
            ["h1", "h2", "h3", "h4", "p", "div", "table"]
        ):
            text = clean_text(element.get_text(" ", strip=True)) or ""
            if not text:
                continue

            if element.name in {"h1", "h2", "h3", "h4"}:
                if re.search(
                    r"^(Executive Compensation|Principal Stockholders|"
                    r"Certain Relationships|Related Party|"
                    r"Description of Capital Stock|Underwriting)\b",
                    text,
                    flags=re.IGNORECASE,
                ):
                    break

            section_parts.append((element, text))

        if not section_parts:
            record_null("Management heading found but section text was empty")
            return []

        people: list[dict[str, Any]] = []
        seen_names = set()

        # Identify likely officer/director names from table rows and
        # paragraph text. The script does not manufacture titles or bios.
        for element, text in section_parts:
            candidate_rows = []

            if element.name == "table":
                candidate_rows.extend(element.find_all("tr"))
            elif element.name == "tr":
                candidate_rows.append(element)

            for row in candidate_rows:
                cells = [
                    clean_text(cell.get_text(" ", strip=True))
                    for cell in row.find_all(["td", "th"])
                ]
                cells = [cell for cell in cells if cell]

                if not cells:
                    continue

                row_text = " | ".join(cells)
                title_text = " ".join(cells[1:])

                if not re.search(
                    r"director|chief|officer|president|chair|"
                    r"founder|secretary|treasurer",
                    title_text,
                    flags=re.IGNORECASE,
                ):
                    continue

                name = cells[0]
                if len(name.split()) < 2 or len(name) > 100:
                    continue

                if name.lower() in seen_names:
                    continue

                seen_names.add(name.lower())

                is_board = bool(
                    re.search(
                        r"\bdirector\b|\bchair\b",
                        title_text,
                        flags=re.IGNORECASE,
                    )
                )

                people.append({
                    "full_name": name,
                    "title": title_text or None,
                    "age": parse_age(row_text),
                    "is_board": is_board,
                    "bio_text": row_text,
                    **metadata(s1_url, confidence="medium"),
                })

        # Also inspect paragraph-like blocks for names followed by
        # officer/director titles. Keep the source wording as the bio.
        for _, text in section_parts:
            if not re.search(
                r"director|chief|officer|president|chair|founder",
                text,
                flags=re.IGNORECASE,
            ):
                continue

            match = re.match(
                r"^([A-Z][A-Za-z.'’\-]+(?:\s+[A-Z][A-Za-z.'’\-]+){1,5})"
                r"\s*[,—–-]\s*(.+)$",
                text,
            )
            if not match:
                continue

            name = match.group(1).strip()
            title_text = match.group(2).strip()

            if name.lower() in seen_names:
                continue

            seen_names.add(name.lower())

            people.append({
                "full_name": name,
                "title": title_text,
                "age": parse_age(text),
                "is_board": bool(
                    re.search(
                        r"director|chair",
                        title_text,
                        flags=re.IGNORECASE,
                    )
                ),
                "bio_text": text,
                **metadata(s1_url, confidence="low"),
            })

        if not people:
            record_null(
                "Management section was found, but no executive/director "
                "records could be parsed reliably"
            )

        return people

    except Exception as exc:
        record_failure("Parse S-1 Management section", str(exc))
        return []


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    log("=== SpaceX SEC data fetch ===")
    log(f"CIK: {CIK}")
    log(f"Retrieved at: {RETRIEVED_AT}")

    if "your-email@example.com" in USER_AGENT:
        log(
            "[WARNING] Edit USER_AGENT in fetch_sec.py and replace "
            "'your-email@example.com' with your email address."
        )

    # 1. Submissions and filing history.
    main_submissions, payloads = get_submissions()

    if main_submissions is None:
        company = {
            "entity_name": None,
            "cik": CIK,
            "tickers": [],
            "exchanges": [],
            "sic": None,
            "state_of_incorporation": None,
            "fiscal_year_end": None,
            "business_address": None,
            "mailing_address": None,
            **metadata(SUBMISSIONS_URL, confidence="low"),
        }
        filings: list[dict[str, Any]] = []
    else:
        company = get_company_metadata(main_submissions)
        filings = collect_filing_rows(payloads)

    filings_output = {
        "company": company,
        "filing_count": len(filings),
        "filings": filings,
        **metadata(SUBMISSIONS_URL),
    }
    write_json(DATA_DIR / "sec_filings.json", filings_output)

    log(f"[INFO] Filing records collected: {len(filings)}")

    # 2. Find S-1, S-1/A, 424B4 and 8-K records.
    relevant = select_relevant_filings(filings)

    log(
        "[INFO] S-1: "
        f"{len(relevant['s1'])}; "
        "S-1/A: "
        f"{len(relevant['s1_amendments'])}; "
        "424B4: "
        f"{len(relevant['prospectus_424b4'])}; "
        "8-K: "
        f"{len(relevant['eight_k'])}"
    )

    selected_filings = (
        relevant["s1"]
        + relevant["s1_amendments"]
        + relevant["prospectus_424b4"]
    )

    # Download each selected filing's primary document.
    downloaded_s1_html = None
    downloaded_s1_url = None

    for filing in selected_filings:
        try:
            form = filing["form"]
            accession = filing["accession_number"]

            html, _ = download_primary_document(
                filing,
                label=f"{form.replace('/', '_')}_{accession}_"
                      f"{filing['primary_document']}",
            )

            if (
                form == "S-1"
                and downloaded_s1_html is None
                and html is not None
            ):
                downloaded_s1_html = html
                downloaded_s1_url = filing["document_url"]

        except Exception as exc:
            record_failure(
                f"Selected filing download {filing.get('accession_number')}",
                str(exc),
            )

    if not relevant["s1"]:
        record_null("No S-1 filing was found in the submissions history")
    if not relevant["s1_amendments"]:
        record_null("No S-1/A filing was found in the submissions history")
    if not relevant["prospectus_424b4"]:
        record_null("No 424B4 final prospectus was found")

    # 3. IPO closing evidence from 8-K primary documents.
    ipo_status = parse_ipo_closing(relevant["eight_k"])
    write_json(DATA_DIR / "ipo_status.json", ipo_status)

    # 4. Exhibit 21.
    subsidiaries = find_subsidiaries(relevant)
    write_json(
        DATA_DIR / "subsidiaries.json",
        subsidiaries,
    )

    # 5. XBRL companyfacts, with S-1 fallback if endpoint is unavailable.
    companyfacts_data, companyfacts_available = get_xbrl_financials()

    if companyfacts_available and companyfacts_data is not None:
        financials = companyfacts_data
    else:
        log(
            "[INFO] Companyfacts unavailable. "
            "Trying the downloaded S-1 financial tables."
        )

        fallback = parse_financial_tables_from_s1(
            downloaded_s1_html,
            downloaded_s1_url,
        )

        financials = {
            "company": company.get("entity_name"),
            "cik": CIK,
            "metrics": fallback,
            **metadata(
                downloaded_s1_url,
                confidence="low",
            ),
            "note": (
                "Companyfacts was unavailable. Values, where parsed, "
                "are transcribed from S-1 HTML tables. Review period "
                "headings and units against the original filing."
            ),
        }

        for metric, values in fallback.items():
            if not values:
                record_null(
                    f"No {metric} value could be parsed from the S-1 tables"
                )

    write_json(DATA_DIR / "financials.json", financials)

    # 6. S-1 Management section.
    people = parse_management_section(
        downloaded_s1_html,
        downloaded_s1_url,
    )

    write_json(
        DATA_DIR / "sec_people_draft.json",
        people,
    )

    if not people:
        log(
            "[INFO] No people records were parsed. "
            "data/sec_people_draft.json contains []."
        )

    # 7. Report.
    log("")
    log("================ FINAL REPORT ================")
    log(f"Filing records collected: {len(filings)}")
    log(f"Files written: {len(FILES_WRITTEN)}")

    for path in FILES_WRITTEN:
        log(f"  - {path}")

    log(f"SEC requests attempted: {REQUEST_COUNT}")

    log("")
    log(f"Failures: {len(FAILURES)}")
    if FAILURES:
        for failure in FAILURES:
            log(f"  - {failure}")
    else:
        log("  None")

    log("")
    log(f"Null / unavailable results: {len(NULL_REPORT)}")
    if NULL_REPORT:
        for item in NULL_REPORT:
            log(f"  - {item}")
    else:
        log("  None")

    log("")
    log("Completed. Review the JSON files and compare extracted values")
    log("with their source_url documents before using them in production.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        log("\n[STOPPED] Interrupted by user.")
    except Exception as exc:
        record_failure("Fatal top-level error", str(exc))
        log("Script stopped after an unexpected fatal error.")