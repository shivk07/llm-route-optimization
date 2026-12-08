// Single-page controller for the prototype UI.

const OBJECTIVES = [
  ["transit_time", "Transit time"],
  ["fuel_cost",    "Fuel cost"],
  ["carbon",       "Carbon emissions"],
  ["chargeback",   "Chargeback avoidance"],
  ["accessorial",  "Accessorial cost"],
  ["load_utilization", "Load utilization"],
];

const MANUFACTURER_DEFAULTS = {
  transit_time: 0.20, fuel_cost: 0.30, carbon: 0.25,
  chargeback: 0.10, accessorial: 0.05, load_utilization: 0.10,
};
const RETAILER_DEFAULTS = {
  transit_time: 0.40, fuel_cost: 0.10, carbon: 0.05,
  chargeback: 0.35, accessorial: 0.05, load_utilization: 0.05,
};

let state = {
  scenarios: [],
  stops: {},
  currentScenario: null,
  currentExtraction: null,
  currentCSD: null,
  currentRuns: null,
  currentPortfolio: null,
  selectedProfile: null,
};

let map, routeLayer, stopLayer;

function pillClass(category) {
  return {
    "Regulatory": "pill pill-reg",
    "Temporal":   "pill pill-tmp",
    "Physical":   "pill pill-phy",
    "Cargo":      "pill pill-crg",
    "Accessorial":"pill pill-acc",
  }[category] || "pill";
}

async function api(path, body) {
  const opts = body ? {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body)
  } : {};
  const res = await fetch(path, opts);
  return res.json();
}

async function init() {
  state.scenarios = await api("/api/scenarios");
  const sel = document.getElementById("scenarioSelect");
  for (const s of state.scenarios) {
    const o = document.createElement("option");
    o.value = s.id; o.textContent = s.title;
    sel.appendChild(o);
  }
  sel.addEventListener("change", () => loadDocument(sel.value));
  document.getElementById("runPipeline").addEventListener("click", runFullPipeline);
  document.getElementById("resolve").addEventListener("click", resolveOnly);
  document.getElementById("printManifest").addEventListener("click", openManifest);

  const geo = await api("/api/stops");
  geo.stops.forEach(s => state.stops[s.id] = s);

  buildSliders();
  initMap();
  loadDocument(state.scenarios[0].id);
}

function buildSliders() {
  for (const [group, defaults] of [["manufacturer", MANUFACTURER_DEFAULTS],
                                     ["retailer", RETAILER_DEFAULTS]]) {
    const container = document.getElementById(group + "Sliders");
    for (const [key, label] of OBJECTIVES) {
      const row = document.createElement("div");
      row.className = "flex items-center gap-2 text-xs";
      row.innerHTML = `
        <label class="w-40 shrink-0">${label}</label>
        <input type="range" min="0" max="100" value="${defaults[key]*100}"
               data-group="${group}" data-key="${key}"
               class="slider flex-1">
        <span class="w-10 text-right" data-display="${group}-${key}">${(defaults[key]*100).toFixed(0)}%</span>
      `;
      container.appendChild(row);
    }
  }
  document.querySelectorAll("input[type=range]").forEach(el => {
    el.addEventListener("input", () => {
      document.querySelector(`[data-display="${el.dataset.group}-${el.dataset.key}"]`)
        .textContent = `${el.value}%`;
      updateWeightSummary();
    });
  });
  updateWeightSummary();
}

function collectWeights() {
  const m = {}, r = {};
  document.querySelectorAll("input[type=range]").forEach(el => {
    const val = parseFloat(el.value) / 100;
    if (el.dataset.group === "manufacturer") m[el.dataset.key] = val;
    else r[el.dataset.key] = val;
  });
  const blended = {};
  for (const [k] of OBJECTIVES) blended[k] = (m[k] + r[k]) / 2;
  return { manufacturer: m, retailer: r, blended };
}

