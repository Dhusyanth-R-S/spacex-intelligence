(() => {
  "use strict";

  // Optional leadership photos map: { "person-id": { "url": "...", "credit": "..." } }
  const PHOTOS = {
    "elon-musk": {
      "url": "https://upload.wikimedia.org/wikipedia/commons/c/cb/Elon_Musk_Royal_Society_crop.jpg",
      "credit": "Debbie Rowe, CC BY-SA 3.0, https://commons.wikimedia.org/wiki/File:Elon_Musk_Royal_Society_crop.jpg"
    },
    "gwynne-shotwell": {
      "url": "https://upload.wikimedia.org/wikipedia/commons/1/1f/Gwynne_Shotwell_at_pre-launch_briefing_for_CRS-2_mission_%28KSC-2013-1704%29.jpg",
      "credit": "NASA/Kim Shiflett, public domain, https://commons.wikimedia.org/wiki/File:Gwynne_Shotwell_at_pre-launch_briefing_for_CRS-2_mission_(KSC-2013-1704).jpg"
    },
    "steve-jurvetson": {
      "url": "https://upload.wikimedia.org/wikipedia/commons/1/17/Steve_Jurvetson_2025.jpg",
      "credit": "Steve Jurvetson, CC BY 4.0, https://commons.wikimedia.org/wiki/File:Steve_Jurvetson_2025.jpg"
    },
    "roelof-botha": {
      "url": "https://upload.wikimedia.org/wikipedia/commons/5/54/Roelof_Botha.jpg",
      "credit": "Dave Getzschman, CC BY 2.0, https://commons.wikimedia.org/wiki/File:Roelof_Botha.jpg"
    }
  };

  const DATA = window.SPACEX_DATA || {};
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const isPresent = v => v !== undefined && v !== null && String(v).trim() !== "";
  const first = (...values) => values.find(isPresent);
  const arr = value => Array.isArray(value) ? value : [];

  const cleanText = value => {
    if (!isPresent(value)) return null;
    if (typeof value === "object") {
      const inner = first(value.value, value.name, value.label, value.title);
      return isPresent(inner) ? String(inner).trim() : null;
    }
    const str = String(value).trim();
    if (!str || /^(not available|dates not available|n\/a|null|undefined)$/i.test(str)) return null;
    return str;
  };

  const nameOf = x => cleanText(first(x?.full_name, x?.name, x?.label, x?.person_name, x?.entity_name, x?.title)) || "Entity";
  const dateOf = x => first(x?.filing_date, x?.date, x?.filed_at, x?.start_date, x?.from, x?.year);
  const fmtNum = n => Number.isFinite(Number(n)) ? Number(n).toLocaleString() : null;

  const fmtCurrency = n => {
    const num = Number(n);
    if (!Number.isFinite(num)) return null;
    const abs = Math.abs(num);
    if (abs >= 1e9) return `${num < 0 ? "-" : ""}$${(abs / 1e9).toFixed(2)}B`;
    if (abs >= 1e6) return `${num < 0 ? "-" : ""}$${(abs / 1e6).toFixed(1)}M`;
    return `${num < 0 ? "-" : ""}$${abs.toLocaleString()}`;
  };

  const fmtMillionsUsd = n => {
    if (!isPresent(n)) return null;
    const num = Number(n);
    if (!Number.isFinite(num)) return null;
    const abs = Math.abs(num);
    const sign = num < 0 ? "-" : "";
    if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(1)}B`;
    return `${sign}$${abs.toFixed(1)}M`;
  };

  const isSafeUrl = url => {
    const s = cleanText(url);
    if (!s) return false;
    return /^https?:\/\//i.test(s) || s.startsWith("/");
  };

  const prefersReducedMotion = () =>
    Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  const records = DATA.records || {};
  const analytics = DATA.analytics || {};
  const kpis = analytics.kpis || {};
  const labelMap = analytics.labels || {};

  const prettyLabel = key => {
    const raw = cleanText(key);
    if (!raw) return null;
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
  let mapInstance = null, mapLayer = null, mapInitialized = false;
  let networkSim = null, networkVisible = true, networkInitialized = false;
  let chartLoadRetryDone = false;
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
    if (!el || !cleanText(message)) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function setOptionalText(selector, value) {
    const el = $(selector);
    if (!el) return;
    const text = cleanText(value);
    const container = el.closest(".fact, .drawer-section, .mission-row") || el;
    if (!text) {
      el.textContent = "";
      container.style.display = "none";
      return;
    }
    container.style.display = "";
    el.textContent = text;
  }

  function setOptionalHtml(selector, html) {
    const el = $(selector);
    if (!el) return;
    const container = el.closest(".fact, .drawer-section, .mission-row") || el;
    if (!html) {
      el.innerHTML = "";
      container.style.display = "none";
      return;
    }
    container.style.display = "";
    el.innerHTML = html;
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
    return isPresent(lat) && isPresent(lng) && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
  };

  const siteType = f => cleanText(first(f?.type, f?.site_type, f?.category));
  const stateOf = f => cleanText(first(f?.state, f?.region, f?.province));

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function initials(p) {
    return nameOf(p).split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]).join("").toUpperCase() || "SX";
  }

  function photoEntryFor(p) {
    if (!p || typeof PHOTOS !== "object") return null;
    const candidates = [
      p?.id,
      p?.person_id,
      p?.slug,
      nameOf(p),
      nameOf(p).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
    ].filter(isPresent);
    for (const key of candidates) {
      const entry = PHOTOS[key] || PHOTOS[String(key).toLowerCase()];
      if (entry && typeof entry === "object" && isSafeUrl(entry.url)) {
        return { url: String(entry.url).trim(), credit: cleanText(entry.credit) || "" };
      }
      if (typeof entry === "string" && isSafeUrl(entry)) {
        return { url: entry.trim(), credit: "" };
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
    return cleanText(first(p?.title, p?.role, p?.position, p?.function));
  }

  function buildProfileSourceLink(sourceUrl) {
    if (!isSafeUrl(sourceUrl)) return "";
    return ` <a href="${esc(String(sourceUrl).trim())}" target="_blank" rel="noopener noreferrer" class="sec-source-link">Source ↗</a>`;
  }

  function parseYearValue(raw) {
    if (!isPresent(raw)) return null;
    if (typeof raw === "number") {
      return Number.isFinite(raw) && raw >= 1800 && raw <= 2200 ? Math.trunc(raw) : null;
    }
    const str = String(raw).trim();
    if (/^present$/i.test(str)) return "PRESENT";
    const yearMatch = str.match(/\b(1[89]\d{2}|20\d{2}|21\d{2})\b/);
    if (yearMatch) return Number(yearMatch[1]);
    const parsed = Date.parse(str);
    if (Number.isFinite(parsed)) {
      const y = new Date(parsed).getUTCFullYear();
      if (y >= 1800 && y <= 2200) return y;
    }
    return null;
  }

  function formatCareerRoleYears(role) {
    const approx = Boolean(role?.approx);
    const prefix = approx ? "c. " : "";
    const fromRaw = first(role?.from_year, role?.from, role?.start_year, role?.start_date);
    const toRaw = first(role?.to_year, role?.to, role?.end_year, role?.end_date);

    const fromParsed = parseYearValue(fromRaw);
    const toParsed = parseYearValue(toRaw);

    const hasFrom = typeof fromParsed === "number";
    const isPresentEnd = toParsed === "PRESENT" || (!isPresent(toRaw) && hasFrom && Boolean(role?.current || role?.is_current));
    const hasTo = typeof toParsed === "number";

    if (!hasFrom && !hasTo && !isPresentEnd) {
      return { text: null, startYear: null, endYear: null, hasYears: false };
    }

    if (hasFrom && isPresentEnd) {
      return {
        text: `${prefix}${fromParsed} – Present`,
        startYear: fromParsed,
        endYear: new Date().getUTCFullYear(),
        hasYears: true
      };
    }

    if (hasFrom && hasTo) {
      if (fromParsed === toParsed) {
        return {
          text: `${prefix}${fromParsed}`,
          startYear: fromParsed,
          endYear: toParsed,
          hasYears: true
        };
      }
      return {
        text: `${prefix}${fromParsed} – ${prefix}${toParsed}`,
        startYear: Math.min(fromParsed, toParsed),
        endYear: Math.max(fromParsed, toParsed),
        hasYears: true
      };
    }

    if (hasFrom) {
      return {
        text: `${prefix}${fromParsed}`,
        startYear: fromParsed,
        endYear: fromParsed,
        hasYears: true
      };
    }

    if (hasTo) {
      return {
        text: `${prefix}${toParsed}`,
        startYear: toParsed,
        endYear: toParsed,
        hasYears: true
      };
    }

    return { text: null, startYear: null, endYear: null, hasYears: false };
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
    const finCompany = cleanText(DATA.financials?.company);
    const sourceUrl = first(company?.source_url, DATA.source_url, DATA.metadata?.source_url, DATA.financials?.source_url);
    const sourceLinkHtml = buildProfileSourceLink(sourceUrl);

    const commonName = cleanText(first(company?.common_name, DATA.common_name, company?.name, DATA.name, finCompany ? "SpaceX" : null));
    const legalName = cleanText(first(company?.name, company?.legal_name, DATA.legal_name, finCompany));
    setOptionalText("#fact-name", commonName);
    setOptionalText("#fact-legal", legalName);
    setOptionalText("#fact-founded", first(company?.founded, DATA.founded));
    setOptionalText("#fact-founder", first(company?.founder, DATA.founder));
    setOptionalText("#fact-tagline", first(company?.tagline, DATA.tagline));
    setOptionalText("#fact-mission", first(company?.mission, DATA.mission));

    const hqVal = cleanText(first(company?.headquarters, DATA.headquarters));
    setOptionalHtml("#fact-hq", hqVal ? `${esc(hqVal)}${sourceLinkHtml}` : "");

    const ticker = cleanText(company?.ticker);
    const exchange = cleanText(company?.exchange);
    const tickerDisplay = (ticker && exchange) ? `${ticker} · ${exchange}` : (ticker || exchange || null);
    setOptionalHtml("#fact-ticker", tickerDisplay ? `${esc(tickerDisplay)}${sourceLinkHtml}` : "");

    const empLabelRaw = cleanText(first(
      company?.employees_label,
      Number.isFinite(Number(company?.employees)) ? Number(company.employees).toLocaleString() : null
    ));
    const empAsOf = cleanText(company?.employees_as_of);
    const employeesMain = empLabelRaw || (empAsOf ? `As of ${empAsOf}` : null);
    const employeesSub = (empLabelRaw && empAsOf) ? `as of ${empAsOf}` : null;
    setOptionalHtml(
      "#fact-employees",
      employeesMain ? `${esc(empLabelRaw && empAsOf ? `${empLabelRaw} (as of ${empAsOf})` : employeesMain)}${sourceLinkHtml}` : ""
    );

    const revFmt = fmtMillionsUsd(company?.fy2025_revenue_usd_millions);
    setOptionalHtml("#fact-fy2025-revenue", revFmt ? `${esc(revFmt)}${sourceLinkHtml}` : "");

    const netLossFmt = fmtMillionsUsd(company?.fy2025_net_loss_usd_millions);
    const netLossText = netLossFmt ? `${netLossFmt} net loss` : null;
    setOptionalHtml("#fact-fy2025-net-loss", netLossText ? `${esc(netLossText)}${sourceLinkHtml}` : "");

    setOptionalText("#fact-cik", company?.cik);

    const metricsGrid = $("#company-metrics-grid");
    if (metricsGrid) {
      const tiles = [
        employeesMain ? {
          kicker: "TOTAL EMPLOYEES",
          index: "05",
          value: employeesMain,
          sub: employeesSub,
          foot: "WORKFORCE / SEC"
        } : null,
        tickerDisplay ? {
          kicker: "TICKER / EXCHANGE",
          index: "06",
          value: tickerDisplay,
          sub: cleanText(company?.cik) ? `CIK ${cleanText(company.cik)}` : null,
          foot: "EQUITY / LISTING"
        } : null,
        hqVal ? {
          kicker: "HEADQUARTERS",
          index: "07",
          value: hqVal,
          sub: commonName,
          foot: "CORPORATE / HQ"
        } : null,
        (revFmt || netLossText) ? {
          kicker: "FY2025 FINANCIALS",
          index: "08",
          value: revFmt || netLossText,
          sub: revFmt && netLossText ? netLossText : null,
          foot: "FY2025 / FINANCIALS"
        } : null
      ].filter(Boolean);

      if (tiles.length) {
        metricsGrid.style.display = "";
        metricsGrid.innerHTML = tiles.map(t => `
          <article class="stat-card glass count-card">
            <div class="stat-top"><span>${esc(t.kicker)}</span><span class="stat-index">${esc(t.index)}</span></div>
            <strong class="count-value metric-tile-value">${esc(t.value)}</strong>
            ${t.sub ? `<p>${esc(t.sub)}</p>` : ""}
            <span class="stat-foot">
              <span>${esc(t.foot)}</span>
              ${sourceLinkHtml}
            </span>
          </article>
        `).join("");
      } else {
        metricsGrid.innerHTML = "";
        metricsGrid.style.display = "none";
      }
    }

    const segs = arr(first(DATA.business_segments, company?.business_segments, profile?.business_segments))
      .map(cleanText)
      .filter(Boolean);
    const segList = $("#segments-list");
    const segPanel = segList?.closest(".segment-panel");
    if (segList) {
      if (segs.length) {
        if (segPanel) segPanel.style.display = "";
        segList.innerHTML = segs.map(s => `<div class="segment-item"><span>${esc(s)}</span><span>SEGMENT</span></div>`).join("");
      } else if (segPanel) {
        segPanel.style.display = "none";
      }
    }

    const dates = [
      ...uniqueLeaders.map(x => x?.retrieved_at),
      ...facilities.map(x => x?.retrieved_at),
      ...filings.map(x => x?.retrieved_at),
      DATA.financials?.retrieved_at,
      DATA.retrieved_at,
      DATA.updated_at
    ].map(cleanText).filter(Boolean).sort();
    const stamp = cleanText(first(DATA.retrieved_at, DATA.updated_at, DATA.metadata?.retrieved_at, DATA.metadata?.updated_at, dates[dates.length - 1]));

    const updatedEl = $("#data-updated");
    if (updatedEl) {
      updatedEl.textContent = stamp ? `Dataset date · ${stamp}` : "";
      updatedEl.style.display = stamp ? "" : "none";
    }

    const footerSourceEl = $("#footer-source");
    if (footerSourceEl) {
      footerSourceEl.textContent = stamp ? `Data source: data.js · ${stamp}` : "";
      footerSourceEl.style.display = stamp ? "" : "none";
    }

    const provEl = $("#profile-source");
    if (provEl) {
      if (isSafeUrl(sourceUrl)) {
        const conf = cleanText(company?.confidence);
        const confPart = conf ? ` · CONFIDENCE: ${esc(conf.toUpperCase())}` : "";
        provEl.innerHTML = `PROFILE SOURCE · <a href="${esc(String(sourceUrl).trim())}" target="_blank" rel="noopener noreferrer" class="sec-source-link">Source ↗</a>${confPart}`;
        provEl.style.display = "";
      } else {
        provEl.innerHTML = "";
        provEl.style.display = "none";
      }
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
    const company = cleanText(first(p?.company, p?.organization, DATA.company?.common_name, DATA.company?.name, DATA.financials?.company));
    const about = cleanText(first(p?.bio_short, p?.bio, p?.description, p?.summary));
    const roleCat = cleanText(first(p?.role_category, p?.department, p?.team, p?.category));
    const tierText = isPresent(p?.tier) ? `Tier ${cleanText(p.tier)}` : null;
    const govBadges = [
      p?.is_board ? "Board Director" : null,
      p?.is_executive ? "Executive Officer" : null,
      tierText,
      roleCat
    ].filter(Boolean).join(" · ");

    const photo = photoEntryFor(p);
    const avatarHtml = renderAvatarHtml(p, "drawer-avatar-wrap", "drawer-avatar-img");
    const creditHtml = photo?.credit
      ? `<div class="drawer-photo-credit">PHOTO CREDIT · ${esc(photo.credit)}</div>`
      : "";

    const eduList = arr(p?.education).map(cleanText).filter(Boolean);
    const careerList = arr(first(p?.career, p?.career_history, p?.roles));
    const directUrl = cleanText(first(p?.linkedin_profile_url, p?.linkedin_url, p?.linkedin));
    const searchUrl = cleanText(first(p?.linkedin_search_url));
    const finalHref = isSafeUrl(directUrl) ? directUrl : (isSafeUrl(searchUrl) ? searchUrl : null);
    const sourceUrl = cleanText(first(p?.source_url, p?.url));

    const careerHtml = careerList.length ? careerList.map(r => {
      const org = cleanText(first(r?.org, r?.company));
      const rTitle = cleanText(first(r?.title, r?.role, r?.position));
      const yr = formatCareerRoleYears(r);
      const labelMain = [org ? `<strong>${esc(org)}</strong>` : null, rTitle ? esc(rTitle) : null].filter(Boolean).join(" — ");
      if (!labelMain && !yr.text) return null;
      return `<div class="drawer-career-item">${labelMain}${yr.text ? ` <small class="drawer-meta-inline">(${esc(yr.text)})</small>` : ""}</div>`;
    }).filter(Boolean).join("") : "";

    $("#drawer-content").innerHTML = `
      ${avatarHtml}
      ${creditHtml}
      <h3 class="drawer-name">${esc(name)}</h3>
      ${role ? `<div class="drawer-role">${esc(role)}</div>` : ""}
      ${company ? `<div class="drawer-section"><label>ORGANIZATION</label><p>${esc(company)}</p></div>` : ""}
      ${govBadges ? `<div class="drawer-section"><label>GOVERNANCE / TIER</label><p>${esc(govBadges)}</p></div>` : ""}
      ${about ? `<div class="drawer-section"><label>PROFILE / BIO</label><p>${esc(about)}</p></div>` : ""}
      ${eduList.length ? `<div class="drawer-section"><label>EDUCATION</label><p>${eduList.map(e => esc(e)).join("<br>")}</p></div>` : ""}
      ${careerHtml ? `<div class="drawer-section"><label>CAREER ROLES</label><div class="drawer-career-list">${careerHtml}</div></div>` : ""}
      ${isSafeUrl(sourceUrl) ? `<div class="drawer-section"><label>SOURCE</label><p><a href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer" class="drawer-inline-link">Source ↗</a></p></div>` : ""}
      ${finalHref ? `<a class="drawer-link" target="_blank" rel="noopener noreferrer" href="${esc(finalHref)}">${isSafeUrl(directUrl) ? "OPEN LINKEDIN PROFILE ↗" : "SEARCH LINKEDIN ↗"}</a>` : ""}`;

    document.body.classList.add("drawer-open");
    $("#profile-drawer").setAttribute("aria-hidden", "false");
  }

  function closeDrawer() {
    document.body.classList.remove("drawer-open");
    $("#profile-drawer").setAttribute("aria-hidden", "true");
  }

  function renderLeadership() {
    const leaderCount = first(kpis.leaders, uniqueLeaders.length);
    if ($("#leader-count-label")) $("#leader-count-label").textContent = `${leaderCount} RECORDS`;
    const dir = $("#people-directory");
    const drawDirectory = filter => {
      const q = String(filter || "").toLowerCase();
      const list = uniqueLeaders.filter(p =>
        `${nameOf(p)} ${personRole(p) || ""} ${p?.role_category || ""} ${p?.department || ""} ${p?.bio_short || ""}`
          .toLowerCase()
          .includes(q)
      );
      if (!dir) return;
      dir.innerHTML = list.length
        ? list.map(p => {
            const r = personRole(p);
            return `<div class="person-row" data-person="${esc(first(p?.id, p?.person_id, nameOf(p)))}">${renderAvatarHtml(p, "avatar", "leader-photo-img")}<div class="person-meta"><strong>${esc(nameOf(p))}</strong>${r ? `<small>${esc(r)}</small>` : ""}</div><span class="row-arrow">↗</span></div>`;
          }).join("")
        : '<div class="empty-state">No matching people.</div>';
      $$(".person-row", dir).forEach((row, i) => row.addEventListener("click", () => openPerson(list[i])));
    };
    drawDirectory("");
    $("#people-filter")?.addEventListener("input", debounce(e => drawDirectory(e.target.value), 80));

    const container = $("#org-chart");
    if (!container || !uniqueLeaders.length) return;
    const width = Math.max(container.clientWidth, 500), height = 280, centerX = width / 2, centerY = height / 2;
    const sorted = uniqueLeaders.slice(0, 32);
    const root = sorted.find(p => p?.is_ceo || String(p?.role_category).toUpperCase() === "CEO" || /chief executive|ceo/i.test(personRole(p) || "")) || sorted[0];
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
        : `<circle r="${r}"/><text y="3" class="org-ini-text">${ini}</text>`;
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
    if (!host) return;

    if (!hasLeaderRoles && !flatCareers.length) {
      if (axis) axis.innerHTML = "";
      host.innerHTML = '<div class="empty-state">No career records in data.js.</div>';
      return;
    }

    const rawEntries = hasLeaderRoles
      ? groupedByLeader.flatMap(g => g.roles.map(r => ({ ...r, person_name: g.name })))
      : flatCareers.map(r => ({ ...r, person_name: cleanText(first(r?.person_name, r?.person, r?.name)) || "Leader" }));

    const enriched = rawEntries.map(r => {
      const org = cleanText(first(r?.org, r?.company));
      const roleTitle = cleanText(first(r?.title, r?.role, r?.position));
      const yr = formatCareerRoleYears(r);
      const label = [org, roleTitle].filter(Boolean).join(" — ") || "Role";
      return {
        person: cleanText(r?.person_name) || "Leader",
        org,
        roleTitle,
        label,
        yearText: yr.text,
        startYear: yr.startYear,
        endYear: yr.endYear,
        hasYears: yr.hasYears
      };
    });

    const dated = enriched.filter(e => e.hasYears && typeof e.startYear === "number" && typeof e.endYear === "number");
    const undated = enriched.filter(e => !e.hasYears);

    let minYear = null;
    let maxYear = null;
    if (dated.length) {
      minYear = Math.min(...dated.map(e => e.startYear));
      maxYear = Math.max(...dated.map(e => e.endYear));
      if (minYear === maxYear) {
        maxYear = minYear + 1;
      }
      if (axis) {
        const midYear = Math.round((minYear + maxYear) / 2);
        axis.innerHTML = `<span>${minYear}</span><span>${midYear}</span><span>${maxYear}</span>`;
      }
    } else if (axis) {
      axis.innerHTML = "";
    }

    const datedHtml = dated.map(e => {
      const span = Math.max(1, maxYear - minYear);
      const leftPct = Math.max(0, Math.min(98, ((e.startYear - minYear) / span) * 100));
      const widthPct = Math.max(2.5, Math.min(100 - leftPct, ((Math.max(e.startYear + 0.5, e.endYear) - e.startYear) / span) * 100));
      const badgeText = e.yearText ? `${e.label} (${e.yearText})` : e.label;
      return `
        <div class="career-row">
          <div class="career-person" title="${esc(e.person)}">${esc(e.person)}</div>
          <div class="career-track">
            <div class="career-bar" style="left:${leftPct}%;width:${widthPct}%" title="${esc(badgeText)}">
              <span>${esc(badgeText)}</span>
            </div>
          </div>
        </div>`;
    }).join("");

    const undatedHtml = undated.length
      ? `<div class="career-undated-group">
          ${undated.map(e => `
            <div class="career-row career-row-undated">
              <div class="career-person" title="${esc(e.person)}">${esc(e.person)}</div>
              <div class="career-undated-item">
                <span>${e.org ? `<strong>${esc(e.org)}</strong>` : ""}${e.org && e.roleTitle ? " — " : ""}${e.roleTitle ? esc(e.roleTitle) : ""}</span>
                ${e.yearText ? `<small class="career-year-tag">${esc(e.yearText)}</small>` : ""}
              </div>
            </div>`).join("")}
        </div>`
      : "";

    host.innerHTML = (datedHtml + undatedHtml) || '<div class="empty-state">No career records in data.js.</div>';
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
    if (typeof Chart !== "function") {
      destroyChart(id);
      showEmptyState(empty, "Chart library unavailable");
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
    renderAnalyticsCharts();
    renderExtraCharts();
  }

  function setupFilters() {
    const forms = [...new Set(filings.map(f => cleanText(first(f?.form, f?.form_type, f?.type))).filter(Boolean))].sort();
    forms.forEach(f => $("#form-filter")?.insertAdjacentHTML("beforeend", `<option value="${esc(f)}">${esc(f)}</option>`));
    const types = [...new Set(facilities.map(siteType).filter(Boolean))].sort();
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

    filteredFilings = applyDateFilter(filings).filter(f => formMode === "all" || cleanText(first(f?.form, f?.form_type, f?.type)) === formMode);
    filteredFacilities = facilities.filter(f => siteMode === "all" || siteType(f) === siteMode);

    if ($("#kpi-filings")) $("#kpi-filings").textContent = fmtNum(!filtered && kpis.filings !== undefined ? kpis.filings : filteredFilings.length) || "0";
    if ($("#kpi-leaders")) $("#kpi-leaders").textContent = fmtNum(first(kpis.leaders, uniqueLeaders.length)) || "0";
    if ($("#kpi-sites")) $("#kpi-sites").textContent = fmtNum(siteMode === "all" && kpis.sites !== undefined ? kpis.sites : filteredFacilities.length) || "0";
    if ($("#kpi-links")) $("#kpi-links").textContent = fmtNum(first(kpis.network_links, links.length)) || "0";
  }

  function renderAnalyticsCharts() {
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
        const form = cleanText(first(f?.form, f?.form_type, f?.type)) || "Other";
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
      const form = cleanText(r.form) || "Other";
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
        const k = cleanText(first(f?.form, f?.form_type, f?.type)) || "Other";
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
    const finLabels = finSeries.map(x => cleanText(first(x?.period, x?.year, x?.fiscal_year)) || "");
    const revValues = finSeries.map(x => {
      const v = first(x?.revenue, x?.total_revenue);
      return isPresent(v) ? Number(v) : null;
    });
    const niValues = finSeries.map(x => {
      const v = first(x?.net_income, x?.net_loss, x?.netLoss);
      return isPresent(v) ? Number(v) : null;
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
              callback: v => fmtCurrency(v) || ""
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
        const k = cleanText(first(p?.role_category, p?.category, p?.level, p?.function, p?.department)) || "Other";
        roleObj[k] = (roleObj[k] || 0) + 1;
      });
    }
    const roleEntries = Object.entries(roleObj).filter(([, v]) => Number(v) > 0);
    makeChart(
      "leadership-chart",
      "#leadership-chart",
      "doughnut",
      {
        labels: roleEntries.map(([k]) => prettyLabel(k) || k),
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
        labels: bveEntries.map(([k]) => prettyLabel(k) || k),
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
        if (k) siteTypeObj[k] = (siteTypeObj[k] || 0) + 1;
      });
    }
    const siteTypeEntries = Object.entries(siteTypeObj).filter(([, v]) => Number(v) > 0).sort((a, b) => b[1] - a[1]);
    makeChart(
      "facilities-chart",
      "#facilities-chart",
      "bar",
      {
        labels: siteTypeEntries.map(([k]) => prettyLabel(k) || k),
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
        if (k) siteStateObj[k] = (siteStateObj[k] || 0) + 1;
      });
    }
    const siteStateEntries = Object.entries(siteStateObj).filter(([, v]) => Number(v) > 0).sort((a, b) => b[1] - a[1]);
    makeChart(
      "facilities-state-chart",
      "#facilities-state-chart",
      "bar",
      {
        labels: siteStateEntries.map(([k]) => prettyLabel(k) || k),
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
        const k = cleanText(first(l?.relationship_type, l?.type, l?.relationship)) || "Other";
        linkTypeObj[k] = (linkTypeObj[k] || 0) + 1;
      });
    }
    const linkTypeEntries = Object.entries(linkTypeObj).filter(([, v]) => Number(v) > 0).sort((a, b) => b[1] - a[1]);
    makeChart(
      "network-type-chart",
      "#network-type-chart",
      "doughnut",
      {
        labels: linkTypeEntries.map(([k]) => prettyLabel(k) || k),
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

    if ($("#quality-high")) $("#quality-high").textContent = fmtNum(high) || "0";
    if ($("#quality-other")) $("#quality-other").textContent = fmtNum(other) || "0";
    if ($("#quality-review")) $("#quality-review").textContent = fmtNum(review) || "0";
    if ($("#quality-total")) $("#quality-total").textContent = fmtNum(total) || "0";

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
    renderAnalyticsCharts();
    renderExtraCharts();
  }

  function endpointId(value) {
    if (value && typeof value === "object") return String(first(value.id, value.slug, value.name, ""));
    return String(value ?? "");
  }

  function renderTopEntities() {
    const host = $("#top-entities");
    if (!host) return;
    const precomputed = arr(analytics.top_connected_nodes);
    let top = [];
    if (precomputed.length) {
      top = precomputed.slice(0, 6).map(item => [
        String(first(item?.id, item?.name, "")),
        Number(item?.degree) || 0,
        cleanText(first(item?.name, item?.label, item?.id)) || "Entity"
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
    host.innerHTML = top.length
      ? top.map(([, n, displayLabel], i) => `<div class="rank-row"><span class="rank-num">0${i + 1}</span><span class="rank-name">${esc(displayLabel)}</span><span class="rank-value">${n}</span><div class="rank-track"><i style="width:${n / max * 100}%"></i></div></div>`).join("")
      : '<div class="empty-state">No data</div>';
  }

  function renderInsights() {
    const host = $("#insights-panel");
    if (!host) return;
    const valid = insights.map(i => ({
      title: cleanText(first(i?.title, i?.heading, i?.type)) || "Observation",
      text: cleanText(first(i?.text, i?.description, i?.insight, i?.summary)),
      meta: cleanText(first(i?.category, i?.confidence, i?.source))
    })).filter(i => i.text);

    host.innerHTML = valid.length
      ? valid.map(i => `<div class="insight-item"><strong>${esc(i.title)}</strong><p>${esc(i.text)}</p>${i.meta ? `<small>${esc(i.meta)}</small>` : ""}</div>`).join("")
      : '<div class="empty-state">No AI insights supplied in data.js.</div>';
  }

  function renderExtraCharts() {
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
          labels: entries.map(([k]) => prettyLabel(k) || k),
          datasets: [{ label: "Subsidiaries", data: entries.map(([, v]) => Number(v) || 0), backgroundColor: palette[1], borderRadius: 4 }]
        },
        { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } }
      );
    } else {
      const groups = {};
      programs.forEach(p => {
        const k = cleanText(first(p?.category, p?.type)) || "Other";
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

  function retryChartsOnceOnWindowLoad() {
    if (chartLoadRetryDone) return;
    chartLoadRetryDone = true;
    if (typeof Chart === "function") {
      renderAnalyticsCharts();
      renderExtraCharts();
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
    const host = $("#network-graph");
    if (!host) return;
    if (!nodes.length || !window.d3) {
      host.innerHTML = '<div class="empty-state">No relationship records available.</div>';
      if ($("#network-count")) $("#network-count").textContent = `${nodes.length} NODES / ${links.length} LINKS`;
      return;
    }

    const rect = host.getBoundingClientRect();
    const width = Math.max(rect.width || host.clientWidth || 800, 320);
    const height = Math.max(rect.height || host.clientHeight || 490, 300);

    const nodeData = nodes.map((n, idx) => {
      const angle = (Math.PI * 2 * idx) / Math.max(nodes.length, 1);
      const radius = Math.min(width, height) * 0.28;
      return {
        ...n,
        id: String(first(n?.id, n?.slug, n?.label, n?.name)),
        displayLabel: nameOf(n),
        x: width / 2 + Math.cos(angle) * radius,
        y: height / 2 + Math.sin(angle) * radius
      };
    });
    const nodeIds = new Set(nodeData.map(n => n.id));
    const linkData = links
      .map(l => ({
        source: endpointId(first(l?.source, l?.from, l?.source_id)),
        target: endpointId(first(l?.target, l?.to, l?.target_id)),
        label: cleanText(l?.label) || "",
        start_date: cleanText(l?.start_date),
        source_url: cleanText(l?.source_url),
        confidence: cleanText(l?.confidence)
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
    link.filter(d => Boolean(d.label)).append("title").text(d => d.label);

    const edgeLabels = linkGroup.selectAll("text")
      .data(linkData.filter(d => Boolean(d.label)))
      .join("text")
      .attr("class", "network-edge-label")
      .text(d => d.label.length > 26 ? `${d.label.slice(0, 24)}…` : d.label);

    const node = g.append("g").selectAll("g").data(nodeData).join("g").attr("class", "network-node").call(
      d3.drag()
        .on("start", (e, d) => {
          if (!e.active && !document.hidden) networkSim?.alphaTarget(.25).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on("drag", (e, d) => {
          d.fx = e.x;
          d.fy = e.y;
        })
        .on("end", (e, d) => {
          if (!e.active) networkSim?.alphaTarget(0);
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
        .attr("x1", d => d.source.x ?? width / 2)
        .attr("y1", d => d.source.y ?? height / 2)
        .attr("x2", d => d.target.x ?? width / 2)
        .attr("y2", d => d.target.y ?? height / 2);
      edgeLabels
        .attr("x", d => ((d.source.x ?? width / 2) + (d.target.x ?? width / 2)) / 2)
        .attr("y", d => ((d.source.y ?? height / 2) + (d.target.y ?? height / 2)) / 2 - 4);
      node.attr("transform", d => `translate(${d.x ?? width / 2},${d.y ?? height / 2})`);
    };

    if (networkSim) networkSim.stop();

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

    for (let i = 0; i < 120; i++) {
      networkSim.tick();
    }
    renderPositions();

    networkInitialized = true;
    if ($("#network-count")) $("#network-count").textContent = `${nodeData.length} NODES / ${linkData.length} LINKS`;
    if (document.hidden || prefersReducedMotion()) {
      networkSim.stop();
    }
  }

  function resolveEntityNode(entity) {
    const id = cleanText(first(entity?.id, entity?.slug));
    const label = nameOf(entity);
    const matchedNode = nodes.find(n => {
      const nid = cleanText(first(n?.id, n?.slug));
      const nlabel = cleanText(first(n?.label, n?.name));
      return (id && nid && nid.toLowerCase() === id.toLowerCase()) ||
        (label && nlabel && nlabel.toLowerCase() === label.toLowerCase());
    });
    const matchedSub = subsidiaries.find(s => {
      const sname = cleanText(s?.name);
      return (label && sname && sname.toLowerCase() === label.toLowerCase()) ||
        (matchedNode && sname && nameOf(matchedNode).toLowerCase() === sname.toLowerCase());
    });
    return {
      ...(matchedSub || {}),
      ...(matchedNode || {}),
      ...(entity || {})
    };
  }

  function openEntity(entity, activeLinks = []) {
    const merged = resolveEntityNode(entity);
    const id = cleanText(first(merged?.id, merged?.slug));
    const displayName = nameOf(merged);
    const entityType = prettyLabel(first(merged?.type, merged?.category));
    const description = cleanText(first(merged?.description, merged?.summary));
    const year = cleanText(first(merged?.year, merged?.founded_year, merged?.established_year));
    const jurisdiction = cleanText(merged?.jurisdiction);
    const sourceUrl = cleanText(first(merged?.source_url, merged?.url));

    const coordPart = hasCoordinates(merged)
      ? `${Number(first(merged?.latitude, merged?.lat, merged?.coordinates?.lat)).toFixed(4)}, ${Number(first(merged?.longitude, merged?.lng, merged?.lon, merged?.coordinates?.lng)).toFixed(4)}`
      : null;

    const connected = activeLinks.filter(l => {
      const s = typeof l.source === "object" ? l.source.id : l.source;
      const t = typeof l.target === "object" ? l.target.id : l.target;
      return id && (s === id || t === id);
    });

    const relHtml = connected.length
      ? `<div class="drawer-section"><label>DOCUMENTED RELATIONSHIPS</label><p>${connected.map(l => {
          const s = typeof l.source === "object" ? (l.source.displayLabel || l.source.id) : l.source;
          const t = typeof l.target === "object" ? (l.target.displayLabel || l.target.id) : l.target;
          const relLabel = cleanText(l.label);
          return `${esc(s)} → ${esc(t)}${relLabel ? `: <strong>${esc(relLabel)}</strong>` : ""}${l.start_date ? ` (${esc(l.start_date)})` : ""}`;
        }).join("<br>")}</p></div>`
      : "";

    $("#drawer-content").innerHTML = `
      <div class="drawer-avatar-wrap">◇</div>
      <h3 class="drawer-name">${esc(displayName)}</h3>
      ${entityType ? `<div class="drawer-role">${esc(entityType)}</div>` : ""}
      ${description ? `<div class="drawer-section"><label>DESCRIPTION</label><p>${esc(description)}</p></div>` : ""}
      ${year ? `<div class="drawer-section"><label>YEAR</label><p>${esc(year)}</p></div>` : ""}
      ${jurisdiction ? `<div class="drawer-section"><label>JURISDICTION</label><p>${esc(jurisdiction)}</p></div>` : ""}
      ${coordPart ? `<div class="drawer-section"><label>COORDINATES</label><p>${esc(coordPart)}</p></div>` : ""}
      ${id ? `<div class="drawer-section"><label>IDENTIFIER</label><p>${esc(id)}</p></div>` : ""}
      ${relHtml}
      ${isSafeUrl(sourceUrl) ? `<div class="drawer-section"><label>SOURCE</label><p><a href="${esc(sourceUrl)}" target="_blank" rel="noopener noreferrer" class="drawer-inline-link">Source ↗</a></p></div>` : ""}`;

    document.body.classList.add("drawer-open");
    $("#profile-drawer").setAttribute("aria-hidden", "false");
  }

  function initLeafletMap(listToPlot = facilities) {
    const mapEl = $("#facility-map");
    if (!mapEl || !window.L) return;

    const validSites = arr(listToPlot).filter(hasCoordinates);
    if (!validSites.length) {
      if (mapInstance) {
        mapInstance.remove();
        mapInstance = null;
        mapLayer = null;
        mapInitialized = false;
      }
      mapEl.innerHTML = '<div class="map-fallback">No mapped coordinates available for selected sites.</div>';
      return;
    }

    if (!mapInitialized || !mapInstance) {
      mapEl.innerHTML = "";
      mapInstance = L.map("facility-map", { scrollWheelZoom: false, zoomControl: true }).setView([30, -98], 4);
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}", {
        attribution: "Tiles © Esri, HERE, Garmin, OpenStreetMap contributors",
        subdomains: "abcd",
        maxZoom: 19
      }).addTo(mapInstance);
      mapLayer = typeof L.markerClusterGroup === "function"
        ? L.markerClusterGroup({ showCoverageOnHover: false, zoomToBoundsOnClick: true, spiderfyOnMaxZoom: true })
        : L.layerGroup();
      mapInstance.addLayer(mapLayer);
      mapInitialized = true;
    } else if (mapLayer) {
      mapLayer.clearLayers();
    }

    const coords = [];
    validSites.forEach(f => {
      const lat = Number(first(f?.latitude, f?.lat, f?.coordinates?.lat));
      const lng = Number(first(f?.longitude, f?.lng, f?.lon, f?.coordinates?.lng));
      coords.push([lat, lng]);
      const icon = L.divIcon({
        className: "",
        html: `<div class="silver-marker" style="width:14px;height:14px;${needsReview(f) ? "opacity:.65;" : ""}"></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7]
      });
      const st = siteType(f);
      const popupLines = [`<strong>${esc(nameOf(f))}</strong>`];
      if (st) popupLines.push(esc(st));
      if (needsReview(f)) popupLines.push("Needs review");
      const marker = L.marker([lat, lng], { icon }).bindPopup(popupLines.join("<br>"));
      marker.on("click", () => openEntity(f));
      mapLayer.addLayer(marker);
    });

    if (coords.length === 1) {
      mapInstance.setView(coords[0], 9);
    } else if (coords.length > 1) {
      const bounds = L.latLngBounds(coords);
      mapInstance.fitBounds(bounds.pad(0.25), { maxZoom: 11 });
    }

    setTimeout(() => mapInstance && mapInstance.invalidateSize(), 60);
  }

  function renderLocations() {
    const siteCount = first(kpis.sites, facilities.length);
    if ($("#facility-count")) $("#facility-count").textContent = `${siteCount} SITES`;
    const host = $("#facility-list");
    const draw = filter => {
      const q = String(filter || "").toLowerCase();
      const list = facilities.filter(f => `${nameOf(f)} ${siteType(f) || ""} ${stateOf(f) || ""} ${first(f?.city, "")}`.toLowerCase().includes(q));
      if (host) {
        host.innerHTML = list.length
          ? list.map((f, i) => {
              const metaParts = [siteType(f), [cleanText(f?.city), stateOf(f)].filter(Boolean).join(", ") || null].filter(Boolean);
              return `<div class="facility-row" data-facility="${i}"><div class="avatar">⌖</div><div class="facility-meta"><strong>${esc(nameOf(f))}</strong>${metaParts.length ? `<small>${esc(metaParts.join(" · "))}</small>` : ""}</div>${needsReview(f) ? '<span class="review-badge">REVIEW</span>' : '<span class="row-arrow">↗</span>'}</div>`;
            }).join("")
          : '<div class="empty-state">No matching facility records.</div>';
        $$(".facility-row", host).forEach(row => row.addEventListener("click", () => {
          const f = list[Number(row.dataset.facility)];
          if (hasCoordinates(f)) {
            initLeafletMap(facilities);
            if (mapInstance) {
              mapInstance.setView([Number(first(f?.latitude, f?.lat, f?.coordinates?.lat)), Number(first(f?.longitude, f?.lng, f?.lon, f?.coordinates?.lng))], 12);
            }
          }
          openEntity(f);
        }));
      }
      initLeafletMap(list.length ? list : facilities);
    };
    draw("");
    $("#facility-filter")?.addEventListener("input", debounce(e => draw(e.target.value), 80));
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
    if (!o) return;
    o.classList.add("open");
    o.setAttribute("aria-hidden", "false");
    const input = $("#command-input");
    if (input) input.value = "";
    renderCommand("");
    setTimeout(() => $("#command-input")?.focus(), 30);
  }

  function closeCommand() {
    const o = $("#command-overlay");
    if (!o) return;
    o.classList.remove("open");
    o.setAttribute("aria-hidden", "true");
  }

  function renderCommand(q) {
    const resultsEl = $("#command-results");
    if (!resultsEl) return;
    const results = commandItems.filter(x => `${x.label} ${x.type}`.toLowerCase().includes(String(q || "").toLowerCase())).slice(0, 12);
    selectedCommand = 0;
    resultsEl.innerHTML = results.length
      ? results.map((r, i) => `<div class="command-result ${i === 0 ? "selected" : ""}" data-index="${i}"><span>${esc(r.label)}</span><small>${r.type}</small></div>`).join("")
      : '<div class="command-hint">No matching records.</div>';
    $$(".command-result", resultsEl).forEach((el, i) => el.addEventListener("click", () => runCommand(results[i])));
    resultsEl.dataset.count = String(results.length);
    resultsEl._results = results;
  }

  function runCommand(item) {
    if (!item) return;
    closeCommand();
    if (item.href) location.hash = item.href;
    else if (item.action) item.action();
  }

  function commandKey(e) {
    const results = $("#command-results")?._results || [];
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

    window.addEventListener("load", retryChartsOnceOnWindowLoad, { once: true });

    window.addEventListener("resize", debounce(() => {
      if (mapInstance) mapInstance.invalidateSize();
      if (networkInitialized) runSection("network-resize", initNetworkGraph);
      if (typeof Chart === "function") {
        runSection("analytics-resize", renderAnalyticsCharts);
        runSection("charts-resize", renderExtraCharts);
      }
    }, 180));

    if ("IntersectionObserver" in window) {
      const sectionObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          const el = entry.target;
          const id = el.id;
          el.classList.toggle("offscreen", !entry.isIntersecting);

          if (id === "network") {
            networkVisible = entry.isIntersecting;
            if (entry.isIntersecting) {
              runSection("network-visible", initNetworkGraph);
            } else {
              networkSim?.stop();
            }
          }
          if (id === "locations" && entry.isIntersecting) {
            runSection("locations-visible", () => {
              if (!mapInitialized) initLeafletMap();
              if (mapInstance) mapInstance.invalidateSize();
            });
          }
        });
      }, { rootMargin: "160px 0px" });

      $$(".section[id]").forEach(s => sectionObserver.observe(s));
    }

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
      const lbl = $("#theme-toggle .theme-label");
      if (lbl) lbl.textContent = next === "dark" ? "Pearl" : "Dark";
      renderAnalyticsCharts();
      renderExtraCharts();
      showToast(next === "dark" ? "Obsidian theme enabled" : "Pearl theme enabled");
    });
    $("#search-open")?.addEventListener("click", openCommand);
    $("#command-input")?.addEventListener("input", debounce(e => renderCommand(e.target.value), 60));
    $("#command-input")?.addEventListener("keydown", commandKey);
    $("#command-overlay")?.addEventListener("click", e => { if (e.target.id === "command-overlay") closeCommand(); });
    $("#drawer-close")?.addEventListener("click", closeDrawer);
    $("#scrim")?.addEventListener("click", closeDrawer);
    $("#mobile-menu")?.addEventListener("click", () => $(".main-nav")?.classList.toggle("open"));
    $$(".nav-link").forEach(a => a.addEventListener("click", () => {
      $$(".nav-link").forEach(x => x.classList.remove("active"));
      a.classList.add("active");
      $(".main-nav")?.classList.remove("open");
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
      initNetworkGraph();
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
    runSection("network", initNetworkGraph);
    runSection("locations", renderLocations);
    runSection("commandIndex", buildCommandIndex);
    runSection("ui", setupUI);
    runSection("observers", setupVisibilityAndObservers);
    if (!window.SPACEX_DATA) showToast("data.js not found — displaying empty data states");
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();