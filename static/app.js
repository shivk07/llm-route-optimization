// Single-page controller for the prototype UI.
// Walks the user through the five pipeline stages, surfacing each
// intermediate artifact (raw extraction, CSD, vehicle choice, route).

const OBJECTIVES = [
  ["transit_time", "Transit time"],
  ["fuel_cost",    "Fuel cost"],
  ["carbon",       "Carbon emissions"],
  ["chargeback",   "Chargeback avoidance"],
  ["accessorial",  "Accessorial cost"],
  ["load_utilization", "Load utilization"],
];

// Default weights for each principal (from Table 2 in the paper)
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
};

let map, routeLayer, stopLayer;

// --- helpers ---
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
  const opts = body ? { method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body) } : {};
  const res = await fetch(path, opts);
  return res.json();
}

// --- Initial load ---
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
  // Blend = simple average (weighted-average blending mode from §5.3)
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

// --- Map ---
function initMap() {
  map = L.map("map").setView([41.85, -87.85], 9);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: "© OpenStreetMap"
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

// --- Pipeline flow ---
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
  document.getElementById("altScenarios").innerHTML = "";
  document.getElementById("extractSource").textContent = "";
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

  btn.textContent = "Solving...";
  await resolveOnly();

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
    `— source: ${extraction.source || "?"}${extraction.fallback_reason ? " (fallback: " + extraction.fallback_reason + ")" : ""}`;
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
      <div class="text-[10px] italic text-slate-500 mt-1">“${(c.source_span || "").slice(0, 180)}”</div>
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
    el.innerHTML = `<b>${c.severity}:</b> ${c.message} <span class="italic">→ ${c.resolution}</span>`;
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
    document.getElementById("routeSummary").innerHTML = `
      <div class="grid grid-cols-2 gap-x-4 gap-y-1">
        <span>Vehicle:</span><span class="text-right font-medium">${primary.vehicle.name}</span>
        <span>Total miles:</span><span class="text-right font-medium">${m.total_miles}</span>
        <span>Drive time:</span><span class="text-right font-medium">${((lb.drive_minutes||0)/60).toFixed(1)} hr</span>
        <span>Service time:</span><span class="text-right font-medium">${((lb.service_minutes||0)/60).toFixed(1)} hr</span>
        <span>On-duty wait:</span><span class="text-right font-medium">${((lb.onduty_wait_minutes||0)/60).toFixed(1)} hr</span>
        <span>Off-duty rest:</span><span class="text-right font-medium text-slate-500">${((lb.offduty_rest_minutes||0)/60).toFixed(1)} hr</span>
        <span>Fuel cost:</span><span class="text-right font-medium">$${m.fuel_cost_usd}</span>
        <span>Driver labor:</span><span class="text-right font-medium">$${m.driver_labor_usd||0}</span>
        <span>Accessorial:</span><span class="text-right font-medium">$${m.accessorial_usd}${m.detention_usd>0?` <span class="text-[10px] text-slate-500">(incl. $${m.detention_usd} detention)</span>`:""}</span>
        <span>CO₂:</span><span class="text-right font-medium">${m.co2_kg} kg</span>
        <span>Chargeback risk:</span><span class="text-right font-medium ${m.chargeback_usd > 0 ? "text-red-600":""}">$${m.chargeback_usd}</span>
        <span class="font-semibold pt-1 border-t">Total cost:</span><span class="text-right font-bold pt-1 border-t">$${m.total_cost_usd||0}</span>
      </div>
    `;
  } else {
    document.getElementById("routeSummary").innerHTML =
      `<div class="text-red-700 font-medium">Infeasible: ${(primary||{}).reason||"no solution"}</div>`;
  }

  const alt = document.getElementById("altScenarios");
  alt.innerHTML = "";
  runs.slice(1).forEach(r => {
    const m = r.metrics || {};
    const el = document.createElement("div");
    el.className = "border rounded p-2 bg-slate-50 hover:bg-slate-100 cursor-pointer";
    el.innerHTML = `
      <div class="font-semibold capitalize">${r.label.replace("_"," ")}</div>
      ${r.feasible ? `
        <div>Miles: ${m.total_miles}</div>
        <div>Fuel: $${m.fuel_cost_usd}</div>
        <div>Labor: $${m.driver_labor_usd||0}</div>
        <div>CO₂: ${m.co2_kg} kg</div>
        <div class="${m.chargeback_usd > 0 ? 'text-red-600' : ''}">Chg: $${m.chargeback_usd}</div>
        <div class="font-semibold">Total: $${m.total_cost_usd||0}</div>
      ` : '<div class="text-red-700">Infeasible</div>'}
    `;
    el.addEventListener("click", () => {
      if (r.feasible) renderRoute(r.route);
    });
    alt.appendChild(el);
  });
}