function updateWeightSummary() {
  const { blended } = collectWeights();
  const total = Object.values(blended).reduce((a,b)=>a+b, 0);
  document.getElementById("weightSummary").textContent =
    `Blended weights sum to ${total.toFixed(2)} (auto-normalized before solve).`;
}

function initMap() {
  map = L.map("map").setView([41.85, -87.85], 9);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18, attribution: "(c) OpenStreetMap"
  }).addTo(map);
  stopLayer = L.layerGroup().addTo(map);
  routeLayer = L.layerGroup().addTo(map);
}

function renderStops(stopIds) {
  stopLayer.clearLayers();
  stopIds.forEach((sid, i) => {
    const s = state.stops[sid];
    if (!s) return;
    const color = s.kind === "depot" ? "#0f172a"
                : s.hazmat_prohibited ? "#dc2626"
                : s.urban_access ? "#9333ea"
                : "#0f766e";
    const marker = L.circleMarker([s.lat, s.lon], {
      radius: s.kind === "depot" ? 9 : 7,
      fillColor: color, color: "#fff", weight: 2, fillOpacity: 0.9,
    });
    marker.bindPopup(`<b>${i}. ${s.name}</b><br>${s.id}<br>Kind: ${s.kind}`);
    marker.addTo(stopLayer);
  });
}

function renderRoute(route) {
  routeLayer.clearLayers();
  const latlngs = route.map(sid => state.stops[sid])
                       .filter(Boolean)
                       .map(s => [s.lat, s.lon]);
  if (latlngs.length > 1) {
    L.polyline(latlngs, { color: "#0f766e", weight: 4, opacity: 0.85 }).addTo(routeLayer);
    route.forEach((sid, i) => {
      const s = state.stops[sid];
      if (!s) return;
      L.marker([s.lat, s.lon], {
        icon: L.divIcon({
          html: `<div style="background:#0f766e;color:#fff;border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;border:2px solid #fff;">${i}</div>`,
          className: "", iconSize: [22, 22], iconAnchor: [11, 11],
        })
      }).addTo(routeLayer);
    });
    map.fitBounds(L.latLngBounds(latlngs).pad(0.2));
  }
}

async function loadDocument(scenarioId) {
  const s = await api(`/api/scenario/${scenarioId}`);
  state.currentScenario = s;
  document.getElementById("docText").textContent = s.text;
  renderStops(s.stop_ids);
  routeLayer.clearLayers();
  document.getElementById("constraints").innerHTML = '<p class="text-xs text-slate-500">Click "Run full pipeline" to extract.</p>';
  document.getElementById("csdJson").textContent = "";
  document.getElementById("conflicts").innerHTML = "";
  document.getElementById("routeSummary").innerHTML = "";
  document.getElementById("extractSource").textContent = "";
  document.getElementById("portfolioTable").innerHTML =
    `<tr><td colspan="11" class="text-center p-4 text-slate-500">Run the pipeline to generate a portfolio of route options.</td></tr>`;
  document.getElementById("profileDetail").innerHTML = "";
  document.getElementById("tenderPanel").innerHTML = "";
  document.getElementById("printManifest").classList.add("hidden");
}

async function runFullPipeline() {
  const scenario = state.currentScenario;
  if (!scenario) return;
  const btn = document.getElementById("runPipeline");
  btn.disabled = true; btn.textContent = "Extracting...";

  const extraction = await api("/api/extract", { scenario_id: scenario.scenario });
  state.currentExtraction = extraction;
  renderExtraction(extraction);

  btn.textContent = "Normalizing...";
  const csd = await api("/api/normalize", { extraction, scenario_id: scenario.scenario });
  state.currentCSD = csd;
  renderCSD(csd);

  btn.textContent = "Solving single-route...";
  await resolveOnly();

  btn.textContent = "Solving portfolio (7 profiles)...";
  document.getElementById("portfolioStatus").textContent = "Running solver once per profile...";
  const port = await api("/api/solve_portfolio", { csd });
  state.currentPortfolio = port.portfolio;
  renderPortfolio(port.portfolio);

  btn.disabled = false; btn.textContent = "Run full pipeline";
}

