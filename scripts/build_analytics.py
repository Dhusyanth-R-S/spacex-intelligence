#!/usr/bin/env python3
"""Build SpaceX dashboard analytics and browser data bundle.

Python 3.13; standard library only. Run from the project root:
    .venv/Scripts/python.exe scripts/build_analytics.py
"""
from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from datetime import date, datetime
from pathlib import Path
from typing import Any

ROOT = Path.cwd()
DATA_DIR = ROOT / "data"
OUTPUT_ANALYTICS = DATA_DIR / "analytics.json"
OUTPUT_JS = ROOT / "data.js"

INPUT_FILES = {
    "sec_filings": DATA_DIR / "sec_filings.json",
    "leaders": DATA_DIR / "leaders_clean.json",
    "locations": DATA_DIR / "locations.json",
    "network": DATA_DIR / "network.json",
    "subsidiaries": DATA_DIR / "subsidiaries.json",
    "financials": DATA_DIR / "financials.json",
    "ipo_status": DATA_DIR / "ipo_status.json",
}


def read_json(path: Path, default: Any) -> Any:
    """Read JSON defensively; absent, null, malformed, or unreadable => default."""
    try:
        with path.open("r", encoding="utf-8") as handle:
            value = json.load(handle)
        return default if value is None else value
    except (FileNotFoundError, PermissionError, OSError, json.JSONDecodeError) as exc:
        print(f"[warn] Could not read {path.relative_to(ROOT)}: {exc}")
        return default


def as_records(value: Any, *candidate_keys: str) -> list[dict[str, Any]]:
    """Accept a list or an object containing one of the candidate record arrays."""
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    if isinstance(value, dict):
        for key in candidate_keys:
            nested = value.get(key)
            if isinstance(nested, list):
                return [item for item in nested if isinstance(item, dict)]
    return []


def first_value(record: Any, keys: tuple[str, ...], default: Any = None) -> Any:
    """Return the first non-empty value found via dict.get()."""
    if not isinstance(record, dict):
        return default
    for key in keys:
        value = record.get(key)
        if value is not None and value != "":
            return value
    return default


def text_value(value: Any, default: str = "unknown") -> str:
    if value is None or value == "":
        return default
    if isinstance(value, (dict, list)):
        return default
    return str(value).strip() or default


def filing_month(value: Any) -> str:
    if not value:
        return "unknown"
    raw = str(value).strip()
    # Filing dates are normally ISO YYYY-MM-DD; tolerate timestamps too.
    try:
        parsed = date.fromisoformat(raw[:10])
        return parsed.strftime("%Y-%m")
    except ValueError:
        try:
            parsed_dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            return parsed_dt.strftime("%Y-%m")
        except ValueError:
            match = re.search(r"(20\d{2})[-/](0?[1-9]|1[0-2])", raw)
            return f"{match.group(1)}-{int(match.group(2)):02d}" if match else "unknown"


def snake_to_label(value: str) -> str:
    return re.sub(r"\s+", " ", str(value).replace("_", " ").replace("-", " ")).strip().title()


def records_from_financials(value: Any) -> list[dict[str, Any]]:
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    if isinstance(value, dict):
        for key in ("series", "financials", "records", "data", "results"):
            nested = value.get(key)
            if isinstance(nested, list):
                return [item for item in nested if isinstance(item, dict)]
        # A single financial record is also accepted.
        if any(key in value for key in ("period", "revenue", "net_income")):
            return [value]
    return []


def collect_quality(*collections: list[dict[str, Any]]) -> dict[str, Any]:
    confidence_counts: Counter[str] = Counter()
    source_type_counts: Counter[str] = Counter()
    needs_review = 0

    def walk(value: Any) -> None:
        nonlocal needs_review
        if isinstance(value, dict):
            confidence = value.get("confidence")
            source_type = value.get("source_type")
            if confidence is not None:
                confidence_counts[text_value(confidence)] += 1
            if source_type is not None:
                source_type_counts[text_value(source_type)] += 1
            review_value = value.get("needs_review")
            if review_value is True or (
                isinstance(review_value, str)
                and review_value.strip().lower() in {"true", "yes", "1"}
            ):
                needs_review += 1
            for child in value.values():
                walk(child)
        elif isinstance(value, list):
            for child in value:
                walk(child)

    for collection in collections:
        walk(collection)

    return {
        "confidence": dict(sorted(confidence_counts.items())),
        "source_type": dict(sorted(source_type_counts.items())),
        "needs_review": needs_review,
    }


def count_by(records: list[dict[str, Any]], keys: tuple[str, ...]) -> dict[str, int]:
    counts: Counter[str] = Counter()
    for record in records:
        value = text_value(first_value(record, keys))
        counts[value] += 1
    return dict(sorted(counts.items(), key=lambda item: item[0].lower()))