// ---- Driver manifest (printable hard copy) ----

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function fmtClock(minutesFromStart) {
  // Dispatch time is 2026-04-20T14:00 CT per solver.py DAY_START.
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
  // Walk the CSD to collect everything the driver needs to know at this stop.
  const reqs = [];
  if (!state.currentCSD) return reqs;
  for (const c of state.currentCSD.constraints || []) {
    const f = c.fields || {};
    if (c.type === "LiftgateRequirement" && (f.stop_ids || []).includes(stopId)) {
      reqs.push({ label: "LIFTGATE", detail: `+${f.added_dwell_minutes || 15} min service` });
    }
    if (c.type === "LumperService" && f.stop_id === stopId) {
      reqs.push({ label: "LUMPER",
                  detail: `Pay $${f.lumper_fee_usd} — ~${f.avg_wait_minutes} min wait` });
    }
  }
  return reqs;
}

function coldChainSpec() {
  if (!state.currentCSD) return null;
  const c = (state.currentCSD.constraints || []).find(c => c.type === "ColdChainSpec");
  if (!c) return null;
  return {
    min: c.fields.set_temp_min_c, max: c.fields.set_temp_max_c,
    excursion: c.fields.max_excursion_minutes, value: c.fields.load_value_usd,
  };
}

function kffSpec() {
  if (!state.currentCSD) return null;
  const c = (state.currentCSD.constraints || []).find(c => c.type === "KeepFromFreezing");
  if (!c) return null;
  return { min: c.fields.min_temp_c };
}

function hazmatSpec() {
  if (!state.currentCSD) return null;
  const c = (state.currentCSD.constraints || []).find(c => c.type === "HazmatRestriction");
  if (!c) return null;
  return {
    codes: c.fields.un_codes || [],
    classes: c.fields.hazard_classes || [],
    prohibited: c.fields.prohibited_zones || [],
  };
}