async function resolveOnly() {
  if (!state.currentCSD) return;
  const { blended } = collectWeights();
  const res = await api("/api/solve", { csd: state.currentCSD, weights: blended });
  state.currentRuns = res.runs;
  renderRuns(res.runs);
}

function renderExtraction(extraction) {
  const box = document.getElementById("constraints");
  document.getElementById("extractSource").textContent =
    `- source: ${extraction.source || "?"}${extraction.fallback_reason ? " (fallback: " + extraction.fallback_reason + ")" : ""}`;
  box.innerHTML = "";
  (extraction.constraints || []).forEach(c => {
    const el = document.createElement("div");
    el.className = "border rounded p-2 bg-slate-50";
    el.innerHTML = `
      <div class="flex justify-between items-start">
        <span class="text-sm font-semibold">${c.type}</span>
        <span class="text-xs text-slate-500">conf ${(c.confidence*100).toFixed(0)}%</span>
      </div>
      <pre class="text-[11px] text-slate-700 mt-1">${JSON.stringify(c.fields, null, 2)}</pre>
      <div class="text-[10px] italic text-slate-500 mt-1">"${(c.source_span || "").slice(0, 180)}"</div>
    `;
    box.appendChild(el);
  });
}

function renderCSD(csd) {
  const confEl = document.getElementById("conflicts");
  confEl.innerHTML = "";
  (csd.conflicts || []).forEach(c => {
    const el = document.createElement("div");
    el.className = "text-xs p-2 rounded mb-1 " +
      (c.severity === "info" ? "bg-amber-50 text-amber-800" : "bg-red-50 text-red-800");
    el.innerHTML = `<b>${c.severity}:</b> ${c.message} <span class="italic">=> ${c.resolution}</span>`;
    confEl.appendChild(el);
  });
  const summary = {};
  (csd.constraints || []).forEach(c => {
    summary[c.category] = (summary[c.category] || 0) + 1;
  });
  const pillsHtml = Object.entries(summary).map(([cat, n]) =>
    `<span class="${pillClass(cat)} mr-1">${cat}: ${n}</span>`).join("");
  document.getElementById("csdJson").innerHTML =
    pillsHtml + "\n\n" + JSON.stringify(csd, null, 2);
}

function renderRuns(runs) {
  const primary = runs[0];
  const printBtn = document.getElementById("printManifest");
  printBtn.classList.toggle("hidden", !(primary && primary.feasible));
  if (primary && primary.feasible) {
    renderRoute(primary.route);
    const m = primary.metrics;
    const lb = m.driver_labor_breakdown || {};
    const u = m.utilization || {};
    document.getElementById("routeSummary").innerHTML = `
      <div class="grid grid-cols-2 gap-x-4 gap-y-1">
        <span>Vehicle:</span><span class="text-right font-medium">${primary.vehicle.name}</span>
        <span>Total miles:</span><span class="text-right font-medium">${m.total_miles}</span>
        <span>Drive time:</span><span class="text-right font-medium">${((lb.drive_minutes||0)/60).toFixed(1)} hr</span>
        <span>On-duty wait:</span><span class="text-right font-medium">${((lb.onduty_wait_minutes||0)/60).toFixed(1)} hr</span>
        <span>Utilization:</span><span class="text-right font-medium">${u.pallet_util_pct||0}% (${u.pallets_loaded||0}/${u.pallet_capacity||0} pallets)</span>
        <span>Fuel cost:</span><span class="text-right font-medium">$${m.fuel_cost_usd}</span>
        <span>Driver labor:</span><span class="text-right font-medium">$${m.driver_labor_usd||0}</span>
        <span>Accessorial:</span><span class="text-right font-medium">$${m.accessorial_usd}</span>
        <span>Chargeback risk:</span><span class="text-right font-medium ${m.chargeback_usd > 0 ? "text-red-600":""}">$${m.chargeback_usd}</span>
        <span class="font-semibold pt-1 border-t">Total cost:</span><span class="text-right font-bold pt-1 border-t">$${m.total_cost_usd||0}</span>
      </div>
    `;
  } else {
    document.getElementById("routeSummary").innerHTML =
      `<div class="text-red-700 font-medium">Infeasible: ${(primary||{}).reason||"no solution"}</div>`;
  }
}

