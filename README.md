# LLM Route Optimization - Working Prototype

A demo implementation of the five-stage pipeline from the white paper
*LLM-Powered Multi-Objective Route Optimization*, extended with a
**retailer-profile portfolio** view and a **carrier broker tendering**
integration point.

## What's here

```
backend/                Python API (Flask) + solvers + tests
  app.py                Flask app - wires the pipeline stages behind a JSON API (/api/*)
  geography.py          Chicago-metro synthetic routing graph (15 stops, 6 vehicles)
  synthetic_docs.py     Seven canned freight scenarios (also used by the tests)
  hco.py                Haulage Constraint Ontology - 9 constraint types
  extractor.py          Claude API constraint extractor (with canned fallback)
  solver.py             OR-Tools VRP: weight-aware vehicle pick + labor + utilization
  hybrid_solver.py      CP-SAT anchors + NSGA-III Pareto front solver
  profiles.py           Seven retailer optimization profiles
  broker.py             Carrier broker adapter (mock + RateLinx stub)
  templates/, static/   Current single-page UI (served by Flask at /)
  tests/                pytest suite for hybrid_solver
frontend/               New front end (coming soon)
docs/                   PROJECT_EXPLAINED.md, white paper, patent draft
scripts/                One-off helper scripts
```

## Setup

```bash
python -m venv .venv
# Windows: .\.venv\Scripts\Activate.ps1   macOS/Linux: source .venv/bin/activate
pip install -r backend/requirements-dev.txt   # or backend/requirements.txt for runtime only
```

Runtime dependencies: Flask, OR-Tools, anthropic, pymoo (optional; enables
the NSGA-III stage of `hybrid_solver`).

## Run

```bash
# Optional: plug in real APIs
export ANTHROPIC_API_KEY=sk-ant-...     # real LLM extraction (otherwise canned)
export RATELINX_API_KEY=...             # real broker (otherwise mock)
cd backend
python app.py
```

Open **http://localhost:5000**.

## Test

```bash
cd backend
pytest            # ~3.5 min; 4 xfails document a known _scalarize_select gap
```

## The user journey

1. **Pick a freight document** from the dropdown.
2. **Run full pipeline** - extraction, HCO normalization, single-route solve,
   and portfolio solve (one route per retailer profile) all in sequence.
3. Review extracted constraints and the HCO-normalized CSD in the middle.
4. **The portfolio table** lists one optimized route per profile. Each row
   shows the chosen vehicle, miles, drive time, fuel cost, driver labor,
   CO2, chargeback risk, load utilization, and total cost. The cheapest
   row is starred.
5. Click any row to preview that profile's route on the map and see the
   profile's rationale ("why Home Depot picked differently").
6. Click **Tender** on any row to submit that route to the carrier broker.
   The mock RateLinx returns a realistic tender response: assigned carrier
   (SCAC, name, specialties), confirmation number, accepted rate, and a
   full expandable tender payload that mirrors EDI 204 shape.
7. **Print driver manifest** at the top-right produces a printable dispatch
   sheet for the currently-previewed route.

## Retailer profiles (in `backend/profiles.py`)

| Profile | Primary driver | Where it's used |
|---|---|---|
| Home Depot | Space utilization | Bulky hardgoods, minimize truck count |
| Walmart OTIF | MABD / chargeback | OTIF program dominates cost structure |
| Pharma | MABD + cold chain | Hospital/pharmacy replenishment |
| ESG-Forward | Carbon emissions | SBTi-committed shippers |
| Cost Discipline | Fuel + accessorial | Thin-margin 3PL fleet |
| Costco | Pallet + MABD | Warehouse-style replenishment |
| Balanced | Equal weights | Fallback when preferences unknown |

## Carrier broker integration

`broker.py` defines a `CarrierBrokerClient` interface with two implementations:

- **MockRateLinxClient** - default for the demo. Matches tenders to a pool
  of realistic-looking carriers (Heartland, HazLine, UrbanBox, etc.) based
  on equipment and specialty, returns ACCEPTED with confirmation number.
- **RateLinxClient** - stub showing exactly where real HTTP calls plug in.
  When `RATELINX_API_KEY`, `RATELINX_API_BASE`, and `RATELINX_TENANT_ID`
  env vars are set, the factory returns this client. Tenders are sent as
  POST to `{api_base}/tenders` with bearer auth.

The tender payload built by `broker.build_tender_payload` follows an
EDI-204-like shape: shipper block, equipment, hazmat/cold-chain flags,
ordered stops with MABD/appointment/services, totals, pricing. Swapping
in any other broker (C.H. Robinson, Navisphere, MercuryGate) is a matter
of mapping this dict to their API schema.

## What this proves (and doesn't)

**Proves:**
- End-to-end pipeline: unstructured docs -> constraints -> portfolio of routes -> tender.
- Vehicle selection responds to extracted load capacity and retailer preferences.
- Hard regulatory constraints (HOS driving-time cap, hazmat zone exclusions,
  cold-chain equipment requirements) are enforced.
- Every routing decision is auditable back to an HCO instance and source span.
- Tendering API pattern matches how real broker integrations work.

**Doesn't prove:**
- F1 0.91 extraction (requires fine-tuned LoRA on 50K annotated docs).
- Multi-vehicle split-tender (retail scenario's 24-pallet + urban Evanston
  load is served by a compromise V_53_LIFT vehicle; real dispatch would
  split across two trucks).
- Real EDI/ELD integration, validated Solomon-benchmark performance.

## Scale-up to investor-ready

Same nine items as before, plus three new carrier/profile-specific ones:

| # | Upgrade | Effort |
|---|---|---|
| 1 | Fine-tuned LoRA + tool-use extraction | 4-6 wks |
| 2 | Real PDF/email/EDI 204 ingestion | 2-3 wks |
| 3 | OSRM/HERE routing engine | 1-2 wks |
| 4 | NSGA-III true Pareto front solver | 2-3 wks |
| 5 | All 16 HCO constraints from Table 1 | 2-3 wks |
| 6 | OWL 2 + SHACL formal validation | 2-4 wks |
| 7 | Live ELD telematics | 4-6 wks |
| 8 | Multi-vehicle CVRPTW + split-tender | 2 wks |
| 9 | Pilot infra (auth, audit logs) | 4-6 wks |
| 10 | Real RateLinx adapter (replace stub with HTTP) | 1-2 wks |
| 11 | Persistent retailer profile DB + per-tenant editing | 1-2 wks |
| 12 | Tender response polling + webhook receiver | 1 wk |

## Architecture map back to the paper

| Paper stage | Prototype file |
|---|---|
| Stage 1 Doc ingestion | `synthetic_docs.py` |
| Stage 2 LLM extraction | `extractor.py` |
| Stage 3 HCO normalization | `hco.py` |
| Stage 4 Dual-principal weights | UI sliders + `profiles.py` |
| Stage 5 Multi-objective solver | `solver.py` (`solve_portfolio`), `hybrid_solver.py` |
| Tendering (new) | `broker.py` |

All files above live in `backend/`.