def build_analytics(raw: dict[str, Any]) -> dict[str, Any]:
    filings_obj = raw.get("sec_filings")
    filings = as_records(filings_obj, "filings")
    leaders = as_records(raw.get("leaders"), "people", "leaders")
    locations = as_records(raw.get("locations"), "locations", "sites")
    network_obj = raw.get("network")
    nodes = as_records(network_obj, "nodes")
    edges = as_records(network_obj, "edges")
    subsidiaries = as_records(raw.get("subsidiaries"), "subsidiaries", "companies")
    financial_records = records_from_financials(raw.get("financials"))

    filings_month_form: Counter[tuple[str, str]] = Counter()
    filing_forms: Counter[str] = Counter()
    for filing in filings:
        form = text_value(first_value(filing, ("form", "form_type", "filing_type")))
        filed = first_value(filing, ("filing_date", "filed_at", "date", "filed"))
        filings_month_form[(filing_month(filed), form)] += 1
        filing_forms[form] += 1

    month_form_output = [
        {"month": month, "form": form, "count": count}
        for (month, form), count in sorted(filings_month_form.items())
    ]

    # Degree counts include both endpoints of each edge; self-links count once.
    degree: Counter[str] = Counter()
    node_names: dict[str, str] = {}
    for node in nodes:
        node_id = first_value(node, ("id", "node_id", "slug", "name", "full_name"))
        if node_id is not None:
            key = str(node_id)
            node_names[key] = text_value(first_value(node, ("name", "full_name", "label")), key)
            degree.setdefault(key, 0)

    link_types: Counter[str] = Counter()
    for edge in edges:
        source = first_value(edge, ("source", "from", "source_id", "from_id", "source_node"))
        target = first_value(edge, ("target", "to", "target_id", "to_id", "target_node"))
        if source is not None:
            degree[str(source)] += 1
        if target is not None and str(target) != str(source):
            degree[str(target)] += 1
        link_type = text_value(first_value(edge, ("type", "relationship_type", "label", "kind")))
        link_types[link_type] += 1

    top_connected = [
        {"id": node_id, "name": node_names.get(node_id, node_id), "degree": count}
        for node_id, count in sorted(degree.items(), key=lambda item: (-item[1], item[0].lower()))[:8]
    ]

    financials_series = []
    for record in financial_records:
        period = first_value(record, ("period", "fiscal_period", "year", "date", "quarter"))
        revenue = first_value(record, ("revenue", "total_revenue", "sales"))
        net_income = first_value(record, ("net_income", "net_profit", "profit"))
        financials_series.append({
            "period": period,
            "revenue": revenue,
            "net_income": net_income,
        })

    analytics = {
        "kpis": {
            "filings": len(filings),
            "leaders": len(leaders),
            "sites": len(locations),
            "network_links": len(edges),
            "subsidiaries": len(subsidiaries),
        },
        "filings_by_month_and_form": month_form_output,
        "filing_mix": dict(sorted(filing_forms.items())),
        "leaders_by_role": count_by(leaders, ("role_category", "category", "title", "role")),
        "leaders_by_tier": count_by(leaders, ("tier", "leadership_tier")),
        "leaders_board_vs_exec": {
            "board": sum(1 for person in leaders if person.get("is_board") is True),
            "executive": sum(1 for person in leaders if person.get("is_executive") is True),
            "both": sum(1 for person in leaders if person.get("is_board") is True and person.get("is_executive") is True),
        },
        "sites_by_type": count_by(locations, ("type", "site_type", "location_type", "category")),
        "sites_by_state": count_by(locations, ("state", "region", "province", "administrative_area")),
        "network_links_by_type": dict(sorted(link_types.items())),
        "top_connected_nodes": top_connected,
        "subsidiaries_by_jurisdiction": count_by(
            subsidiaries,
            ("jurisdiction", "incorporation_jurisdiction", "state_of_incorporation", "country", "state"),
        ),
        "financials_series": financials_series,
        "data_quality": collect_quality(
            filings, leaders, locations, nodes, edges, subsidiaries, financial_records
        ),
    }

    # Include labels for every analytics key and commonly exposed dimensions.
    label_keys = set(analytics.keys())
    for section in analytics.values():
        if isinstance(section, dict):
            label_keys.update(section.keys())
    analytics["labels"] = {key: snake_to_label(key) for key in sorted(label_keys)}
    return analytics


def main() -> int:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    raw = {name: read_json(path, {} if name in {"sec_filings", "network"} else [])
           for name, path in INPUT_FILES.items()}

    # Keep source payloads intact for the front end; absent inputs are represented
    # as null, while expected collection containers use empty arrays/objects.
    filings = as_records(raw.get("sec_filings"), "filings")
    leaders = as_records(raw.get("leaders"), "people", "leaders")
    locations = as_records(raw.get("locations"), "locations", "sites")
    network_value = raw.get("network")
    network = network_value if isinstance(network_value, dict) else {"nodes": [], "edges": []}
    network.setdefault("nodes", [])
    network.setdefault("edges", [])
    subsidiaries = raw.get("subsidiaries")
    if subsidiaries is None:
        subsidiaries = []
    financials = raw.get("financials")
    ipo_status = raw.get("ipo_status")

    analytics = build_analytics(raw)
    with OUTPUT_ANALYTICS.open("w", encoding="utf-8", newline="\n") as handle:
        json.dump(analytics, handle, ensure_ascii=False, indent=2)
        handle.write("\n")

    bundle = {
        "company": None,
        "leaders": leaders,
        "locations": locations,
        "network": network,
        "subsidiaries": subsidiaries,
        "filings": filings,
        "financials": financials,
        "ipo_status": ipo_status,
        "analytics": analytics,
        "insights": [],
    }
    with OUTPUT_JS.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write("window.SPACEX_DATA = ")
        json.dump(bundle, handle, ensure_ascii=False, indent=2)
        handle.write(";\n")

    kpis = analytics.get("kpis", {})
    print("SpaceX analytics build complete")
    print(f"  Filings:      {kpis.get('filings', 0)}")
    print(f"  Leaders:      {kpis.get('leaders', 0)}")
    print(f"  Sites:        {kpis.get('sites', 0)}")
    print(f"  Network links:{kpis.get('network_links', 0):>6}")
    print(f"  Subsidiaries: {kpis.get('subsidiaries', 0)}")
    print(f"  Wrote: {OUTPUT_ANALYTICS.relative_to(ROOT)}")
    print(f"  Wrote: {OUTPUT_JS.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