function renderPortfolio(portfolio) {
  const tbody = document.getElementById("portfolioTable");
  tbody.innerHTML = "";
  document.getElementById("portfolioStatus").textContent =
    `${portfolio.length} profiles solved. Click any row to preview; click Tender to submit to broker.`;

  // Find cheapest for visual highlight
  let cheapest = Infinity;
  portfolio.forEach(p => {
    const m = (p.result || {}).metrics || {};
    if (p.result && p.result.feasible && m.total_cost_usd < cheapest) cheapest = m.total_cost_usd;
  });

  portfolio.forEach((p, idx) => {
    const r = p.result || {};
    const m = r.metrics || {};
    const u = m.utilization || {};
    const lb = m.driver_labor_breakdown || {};
    const tr = document.createElement("tr");
    tr.className = "profile-row border-b";
    tr.dataset.profileId = p.profile_id;

    if (!r.feasible) {
      tr.innerHTML = `
        <td class="p-2"><b>${p.profile_icon || ""} ${p.profile_name}</b></td>
        <td class="p-2 text-red-700" colspan="10">Infeasible: ${r.reason || "no solution"}</td>
      `;
    } else {
      const isCheapest = Math.abs(m.total_cost_usd - cheapest) < 0.01;
      tr.innerHTML = `
        <td class="p-2">
          <div><b>${p.profile_icon || ""} ${p.profile_name}</b></div>
          <div class="text-[10px] text-slate-500">${p.profile_summary || ""}</div>
        </td>
        <td class="p-2">${r.vehicle.name}</td>
        <td class="p-2 text-right">${m.total_miles}</td>
        <td class="p-2 text-right">${((lb.drive_minutes||0)/60).toFixed(1)}</td>
        <td class="p-2 text-right">$${m.fuel_cost_usd}</td>
        <td class="p-2 text-right">$${m.driver_labor_usd||0}</td>
        <td class="p-2 text-right">${m.co2_kg}</td>
        <td class="p-2 text-right ${m.chargeback_usd>0?'text-red-600':''}">$${m.chargeback_usd}</td>
        <td class="p-2 text-right">${u.pallet_util_pct||0}</td>
        <td class="p-2 text-right font-bold ${isCheapest?'text-teal-700':''}">$${m.total_cost_usd||0}${isCheapest?' ★':''}</td>
        <td class="p-2 text-center">
          <button class="tender-btn bg-teal-600 text-white text-xs px-2 py-1 rounded hover:bg-teal-700"
                  data-idx="${idx}">Tender</button>
        </td>
      `;
    }

    tr.addEventListener("click", (e) => {
      if (e.target.classList.contains("tender-btn")) return;  // let the button handle
      selectProfile(idx);
    });
    tbody.appendChild(tr);
  });

  // Wire up tender buttons
  document.querySelectorAll(".tender-btn").forEach(btn => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const idx = parseInt(btn.dataset.idx);
      selectProfile(idx);
      tenderRoute(idx);
    });
  });

  // Auto-select first feasible profile
  const firstFeasible = portfolio.findIndex(p => p.result && p.result.feasible);
  if (firstFeasible >= 0) selectProfile(firstFeasible);
}

