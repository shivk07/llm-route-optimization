# LLM Route Optimization — Working Prototype

A demo implementation of the five-stage pipeline from the white paper
*LLM-Powered Multi-Objective Route Optimization* (March 2026). Reads a
freight document, extracts constraints with Claude, normalizes them
through a simplified Haulage Constraint Ontology, and solves a
multi-objective VRP with Google OR-Tools.

## What's here

```
app.py              Flask app — wires the five stages behind a JSON API
geography.py        Chicago-metro synthetic routing graph (15 stops, 4 vehicles)
synthetic_docs.py   Three freight scenarios: pharma / retail / hazmat
hco.py              Haulage Constraint Ontology — 8 constraint types, normalization, conflict detection
extractor.py        Claude API constraint extractor (with canned fallback)
solver.py           Google OR-Tools multi-objective VRP solver
templates/index.html, static/app.js   Single-page UI with Leaflet map
```

## Setup

```bash
pip install -r requirements.txt
```

Three dependencies: Flask, OR-Tools, anthropic.

## Run

```bash
# Option 1: with Claude API (real extraction)
export ANTHROPIC_API_KEY=sk-...
python app.py

# Option 2: without API key (canned extraction — fully functional)
python app.py
```

Then open **http://localhost:5000**.

## Using the UI

1. **Pick a document** from the dropdown — one of the three synthetic scenarios.
2. **Run full pipeline** — extraction, normalization, and solve in sequence.
3. Watch the middle column fill with extracted constraints and the HCO-normalized CSD.
4. The map on the right shows the optimized route with numbered stops.
5. **Adjust the dual-principal weight sliders** (bottom) and click **Re-solve** to see how the optimization trades off when manufacturer and retailer have different priorities.
6. The **Alternatives** panel shows three pre-computed scenarios — time-first, cost-first, ESG-first — click any to preview its route on the map.

## What this proves

- **End-to-end pipeline works**: unstructured freight docs → structured constraints → solver → route.
- **Vehicle selection is driven by extracted constraints**: pharma scenario auto-picks a reefer with heat; retail auto-picks a liftgate-equipped urban-capable box truck; hazmat picks the hazmat-certified tractor.
- **Hard regulatory constraints are enforced**: hazmat loads cannot route through flagged stops; MABDs become hard time windows; HOS caps total route duration.
- **Multi-objective trade-offs are visible**: moving sliders visibly changes the solution.
- **Every routing decision is auditable** back to an HCO instance, which is traceable back to a source-document span.

## What this does NOT prove

- The paper's F1 0.91 constraint-extraction number — that requires the fine-tuned LoRA model on 50K annotated docs, which is out of scope for a prototype.
- Production throughput, live EDI integration, or live ELD telematics.
- Validated benchmarking against Solomon CVRPTW instances.

## Scale-up roadmap to investor-ready

Ordered by commercial impact. Rough engineering estimates for a two-person team.

| # | Upgrade | Effort | Value |
|---|---|---|---|
| 1 | Replace zero-shot Claude with fine-tuned LoRA + LLM tool-use extraction | 4-6 wks | Gets F1 from ~0.78 to paper's 0.91 claim |
| 2 | Real PDF/email/EDI ingestion (Stage 1) — extend `synthetic_docs.py` | 2-3 wks | Handles real-world documents |
| 3 | OSRM/HERE routing engine integration — replace `geography.py` matrices | 1-2 wks | Real road data + turn-by-turn |
| 4 | NSGA-III multi-objective solver — replace weighted-sum | 2-3 wks | True Pareto front instead of perturbed runs |
| 5 | Expand HCO to all 16 constraints from Table 1 | 2-3 wks | Full paper scope |
| 6 | Full OWL 2 ontology with SHACL validation | 2-4 wks | Formal reasoning + patent claim strength |
| 7 | Live ELD telematics integration — dynamic re-optimization | 4-6 wks | Mid-route re-routing on HOS updates |
| 8 | Multi-vehicle multi-depot CVRPTW — expand `solver.py` | 2 wks | Fleet-level routing not just single-load |
| 9 | Pilot deployment infra — auth, multi-tenant, audit logs | 4-6 wks | Real customer on-boarding |

## Architecture map back to the paper

| Paper stage | File |
|---|---|
| §3 Stage 1 — Multi-format doc ingestion | `synthetic_docs.py` (prototype) |
| §3 Stage 2 — LLM constraint extraction | `extractor.py` |
| §3 Stage 3 — Ontology-based normalization | `hco.py` |
| §3 Stage 4 — Dual-principal weight config | UI sliders in `static/app.js` |
| §3 Stage 5 — Multi-objective solver | `solver.py` |
| §4 Haulage Constraint Ontology | `hco.py` `CONSTRAINT_SCHEMA` |
| §5.1 Objective function | `solver.py` `arc_cost` callback |
| §5.2 Hard constraint enforcement | `solver.py` time dimension + vehicle filter |
| §5.3 Dual-principal blending | `static/app.js` `collectWeights().blended` |
| §5.4 Pareto scenario generation | `solver.py` `solve_scenarios` (perturbed weights) |