function buildManifestHtml() {
  const run = state.currentRuns && state.currentRuns[0];
  if (!run || !run.feasible) return "<h1>No feasible route</h1>";

  const scenario = state.currentScenario || {};
  const csd = state.currentCSD || {};
  const v = run.vehicle;
  const m = run.metrics;
  const cc = coldChainSpec();
  const kff = kffSpec();
  const hz = hazmatSpec();

  const manifestId = "MF-" + Date.now().toString().slice(-8);
  const generated = new Date().toLocaleString("en-US",
    { timeZone: "America/Chicago", dateStyle: "medium", timeStyle: "short" });

  // Stop rows ------------------------------------------------------------------
  const stopRows = run.route.map((sid, idx) => {
    const stop = state.stops[sid];
    if (!stop) return "";
    const arrMin = (run.arrival_times_min || {})[sid];
    const arrStr = (arrMin !== undefined) ? fmtClock(arrMin) : "—";
    const mabd = mabdForStop(sid);
    const appt = apptForStop(sid);
    const reqs = serviceRequirementsForStop(sid);

    let windowCell = "";
    if (appt) {
      windowCell = `APPT ${new Date(appt.start).toLocaleTimeString("en-US",
        {timeZone:"America/Chicago",hour:"numeric",minute:"2-digit"})}–${new Date(appt.end).toLocaleTimeString("en-US",
        {timeZone:"America/Chicago",hour:"numeric",minute:"2-digit"})}`;
    } else if (mabd) {
      windowCell = `MABD ${mabd.toLocaleString("en-US",
        {timeZone:"America/Chicago",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}`;
    } else if (stop.kind === "depot") {
      windowCell = "Depart";
    }

    const reqTags = reqs.map(r =>
      `<span class="tag">${esc(r.label)}</span><span class="tag-note">${esc(r.detail)}</span>`
    ).join(" ");

    const notes = [];
    if (stop.dock_height_ft === 0) notes.push("Ground-level, no dock");
    if (stop.urban_access) notes.push("Urban access — tight turn radius");
    if (stop.hazmat_prohibited) notes.push("HAZMAT PROHIBITED");
    if (stop.cold_storage) notes.push("Cold storage on-site");
    if (stop.notes) notes.push(stop.notes);

    return `
      <tr>
        <td class="seq">${idx}</td>
        <td>
          <div class="stopname">${esc(stop.name)}</div>
          <div class="stopmeta">${esc(stop.id)} · ${stop.lat.toFixed(4)}, ${stop.lon.toFixed(4)}</div>
          ${notes.length ? `<div class="stopnotes">${esc(notes.join(" · "))}</div>` : ""}
        </td>
        <td>${esc(windowCell)}</td>
        <td>${esc(arrStr)}</td>
        <td>${reqTags || "<span class=muted>—</span>"}</td>
        <td class="sig">
          <div>Arrived ____:____</div>
          <div>Departed ____:____</div>
          <div>Receiver ________________</div>
        </td>
      </tr>`;
  }).join("");

  // Audit trail ----------------------------------------------------------------
  const auditRows = (csd.constraints || []).map(c => `
    <tr>
      <td>${esc(c.type)}</td>
      <td>${esc(c.category)}</td>
      <td>${esc((c.source_span || "").slice(0, 200))}</td>
      <td>${(c.confidence ?? 1).toFixed(2)}</td>
    </tr>`).join("");

  // Chargeback exposure --------------------------------------------------------
  const mabdRows = (csd.constraints || [])
    .filter(c => c.type === "MABD")
    .map(c => {
      const f = c.fields;
      return `<tr>
        <td>${esc(f.stop_id)}</td>
        <td>${esc(new Date(f.mabd_iso).toLocaleString("en-US",
          {timeZone:"America/Chicago",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}))}</td>
        <td>$${Number(f.chargeback_rate_per_hour||0).toLocaleString()}/hr</td>
        <td>$${Number(f.chargeback_cap||0).toLocaleString()} cap</td>
      </tr>`;
    }).join("");

  return `<!doctype html><html><head>
<meta charset="utf-8">
<title>Driver Manifest ${manifestId}</title>
<style>
  @page { size: Letter; margin: 0.4in; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Helvetica Neue", Arial, sans-serif;
         color: #111; font-size: 11px; margin: 0; padding: 0; }
  h1 { font-size: 16px; margin: 0; letter-spacing: 1px; }
  h2 { font-size: 12px; margin: 14px 0 6px; border-bottom: 1px solid #111;
       padding-bottom: 2px; letter-spacing: 0.5px; }
  .header { display: flex; justify-content: space-between; align-items: flex-start;
            border: 2px solid #111; padding: 8px 12px; }
  .header .right { text-align: right; }
  .header .bigno { font-size: 18px; font-weight: 700; font-family: "Menlo","Courier New",monospace; }
  .twocol { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 10px; }
  .box { border: 1px solid #333; padding: 8px 10px; }
  .kv { display: grid; grid-template-columns: 120px 1fr; font-size: 11px; row-gap: 2px; }
  .kv dt { font-weight: 600; color: #333; }
  .warn { border: 2px solid #b91c1c; background: #fef2f2; padding: 6px 10px; margin-top: 10px;
          font-weight: 600; color: #7f1d1d; }
  .info { border: 1px solid #0f766e; background: #f0fdfa; padding: 6px 10px; margin-top: 10px; }
  table { width: 100%; border-collapse: collapse; margin-top: 4px; }
  th, td { border: 1px solid #333; padding: 4px 6px; vertical-align: top; text-align: left;
           font-size: 10px; }
  th { background: #f1f5f9; font-weight: 700; font-size: 10px; }
  td.seq { font-size: 14px; font-weight: 700; text-align: center; width: 28px; }
  td.sig { font-size: 9px; color: #333; width: 150px; }
  td.sig div { margin: 2px 0; border-bottom: 1px dotted #888; padding-bottom: 1px; }
  .stopname { font-weight: 600; }
  .stopmeta { color: #555; font-size: 9px; font-family: "Menlo","Courier New",monospace; }
  .stopnotes { color: #7f1d1d; font-size: 9px; margin-top: 2px; }
  .tag { display: inline-block; background: #111; color: #fff; font-weight: 700;
         padding: 1px 5px; font-size: 9px; letter-spacing: 0.3px; }
  .tag-note { margin-right: 6px; font-size: 9px; color: #333; }
  .muted { color: #aaa; }
  .sigblock { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 14px; }
  .sigline { border-top: 1px solid #111; padding-top: 4px; font-size: 10px; }
  .pagebreak { page-break-before: always; }
  .checkboxes label { display: block; margin: 2px 0; font-size: 10px; }
  .checkboxes input { margin-right: 6px; }
  footer { font-size: 9px; color: #555; text-align: center; border-top: 1px solid #ccc;
           padding-top: 4px; margin-top: 18px; }
  @media screen { body { padding: 20px; background: #eef1f4; }
                  .sheet { background: #fff; padding: 0.4in; max-width: 8.5in;
                           margin: 0 auto 20px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); } }
  @media print { .sheet { padding: 0; } }
</style></head><body>
<div class="sheet">

  <div class="header">
    <div>
      <h1>DRIVER DISPATCH MANIFEST</h1>
      <div style="margin-top:4px;">${esc(scenario.title || "")}</div>
      <div style="margin-top:2px;font-size:10px;color:#333;">
        Generated ${esc(generated)} CT · Dispatch 2026-04-20 14:00 CT
      </div>
    </div>
    <div class="right">
      <div style="font-size:9px;color:#555;">MANIFEST #</div>
      <div class="bigno">${manifestId}</div>
      <div style="margin-top:6px;font-size:9px;color:#555;">SCENARIO</div>
      <div style="font-family:Menlo,monospace;">${esc(scenario.scenario || "")}</div>
    </div>
  </div>

  <div class="twocol">
    <div class="box">
      <h2 style="margin-top:0;border:none;">Driver</h2>
      <div class="kv">
        <dt>Name</dt><dd>____________________________</dd>
        <dt>CDL #</dt><dd>____________________________</dd>
        <dt>Endorsements</dt><dd>${hz ? "HAZMAT REQUIRED" : "Standard"}</dd>
        <dt>HOS remaining</dt><dd>_____ hr (verify before departure)</dd>
        <dt>Phone</dt><dd>____________________________</dd>
      </div>
    </div>
    <div class="box">
      <h2 style="margin-top:0;border:none;">Vehicle Assignment</h2>
      <div class="kv">
        <dt>Class</dt><dd>${esc(v.name)}</dd>
        <dt>Vehicle ID</dt><dd>${esc(v.id)}</dd>
        <dt>GVW</dt><dd>${v.gvw_lb.toLocaleString()} lb max</dd>
        <dt>Reefer</dt><dd>${cc ? `SET ${cc.min}–${cc.max}°C (verify logger)` : "n/a"}</dd>
        <dt>Liftgate</dt><dd>${serviceRequirementsForStop(run.route[1])?.some(r=>r.label==="LIFTGATE") || csd.constraints.some(c=>c.type==="LiftgateRequirement") ? "YES — test before departure" : "n/a"}</dd>
        <dt>Hazmat placards</dt><dd>${hz ? hz.classes.join(", ") : "n/a"}</dd>
      </div>
    </div>
  </div>

  ${cc ? `<div class="warn">COLD CHAIN: Maintain ${cc.min}–${cc.max}°C. Max excursion ${cc.excursion} min cumulative. Load value $${Number(cc.value||0).toLocaleString()}. Log temp at every stop.</div>` : ""}
  ${kff ? `<div class="warn">KEEP FROM FREEZING: Do not allow product below ${kff.min}°C. Use heated trailer.</div>` : ""}
  ${hz ? `<div class="warn">HAZMAT — ${hz.codes.join(", ")} · ${hz.classes.join(", ")}. Prohibited zones: ${hz.prohibited.join(", ") || "see 49 CFR 397.67"}. ERG kit required.</div>` : ""}

  <h2>Route Summary</h2>
  <div class="twocol" style="margin-top:0;">
    <div class="box"><div class="kv">
      <dt>Total stops</dt><dd>${run.route.length - 1} deliveries</dd>
      <dt>Total miles</dt><dd>${m.total_miles}</dd>
      <dt>Drive time</dt><dd>${(m.total_minutes/60).toFixed(1)} hr</dd>
      <dt>Fuel estimate</dt><dd>${m.fuel_gal} gal / $${m.fuel_cost_usd}</dd>
      <dt>CO₂ estimate</dt><dd>${m.co2_kg} kg</dd>
      <dt>HOS margin</dt><dd>${(11 - m.total_minutes/60).toFixed(1)} hr under limit</dd>
    </div></div>
    <div class="box"><div class="kv">
      <dt>Driver labor</dt><dd><b>$${m.driver_labor_usd||0}</b> (on-duty @ $${(m.driver_labor_breakdown||{}).hourly_wage_usd||0}/hr)</dd>
      <dt>&nbsp;&nbsp;• Drive</dt><dd>${(((m.driver_labor_breakdown||{}).drive_minutes||0)/60).toFixed(1)} hr</dd>
      <dt>&nbsp;&nbsp;• Service</dt><dd>${(((m.driver_labor_breakdown||{}).service_minutes||0)/60).toFixed(1)} hr</dd>
      <dt>&nbsp;&nbsp;• On-duty wait</dt><dd>${(((m.driver_labor_breakdown||{}).onduty_wait_minutes||0)/60).toFixed(1)} hr</dd>
      <dt>&nbsp;&nbsp;• Off-duty rest</dt><dd style="color:#555;">${(((m.driver_labor_breakdown||{}).offduty_rest_minutes||0)/60).toFixed(1)} hr (unpaid)</dd>
      <dt>Accessorial</dt><dd>$${m.accessorial_usd}${m.detention_usd>0?` <span style="font-size:9px;color:#555;">(incl. $${m.detention_usd} detention)</span>`:""}</dd>
      <dt>Chargeback risk</dt><dd style="${m.chargeback_usd>0?'color:#b91c1c;font-weight:700':''}">$${m.chargeback_usd}</dd>
      <dt style="border-top:1px solid #333;padding-top:2px;"><b>TOTAL cost</b></dt><dd style="border-top:1px solid #333;padding-top:2px;"><b>$${m.total_cost_usd||0}</b></dd>
    </div></div>
  </div>

  <h2>Stop Sequence</h2>
  <table>
    <thead><tr>
      <th>#</th><th>Stop</th><th>Window</th><th>Plan ETA</th>
      <th>Service</th><th>Driver log</th>
    </tr></thead>
    <tbody>${stopRows}</tbody>
  </table>

  <h2>Pre-trip checklist</h2>
  <div class="twocol checkboxes">
    <div class="box">
      <label><input type="checkbox"> DVIR pre-trip inspection completed</label>
      <label><input type="checkbox"> ELD logged in, HOS clock verified</label>
      <label><input type="checkbox"> Fuel, oil, tire pressure checked</label>
      <label><input type="checkbox"> BOL and this manifest on-board</label>
      <label><input type="checkbox"> Emergency contact numbers verified</label>
    </div>
    <div class="box">
      ${cc ? '<label><input type="checkbox"> Reefer set point verified and running</label>' : ""}
      ${cc ? '<label><input type="checkbox"> Temperature logger armed and sealed</label>' : ""}
      ${hz ? '<label><input type="checkbox"> Placards mounted (4 sides)</label>' : ""}
      ${hz ? '<label><input type="checkbox"> ERG kit, spill containment on-board</label>' : ""}
      ${csd.constraints.some(c=>c.type==="LiftgateRequirement") ? '<label><input type="checkbox"> Liftgate tested, hydraulic fluid OK</label>' : ""}
      <label><input type="checkbox"> Route reviewed with dispatcher</label>
    </div>
  </div>

  <div class="sigblock">
    <div>
      <div style="height:36px;"></div>
      <div class="sigline">Driver signature · Date</div>
    </div>
    <div>
      <div style="height:36px;"></div>
      <div class="sigline">Dispatcher signature · Date</div>
    </div>
  </div>

  <!-- Appendix: compliance audit trail -->
  <div class="pagebreak"></div>
  <h2>Compliance Audit Trail</h2>
  <p style="font-size:10px;color:#333;">Each constraint below was extracted from the source document
  and enforced during route optimization. Retain for chargeback dispute and DOT audit support.</p>
  <table>
    <thead><tr><th>Constraint</th><th>Category</th><th>Source document span</th><th>Conf.</th></tr></thead>
    <tbody>${auditRows}</tbody>
  </table>

  ${mabdRows ? `
    <h2>Chargeback exposure — MABD</h2>
    <table>
      <thead><tr><th>Stop</th><th>MABD</th><th>Rate</th><th>Cap</th></tr></thead>
      <tbody>${mabdRows}</tbody>
    </table>
  ` : ""}

  <footer>
    Generated by LLM Route Optimization Prototype · Manifest ${manifestId}<br>
    This document is a demonstration artifact. In production, distribute only after dispatcher certification.
  </footer>
</div>

<script>
  // Auto-invoke print dialog once rendered, but don't block close.
  window.addEventListener("load", () => setTimeout(() => window.print(), 300));
</script>
</body></html>`;
}

function openManifest() {
  const html = buildManifestHtml();
  const w = window.open("", "_blank");
  if (!w) {
    alert("Popup blocked — allow popups for this site to view the manifest.");
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
}

init();