function selectProfile(idx) {
  const portfolio = state.currentPortfolio || [];
  const p = portfolio[idx];
  if (!p || !p.result || !p.result.feasible) return;
  state.selectedProfile = p;

  // Highlight the row
  document.querySelectorAll(".profile-row").forEach(tr => tr.classList.remove("selected"));
  const selectedRow = document.querySelector(`.profile-row[data-profile-id="${p.profile_id}"]`);
  if (selectedRow) selectedRow.classList.add("selected");

  // Update route preview map
  renderRoute(p.result.route);

  // Rationale panel
  document.getElementById("profileDetail").innerHTML = `
    <div class="bg-slate-50 border rounded p-3 text-xs">
      <b>${p.profile_icon || ""} ${p.profile_name}</b> - weights:
      ${OBJECTIVES.map(([k,lbl]) =>
        `<span class="pill ${((p.weights[k]||0)>=0.3)?'pill-reg':'pill-acc'} mr-1">${lbl}: ${((p.weights[k]||0)*100).toFixed(0)}%</span>`
      ).join("")}
      <div class="mt-2 text-slate-700 italic">${p.profile_rationale}</div>
    </div>`;
}

async function tenderRoute(idx) {
  const portfolio = state.currentPortfolio || [];
  const p = portfolio[idx];
  if (!p || !p.result || !p.result.feasible) return;
  const panel = document.getElementById("tenderPanel");
  panel.innerHTML = `<div class="text-xs text-slate-500 p-2">Submitting tender to broker...</div>`;

  try {
    const res = await api("/api/tender", {
      run: p.result,
      csd: state.currentCSD,
      profile: { id: p.profile_id, name: p.profile_name },
    });
    renderTenderResponse(res);
  } catch (e) {
    panel.innerHTML = `<div class="tender-response error">Tender failed: ${e}</div>`;
  }
}

function renderTenderResponse(res) {
  const panel = document.getElementById("tenderPanel");
  const r = res.response || {};
  const pl = res.payload || {};
  const carrier = r.assigned_carrier || {};
  const isError = r.status !== "ACCEPTED";
  panel.innerHTML = `
    <div class="tender-response ${isError?'error':''}">
      <div class="flex justify-between items-start">
        <div>
          <div class="font-semibold text-sm">Tender ${r.status || "?"} - ${r.tender_id || "?"}</div>
          <div class="text-[11px] text-slate-600">via ${r.broker || "?"} - ${r.submitted_at || ""}</div>
        </div>
        <div class="text-right">
          <div class="text-[11px] text-slate-600">Confirmation</div>
          <div class="font-mono">${r.confirmation_number || "-"}</div>
        </div>
      </div>
      <hr class="my-2 border-emerald-200">
      <div class="grid grid-cols-2 gap-3">
        <div>
          <div class="text-[11px] font-semibold text-slate-700">Assigned carrier</div>
          <div>${carrier.name || "-"} (${carrier.scac || "-"})</div>
          <div class="text-[11px] text-slate-600">Specialties: ${(carrier.specialties||[]).join(", ")}</div>
          <div class="text-[11px] text-slate-600">Expected ACK in ~${r.carrier_ack_in_seconds || "?"}s</div>
        </div>
        <div>
          <div class="text-[11px] font-semibold text-slate-700">Pricing</div>
          <div>Accepted rate: <b>$${r.accepted_rate_usd || 0}</b></div>
          <div class="text-[11px] text-slate-600">Fuel surcharge included: $${(pl.pricing||{}).fuel_surcharge_usd || 0}</div>
          <div class="text-[11px] text-slate-600">Accessorial: $${(pl.pricing||{}).accessorial_usd || 0}</div>
        </div>
      </div>
      <div class="mt-2 text-[11px] italic">${r.notes || ""}</div>
      <details class="mt-2 text-[11px]">
        <summary class="cursor-pointer text-slate-600">View full tender payload (${pl.stops?pl.stops.length:0} stops)</summary>
        <pre class="mt-1 bg-white border rounded p-2 max-h-60 overflow-auto">${JSON.stringify(pl, null, 2)}</pre>
      </details>
    </div>`;
}

