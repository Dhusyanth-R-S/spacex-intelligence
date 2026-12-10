(() => {
  "use strict";
  const DATA = window.SPACEX_DATA || {};
  const $ = (s, root=document) => root.querySelector(s);
  const $$ = (s, root=document) => [...root.querySelectorAll(s)];
  const first = (...values) => values.find(v => v !== undefined && v !== null && v !== "");
  const arr = value => Array.isArray(value) ? value : [];
  const val = value => {
    if (value === null || value === undefined || value === "") return "Not available";
    if (typeof value === "object") return first(value.value, value.name, value.label, value.title, "Not available");
    return value;
  };
  const unwrap = x => x && typeof x === "object" && "value" in x ? x.value : x;
  const nameOf = x => String(first(x?.name, x?.full_name, x?.person_name, x?.entity_name, x?.title, "Not available"));
  const dateOf = x => first(x?.date, x?.filed_at, x?.filing_date, x?.start_date, x?.from, x?.year);
  const fmtNum = n => Number.isFinite(Number(n)) ? Number(n).toLocaleString() : "Not available";
  const records = DATA.records || {};
  const analytics = DATA.analytics || {};
  const people = arr(first(DATA.leadership, DATA.people, records.leadership, records.people, analytics.leadership?.people, analytics.leadership));
  const facilities = arr(first(DATA.locations, DATA.facilities, records.locations, records.facilities, analytics.facilities?.items, analytics.facilities));
  const network = DATA.network || records.network || {};
  const nodes = arr(first(network.nodes, DATA.network_nodes, records.network_nodes));
  const links = arr(first(network.links, DATA.network_links, records.network_links));
  const filings = arr(first(analytics.filings, analytics.sec_filings, DATA.filings, records.filings));
  const programs = arr(first(DATA.products_and_programs, DATA.products, records.products, DATA.programs));
  const careers = arr(first(DATA.careers, DATA.career_history, records.careers));
  const insights = arr(first(DATA.insights, analytics.insights));
  const profile = DATA.company || DATA.company_profile || DATA.profile || {};
  const charts = {};
  let mapInstance = null, mapCluster = null, networkSim = null, commandItems = [], selectedCommand = 0;
  let filteredFilings = filings.slice(), filteredFacilities = facilities.slice();

  function showToast(message) {
    const el = $("#toast"); el.textContent = message; el.classList.add("show");
    clearTimeout(showToast.timer); showToast.timer = setTimeout(() => el.classList.remove("show"), 2400);
  }
  function setText(id, value) { const el = $(id); if (el) el.textContent = val(value); }
  function fieldValue(key) { return val(first(profile[key], DATA[key])); }
  function uniquePeople(list) {
    const seen = new Set();
    return list.filter(p => { const key = String(first(p.id, p.person_id, nameOf(p))).toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; });
  }
  const uniqueLeaders = uniquePeople(people);
  const confidenceOf = item => String(first(item.confidence, item.source?.confidence, item.provenance?.confidence, "unverified")).toLowerCase();
  const needsReview = item => item.needs_review === true || item.review_required === true || ["low","unverified","unknown"].includes(confidenceOf(item)) || item.status === "needs_review";
  const hasCoordinates = f => Number.isFinite(Number(first(f.latitude, f.lat, f.coordinates?.lat))) && Number.isFinite(Number(first(f.longitude, f.lng, f.lon, f.coordinates?.lng)));
  const siteType = f => String(first(f.type, f.site_type, f.category, "Not available"));
  const stateOf = f => String(first(f.state, f.region, f.province, "Not available"));

  function renderOverview() {
    const stats = [
      ["filings", filings.length], ["leaders", uniqueLeaders.length],
      ["sites", facilities.length], ["links", links.length]
    ];
    stats.forEach(([key, count]) => {
      const el = $(`[data-count="${key}"]`);
      if (el) { el.dataset.target = String(count); el.textContent = "0"; }
    });
    setText("#fact-name", fieldValue("name"));
    setText("#fact-legal", fieldValue("legal_name"));
    setText("#fact-founded", fieldValue("founded"));
    setText("#fact-founder", fieldValue("founder"));
    setText("#fact-hq", fieldValue("headquarters"));
    setText("#fact-tagline", fieldValue("tagline"));
    setText("#fact-mission", fieldValue("mission"));
    const segs = arr(first(DATA.business_segments, profile.business_segments));
    $("#segments-list").innerHTML = segs.length ? segs.map(s => `<div class="segment-item"><span>${esc(val(s))}</span><span>SEGMENT</span></div>`).join("") : '<div class="empty-state">No segment records in data.js.</div>';
    const stamp = first(DATA.retrieved_at, DATA.updated_at, DATA.metadata?.retrieved_at, DATA.metadata?.updated_at);
    setText("#data-updated", stamp ? `Dataset date · ${stamp}` : "Dataset date · Not available");
    setText("#footer-source", stamp ? `Data source: data.js · ${stamp}` : "Data source: data.js · Not available");
    const provenance = first(profile.name?.source_url, DATA.source_url, DATA.metadata?.source_url);
    $("#profile-source").textContent = provenance ? `PROFILE SOURCE · ${provenance}` : "Values are rendered from data.js. Missing values remain explicitly unavailable.";
    observeCounts();
  }
  function observeCounts() {
    const els = $$("[data-target]");
    if (!("IntersectionObserver" in window)) { els.forEach(e => e.textContent = e.dataset.target); return; }
    const io = new IntersectionObserver(entries => entries.forEach(entry => {
      if (!entry.isIntersecting || entry.target.dataset.done) return;
      const el = entry.target, target = Number(el.dataset.target) || 0, start = performance.now(), duration = 950;
      el.dataset.done = "1";
      const tick = now => { const p = Math.min((now-start)/duration,1); el.textContent = Math.round(target*(1-Math.pow(1-p,3))).toLocaleString(); if(p<1) requestAnimationFrame(tick); };
      requestAnimationFrame(tick); io.unobserve(el);
    }), {threshold:.25});
    els.forEach(e => io.observe(e));
  }
  function esc(s) { return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
  function initials(p) { return nameOf(p).split(/\s+/).filter(Boolean).slice(0,2).map(x=>x[0]).join("").toUpperCase() || "—"; }
  function personRole(p) { return first(p.title, p.role, p.position, p.function, "Not available"); }
  function profileUrl(p) { return first(p.linkedin_url, p.linkedin, p.profile_url, ""); }
  function openPerson(p) {
    const name = nameOf(p), role = personRole(p), company = first(p.company, p.organization, "Not available");
    const about = first(p.bio, p.description, p.summary, "Not available");
    const link = profileUrl(p);
    const query = encodeURIComponent(`${name} SpaceX LinkedIn`);
    $("#drawer-content").innerHTML = `
      <div class="drawer-avatar">${esc(initials(p))}</div>
      <h3 class="drawer-name">${esc(name)}</h3><div class="drawer-role">${esc(role)}</div>
      <div class="drawer-section"><label>ORGANIZATION</label><p>${esc(company)}</p></div>
      <div class="drawer-section"><label>PROFILE / BIO</label><p>${esc(about)}</p></div>
      <div class="drawer-section"><label>RECORD DETAILS</label><p>${esc(first(p.department, p.team, p.category, "Not available"))}</p></div>
      <a class="drawer-link" target="_blank" rel="noopener noreferrer" href="${esc(link || `https://www.linkedin.com/search/results/people/?keywords=${query}`)}">${link ? "OPEN LINKEDIN PROFILE ↗" : "SEARCH LINKEDIN ↗"}</a>`;
    document.body.classList.add("drawer-open"); $("#profile-drawer").setAttribute("aria-hidden","false");
  }
  function closeDrawer() { document.body.classList.remove("drawer-open"); $("#profile-drawer").setAttribute("aria-hidden","true"); }
  function renderLeadership() {
    $("#leader-count-label").textContent = `${uniqueLeaders.length} RECORDS`;
    const dir = $("#people-directory");
    const drawDirectory = filter => {
      const list = uniqueLeaders.filter(p => `${nameOf(p)} ${personRole(p)} ${p.department||""}`.toLowerCase().includes(filter.toLowerCase()));
      dir.innerHTML = list.length ? list.map((p,i)=>`<div class="person-row" data-person="${esc(first(p.id,p.person_id,nameOf(p)))}"><div class="avatar">${esc(initials(p))}</div><div class="person-meta"><strong>${esc(nameOf(p))}</strong><small>${esc(personRole(p))}</small></div><span class="row-arrow">↗</span></div>`).join("") : '<div class="empty-state">No matching people.</div>';
      $$(".person-row",dir).forEach((row,i)=>row.addEventListener("click",()=>openPerson(list[i])));
    };
    drawDirectory("");
    $("#people-filter").addEventListener("input", e => drawDirectory(e.target.value));
    const container = $("#org-chart");
    if (!uniqueLeaders.length) return;
    const width = Math.max(container.clientWidth,500), height=280, centerX=width/2, centerY=height/2;
    const sorted = uniqueLeaders.slice(0,32);
    const root = sorted.find(p => p.is_ceo || /chief executive|ceo/i.test(personRole(p))) || sorted[0];
    const rest = sorted.filter(p=>p!==root);
    const pos = [{p:root,x:centerX,y:height/2}];
    rest.forEach((p,i)=>{const a=(Math.PI*2*i/Math.max(rest.length,1))-(Math.PI/2);pos.push({p,x:centerX+Math.cos(a)*Math.min(width*.36,210),y:centerY+Math.sin(a)*100});});
    const lines=pos.slice(1).map(n=>`<line class="org-link" x1="${centerX}" y1="${centerY}" x2="${n.x}" y2="${n.y}"/>`).join("");
    const dots=pos.map((n,i)=>`<g class="org-node" data-index="${i}" transform="translate(${n.x},${n.y})"><circle r="${i===0?20:14}"/><text y="${i===0?34:27}">${esc(nameOf(n.p).split(" ")[0])}</text></g>`).join("");
    container.innerHTML=`<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Leadership constellation">${lines}${dots}</svg>`;
    $$(".org-node",container).forEach((node,i)=>node.addEventListener("click",()=>openPerson(pos[i].p)));
  }
  function renderCareers() {
    const rows = careers.length ? careers : uniqueLeaders.flatMap(p => arr(p.career_history || p.roles).map(r=>({...r,person_name:nameOf(p)})));
    const host=$("#career-timelines");
    if(!rows.length){host.innerHTML='<div class="empty-state">No career timeline records in data.js.</div>';return;}
    const dates=rows.flatMap(r=>[r.start_date,r.end_date,r.from,r.to,r.date]).filter(Boolean).map(x=>new Date(x).getTime()).filter(Number.isFinite);
    if(!dates.length){host.innerHTML='<div class="empty-state">Career records have no usable dates.</div>';return;}
    let min=Math.min(...dates),max=Math.max(...dates); if(min===max) max=min+86400000*365;
    const start=new Date(min),end=new Date(max);
    $("#career-axis").innerHTML=`<span>${start.getUTCFullYear()}</span><span>${new Date((min+max)/2).getUTCFullYear()}</span><span>${end.getUTCFullYear()}</span>`;
    host.innerHTML=rows.map(r=>{
      const s=new Date(first(r.start_date,r.from,r.date)).getTime(),e=new Date(first(r.end_date,r.to,r.start_date,r.from,r.date)).getTime();
      if(!Number.isFinite(s)) return "";
      const left=Math.max(0,(s-min)/(max-min)*100),width=Math.max(1.2,(Math.max(s,e)-s)/(max-min)*100);
      return `<div class="career-row"><div class="career-person">${esc(first(r.person_name,r.person,nameOf(r),"Not available"))}</div><div class="career-track"><div class="career-bar" style="left:${left}%;width:${Math.min(width,100-left)}%"><span>${esc(first(r.title,r.role,r.position,"Role"))}</span></div></div></div>`;
    }).join("") || '<div class="empty-state">No dated career records.</div>';
  }

  function destroyChart(id){if(charts[id]){charts[id].destroy();delete charts[id];}}
  const palette = ["#f2f4f7","#c0c4cc","#9299a4","#737b88","#555d6a","#d9dde4","#aab1bd","#818a98"];
  function chartBase(){return {responsive:true,maintainAspectRatio:false,plugins:{legend:{labels:{color:getComputedStyle(document.documentElement).getPropertyValue("--muted").trim()||"#8a8d94",boxWidth:8,boxHeight:8,usePointStyle:true,font:{family:"DM Mono",size:9}}},tooltip:{backgroundColor:"rgba(12,14,18,.94)",borderColor:"rgba(226,232,242,.25)",borderWidth:1,titleColor:"#f2f4f7",bodyColor:"#c0c4cc",padding:11,displayColors:true}},scales:{x:{ticks:{color:"#8a8d94",font:{size:9}},grid:{color:"rgba(192,196,204,.08)"}},y:{ticks:{color:"#8a8d94",font:{size:9}},grid:{color:"rgba(192,196,204,.10)"}}}};}
  function makeChart(id,canvas,type,data,options={}) {
    const emptyId = id === "filing-mix-chart" ? "mix-empty" : id.replace("-chart","-empty");
    const empty=$("#"+emptyId);
    const hasData=data.labels?.length && data.datasets?.some(d=>(d.data||[]).some(v=>v!==null&&v!==undefined));
    if(!hasData){destroyChart(id);if(empty)empty.classList.add("show");return;}
    if(empty)empty.classList.remove("show");
    destroyChart(id);
    if(!window.Chart || !$(canvas)) return;
    const opts={...chartBase(),...options};
    charts[id]=new Chart($(canvas),{type,data,options:opts});
  }
  function asDate(v){const d=new Date(v);return Number.isFinite(d.getTime())?d:null;}
  function applyDateFilter(list) {
    const mode=$("#date-filter").value, now=new Date();
    if(mode==="all")return list;
    const cutoff=new Date(now);
    if(mode==="12m")cutoff.setMonth(cutoff.getMonth()-12);
    if(mode==="36m")cutoff.setMonth(cutoff.getMonth()-36);
    if(mode==="ytd")cutoff.setMonth(0),cutoff.setDate(1),cutoff.setHours(0,0,0,0);
    return list.filter(x=>{const d=asDate(dateOf(x));return d && d>=cutoff && d<=now;});
  }
  function setupFilters() {
    const forms=[...new Set(filings.map(f=>String(first(f.form,f.form_type,f.type,"Not available"))))].sort();
    forms.forEach(f=>$("#form-filter").insertAdjacentHTML("beforeend",`<option value="${esc(f)}">${esc(f)}</option>`));
    const types=[...new Set(facilities.map(siteType))].sort();
    types.forEach(t=>$("#site-filter").insertAdjacentHTML("beforeend",`<option value="${esc(t)}">${esc(t)}</option>`));
    ["date-filter","form-filter","site-filter"].forEach(id=>$("#"+id).addEventListener("change",renderAnalytics));
    $("#reset-filters").addEventListener("click",()=>{$("#date-filter").value="all";$("#form-filter").value="all";$("#site-filter").value="all";renderAnalytics();});
  }
  function renderAnalytics() {
    filteredFilings=applyDateFilter(filings).filter(f=>$("#form-filter").value==="all"||String(first(f.form,f.form_type,f.type,"Not available"))===$("#form-filter").value);
    filteredFacilities=facilities.filter(f=>$("#site-filter").value==="all"||siteType(f)===$("#site-filter").value);
    $("#kpi-filings").textContent=fmtNum(filteredFilings.length);$("#kpi-leaders").textContent=fmtNum(uniqueLeaders.length);
    $("#kpi-sites").textContent=fmtNum(filteredFacilities.length);$("#kpi-links").textContent=fmtNum(links.length);
    const byMonth={};
    filteredFilings.forEach(f=>{const d=asDate(dateOf(f));if(!d)return;const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;const form=String(first(f.form,f.form_type,f.type,"Other"));(byMonth[key] ||= {})[form]=((byMonth[key]||{})[form]||0)+1;});
    const months=Object.keys(byMonth).sort(), forms=[...new Set(filteredFilings.map(f=>String(first(f.form,f.form_type,f.type,"Other"))))];
    makeChart("filings-chart","#filings-chart","bar",{labels:months,datasets:forms.map((form,i)=>({label:form,data:months.map(m=>byMonth[m][form]||0),backgroundColor:palette[i%palette.length],borderWidth:0,borderRadius:3}))},{scales:{x:{stacked:true},y:{stacked:true,beginAtZero:true}}});
    const mix={};filteredFilings.forEach(f=>{const k=String(first(f.form,f.form_type,f.type,"Other"));mix[k]=(mix[k]||0)+1;});
    makeChart("filing-mix-chart","#filing-mix-chart","doughnut",{labels:Object.keys(mix),datasets:[{data:Object.values(mix),backgroundColor:palette,borderColor:"rgba(10,12,15,.9)",borderWidth:2,hoverOffset:5}]},{cutout:"72%",plugins:{legend:{position:"bottom",labels:{color:"#8a8d94",boxWidth:7,font:{size:8}}}}});
    const fin=arr(first(analytics.financials,DATA.financials,records.financials));
    const years=[...new Set(fin.map(x=>String(first(x.year,x.fiscal_year,x.period,"Not available"))))].sort();
    const revenue=years.map(y=>{const x=fin.find(a=>String(first(a.year,a.fiscal_year,a.period,"Not available"))===y);return first(x?.revenue,x?.total_revenue,null);});
    const loss=years.map(y=>{const x=fin.find(a=>String(first(a.year,a.fiscal_year,a.period,"Not available"))===y);return first(x?.net_loss,x?.netLoss,null);});
    makeChart("financial-chart","#financial-chart","line",{labels:years,datasets:[{label:"Revenue",data:revenue,borderColor:"#f2f4f7",backgroundColor:"rgba(242,244,247,.08)",tension:.3,spanGaps:false},{label:"Net loss",data:loss,borderColor:"#9299a4",backgroundColor:"rgba(146,153,164,.08)",tension:.3,spanGaps:false}]});
    const leadershipGroups={};uniqueLeaders.forEach(p=>{const k=String(first(p.category,p.level,p.function,p.department,"Not classified"));leadershipGroups[k]=(leadershipGroups[k]||0)+1;});
    makeChart("leadership-chart","#leadership-chart","doughnut",{labels:Object.keys(leadershipGroups),datasets:[{data:Object.values(leadershipGroups),backgroundColor:palette,borderWidth:1,borderColor:"rgba(10,12,15,.8)"}]},{cutout:"65%",plugins:{legend:{position:"bottom"}}});
    const siteGroups={};filteredFacilities.forEach(f=>{const k=`${siteType(f)} / ${stateOf(f)}`;siteGroups[k]=(siteGroups[k]||0)+1;});
    const siteEntries=Object.entries(siteGroups).sort((a,b)=>b[1]-a[1]).slice(0,12);
    makeChart("facilities-chart","#facilities-chart","bar",{labels:siteEntries.map(x=>x[0]),datasets:[{label:"Facilities",data:siteEntries.map(x=>x[1]),backgroundColor:palette[1],borderRadius:4}]},{indexAxis:"y",plugins:{legend:{display:false}},scales:{x:{beginAtZero:true},y:{ticks:{font:{size:8}}}}});
    const linkTypes={};links.forEach(l=>{const k=String(first(l.type,l.relationship,l.label,"Unclassified"));linkTypes[k]=(linkTypes[k]||0)+1;});
    makeChart("network-type-chart","#network-type-chart","doughnut",{labels:Object.keys(linkTypes),datasets:[{data:Object.values(linkTypes),backgroundColor:palette,borderWidth:1,borderColor:"rgba(10,12,15,.8)"}]},{cutout:"68%",plugins:{legend:{position:"bottom"}}});
    renderTopEntities();
    renderQuality();
    renderInsights();
    renderExtraCharts();
  }
  function endpointId(value) {
    if (value && typeof value === "object") return String(first(value.id, value.slug, value.name, ""));
    return String(value ?? "");
  }
  function renderTopEntities() {
    const degree={};
    links.forEach(l=>{const a=endpointId(first(l.source,l.from,l.source_id)),b=endpointId(first(l.target,l.to,l.target_id));if(a)degree[a]=(degree[a]||0)+1;if(b)degree[b]=(degree[b]||0)+1;});
    const label=id=>{const n=nodes.find(n=>String(first(n.id,n.slug,n.name))===id);return n?nameOf(n):id;};
    const top=Object.entries(degree).sort((a,b)=>b[1]-a[1]).slice(0,6), max=top[0]?.[1]||1;
    $("#top-entities").innerHTML=top.length?top.map(([id,n],i)=>`<div class="rank-row"><span class="rank-num">0${i+1}</span><span class="rank-name">${esc(label(id))}</span><span class="rank-value">${n}</span><div class="rank-track"><i style="width:${n/max*100}%"></i></div></div>`).join(""):'<div class="empty-state">Not yet extracted</div>';
  }
  function renderQuality() {
    const all=[...filings,...uniqueLeaders,...facilities,...nodes,...links];
    const high=all.filter(x=>confidenceOf(x)==="high").length;
    const other=all.length-high;
    const review=all.filter(needsReview).length;
    $("#quality-high").textContent=fmtNum(high);$("#quality-other").textContent=fmtNum(other);$("#quality-review").textContent=fmtNum(review);$("#quality-total").textContent=fmtNum(all.length);
    makeChart("quality-chart","#quality-chart","doughnut",{labels:["High confidence","Other / unverified"],datasets:[{data:all.length?[high,other]:[],backgroundColor:["#e5e8ed","#68717f"],borderWidth:0}]},{cutout:"78%",plugins:{legend:{display:false},tooltip:{enabled:true}}});
  }
  function renderInsights() {
    const host=$("#insights-panel");
    host.innerHTML=insights.length?insights.map(i=>`<div class="insight-item"><strong>${esc(first(i.title,i.heading,i.type,"Observation"))}</strong><p>${esc(first(i.text,i.description,i.insight,i.summary,"Not available"))}</p><small>${esc(first(i.category,i.confidence,i.source,"AI INSIGHT"))}</small></div>`).join(""):'<div class="empty-state">No AI insights supplied in data.js.</div>';
  }
  function renderExtraCharts() {
    const groups={};programs.forEach(p=>{const k=String(first(p.category,p.type,"Unclassified"));groups[k]=(groups[k]||0)+1;});
    makeChart("program-chart","#program-chart","bar",{labels:Object.keys(groups),datasets:[{label:"Programs",data:Object.values(groups),backgroundColor:palette[1],borderRadius:4}]},{plugins:{legend:{display:false}},scales:{y:{beginAtZero:true}}});
    const byPerson={};careers.forEach(c=>{const k=String(first(c.person_name,c.person,c.name,"Not available"));byPerson[k]=(byPerson[k]||0)+1;});
    makeChart("career-chart","#career-chart","bar",{labels:Object.keys(byPerson),datasets:[{label:"Career records",data:Object.values(byPerson),backgroundColor:palette[2],borderRadius:4}]},{indexAxis:"y",plugins:{legend:{display:false}},scales:{x:{beginAtZero:true}}});
  }

  function renderNetwork() {
    const host=$("#network-graph");
    if(!nodes.length||!links.length||!window.d3){host.innerHTML='<div class="empty-state">No relationship records available.</div>';$("#network-count").textContent=`${nodes.length} NODES / ${links.length} LINKS`;return;}
    const width=host.clientWidth||800,height=host.clientHeight||490;
    const nodeData=nodes.map(n=>({...n,id:String(first(n.id,n.slug,n.name))}));
    const linkData=links.map(l=>({source:endpointId(first(l.source,l.from,l.source_id)),target:endpointId(first(l.target,l.to,l.target_id)),type:first(l.type,l.relationship,"")})).filter(l=>nodeData.some(n=>n.id===l.source)&&nodeData.some(n=>n.id===l.target));
    host.innerHTML="";
    const svg=d3.select(host).append("svg").attr("viewBox",[0,0,width,height]);
    const g=svg.append("g");
    svg.call(d3.zoom().scaleExtent([.4,2.5]).on("zoom",e=>g.attr("transform",e.transform)));
    const link=g.append("g").selectAll("line").data(linkData).join("line").attr("class","network-link");
    const node=g.append("g").selectAll("g").data(nodeData).join("g").attr("class","network-node").call(d3.drag().on("start",(e,d)=>{if(!e.active)networkSim.alphaTarget(.25).restart();d.fx=d.x;d.fy=d.y;}).on("drag",(e,d)=>{d.fx=e.x;d.fy=e.y;}).on("end",(e,d)=>{if(!e.active)networkSim.alphaTarget(0);d.fx=null;d.fy=null;}));
    node.append("circle").attr("r",d=>Math.min(15,7+Math.sqrt(links.filter(l=>l.source===d.id||l.target===d.id).length)*2));
    node.append("text").attr("x",12).attr("y",4).text(d=>nameOf(d).split(" ").slice(0,3).join(" "));
    node.on("click",(e,d)=>openEntity(d));
    networkSim=d3.forceSimulation(nodeData).force("link",d3.forceLink(linkData).id(d=>d.id).distance(85).strength(.45)).force("charge",d3.forceManyBody().strength(-180)).force("center",d3.forceCenter(width/2,height/2)).force("collide",d3.forceCollide(25)).on("tick",()=>{link.attr("x1",d=>d.source.x).attr("y1",d=>d.source.y).attr("x2",d=>d.target.x).attr("y2",d=>d.target.y);node.attr("transform",d=>`translate(${d.x},${d.y})`);});
    $("#network-count").textContent=`${nodeData.length} NODES / ${linkData.length} LINKS`;
  }
  function openEntity(entity) {
    $("#drawer-content").innerHTML=`<div class="drawer-avatar">◇</div><h3 class="drawer-name">${esc(nameOf(entity))}</h3><div class="drawer-role">${esc(first(entity.type,entity.category,"Entity"))}</div><div class="drawer-section"><label>DESCRIPTION</label><p>${esc(first(entity.description,entity.summary,"Not available"))}</p></div><div class="drawer-section"><label>IDENTIFIER</label><p>${esc(first(entity.id,entity.slug,"Not available"))}</p></div><div class="drawer-section"><label>SOURCE</label><p>${esc(first(entity.source_url,entity.url,"Not available"))}</p></div>`;
    document.body.classList.add("drawer-open");$("#profile-drawer").setAttribute("aria-hidden","false");
  }
  function renderLocations() {
    $("#facility-count").textContent=`${facilities.length} SITES`;
    const host=$("#facility-list");
    const draw=filter=>{
      const list=facilities.filter(f=>`${nameOf(f)} ${siteType(f)} ${stateOf(f)} ${first(f.city,"")}`.toLowerCase().includes(filter.toLowerCase()));
      host.innerHTML=list.length?list.map((f,i)=>`<div class="facility-row" data-facility="${i}"><div class="avatar">⌖</div><div class="facility-meta"><strong>${esc(nameOf(f))}</strong><small>${esc([siteType(f),first(f.city,f.state,"Not available")].join(" · "))}</small></div>${needsReview(f)?'<span class="review-badge">REVIEW</span>':'<span class="row-arrow">↗</span>'}</div>`).join(""):'<div class="empty-state">No matching facility records.</div>';
      $$(".facility-row",host).forEach(row=>row.addEventListener("click",()=>{const f=list[Number(row.dataset.facility)];if(hasCoordinates(f)&&mapInstance)mapInstance.setView([Number(first(f.latitude,f.lat,f.coordinates?.lat)),Number(first(f.longitude,f.lng,f.lon,f.coordinates?.lng))],12);openEntity(f);}));
    };
    draw("");$("#facility-filter").addEventListener("input",e=>draw(e.target.value));
    if(!window.L||!facilities.some(hasCoordinates))return;
    $("#facility-map").innerHTML="";
    mapInstance=L.map("facility-map",{scrollWheelZoom:false,zoomControl:true}).setView([20,0],2);
    L.tileLayer("https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",{attribution:'&copy; OpenStreetMap &copy; CARTO',subdomains:"abcd",maxZoom:19}).addTo(mapInstance);
    mapCluster=L.markerClusterGroup({showCoverageOnHover:false,zoomToBoundsOnClick:true,spiderfyOnMaxZoom:true});
    facilities.filter(hasCoordinates).forEach(f=>{
      const lat=Number(first(f.latitude,f.lat,f.coordinates?.lat)),lng=Number(first(f.longitude,f.lng,f.lon,f.coordinates?.lng));
      const icon=L.divIcon({className:"",html:`<div class="silver-marker" style="width:14px;height:14px;${needsReview(f)?"opacity:.65;":""}"></div>`,iconSize:[14,14],iconAnchor:[7,7]});
      const marker=L.marker([lat,lng],{icon}).bindPopup(`<strong>${esc(nameOf(f))}</strong><br>${esc(siteType(f))}${needsReview(f)?"<br>Needs review":""}`);
      marker.on("click",()=>openEntity(f));mapCluster.addLayer(marker);
    });
    mapInstance.addLayer(mapCluster);
    setTimeout(()=>mapInstance.invalidateSize(),150);
  }

  function buildCommandIndex() {
    commandItems=[
      ...["overview","leadership","careers","analytics","charts","network","locations"].map(s=>({label:s[0].toUpperCase()+s.slice(1),type:"SECTION",href:"#"+s})),
      ...uniqueLeaders.map(p=>({label:nameOf(p),type:"PERSON",action:()=>openPerson(p)})),
      ...facilities.map(f=>({label:nameOf(f),type:"FACILITY",action:()=>openEntity(f)})),
      ...nodes.map(n=>({label:nameOf(n),type:"ENTITY",action:()=>openEntity(n)}))
    ];
  }
  function openCommand(){const o=$("#command-overlay");o.classList.add("open");o.setAttribute("aria-hidden","false");$("#command-input").value="";renderCommand("");setTimeout(()=>$("#command-input").focus(),30);}
  function closeCommand(){$("#command-overlay").classList.remove("open");$("#command-overlay").setAttribute("aria-hidden","true");}
  function renderCommand(q) {
    const results=commandItems.filter(x=>`${x.label} ${x.type}`.toLowerCase().includes(q.toLowerCase())).slice(0,12);selectedCommand=0;
    $("#command-results").innerHTML=results.length?results.map((r,i)=>`<div class="command-result ${i===0?"selected":""}" data-index="${i}"><span>${esc(r.label)}</span><small>${r.type}</small></div>`).join(""):'<div class="command-hint">No matching records.</div>';
    $$(".command-result").forEach((el,i)=>el.addEventListener("click",()=>runCommand(results[i])));
    $("#command-results").dataset.count=String(results.length);
    $("#command-results")._results=results;
  }
  function runCommand(item){if(!item)return;closeCommand();if(item.href){location.hash=item.href;}else if(item.action)item.action();}
  function commandKey(e) {
    const results=$("#command-results")._results||[];
    if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();selectedCommand=(selectedCommand+(e.key==="ArrowDown"?1:-1)+results.length)%Math.max(results.length,1);$$(".command-result").forEach((el,i)=>el.classList.toggle("selected",i===selectedCommand));}
    if(e.key==="Enter"){e.preventDefault();runCommand(results[selectedCommand]);}
  }
  function setupUI() {
    $("#theme-toggle").addEventListener("click",()=>{const next=document.documentElement.dataset.theme==="dark"?"light":"dark";document.documentElement.dataset.theme=next;$("#theme-toggle .theme-label").textContent=next==="dark"?"Pearl":"Dark";showToast(next==="dark"?"Obsidian theme enabled":"Pearl theme enabled");});
    $("#search-open").addEventListener("click",openCommand);$("#command-input").addEventListener("input",e=>renderCommand(e.target.value));$("#command-input").addEventListener("keydown",commandKey);
    $("#command-overlay").addEventListener("click",e=>{if(e.target.id==="command-overlay")closeCommand();});
    $("#drawer-close").addEventListener("click",closeDrawer);$("#scrim").addEventListener("click",closeDrawer);
    $("#mobile-menu").addEventListener("click",()=>$(".main-nav").classList.toggle("open"));
    $$(".nav-link").forEach(a=>a.addEventListener("click",()=>{$$(".nav-link").forEach(x=>x.classList.remove("active"));a.classList.add("active");$(".main-nav").classList.remove("open");}));
    document.addEventListener("keydown",e=>{if(e.key==="/"&&!/input|textarea/i.test(document.activeElement.tagName)){e.preventDefault();openCommand();}if(e.key==="Escape"){closeCommand();closeDrawer();}});
    $("#network-reset").addEventListener("click",()=>{if(networkSim){networkSim.alpha(1).restart();showToast("Network simulation re-centered");}});
    const sectionObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{if(entry.isIntersecting){const id=entry.target.id;$$(".nav-link").forEach(a=>a.classList.toggle("active",a.getAttribute("href")==="#"+id));}}),{rootMargin:"-25% 0px -65% 0px"});
    $$(".section[id]").forEach(s=>sectionObserver.observe(s));
  }

  function init() {
    renderOverview();renderLeadership();renderCareers();setupFilters();renderAnalytics();renderNetwork();renderLocations();buildCommandIndex();setupUI();
    if(!window.SPACEX_DATA) showToast("data.js not found — displaying empty data states");
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",init);else init();
})();