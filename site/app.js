(() => {
  "use strict";

  // Optional leadership photos map: { "person-id": { "url": "...", "credit": "..." } }
  const PHOTOS = {
  "elon-musk": {"url": "https://upload.wikimedia.org/wikipedia/commons/c/cb/Elon_Musk_Royal_Society_crop.jpg", "credit": "Debbie Rowe, CC BY-SA 3.0, https://commons.wikimedia.org/wiki/File:Elon_Musk_Royal_Society_crop.jpg"},
  "gwynne-shotwell": {"url": "https://upload.wikimedia.org/wikipedia/commons/1/1f/Gwynne_Shotwell_at_pre-launch_briefing_for_CRS-2_mission_%28KSC-2013-1704%29.jpg", "credit": "NASA/Kim Shiflett, public domain, https://commons.wikimedia.org/wiki/File:Gwynne_Shotwell_at_pre-launch_briefing_for_CRS-2_mission_(KSC-2013-1704).jpg"},
  "steve-jurvetson": {"url": "https://upload.wikimedia.org/wikipedia/commons/1/17/Steve_Jurvetson_2025.jpg", "credit": "Steve Jurvetson, CC BY 4.0, https://commons.wikimedia.org/wiki/File:Steve_Jurvetson_2025.jpg"},
  "roelof-botha": {"url": "https://upload.wikimedia.org/wikipedia/commons/5/54/Roelof_Botha.jpg", "credit": "Dave Getzschman, CC BY 2.0, https://commons.wikimedia.org/wiki/File:Roelof_Botha.jpg"}
};

  const DATA = window.SPACEX_DATA || {};
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const first = (...values) => values.find(v => v !== undefined && v !== null && v !== "");
  const arr = value => Array.isArray(value) ? value : [];
  const val = value => {
    if (value === null || value === undefined || value === "") return "Not available";
    if (typeof value === "object") return first(value.value, value.name, value.label, value.title, "Not available");
    return value;
  };
  const nameOf = x => String(first(x?.full_name, x?.name, x?.label, x?.person_name, x?.entity_name, x?.title, "Not available"));
  const dateOf = x => first(x?.filing_date, x?.date, x?.filed_at, x?.start_date, x?.from, x?.year);
  const fmtNum = n => Number.isFinite(Number(n)) ? Number(n).toLocaleString() : "Not available";
  const fmtCurrency = n => {
    const num = Number(n);
    if (!Number.isFinite(num)) return "Not available";
    const abs = Math.abs(num);
    if (abs >= 1e9) return `${num < 0 ? "-" : ""}$${(abs / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${num < 0 ? "-" : ""}$${(abs / 1e6).toFixed(1)}M`;
    return `${num < 0 ? "-" : ""}$${abs.toLocaleString()}`;
  };

  // Formats values stored in USD millions into $X.XB or $X.XM (e.g., 18700 -> "$18.7B")
  const fmtMillionsUsd = n => {
    if (n === null || n === undefined || n === "") return null;
    const num = Number(n);
    if (!Number.isFinite(num)) return null;
    const abs = Math.abs(num);
    if (abs >= 1000) return `$${(abs / 1000).toFixed(1)}B`;
    return `$${abs.toFixed(1)}M`;
  };

  const prefersReducedMotion = () =>
    Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  const records = DATA.records || {};
  const analytics = DATA.analytics || {};
  const kpis = analytics.kpis || {};
  const labelMap = analytics.labels || {};
  const prettyLabel = key => {
    const raw = String(key ?? "");
    if (!raw) return "Not available";
    if (labelMap[raw]) return labelMap[raw];
    return raw.replace(/_/g, " ");
  };

  const people = arr(first(
    DATA.leaders,
    DATA.leadership,
    DATA.people,
    records.leaders,
    records.leadership,
    records.people,
    analytics.leadership?.people,
    analytics.leadership
  ));
  const facilities = arr(first(
    DATA.locations,
    DATA.facilities,
    records.locations,
    records.facilities,
    analytics.facilities?.items,
    analytics.facilities
  ));
  const network = DATA.network || records.network || {};
  const nodes = arr(first(network.nodes, DATA.network_nodes, records.network_nodes));
  const links = arr(first(network.edges, network.links, DATA.network_edges, DATA.network_links, records.network_edges, records.network_links));
  const filings = arr(first(DATA.filings, records.filings, analytics.filings, analytics.sec_filings));
  const subsidiaries = arr(first(DATA.subsidiaries, records.subsidiaries));
  const programs = arr(first(DATA.products_and_programs, DATA.products, records.products, DATA.programs));
  const insights = arr(first(DATA.insights, analytics.insights));
  const profile = (DATA.company && typeof DATA.company === "object")
    ? DATA.company
    : ((DATA.company_profile && typeof DATA.company_profile === "object")
      ? DATA.company_profile
      : ((DATA.profile && typeof DATA.profile === "object") ? DATA.profile : {}));

  const charts = {};
  let mapInstance = null, mapCluster = null, mapInitialized = false, locationsVisible = false;
  let networkSim = null, networkVisible = false, networkInitialized = false;
  let analyticsVisible = false, analyticsRendered = false;
  let extraChartsVisible = false, extraChartsRendered = false;
  let commandItems = [], selectedCommand = 0;
  let filteredFilings = filings.slice(), filteredFacilities = facilities.slice();
  const activeCountTimers = new Set();

  function debounce(fn, wait = 120) {
    let t = null;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), wait);
    };
  }

  function runSection(sectionName, fn) {
    try {
      fn();
    } catch (err) {
      console.error(sectionName, err);
    }
  }

  function showToast(message) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function setText(id, value) {
    const el = $(id);
    if (el) el.textContent = val(value);
  }

  function fieldValue(key) {
    return val(first(profile?.[key], DATA[key]));
  }

  function uniquePeople(list) {
    const seen = new Set();
    return list.filter(p => {
      const key = String(first(p?.id, p?.person_id, nameOf(p))).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  const uniqueLeaders = uniquePeople(people);
  const confidenceOf = item => String(first(item?.confidence, item?.source?.confidence, item?.provenance?.confidence, "unverified")).toLowerCase();
  const needsReview = item => item?.needs_review === true || item?.review_required === true || ["low", "unverified", "unknown"].includes(confidenceOf(item)) || item?.status === "needs_review";
  const hasCoordinates = f => {
    const lat = first(f?.latitude, f?.lat, f?.coordinates?.lat);
    const lng = first(f?.longitude, f?.lng, f?.lon, f?.coordinates?.lng);
    return lat !== null && lat !== undefined && lat !== "" && lng !== null && lng !== undefined && lng !== "" && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
  };
  const siteType = f => String(first(f?.type, f?.site_type, f?.category, "Not available"));
  const stateOf = f => String(first(f?.state, f?.region, f?.province, "Not available"));

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function initials(p) {
    return nameOf(p).split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]).join("").toUpperCase() || "—";
  }

  function photoEntryFor(p) {
    if (!p || typeof PHOTOS !== "object") return null;
    const candidates = [
      p?.id,
      p?.person_id,
      p?.slug,
      nameOf(p),
      nameOf(p).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
    ].filter(Boolean);
    for (const key of candidates) {
      const entry = PHOTOS[key] || PHOTOS[String(key).toLowerCase()];
      if (entry && typeof entry === "object" && entry.url) {
        return { url: String(entry.url), credit: entry.credit ? String(entry.credit) : "" };
      }
      if (typeof entry === "string" && entry) {
        return { url: entry, credit: "" };
      }
    }
    return null;
  }

  function renderAvatarHtml(p, sizeClass = "avatar", imgClass = "leader-photo-img") {
    const ini = esc(initials(p));
    const entry = photoEntryFor(p);
    if (!entry || !entry.url) {
      return `<div class="${sizeClass}">${ini}</div>`;
    }
    return `<div class="${sizeClass}"><img class="${imgClass}" src="${esc(entry.url)}" alt="${esc(nameOf(p))}" loading="lazy" decoding="async" onerror="this.remove();this.parentElement.textContent='${ini}';"></div>`;
  }

  function personRole(p) {
    return first(p?.title, p?.role, p?.position, p?.function, "Not available");
  }

  function buildSecSourceLink(sourceUrl) {
    if (!sourceUrl || typeof sourceUrl !== "string") return "";
    return ` <a href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer" class="sec-source-link" style="font:10px var(--mono, monospace);letter-spacing:.08em;text-transform:uppercase;color:var(--silver, #c0c4cc);opacity:.78;text-decoration:underline;text-underline-offset:2px;margin-left:6px;white-space:nowrap;">SEC filing ↗</a>`;
  }

  function renderOverview() {
    const stats = [
      ["filings", first(kpis.filings, filings.length)],
      ["leaders", first(kpis.leaders, uniqueLeaders.length)],
      ["sites", first(kpis.sites, facilities.length)],
      ["links", first(kpis.network_links, links.length)]
    ];
    stats.forEach(([key, count]) => {
      const el = $(`[data-count="${key}"]`);
      if (el) {
        el.dataset.target = String(Number(count) || 0);
        el.textContent = "0";
      }
    });

    const company = (DATA.company && typeof DATA.company === "object") ? DATA.company : profile;
    const finCompany = DATA.financials?.company;
    const sourceUrl = first(company?.source_url, DATA.source_url, DATA.metadata?.source_url, DATA.financials?.source_url, null);
    const sourceLinkHtml = buildSecSourceLink(sourceUrl);

    // Company & Legal Name
    const commonName = first(company?.common_name, DATA.common_name, company?.name, DATA.name, finCompany ? "SpaceX" : null);
    const legalName = first(company?.name, company?.legal_name, DATA.legal_name, finCompany);
    setText("#fact-name", commonName);
    setText("#fact-legal", legalName);
    setText("#fact-founded", fieldValue("founded"));
    setText("#fact-founder", fieldValue("founder"));
    setText("#fact-tagline", fieldValue("tagline"));
    setText("#fact-mission", fieldValue("mission"));

    // Headquarters
    const hqVal = first(company?.headquarters, DATA.headquarters, null);
    const hqEl = $("#fact-hq");
    if (hqEl) {
      hqEl.innerHTML = hqVal
        ? `${esc(hqVal)}${sourceLinkHtml}`
        : `Not available${sourceLinkHtml}`;
    }

    // Ticker / Exchange
    const ticker = first(company?.ticker, null);
    const exchange = first(company?.exchange, null);
    let tickerDisplay = "Not available";
    if (ticker && exchange) {
      tickerDisplay = `${ticker} · ${exchange}`;
    } else if (ticker) {
      tickerDisplay = String(ticker);
    } else if (exchange) {
      tickerDisplay = String(exchange);
    }

    // Total Employees (employees_label + "as of" date, fallback to formatted employees number)
    const empLabelRaw = first(
      company?.employees_label,
      Number.isFinite(Number(company?.employees)) ? Number(company.employees).toLocaleString() : null
    );
    const empAsOf = first(company?.employees_as_of, null);
    const employeesMain = empLabelRaw ? String(empLabelRaw) : "Not available";
    const employeesSub = empLabelRaw
      ? (empAsOf ? `as of ${empAsOf}` : "Headcount disclosed")
      : (empAsOf ? `as of ${empAsOf}` : "Headcount not disclosed");

    // FY2025 Revenue ($18.7B) & FY2025 Net Loss ($4.9B net loss)
    const revFmt = fmtMillionsUsd(company?.fy2025_revenue_usd_millions);
    const revDisplay = revFmt ? revFmt : "Not available";

    const netLossFmt = fmtMillionsUsd(company?.fy2025_net_loss_usd_millions);
    const netLossDisplay = netLossFmt ? `${netLossFmt} net loss` : "Not available";

    // Update optional profile fact elements if present in index.html
    const setFactHtml = (selector, textVal) => {
      const el = $(selector);
      if (el) el.innerHTML = `${esc(textVal)}${sourceLinkHtml}`;
    };
    setFactHtml("#fact-ticker", tickerDisplay);
    setFactHtml("#fact-employees", empLabelRaw && empAsOf ? `${employeesMain} (as of ${empAsOf})` : employeesMain);
    setFactHtml("#fact-fy2025-revenue", revDisplay);
    setFactHtml("#fact-fy2025-net-loss", netLossDisplay);
    setFactHtml("#fact-cik", first(company?.cik, "Not available"));

    // Render / Update the Overview glass tiles ("Total employees", "Ticker / Exchange", "Headquarters", "FY2025 Financials")
    const primaryStatGrid = $("#overview-stat-grid") || $(".stat-grid");
    let metricsGrid = $("#company-metrics-grid");
    if (!metricsGrid && primaryStatGrid && primaryStatGrid.parentNode) {
      metricsGrid = document.createElement("section");
      metricsGrid.className = "stat-grid";
      metricsGrid.id = "company-metrics-grid";
      metricsGrid.setAttribute("aria-label", "Company SEC profile metrics");
      metricsGrid.style.marginTop = "16px";
      primaryStatGrid.parentNode.insertBefore(metricsGrid, primaryStatGrid.nextSibling);
    }

    if (metricsGrid) {
      const tiles = [
        {
          kicker: "TOTAL EMPLOYEES",
          index: "05",
          value: employeesMain,
          sub: employeesSub,
          foot: "WORKFORCE / SEC"
        },
        {
          kicker: "TICKER / EXCHANGE",
          index: "06",
          value: tickerDisplay,
          sub: company?.cik ? `CIK ${company.cik}` : "Listing & exchange status",
          foot: "EQUITY / LISTING"
        },
        {
          kicker: "HEADQUARTERS",
          index: "07",
          value: hqVal ? String(hqVal) : "Not available",
          sub: commonName ? String(commonName) : "Principal executive office",
          foot: "CORPORATE / HQ"
        },
        {
          kicker: "FY2025 REVENUE & NET LOSS",
          index: "08",
          value: revDisplay,
          sub: netLossDisplay,
          foot: "FY2025 / FINANCIALS"
        }
      ];

      metricsGrid.innerHTML = tiles.map(t => `
        <article class="stat-card glass count-card">
          <div class="stat-top"><span>${esc(t.kicker)}</span><span class="stat-index">${esc(t.index)}</span></div>
          <strong class="count-value" style="font-size:clamp(1.25rem,2vw,1.75rem);line-height:1.2;word-break:break-word;">${esc(t.value)}</strong>
          <p>${esc(t.sub)}</p>
          <span class="stat-foot" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span>${esc(t.foot)}</span>
            ${sourceLinkHtml}
          </span>
        </article>
      `).join("");
    }

    // Ensure facts-grid also displays Ticker/Exchange, Total Employees, FY2025 Revenue, FY2025 Net Loss if using original index.html
    const factsGrid = $(".facts-grid");
    if (factsGrid && !$("#fact-ticker", factsGrid)) {
      const extraFacts = [
        { id: "fact-ticker", label: "TICKER / EXCHANGE", text: tickerDisplay },
        { id: "fact-employees", label: "TOTAL EMPLOYEES", text: empLabelRaw && empAsOf ? `${employeesMain} (as of ${empAsOf})` : employeesMain },
        { id: "fact-fy2025-revenue", label: "FY2025 REVENUE", text: revDisplay },
        { id: "fact-fy2025-net-loss", label: "FY2025 NET LOSS", text: netLossDisplay }
      ];
      extraFacts.forEach(item => {
        const div = document.createElement("div");
        div.className = "fact";
        div.innerHTML = `<label>${esc(item.label)}</label><strong id="${esc(item.id)}">${esc(item.text)}${sourceLinkHtml}</strong>`;
        factsGrid.appendChild(div);
      });
    }

    const segs = arr(first(DATA.business_segments, company?.business_segments, profile?.business_segments));
    const segList = $("#segments-list");
    if (segList) {
      segList.innerHTML = segs.length
        ? segs.map(s => `<div class="segment-item"><span>${esc(val(s))}</span><span>SEGMENT</span></div>`).join("")
        : '<div class="empty-state">No segment records in data.js.</div>';
    }

    const dates = [
      ...uniqueLeaders.map(x => x?.retrieved_at),
      ...facilities.map(x => x?.retrieved_at),
      ...filings.map(x => x?.retrieved_at),
      DATA.financials?.retrieved_at,
      DATA.retrieved_at,
      DATA.updated_at
    ].filter(Boolean).sort();
    const stamp = first(DATA.retrieved_at, DATA.updated_at, DATA.metadata?.retrieved_at, DATA.metadata?.updated_at, dates[dates.length - 1]);
    setText("#data-updated", stamp ? `Dataset date · ${stamp}` : "Dataset date · Not available");
    setText("#footer-source", stamp ? `Data source: data.js · ${stamp}` : "Data source: data.js · Not available");

    const provEl = $("#profile-source");
    if (provEl) {
      const confBadge = company?.confidence ? ` · CONFIDENCE: ${String(company.confidence).toUpperCase()}` : "";
      provEl.innerHTML = sourceUrl
        ? `PROFILE SOURCE · <a href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline;text-underline-offset:2px;">SEC filing ↗</a>${esc(confBadge)}`
        : "Values are rendered from data.js. Missing values remain explicitly unavailable.";
    }
    observeCounts();
  }

  function observeCounts() {
    const els = $$("[data-target]");
    if (!("IntersectionObserver" in window) || prefersReducedMotion()) {
      els.forEach(e => {
        e.textContent = (Number(e.dataset.target) || 0).toLocaleString();
        e.dataset.done = "1";
      });
      return;
    }
    const io = new IntersectionObserver(entries => entries.forEach(entry => {
      if (!entry.isIntersecting || entry.target.dataset.done) return;
      const el = entry.target, target = Number(el.dataset.target) || 0, start = performance.now(), duration = 700;
      el.dataset.done = "1";
      const timer = {
        el,
        target,
        start,
        duration,
        pausedAt: 0,
        totalPaused: 0,
        rafId: 0,
        step(now) {
          if (document.hidden) {
            if (!timer.pausedAt) timer.pausedAt = now;
            return;
          }
          if (timer.pausedAt) {
            timer.totalPaused += now - timer.pausedAt;
            timer.pausedAt = 0;
          }
          const elapsed = now - timer.start - timer.totalPaused;
          const p = Math.min(Math.max(elapsed, 0) / timer.duration, 1);
          timer.el.textContent = Math.round(timer.target * (1 - Math.pow(1 - p, 3))).toLocaleString();
          if (p < 1) {
            timer.rafId = requestAnimationFrame(timer.step);
          } else {
            activeCountTimers.delete(timer);
          }
        }
      };
      activeCountTimers.add(timer);
      timer.rafId = requestAnimationFrame(timer.step);
      io.unobserve(el);
    }), { threshold: .25 });
    els.forEach(e => io.observe(e));
  }

  function resumeCountTimers() {
    if (document.hidden || prefersReducedMotion()) return;
    activeCountTimers.forEach(timer => {
      cancelAnimationFrame(timer.rafId);
      timer.rafId = requestAnimationFrame(timer.step);
    });
  }

  function openPerson(p) {
    const name = nameOf(p);
    const role = personRole(p);
    const company = first(p?.company, p?.organization, DATA.company?.common_name, DATA.company?.name, DATA.financials?.company, "SpaceX");
    const about = first(p?.bio_short, p?.bio, p?.description, p?.summary, "Not available");
    const roleCat = first(p?.role_category, p?.department, p?.team, p?.category, "Not available");
    const tierText = p?.tier !== undefined && p?.tier !== null ? `Tier ${p.tier}` : null;
    const govBadges = [
      p?.is_board ? "Board Director" : null,
      p?.is_executive ? "Executive Officer" : null,
      tierText
    ].filter(Boolean).join(" · ") || roleCat;

    const photo = photoEntryFor(p);
    const avatarHtml = renderAvatarHtml(p, "drawer-avatar-wrap", "drawer-avatar-img");
    const creditHtml = photo?.credit
      ? `<div class="drawer-photo-credit">PHOTO CREDIT · ${esc(photo.credit)}</div>`
      : "";

    const eduList = arr(p?.education);
    const careerList = arr(first(p?.career, p?.career_history, p?.roles));
    const directUrl = first(p?.linkedin_profile_url, p?.linkedin_url, p?.linkedin, "");
    const searchUrl = first(p?.linkedin_search_url, "");
    const query = encodeURIComponent(`${name} SpaceX LinkedIn`);
    const finalHref = directUrl || searchUrl || `https://www.linkedin.com/search/results/people/?keywords=${query}`;

    $("#drawer-content").innerHTML = `
      ${avatarHtml}
      ${creditHtml}
      <h3 class="drawer-name">${esc(name)}</h3><div class="drawer-role">${esc(role)}</div>
      <div class="drawer-section"><label>ORGANIZATION</label><p>${esc(company)}</p></div>
      <div class="drawer-section"><label>GOVERNANCE / TIER</label><p>${esc(govBadges)}</p></div>
      <div class="drawer-section"><label>PROFILE / BIO</label><p>${esc(about)}</p></div>
      ${eduList.length ? `<div class="drawer-section"><label>EDUCATION</label><p>${eduList.map(e => esc(val(e))).join("<br>")}</p></div>` : ""}
      ${careerList.length ? `<div class="drawer-section"><label>CAREER ROLES</label><p>${careerList.map(r => {
        const org = esc(first(r?.org, r?.company, "Organization not available"));
        const rTitle = esc(first(r?.title, r?.role, r?.position, "Role"));
        const hasDates = r?.from !== null && r?.from !== undefined || r?.to !== null && r?.to !== undefined;
        const dText = hasDates ? `${esc(first(r?.from, "?"))} – ${esc(first(r?.to, "Present"))}` : "Dates not available";
        return `<strong>${org}</strong> — ${rTitle} <small style="opacity:.7">(${dText})</small>`;
      }).join("<br>")}</p></div>` : ""}
      <a class="drawer-link" target="_blank" rel="noopener noreferrer" href="${esc(finalHref)}">${directUrl ? "OPEN LINKEDIN PROFILE ↗" : "SEARCH LINKEDIN ↗"}</a>`;
    document.body.classList.add("drawer-open");
    $("#profile-drawer").setAttribute("aria-hidden", "false");
  }

  function closeDrawer() {
    document.body.classList.remove("drawer-open");
    $("#profile-drawer").setAttribute("aria-hidden", "true");
  }

  function renderLeadership() {
    const leaderCount = first(kpis.leaders, uniqueLeaders.length);
    $("#leader-count-label").textContent = `${leaderCount} RECORDS`;
    const dir = $("#people-directory");
    const drawDirectory = filter => {
      const q = filter.toLowerCase();
      const list = uniqueLeaders.filter(p =>
        `${nameOf(p)} ${personRole(p)} ${p?.role_category || ""} ${p?.department || ""} ${p?.bio_short || ""}`
          .toLowerCase()
          .includes(q)
      );
      dir.innerHTML = list.length
        ? list.map(p => `<div class="person-row" data-person="${esc(first(p?.id, p?.person_id, nameOf(p)))}">${renderAvatarHtml(p, "avatar", "leader-photo-img")}<div class="person-meta"><strong>${esc(nameOf(p))}</strong><small>${esc(personRole(p))}</small></div><span class="row-arrow">↗</span></div>`).join("")
        : '<div class="empty-state">No matching people.</div>';
      $$(".person-row", dir).forEach((row, i) => row.addEventListener("click", () => openPerson(list[i])));
    };
    drawDirectory("");
    $("#people-filter").addEventListener("input", debounce(e => drawDirectory(e.target.value), 80));

    const container = $("#org-chart");
    if (!uniqueLeaders.length) return;
    const width = Math.max(container.clientWidth, 500), height = 280, centerX = width / 2, centerY = height / 2;
    const sorted = uniqueLeaders.slice(0, 32);
    const root = sorted.find(p => p?.is_ceo || String(p?.role_category).toUpperCase() === "CEO" || /chief executive|ceo/i.test(personRole(p))) || sorted[0];
    const rest = sorted.filter(p => p !== root);
    const pos = [{ p: root, x: centerX, y: height / 2 }];
    rest.forEach((p, i) => {
      const a = (Math.PI * 2 * i / Math.max(rest.length, 1)) - (Math.PI / 2);
      pos.push({ p, x: centerX + Math.cos(a) * Math.min(width * .36, 210), y: centerY + Math.sin(a) * 100 });
    });
    const lines = pos.slice(1).map(n => `<line class="org-link" x1="${centerX}" y1="${centerY}" x2="${n.x}" y2="${n.y}"/>`).join("");
    const defsClip = pos.map((n, i) => {
      const photo = photoEntryFor(n.p);
      if (!photo || !photo.url) return "";
      const r = i === 0 ? 18 : 13;
      return `<clipPath id="org-clip-${i}"><circle cx="0" cy="0" r="${r}"/></clipPath>`;
    }).filter(Boolean).join("");
    const dots = pos.map((n, i) => {
      const r = i === 0 ? 19 : 14;
      const photo = photoEntryFor(n.p);
      const ini = esc(initials(n.p));
      const inner = photo && photo.url
        ? `<circle r="${r}" fill="rgba(205,212,224,.13)" stroke="rgba(226,232,242,.8)" stroke-width="1.5"/>
           <image href="${esc(photo.url)}" x="${-r + 1}" y="${-r + 1}" width="${(r - 1) * 2}" height="${(r - 1) * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#org-clip-${i})" onerror="this.remove()"/>`
        : `<circle r="${r}"/><text y="3" style="font:9px var(--mono);fill:var(--silver)">${ini}</text>`;
      return `<g class="org-node" data-index="${i}" transform="translate(${n.x},${n.y})">${inner}<text y="${r + 14}">${esc(nameOf(n.p).split(" ")[0])}</text></g>`;
    }).join("");
    container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Leadership constellation">${defsClip ? `<defs>${defsClip}</defs>` : ""}${lines}${dots}</svg>`;
    $$(".org-node", container).forEach((node, i) => node.addEventListener("click", () => openPerson(pos[i].p)));
  }

  function renderCareers() {
    const flatCareers = arr(first(DATA.careers, DATA.career_history, records.careers));
    const groupedByLeader = uniqueLeaders.map(p => ({
      person: p,
      name: nameOf(p),
      roles: arr(first(p?.career, p?.career_history, p?.roles))
    }));
    const hasLeaderRoles = groupedByLeader.some(g => g.roles.length > 0);
    const host = $("#career-timelines");
    const axis = $("#career-axis");

    if (!hasLeaderRoles && !flatCareers.length) {
      if (axis) axis.innerHTML = '<span>No career role history available.</span>';
      host.innerHTML = '<div class="empty-state">No career records in data.js.</div>';
      return;
    }

    const allRoles = hasLeaderRoles
      ? groupedByLeader.flatMap(g => g.roles)
      : flatCareers;
    const dates = allRoles
      .flatMap(r => [r?.start_date, r?.end_date, r?.from, r?.to, r?.date])
      .filter(v => v !== null && v !== undefined && v !== "")
      .map(x => new Date(x).getTime())
      .filter(Number.isFinite);

    if (!dates.length) {
      if (axis) {
        axis.innerHTML = '<span>CHRONOLOGICAL ROLE LIST · DATES NOT AVAILABLE</span>';
      }
      if (hasLeaderRoles) {
        host.innerHTML = groupedByLeader.map(g => {
          const rolesHtml = g.roles.length
            ? g.roles.map(r => {
                const org = esc(first(r?.org, r?.company, "Organization not available"));
                const roleTitle = esc(first(r?.title, r?.role, r?.position, "Role"));
                return `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:6px 10px;border-radius:8px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.06);margin-bottom:6px;">
                  <span><strong>${org}</strong> — ${roleTitle}</span>
                  <small style="opacity:.65;white-space:nowrap;">Dates not available</small>
                </div>`;
              }).join("")
            : '<div style="padding:6px 10px;opacity:.6;font-size:.82rem;">No career roles disclosed · Dates not available</div>';
          return `<div class="career-row" style="align-items:flex-start;padding:10px 0;border-bottom:1px solid rgba(255,255,255,.06);">
            <div class="career-person" style="padding-top:6px;">${esc(g.name)}</div>
            <div style="flex:1;min-width:0;">${rolesHtml}</div>
          </div>`;
        }).join("");
      } else {
        host.innerHTML = flatCareers.map(r => {
          const person = esc(first(r?.person_name, r?.person, nameOf(r), "Not available"));
          const org = esc(first(r?.org, r?.company, ""));
          const roleTitle = esc(first(r?.title, r?.role, r?.position, "Role"));
          return `<div class="career-row" style="align-items:center;padding:8px 0;border-bottom:1px solid rgba(255,255,255,.06);">
            <div class="career-person">${person}</div>
            <div style="flex:1;display:flex;justify-content:space-between;gap:12px;">
              <span>${org ? `<strong>${org}</strong> — ` : ""}${roleTitle}</span>
              <small style="opacity:.65;">Dates not available</small>
            </div>
          </div>`;
        }).join("");
      }
      return;
    }

    let min = Math.min(...dates), max = Math.max(...dates);
    if (min === max) max = min + 86400000 * 365;
    const start = new Date(min), end = new Date(max);
    if (axis) {
      axis.innerHTML = `<span>${start.getUTCFullYear()}</span><span>${new Date((min + max) / 2).getUTCFullYear()}</span><span>${end.getUTCFullYear()}</span>`;
    }
    const rows = hasLeaderRoles
      ? groupedByLeader.flatMap(g => g.roles.map(r => ({ ...r, person_name: g.name })))
      : flatCareers;
    host.innerHTML = rows.map(r => {
      const rawStart = first(r?.start_date, r?.from, r?.date);
      const rawEnd = first(r?.end_date, r?.to, r?.start_date, r?.from, r?.date);
      const s = rawStart ? new Date(rawStart).getTime() : NaN;
      const e = rawEnd ? new Date(rawEnd).getTime() : NaN;
      const person = esc(first(r?.person_name, r?.person, nameOf(r), "Not available"));
      const roleTitle = esc(first(r?.title, r?.role, r?.position, "Role"));
      if (!Number.isFinite(s)) {
        return `<div class="career-row"><div class="career-person">${person}</div><div style="flex:1;opacity:.7;font-size:.82rem;">${roleTitle} · Dates not available</div></div>`;
      }
      const left = Math.max(0, (s - min) / (max - min) * 100);
      const width = Math.max(1.2, (Math.max(s, e) - s) / (max - min) * 100);
      return `<div class="career-row"><div class="career-person">${person}</div><div class="career-track"><div class="career-bar" style="left:${left}%;width:${Math.min(width, 100 - left)}%"><span>${roleTitle}</span></div></div></div>`;
    }).join("") || '<div class="empty-state">No dated career records.</div>';
  }

  function destroyChart(id) {
    if (charts[id]) {
      charts[id].destroy();
      delete charts[id];
    }
  }

  const palette = ["#f2f4f7", "#d4af37", "#c0c4cc", "#9299a4", "#737b88", "#e5c76b", "#aab1bd", "#555d6a"];

  function chartBase() {
    const muted = getComputedStyle(document.documentElement).getPropertyValue("--muted").trim() || "#8a8d94";
    return {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: {
          labels: {
            color: muted,
            boxWidth: 8,
            boxHeight: 8,
            usePointStyle: true,
            font: { family: "DM Mono", size: 9 }
          }
        },
        tooltip: {
          backgroundColor: "rgba(12,14,18,.94)",
          borderColor: "rgba(226,232,242,.25)",
          borderWidth: 1,
          titleColor: "#f2f4f7",
          bodyColor: "#c0c4cc",
          padding: 11,
          displayColors: true
        }
      },
      scales: {
        x: { ticks: { color: "#8a8d94", font: { size: 9 } }, grid: { color: "rgba(192,196,204,.08)" } },
        y: { ticks: { color: "#8a8d94", font: { size: 9 } }, grid: { color: "rgba(192,196,204,.10)" } }
      }
    };
  }

  function showEmptyState(emptyEl, msg = "No data") {
    if (!emptyEl) return;
    emptyEl.textContent = msg;
    emptyEl.classList.add("show");
  }

  function makeChart(id, canvas, type, data, options = {}) {
    const emptyId = id === "filing-mix-chart" ? "mix-empty" : id.replace("-chart", "-empty");
    const empty = $("#" + emptyId);
    const hasData = Array.isArray(data?.labels) && data.labels.length > 0 &&
      Array.isArray(data?.datasets) && data.datasets.some(d => Array.isArray(d.data) && d.data.some(v => v !== null && v !== undefined && Number(v) !== 0));
    if (!hasData) {
      destroyChart(id);
      showEmptyState(empty, "No data");
      return;
    }
    if (!window.Chart) {
      destroyChart(id);
      showEmptyState(empty, "Chart library unavailable");
      console.error("Chart.js is not loaded for chart:", id);
      return;
    }
    const canvasEl = $(canvas);
    if (!canvasEl) return;
    if (empty) empty.classList.remove("show");
    destroyChart(id);
    const base = chartBase();
    const opts = {
      ...base,
      animation: false,
      ...options,
      plugins: { ...base.plugins, ...(options.plugins || {}) }
    };
    if (options.scales === false) {
      delete opts.scales;
    } else if (options.scales) {
      opts.scales = {
        x: { ...base.scales.x, ...(options.scales.x || {}) },
        y: { ...base.scales.y, ...(options.scales.y || {}) }
      };
    }
    charts[id] = new Chart(canvasEl, { type, data, options: opts });
  }

  function asDate(v) {
    if (!v) return null;
    const d = new Date(v);
    return Number.isFinite(d.getTime()) ? d : null;
  }

  function applyDateFilter(list) {
    const mode = $("#date-filter")?.value || "all";
    const now = new Date();
    if (mode === "all") return list;
    const cutoff = new Date(now);
    if (mode === "12m") cutoff.setMonth(cutoff.getMonth() - 12);
    if (mode === "36m") cutoff.setMonth(cutoff.getMonth() - 36);
    if (mode === "ytd") cutoff.setMonth(0), cutoff.setDate(1), cutoff.setHours(0, 0, 0, 0);
    return list.filter(x => {
      const d = asDate(dateOf(x));
      return d && d >= cutoff && d <= now;
    });
  }

  function onFilterChange() {
    updateFilteredState();
    if (analyticsVisible || analyticsRendered) {
      renderAnalyticsCharts();
    }
    if (extraChartsVisible || extraChartsRendered) {
      renderExtraCharts();
    }
  }

  function setupFilters() {
    const forms = [...new Set(filings.map(f => String(first(f?.form, f?.form_type, f?.type, "Not available"))))].sort();
    forms.forEach(f => $("#form-filter")?.insertAdjacentHTML("beforeend", `<option value="${esc(f)}">${esc(f)}</option>`));
    const types = [...new Set(facilities.map(siteType))].sort();
    types.forEach(t => $("#site-filter")?.insertAdjacentHTML("beforeend", `<option value="${esc(t)}">${esc(t)}</option>`));
    ["date-filter", "form-filter", "site-filter"].forEach(id => $("#" + id)?.addEventListener("change", onFilterChange));
    $("#reset-filters")?.addEventListener("click", () => {
      if ($("#date-filter")) $("#date-filter").value = "all";
      if ($("#form-filter")) $("#form-filter").value = "all";
      if ($("#site-filter")) $("#site-filter").value = "all";
      onFilterChange();
    });
  }

  function ensureExtraAnalyticsCards() {
    const grid = $(".analytics-grid");
    if (!grid) return;
    if (!$("#board-exec-chart")) {
      const card = document.createElement("article");
      card.className = "glass chart-card";
      card.innerHTML = `
        <div class="panel-head">
          <div><span class="panel-kicker">BOARD VS EXECUTIVE</span><p class="chart-caption">Governance &amp; executive split</p></div>
          <span class="chart-unit">SPLIT</span>
        </div>
        <div class="chart-wrap donut-wrap">
          <canvas id="board-exec-chart" aria-label="Board vs Executive split"></canvas>
          <div class="chart-empty" id="board-exec-empty">No data</div>
        </div>`;
      const leadershipCard = $("#leadership-chart")?.closest(".chart-card");
      if (leadershipCard && leadershipCard.nextSibling) {
        grid.insertBefore(card, leadershipCard.nextSibling);
      } else {
        grid.appendChild(card);
      }
    }
    if (!$("#facilities-state-chart")) {
      const card = document.createElement("article");
      card.className = "glass chart-card";
      card.innerHTML = `
        <div class="panel-head">
          <div><span class="panel-kicker">FACILITIES BY STATE</span><p class="chart-caption">Geographic footprint across states</p></div>
          <span class="chart-unit">STATE</span>
        </div>
        <div class="chart-wrap">
          <canvas id="facilities-state-chart" aria-label="Facilities by state"></canvas>
          <div class="chart-empty" id="facilities-state-empty">No data</div>
        </div>`;
      const facilitiesCard = $("#facilities-chart")?.closest(".chart-card");
      if (facilitiesCard && facilitiesCard.nextSibling) {
        grid.insertBefore(card, facilitiesCard.nextSibling);
      } else {
        grid.appendChild(card);
      }
    }
  }

  function isFiltered() {
    return ($("#date-filter")?.value || "all") !== "all" ||
      ($("#form-filter")?.value || "all") !== "all" ||
      ($("#site-filter")?.value || "all") !== "all";
  }

  function updateFilteredState() {
    ensureExtraAnalyticsCards();
    const formMode = $("#form-filter")?.value || "all";
    const siteMode = $("#site-filter")?.value || "all";
    const filtered = isFiltered();

    filteredFilings = applyDateFilter(filings).filter(f => formMode === "all" || String(first(f?.form, f?.form_type, f?.type, "Not available")) === formMode);
    filteredFacilities = facilities.filter(f => siteMode === "all" || siteType(f) === siteMode);

    if ($("#kpi-filings")) $("#kpi-filings").textContent = fmtNum(!filtered && kpis.filings !== undefined ? kpis.filings : filteredFilings.length);
    if ($("#kpi-leaders")) $("#kpi-leaders").textContent = fmtNum(first(kpis.leaders, uniqueLeaders.length));
    if ($("#kpi-sites")) $("#kpi-sites").textContent = fmtNum(siteMode === "all" && kpis.sites !== undefined ? kpis.sites : filteredFacilities.length);
    if ($("#kpi-links")) $("#kpi-links").textContent = fmtNum(first(kpis.network_links, links.length));
  }

  function renderAnalyticsCharts() {
    analyticsRendered = true;
    ensureExtraAnalyticsCards();

    const dateMode = $("#date-filter")?.value || "all";
    const formMode = $("#form-filter")?.value || "all";
    const siteMode = $("#site-filter")?.value || "all";
    const filtered = isFiltered();

    let monthRows = arr(analytics.filings_by_month_and_form);
    if (monthRows.length && (dateMode !== "all" || formMode !== "all")) {
      const now = new Date();
      const cutoff = new Date(now);
      if (dateMode === "12m") cutoff.setMonth(cutoff.getMonth() - 12);
      if (dateMode === "36m") cutoff.setMonth(cutoff.getMonth() - 36);
      if (dateMode === "ytd") cutoff.setMonth(0), cutoff.setDate(1), cutoff.setHours(0, 0, 0, 0);
      monthRows = monthRows.filter(r => {
        if (formMode !== "all" && String(r.form) !== formMode) return false;
        if (dateMode !== "all") {
          const d = asDate(`${r.month}-01`);
          return d && d >= cutoff && d <= now;
        }
        return true;
      });
    }
    if (!monthRows.length && filteredFilings.length) {
      const tmp = {};
      filteredFilings.forEach(f => {
        const d = asDate(dateOf(f));
        if (!d) return;
        const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const form = String(first(f?.form, f?.form_type, f?.type, "Other"));
        const k = `${m}__${form}`;
        tmp[k] = (tmp[k] || 0) + 1;
      });
      monthRows = Object.entries(tmp).map(([k, count]) => {
        const [month, form] = k.split("__");
        return { month, form, count };
      });
    }
    const byMonth = {};
    const formSet = new Set();
    monthRows.forEach(r => {
      if (!r?.month) return;
      const form = String(first(r.form, "Other"));
      formSet.add(form);
      (byMonth[r.month] ||= {})[form] = ((byMonth[r.month] || {})[form] || 0) + (Number(r.count) || 0);
    });
    const months = Object.keys(byMonth).sort();
    const forms = [...formSet];
    makeChart(
      "filings-chart",
      "#filings-chart",
      "bar",
      {
        labels: months,
        datasets: forms.map((form, i) => ({
          label: form,
          data: months.map(m => byMonth[m][form] || 0),
          backgroundColor: palette[i % palette.length],
          borderWidth: 0,
          borderRadius: 3
        }))
      },
      { scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true } } }
    );

    let mixObj = (!filtered && analytics.filing_mix && typeof analytics.filing_mix === "object" && !Array.isArray(analytics.filing_mix))
      ? analytics.filing_mix
      : null;
    if (!mixObj) {
      mixObj = {};
      filteredFilings.forEach(f => {
        const k = String(first(f?.form, f?.form_type, f?.type, "Other"));
        mixObj[k] = (mixObj[k] || 0) + 1;
      });
    }
    const mixEntries = Object.entries(mixObj).filter(([, v]) => Number(v) > 0).sort((a, b) => b[1] - a[1]);
    makeChart(
      "filing-mix-chart",
      "#filing-mix-chart",
      "doughnut",
      {
        labels: mixEntries.map(([k]) => k),
        datasets: [{
          data: mixEntries.map(([, v]) => Number(v)),
          backgroundColor: mixEntries.map((_, i) => palette[i % palette.length]),
          borderColor: "rgba(10,12,15,.9)",
          borderWidth: 2,
          hoverOffset: 5
        }]
      },
      {
        scales: false,
        cutout: "72%",
        plugins: { legend: { position: "bottom", labels: { color: "#8a8d94", boxWidth: 7, font: { size: 8 } } } }
      }
    );

    let finSeries = arr(analytics.financials_series);
    if (!finSeries.length && DATA.financials?.metrics) {
      const revList = arr(DATA.financials.metrics.revenue);
      const niList = arr(DATA.financials.metrics.net_income);
      const periodMap = {};
      revList.forEach(r => {
        const p = first(r?.period, r?.end_date);
        if (!p) return;
        (periodMap[p] ||= { period: p }).revenue = Number(r.value);
      });
      niList.forEach(n => {
        const p = first(n?.period, n?.end_date);
        if (!p) return;
        (periodMap[p] ||= { period: p }).net_income = Number(n.value);
      });
      finSeries = Object.values(periodMap).sort((a, b) => String(a.period).localeCompare(String(b.period)));
    }
    const finLabels = finSeries.map(x => String(first(x?.period, x?.year, x?.fiscal_year, "Not available")));
    const revValues = finSeries.map(x => {
      const v = first(x?.revenue, x?.total_revenue, null);
      return v !== null && v !== undefined ? Number(v) : null;
    });
    const niValues = finSeries.map(x => {
      const v = first(x?.net_income, x?.net_loss, x?.netLoss, null);
      return v !== null && v !== undefined ? Number(v) : null;
    });
    makeChart(
      "financial-chart",
      "#financial-chart",
      "line",
      {
        labels: finLabels,
        datasets: [
          {
            label: "Revenue (USD)",
            data: revValues,
            borderColor: "#f2f4f7",
            backgroundColor: "rgba(242,244,247,.08)",
            tension: .3,
            spanGaps: true
          },
          {
            label: "Net Income / Loss (USD)",
            data: niValues,
            borderColor: "#d4af37",
            backgroundColor: "rgba(212,175,55,.08)",
            tension: .3,
            spanGaps: true
          }
        ]
      },
      {
        scales: {
          y: {
            ticks: {
              color: "#8a8d94",
              font: { size: 9 },
              callback: v => fmtCurrency(v)
            }
          }
        }
      }
    );

    let roleObj = (analytics.leaders_by_role && typeof analytics.leaders_by_role === "object" && !Array.isArray(analytics.leaders_by_role))
      ? analytics.leaders_by_role
      : null;
    if (!roleObj) {
      roleObj = {};
      uniqueLeaders.forEach(p => {
        const k = String(first(p?.role_category, p?.category, p?.level, p?.function, p?.department, "Not classified"));
        roleObj[k] = (roleObj[k] || 0) + 1;
      });
    }
    const roleEntries = Object.entries(roleObj).filter(([, v]) => Number(v) > 0);
    makeChart(
      "leadership-chart",
      "#leadership-chart",
      "doughnut",
      {
        labels: roleEntries.map(([k]) => prettyLabel(k)),
        datasets: [{
          data: roleEntries.map(([, v]) => Number(v)),
          backgroundColor: roleEntries.map((_, i) => palette[i % palette.length]),
          borderWidth: 1,
          borderColor: "rgba(10,12,15,.8)"
        }]
      },
      { scales: false, cutout: "65%", plugins: { legend: { position: "bottom" } } }
    );

    let bveObj = (analytics.leaders_board_vs_exec && typeof analytics.leaders_board_vs_exec === "object" && !Array.isArray(analytics.leaders_board_vs_exec))
      ? analytics.leaders_board_vs_exec
      : null;
    if (!bveObj && uniqueLeaders.length) {
      bveObj = {
        board: uniqueLeaders.filter(p => p?.is_board).length,
        executive: uniqueLeaders.filter(p => p?.is_executive).length,
        both: uniqueLeaders.filter(p => p?.is_board && p?.is_executive).length
      };
    }
    const bveEntries = Object.entries(bveObj || {}).filter(([, v]) => Number(v) > 0);
    makeChart(
      "board-exec-chart",
      "#board-exec-chart",
      "doughnut",
      {
        labels: bveEntries.map(([k]) => prettyLabel(k)),
        datasets: [{
          data: bveEntries.map(([, v]) => Number(v)),
          backgroundColor: ["#f2f4f7", "#d4af37", "#737b88"],
          borderWidth: 1,
          borderColor: "rgba(10,12,15,.8)"
        }]
      },
      { scales: false, cutout: "65%", plugins: { legend: { position: "bottom" } } }
    );

    let siteTypeObj = (siteMode === "all" && analytics.sites_by_type && typeof analytics.sites_by_type === "object" && !Array.isArray(analytics.sites_by_type))
      ? analytics.sites_by_type
      : null;
    if (!siteTypeObj) {
      siteTypeObj = {};
      filteredFacilities.forEach(f => {
        const k = siteType(f);
        siteTypeObj[k] = (siteTypeObj[k] || 0) + 1;
      });
    }
    const siteTypeEntries = Object.entries(siteTypeObj).filter(([, v]) => Number(v) > 0).sort((a, b) => b[1] - a[1]);
    makeChart(
      "facilities-chart",
      "#facilities-chart",
      "bar",
      {
        labels: siteTypeEntries.map(([k]) => prettyLabel(k)),
        datasets: [{
          label: "Sites",
          data: siteTypeEntries.map(([, v]) => Number(v)),
          backgroundColor: palette[1],
          borderRadius: 4
        }]
      },
      { indexAxis: "y", plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true }, y: { ticks: { font: { size: 9 } } } } }
    );

    let siteStateObj = (siteMode === "all" && analytics.sites_by_state && typeof analytics.sites_by_state === "object" && !Array.isArray(analytics.sites_by_state))
      ? analytics.sites_by_state
      : null;
    if (!siteStateObj) {
      siteStateObj = {};
      filteredFacilities.forEach(f => {
        const k = stateOf(f);
        siteStateObj[k] = (siteStateObj[k] || 0) + 1;
      });
    }
    const siteStateEntries = Object.entries(siteStateObj).filter(([, v]) => Number(v) > 0).sort((a, b) => b[1] - a[1]);
    makeChart(
      "facilities-state-chart",
      "#facilities-state-chart",
      "bar",
      {
        labels: siteStateEntries.map(([k]) => prettyLabel(k)),
        datasets: [{
          label: "Sites",
          data: siteStateEntries.map(([, v]) => Number(v)),
          backgroundColor: palette[0],
          borderRadius: 4
        }]
      },
      { indexAxis: "y", plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true }, y: { ticks: { font: { size: 9 } } } } }
    );

    let linkTypeObj = (analytics.network_links_by_type && typeof analytics.network_links_by_type === "object" && !Array.isArray(analytics.network_links_by_type))
      ? analytics.network_links_by_type
      : null;
    if (!linkTypeObj) {
      linkTypeObj = {};
      links.forEach(l => {
        const k = String(first(l?.relationship_type, l?.type, l?.relationship, "Unclassified"));
        linkTypeObj[k] = (linkTypeObj[k] || 0) + 1;
      });
    }
    const linkTypeEntries = Object.entries(linkTypeObj).filter(([, v]) => Number(v) > 0).sort((a, b) => b[1] - a[1]);
    makeChart(
      "network-type-chart",
      "#network-type-chart",
      "doughnut",
      {
        labels: linkTypeEntries.map(([k]) => prettyLabel(k)),
        datasets: [{
          data: linkTypeEntries.map(([, v]) => Number(v)),
          backgroundColor: linkTypeEntries.map((_, i) => palette[i % palette.length]),
          borderWidth: 1,
          borderColor: "rgba(10,12,15,.8)"
        }]
      },
      { scales: false, cutout: "68%", plugins: { legend: { position: "bottom" } } }
    );

    renderQualityChart();
  }

  function renderQualityChart() {
    const dq = analytics.data_quality || {};
    const conf = dq.confidence || {};
    let high = Number(conf.high);
    let medium = Number(conf.medium) || 0;
    let low = Number(conf.low) || 0;
    let other = medium + low;
    let review = Number(dq.needs_review);
    let total = high + other;

    if (!Number.isFinite(high) || total === 0) {
      const all = [...filings, ...uniqueLeaders, ...facilities, ...subsidiaries, ...links];
      high = all.filter(x => confidenceOf(x) === "high").length;
      other = all.length - high;
      review = all.filter(needsReview).length;
      total = all.length;
    }

    $("#quality-high").textContent = fmtNum(high);
    $("#quality-other").textContent = fmtNum(other);
    $("#quality-review").textContent = fmtNum(review);
    $("#quality-total").textContent = fmtNum(total);

    makeChart(
      "quality-chart",
      "#quality-chart",
      "doughnut",
      {
        labels: ["High confidence", "Medium / low"],
        datasets: [{
          data: total ? [high, other] : [],
          backgroundColor: ["#e5e8ed", "#d4af37"],
          borderWidth: 0
        }]
      },
      { scales: false, cutout: "78%", plugins: { legend: { display: false }, tooltip: { enabled: true } } }
    );
  }

  function renderAnalytics() {
    updateFilteredState();
    renderTopEntities();
    renderInsights();
    if (analyticsVisible) {
      renderAnalyticsCharts();
    }
    if (extraChartsVisible) {
      renderExtraCharts();
    }
  }

  function endpointId(value) {
    if (value && typeof value === "object") return String(first(value.id, value.slug, value.name, ""));
    return String(value ?? "");
  }

  function renderTopEntities() {
    const precomputed = arr(analytics.top_connected_nodes);
    let top = [];
    if (precomputed.length) {
      top = precomputed.slice(0, 6).map(item => [
        String(first(item?.id, item?.name, "")),
        Number(item?.degree) || 0,
        first(item?.name, item?.label, item?.id, "Not available")
      ]);
    } else {
      const degree = {};
      links.forEach(l => {
        const a = endpointId(first(l?.source, l?.from, l?.source_id));
        const b = endpointId(first(l?.target, l?.to, l?.target_id));
        if (a) degree[a] = (degree[a] || 0) + 1;
        if (b) degree[b] = (degree[b] || 0) + 1;
      });
      const label = id => {
        const n = nodes.find(n => String(first(n?.id, n?.slug, n?.label, n?.name)) === id);
        return n ? nameOf(n) : id;
      };
      top = Object.entries(degree)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([id, n]) => [id, n, label(id)]);
    }
    const max = top[0]?.[1] || 1;
    $("#top-entities").innerHTML = top.length
      ? top.map(([, n, displayLabel], i) => `<div class="rank-row"><span class="rank-num">0${i + 1}</span><span class="rank-name">${esc(displayLabel)}</span><span class="rank-value">${n}</span><div class="rank-track"><i style="width:${n / max * 100}%"></i></div></div>`).join("")
      : '<div class="empty-state">No data</div>';
  }

  function renderInsights() {
    const host = $("#insights-panel");
    if (!host) return;
    host.innerHTML = insights.length
      ? insights.map(i => `<div class="insight-item"><strong>${esc(first(i?.title, i?.heading, i?.type, "Observation"))}</strong><p>${esc(first(i?.text, i?.description, i?.insight, i?.summary, "Not available"))}</p><small>${esc(first(i?.category, i?.confidence, i?.source, "AI INSIGHT"))}</small></div>`).join("")
      : '<div class="empty-state">No insights available in dataset.</div>';
  }

  function renderExtraCharts() {
    extraChartsRendered = true;
    const subJur = analytics.subsidiaries_by_jurisdiction;
    if (subJur && typeof subJur === "object" && !Array.isArray(subJur) && Object.keys(subJur).length) {
      const card = $("#program-chart")?.closest(".chart-card");
      if (card) {
        const kicker = $(".panel-kicker", card);
        const caption = $(".chart-caption", card);
        if (kicker) kicker.textContent = "SUBSIDIARIES BY JURISDICTION";
        if (caption) caption.textContent = "Disclosed entities by state / jurisdiction";
      }
      const entries = Object.entries(subJur).sort((a, b) => b[1] - a[1]);
      makeChart(
        "program-chart",
        "#program-chart",
        "bar",
        {
          labels: entries.map(([k]) => prettyLabel(k)),
          datasets: [{ label: "Subsidiaries", data: entries.map(([, v]) => Number(v) || 0), backgroundColor: palette[1], borderRadius: 4 }]
        },
        { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
      );
    } else {
      const groups = {};
      programs.forEach(p => {
        const k = String(first(p?.category, p?.type, "Unclassified"));
        groups[k] = (groups[k] || 0) + 1;
      });
      makeChart(
        "program-chart",
        "#program-chart",
        "bar",
        {
          labels: Object.keys(groups),
          datasets: [{ label: "Programs", data: Object.values(groups), backgroundColor: palette[1], borderRadius: 4 }]
        },
        { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
      );
    }

    const byTier = analytics.leaders_by_tier;
    if (byTier && typeof byTier === "object" && !Array.isArray(byTier) && Object.keys(byTier).length) {
      const card = $("#career-chart")?.closest(".chart-card");
      if (card) {
        const kicker = $(".panel-kicker", card);
        const caption = $(".chart-caption", card);
        if (kicker) kicker.textContent = "LEADERS BY TIER";
        if (caption) caption.textContent = "Executive vs board governance tiers";
      }
      const entries = Object.entries(byTier).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      makeChart(
        "career-chart",
        "#career-chart",
        "bar",
        {
          labels: entries.map(([k]) => `Tier ${k}`),
          datasets: [{ label: "Leaders", data: entries.map(([, v]) => Number(v) || 0), backgroundColor: palette[0], borderRadius: 4 }]
        },
        { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
      );
    } else {
      const byPerson = {};
      uniqueLeaders.forEach(p => {
        const count = arr(first(p?.career, p?.career_history, p?.roles)).length;
        if (count > 0) byPerson[nameOf(p)] = count;
      });
      makeChart(
        "career-chart",
        "#career-chart",
        "bar",
        {
          labels: Object.keys(byPerson),
          datasets: [{ label: "Career roles", data: Object.values(byPerson), backgroundColor: palette[2], borderRadius: 4 }]
        },
        { indexAxis: "y", plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true } } }
      );
    }
  }

  function syncNetworkSimulationState() {
    if (!networkSim) return;
    if (document.hidden || !networkVisible || prefersReducedMotion()) {
      networkSim.stop();
      return;
    }
    if (networkSim.alpha() >= 0.05) {
      networkSim.restart();
    }
  }

  function initNetworkGraph() {
    if (networkInitialized) {
      syncNetworkSimulationState();
      return;
    }
    const host = $("#network-graph");
    if (!host) return;
    if (!nodes.length || !links.length || !window.d3) {
      host.innerHTML = '<div class="empty-state">No relationship records available.</div>';
      $("#network-count").textContent = `${nodes.length} NODES / ${links.length} LINKS`;
      networkInitialized = true;
      return;
    }
    const width = host.clientWidth || 800, height = host.clientHeight || 490;
    const nodeData = nodes.map(n => ({
      ...n,
      id: String(first(n?.id, n?.slug, n?.label, n?.name)),
      displayLabel: String(first(n?.label, n?.name, n?.id, "Unknown"))
    }));
    const nodeIds = new Set(nodeData.map(n => n.id));
    const linkData = links
      .map(l => ({
        source: endpointId(first(l?.source, l?.from, l?.source_id)),
        target: endpointId(first(l?.target, l?.to, l?.target_id)),
        label: String(first(l?.label, "Connected")),
        start_date: l?.start_date || null,
        source_url: l?.source_url || null,
        confidence: l?.confidence || null
      }))
      .filter(l => nodeIds.has(l.source) && nodeIds.has(l.target));

    host.innerHTML = "";
    const svg = d3.select(host).append("svg").attr("viewBox", [0, 0, width, height]);
    const g = svg.append("g");
    svg.call(d3.zoom().scaleExtent([.4, 2.5]).on("zoom", e => g.attr("transform", e.transform)));

    const linkGroup = g.append("g");
    const link = linkGroup.selectAll("line")
      .data(linkData)
      .join("line")
      .attr("class", "network-link");
    link.append("title").text(d => d.label);

    const edgeLabels = linkGroup.selectAll("text")
      .data(linkData)
      .join("text")
      .attr("class", "network-edge-label")
      .attr("fill", "rgba(192,196,204,0.58)")
      .attr("font-size", "8px")
      .attr("text-anchor", "middle")
      .style("pointer-events", "none")
      .text(d => d.label.length > 26 ? `${d.label.slice(0, 24)}…` : d.label);

    const node = g.append("g").selectAll("g").data(nodeData).join("g").attr("class", "network-node").call(
      d3.drag()
        .on("start", (e, d) => {
          if (!e.active && networkVisible && !document.hidden) networkSim.alphaTarget(.25).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on("drag", (e, d) => {
          d.fx = e.x;
          d.fy = e.y;
        })
        .on("end", (e, d) => {
          if (!e.active) networkSim.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        })
    );

    node.append("circle").attr("r", d => {
      const deg = linkData.filter(l => {
        const s = typeof l.source === "object" ? l.source.id : l.source;
        const t = typeof l.target === "object" ? l.target.id : l.target;
        return s === d.id || t === d.id;
      }).length;
      return Math.min(16, 7 + Math.sqrt(deg) * 2.2);
    });
    node.append("text").attr("x", 12).attr("y", 4).text(d => d.displayLabel.split(" ").slice(0, 3).join(" "));
    node.on("click", (e, d) => openEntity(d, linkData));

    const renderPositions = () => {
      link
        .attr("x1", d => d.source.x)
        .attr("y1", d => d.source.y)
        .attr("x2", d => d.target.x)
        .attr("y2", d => d.target.y);
      edgeLabels
        .attr("x", d => (d.source.x + d.target.x) / 2)
        .attr("y", d => (d.source.y + d.target.y) / 2 - 4);
      node.attr("transform", d => `translate(${d.x},${d.y})`);
    };

    networkSim = d3.forceSimulation(nodeData)
      .alphaMin(0.05)
      .force("link", d3.forceLink(linkData).id(d => d.id).distance(115).strength(.45))
      .force("charge", d3.forceManyBody().strength(-240))
      .force("center", d3.forceCenter(width / 2, height / 2))
      .force("collide", d3.forceCollide(30))
      .on("tick", () => {
        if (document.hidden || !networkVisible || prefersReducedMotion()) {
          networkSim.stop();
          return;
        }
        if (networkSim.alpha() < 0.05) {
          networkSim.stop();
          return;
        }
        renderPositions();
      });

    networkInitialized = true;
    $("#network-count").textContent = `${nodeData.length} NODES / ${linkData.length} LINKS`;
    if (!networkVisible || document.hidden || prefersReducedMotion()) {
      networkSim.stop();
    }
  }

  function openEntity(entity, activeLinks = []) {
    const id = String(first(entity?.id, entity?.slug, ""));
    const connected = activeLinks.filter(l => {
      const s = typeof l.source === "object" ? l.source.id : l.source;
      const t = typeof l.target === "object" ? l.target.id : l.target;
      return s === id || t === id;
    });
    const relHtml = connected.length
      ? `<div class="drawer-section"><label>DOCUMENTED RELATIONSHIPS</label><p>${connected.map(l => {
          const s = typeof l.source === "object" ? (l.source.displayLabel || l.source.id) : l.source;
          const t = typeof l.target === "object" ? (l.target.displayLabel || l.target.id) : l.target;
          return `${esc(s)} → ${esc(t)}: <strong>${esc(l.label)}</strong>${l.start_date ? ` (${esc(l.start_date)})` : ""}`;
        }).join("<br>")}</p></div>`
      : "";

    $("#drawer-content").innerHTML = `
      <div class="drawer-avatar-wrap">◇</div>
      <h3 class="drawer-name">${esc(nameOf(entity))}</h3>
      <div class="drawer-role">${esc(prettyLabel(first(entity?.type, entity?.category, "Entity")))}</div>
      <div class="drawer-section"><label>DESCRIPTION</label><p>${esc(first(entity?.description, entity?.summary, "Not available"))}</p></div>
      <div class="drawer-section"><label>IDENTIFIER</label><p>${esc(id || "Not available")}</p></div>
      ${relHtml}
      <div class="drawer-section"><label>SOURCE</label><p>${esc(first(entity?.source_url, entity?.url, "Not available"))}</p></div>`;
    document.body.classList.add("drawer-open");
    $("#profile-drawer").setAttribute("aria-hidden", "false");
  }

  function initLeafletMap() {
    if (mapInitialized) {
      if (mapInstance) mapInstance.invalidateSize();
      return;
    }
    if (!window.L || !facilities.some(hasCoordinates)) return;
    mapInitialized = true;
    $("#facility-map").innerHTML = "";
    mapInstance = L.map("facility-map", { scrollWheelZoom: false, zoomControl: true }).setView([30, -98], 4);
    L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png", { attribution: '&copy; OpenStreetMap &copy; CARTO', subdomains: "abcd", maxZoom: 19 }).addTo(mapInstance);
    mapCluster = L.markerClusterGroup({ showCoverageOnHover: false, zoomToBoundsOnClick: true, spiderfyOnMaxZoom: true });
    facilities.filter(hasCoordinates).forEach(f => {
      const lat = Number(first(f?.latitude, f?.lat, f?.coordinates?.lat));
      const lng = Number(first(f?.longitude, f?.lng, f?.lon, f?.coordinates?.lng));
      const icon = L.divIcon({ className: "", html: `<div class="silver-marker" style="width:14px;height:14px;${needsReview(f) ? "opacity:.65;" : ""}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] });
      const marker = L.marker([lat, lng], { icon }).bindPopup(`<strong>${esc(nameOf(f))}</strong><br>${esc(siteType(f))}${needsReview(f) ? "<br>Needs review" : ""}`);
      marker.on("click", () => openEntity(f));
      mapCluster.addLayer(marker);
    });
    mapInstance.addLayer(mapCluster);
    setTimeout(() => mapInstance && mapInstance.invalidateSize(), 100);
  }

  function renderLocations() {
    const siteCount = first(kpis.sites, facilities.length);
    $("#facility-count").textContent = `${siteCount} SITES`;
    const host = $("#facility-list");
    const draw = filter => {
      const q = filter.toLowerCase();
      const list = facilities.filter(f => `${nameOf(f)} ${siteType(f)} ${stateOf(f)} ${first(f?.city, "")}`.toLowerCase().includes(q));
      host.innerHTML = list.length
        ? list.map((f, i) => `<div class="facility-row" data-facility="${i}"><div class="avatar">⌖</div><div class="facility-meta"><strong>${esc(nameOf(f))}</strong><small>${esc([siteType(f), [f?.city, stateOf(f)].filter(Boolean).join(", ") || "Not available"].join(" · "))}</small></div>${needsReview(f) ? '<span class="review-badge">REVIEW</span>' : '<span class="row-arrow">↗</span>'}</div>`).join("")
        : '<div class="empty-state">No matching facility records.</div>';
      $$(".facility-row", host).forEach(row => row.addEventListener("click", () => {
        const f = list[Number(row.dataset.facility)];
        if (hasCoordinates(f)) {
          initLeafletMap();
          if (mapInstance) {
            mapInstance.setView([Number(first(f?.latitude, f?.lat, f?.coordinates?.lat)), Number(first(f?.longitude, f?.lng, f?.lon, f?.coordinates?.lng))], 12);
          }
        }
        openEntity(f);
      }));
    };
    draw("");
    $("#facility-filter").addEventListener("input", debounce(e => draw(e.target.value), 80));
    if (locationsVisible) {
      initLeafletMap();
    }
  }

  function buildCommandIndex() {
    commandItems = [
      ...["overview", "leadership", "careers", "analytics", "charts", "network", "locations"].map(s => ({ label: s[0].toUpperCase() + s.slice(1), type: "SECTION", href: "#" + s })),
      ...uniqueLeaders.map(p => ({ label: nameOf(p), type: "PERSON", action: () => openPerson(p) })),
      ...facilities.map(f => ({ label: nameOf(f), type: "FACILITY", action: () => openEntity(f) })),
      ...nodes.map(n => ({ label: nameOf(n), type: "ENTITY", action: () => openEntity(n) }))
    ];
  }

  function openCommand() {
    const o = $("#command-overlay");
    o.classList.add("open");
    o.setAttribute("aria-hidden", "false");
    $("#command-input").value = "";
    renderCommand("");
    setTimeout(() => $("#command-input").focus(), 30);
  }

  function closeCommand() {
    $("#command-overlay").classList.remove("open");
    $("#command-overlay").setAttribute("aria-hidden", "true");
  }

  function renderCommand(q) {
    const results = commandItems.filter(x => `${x.label} ${x.type}`.toLowerCase().includes(q.toLowerCase())).slice(0, 12);
    selectedCommand = 0;
    $("#command-results").innerHTML = results.length
      ? results.map((r, i) => `<div class="command-result ${i === 0 ? "selected" : ""}" data-index="${i}"><span>${esc(r.label)}</span><small>${r.type}</small></div>`).join("")
      : '<div class="command-hint">No matching records.</div>';
    $$(".command-result").forEach((el, i) => el.addEventListener("click", () => runCommand(results[i])));
    $("#command-results").dataset.count = String(results.length);
    $("#command-results")._results = results;
  }

  function runCommand(item) {
    if (!item) return;
    closeCommand();
    if (item.href) location.hash = item.href;
    else if (item.action) item.action();
  }

  function commandKey(e) {
    const results = $("#command-results")._results || [];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      selectedCommand = (selectedCommand + (e.key === "ArrowDown" ? 1 : -1) + results.length) % Math.max(results.length, 1);
      $$(".command-result").forEach((el, i) => el.classList.toggle("selected", i === selectedCommand));
    }
    if (e.key === "Enter") {
      e.preventDefault();
      runCommand(results[selectedCommand]);
    }
  }

  function setupVisibilityAndObservers() {
    const handleVisibility = () => {
      document.body.classList.toggle("tab-hidden", document.hidden);
      syncNetworkSimulationState();
      resumeCountTimers();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    handleVisibility();

    if (!("IntersectionObserver" in window)) {
      analyticsVisible = true;
      extraChartsVisible = true;
      networkVisible = true;
      locationsVisible = true;
      renderAnalyticsCharts();
      renderExtraCharts();
      initNetworkGraph();
      initLeafletMap();
      return;
    }

    const sectionObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        const el = entry.target;
        const id = el.id;
        el.classList.toggle("offscreen", !entry.isIntersecting);

        if (id === "analytics" && entry.isIntersecting) {
          analyticsVisible = true;
          if (!analyticsRendered) {
            runSection("analytics-lazy", renderAnalyticsCharts);
          }
        }
        if (id === "charts" && entry.isIntersecting) {
          extraChartsVisible = true;
          if (!extraChartsRendered) {
            runSection("charts-lazy", renderExtraCharts);
          }
        }
        if (id === "network") {
          networkVisible = entry.isIntersecting;
          if (entry.isIntersecting) {
            runSection("network-lazy", initNetworkGraph);
          } else {
            networkSim?.stop();
          }
        }
        if (id === "locations" && entry.isIntersecting) {
          locationsVisible = true;
          runSection("locations-lazy", initLeafletMap);
        }
      });
    }, { rootMargin: "120px 0px" });

    $$(".section[id]").forEach(s => sectionObserver.observe(s));

    const updateActiveNav = () => {
      const scrollY = window.scrollY + 180;
      let currentId = "overview";
      $$(".section[id]").forEach(sec => {
        if (sec.offsetTop <= scrollY) currentId = sec.id;
      });
      $$(".nav-link").forEach(a => a.classList.toggle("active", a.getAttribute("href") === "#" + currentId));
    };
    window.addEventListener("scroll", debounce(updateActiveNav, 100), { passive: true });
    updateActiveNav();
  }

  function setupUI() {
    $("#theme-toggle")?.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      $("#theme-toggle .theme-label").textContent = next === "dark" ? "Pearl" : "Dark";
      if (analyticsRendered) renderAnalyticsCharts();
      if (extraChartsRendered) renderExtraCharts();
      showToast(next === "dark" ? "Obsidian theme enabled" : "Pearl theme enabled");
    });
    $("#search-open")?.addEventListener("click", openCommand);
    $("#command-input")?.addEventListener("input", debounce(e => renderCommand(e.target.value), 60));
    $("#command-input")?.addEventListener("keydown", commandKey);
    $("#command-overlay")?.addEventListener("click", e => { if (e.target.id === "command-overlay") closeCommand(); });
    $("#drawer-close")?.addEventListener("click", closeDrawer);
    $("#scrim")?.addEventListener("click", closeDrawer);
    $("#mobile-menu")?.addEventListener("click", () => $(".main-nav").classList.toggle("open"));
    $$(".nav-link").forEach(a => a.addEventListener("click", () => {
      $$(".nav-link").forEach(x => x.classList.remove("active"));
      a.classList.add("active");
      $(".main-nav").classList.remove("open");
    }));
    document.addEventListener("keydown", e => {
      if (e.key === "/" && !/input|textarea/i.test(document.activeElement.tagName)) {
        e.preventDefault();
        openCommand();
      }
      if (e.key === "Escape") {
        closeCommand();
        closeDrawer();
      }
    });
    $("#network-reset")?.addEventListener("click", () => {
      if (networkSim && !document.hidden && !prefersReducedMotion()) {
        networkSim.alpha(0.6).restart();
        showToast("Network simulation re-centered");
      }
    });
  }

  function init() {
    runSection("overview", renderOverview);
    runSection("leadership", renderLeadership);
    runSection("careers", renderCareers);
    runSection("filters", setupFilters);
    runSection("analytics", renderAnalytics);
    runSection("locations", renderLocations);
    runSection("commandIndex", buildCommandIndex);
    runSection("ui", setupUI);
    runSection("observers", setupVisibilityAndObservers);
    if (!window.SPACEX_DATA) showToast("data.js not found — displaying empty data states");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();