// ---- Driver manifest (existing) ----
function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function fmtClock(minutesFromStart) {
  const start = new Date("2026-04-20T14:00:00-05:00");
  const d = new Date(start.getTime() + minutesFromStart * 60000);
  return d.toLocaleString("en-US", {
    timeZone: "America/Chicago",
    month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", hour12: true
  });
}

function mabdForStop(stopId) {
  if (!state.currentCSD) return null;
  for (const c of state.currentCSD.constraints || []) {
    if (c.type === "MABD" && c.fields.stop_id === stopId) {
      return c.fields.mabd_iso ? new Date(c.fields.mabd_iso) : null;
    }
  }
  return null;
}

function apptForStop(stopId) {
  if (!state.currentCSD) return null;
  for (const c of state.currentCSD.constraints || []) {
    if (c.type === "AppointmentWindow" && c.fields.stop_id === stopId) {
      return { start: c.fields.window_start_iso, end: c.fields.window_end_iso };
    }
  }
  return null;
}

function serviceRequirementsForStop(stopId) {
  const reqs = [];
  if (!state.currentCSD) return reqs;
  for (const c of state.currentCSD.constraints || []) {
    const f = c.fields || {};
    if (c.type === "LiftgateRequirement" && (f.stop_ids || []).includes(stopId)) {
      reqs.push({ label: "LIFTGATE", detail: `+${f.added_dwell_minutes || 15} min service` });
    }
    if (c.type === "LumperService" && f.stop_id === stopId) {
      reqs.push({ label: "LUMPER", detail: `Pay $${f.lumper_fee_usd} - ~${f.avg_wait_minutes} min wait` });
    }
  }
  return reqs;
}

function buildManifestHtml() {
  const run = state.currentRuns && state.currentRuns[0];
  if (!run || !run.feasible) return "<h1>No feasible route</h1>";

  const scenario = state.currentScenario || {};
  const csd = state.currentCSD || {};
  const v = run.vehicle;
  const m = run.metrics;
  const manifestId = "MF-" + Date.now().toString().slice(-8);
  const generated = new Date().toLocaleString("en-US",
    { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });

  const stopRows = run.route.map((sid, idx) => {
    const stop = state.stops[sid];
    if (!stop) return "";
    const arrMin = (run.arrival_times_min || {})[sid];
    const arrStr = (arrMin !== undefined) ? fmtClock(arrMin) : "-";
    const mabd = mabdForStop(sid);
    const appt = apptForStop(sid);
    const reqs = serviceRequirementsForStop(sid);

    let windowCell = "";
    if (appt) {
      const s = new Date(appt.start).toLocaleTimeString("en-US",
        {timeZone:"America/Chicago",hour:"numeric",minute:"2-digit"});
      const e = new Date(appt.end).toLocaleTimeString("en-US",
        {timeZone:"America/Chicago",hour:"numeric",minute:"2-digit"});
      windowCell = `APPT ${s}-${e}`;
    } else if (mabd) {
      windowCell = `MABD ${mabd.toLocaleString("en-US",
        {timeZone:"America/Chicago",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}`;
    } else if (stop.kind === "depot") {
      windowCell = "Depart";
    }

    const reqTags = reqs.map(r =>
      `<span class="tag">${esc(r.label)}</span><span class="tag-note">${esc(r.detail)}</span>`
    ).join(" ");

    return `
      <tr>
        <td class="seq">${idx}</td>
        <td><div class="stopname">${esc(stop.name)}</div>
            <div class="stopmeta">${esc(stop.id)}</div></td>
        <td>${esc(windowCell)}</td>
        <td>${esc(arrStr)}</td>
        <td>${reqTags || '<span class="muted">-</span>'}</td>
        <td class="sig">
          <div>Arrived ____:____</div>
          <div>Departed ____:____</div>
          <div>Receiver ________________</div>
        </td>
      </tr>`;
  }).join("");

  return `<!doctype html><html><head>
<meta charset="utf-8"><title>Driver Manifest ${manifestId}</title>
<style>
  @page { size: Letter; margin: 0.4in; }
  body { font-family: Arial, sans-serif; color: #111; font-size: 11px; margin: 0; }
  .sheet { padding: 0.4in; max-width: 8.5in; margin: 0 auto; }
  h1 { font-size: 16px; margin: 0; letter-spacing: 1px; }
  h2 { font-size: 12px; margin: 14px 0 6px; border-bottom: 1px solid #111; padding-bottom: 2px; }
  .header { display: flex; justify-content: space-between; border: 2px solid #111; padding: 8px 12px; }
  .kv { display: grid; grid-template-columns: 120px 1fr; font-size: 11px; row-gap: 2px; }
  .kv dt { font-weight: 600; }
  .twocol { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 10px; }
  .box { border: 1px solid #333; padding: 8px 10px; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; }
  th, td { border: 1px solid #333; padding: 4px 6px; vertical-align: top; text-align: left; font-size: 10px; }
  th { background: #f1f5f9; }
  td.seq { font-size: 14px; font-weight: 700; text-align: center; width: 28px; }
  td.sig { font-size: 9px; width: 150px; }
  td.sig div { margin: 2px 0; border-bottom: 1px dotted #888; }
  .tag { display: inline-block; background: #111; color: #fff; font-weight: 700;
         padding: 1px 5px; font-size: 9px; }
  .tag-note { margin-right: 6px; font-size: 9px; color: #333; }
  .muted { color: #aaa; }
  .stopname { font-weight: 600; }
  .stopmeta { color: #555; font-size: 9px; }
  @media screen { body { padding: 20px; background: #eef1f4; }
                  .sheet { background: #fff; box-shadow: 0 2px 10px rgba(0,0,0,0.1); } }
</style></head><body><div class="sheet">
  <div class="header">
    <div><h1>DRIVER DISPATCH MANIFEST</h1>
      <div>${esc(scenario.title || "")}</div>
      <div style="font-size:10px;color:#333;">Generated ${esc(generated)} CT</div>
    </div>
    <div style="text-align:right;">
      <div style="font-size:9px;">MANIFEST #</div>
      <div style="font-size:18px;font-weight:700;font-family:monospace;">${manifestId}</div>
    </div>
  </div>
  <div class="twocol">
    <div class="box"><h2 style="margin-top:0;border:none;">Vehicle</h2>
      <div class="kv">
        <dt>Class</dt><dd>${esc(v.name)}</dd>
        <dt>Capacity</dt><dd>${v.pallet_capacity} pallets</dd>
        <dt>Loaded</dt><dd>${m.utilization ? m.utilization.pallets_loaded : "?"} pallets (${m.utilization ? m.utilization.pallet_util_pct : "?"}%)</dd>
      </div>
    </div>
    <div class="box"><h2 style="margin-top:0;border:none;">Route summary</h2>
      <div class="kv">
        <dt>Stops</dt><dd>${run.route.length - 1}</dd>
        <dt>Miles</dt><dd>${m.total_miles}</dd>
        <dt>Drive hr</dt><dd>${(m.total_minutes/60).toFixed(1)}</dd>
        <dt>Total cost</dt><dd><b>$${m.total_cost_usd}</b></dd>
      </div>
    </div>
  </div>
  <h2>Stop sequence</h2>
  <table>
    <thead><tr><th>#</th><th>Stop</th><th>Window</th><th>ETA</th><th>Service</th><th>Driver log</th></tr></thead>
    <tbody>${stopRows}</tbody>
  </table>
</div>
<script>window.addEventListener("load", () => setTimeout(() => window.print(), 300));</script>
</body></html>`;
}

function openManifest() {
  const w = window.open("", "_blank");
  if (!w) { alert("Popup blocked"); return; }
  w.document.open();
  w.document.write(buildManifestHtml());
  w.document.close();
}

init();
