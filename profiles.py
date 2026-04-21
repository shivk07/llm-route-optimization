"""
Retailer / consignee optimization profiles.

Each profile is a named weight vector over the six objectives used by the
solver. The manufacturer uses these to generate a portfolio of route
options — one per profile — then chooses the option that fits the
actual receiver's preferences.

In production, these would come from a database keyed to retailer accounts,
populated from contractual terms (OTIF penalty rates, sustainability
commitments, etc.). For the prototype we seed seven industry-representative
defaults; the UI allows editing and saving custom profiles.

Weights always sum to 1.0 within a profile. The six objectives are:
  transit_time      — minimize total on-duty time
  fuel_cost         — minimize fuel + variable per-mile cost
  carbon            — minimize CO2 emissions
  chargeback        — minimize expected MABD/OTIF chargeback exposure
  accessorial       — minimize lumper/liftgate/detention cost
  load_utilization  — maximize pallet/cube fill of the chosen vehicle
"""

from __future__ import annotations


PROFILES = [
    {
        "id": "home_depot",
        "name": "Home Depot — Space Optimization",
        "icon": "📦",
        "summary": "Bulky hardgoods, mixed SKUs. Maximize pallet fill per dispatched truck.",
        "rationale": "Retailer explicitly prioritizes space utilization to minimize truck count. MABD is a hard constraint but OTIF chargebacks are less aggressive than Walmart.",
        "weights": {
            "transit_time": 0.15,
            "fuel_cost": 0.10,
            "carbon": 0.10,
            "chargeback": 0.20,
            "accessorial": 0.05,
            "load_utilization": 0.40,
        },
    },
    {
        "id": "walmart_otif",
        "name": "Walmart OTIF — MABD First",
        "icon": "⏱",
        "summary": "On-Time In-Full chargebacks dominate cost structure. Every minute late is measurable dollars.",
        "rationale": "Walmart's OTIF program imposes 3% invoice chargebacks for lateness plus 3% for short shipments. Effective OTIF exposure easily exceeds fuel on any trip.",
        "weights": {
            "transit_time": 0.25,
            "fuel_cost": 0.05,
            "carbon": 0.05,
            "chargeback": 0.50,
            "accessorial": 0.05,
            "load_utilization": 0.10,
        },
    },
    {
        "id": "pharma",
        "name": "Pharma — MABD & Cold Chain",
        "icon": "💊",
        "summary": "Temperature excursion is effectively zero-tolerance. MABD matters because stockouts cost patient outcomes.",
        "rationale": "Cold-chain spec is enforced as a hard constraint; chargeback weight proxies the additional commercial signal on tight appointment windows at hospitals and pharmacies.",
        "weights": {
            "transit_time": 0.30,
            "fuel_cost": 0.05,
            "carbon": 0.10,
            "chargeback": 0.45,
            "accessorial": 0.05,
            "load_utilization": 0.05,
        },
    },
    {
        "id": "esg_forward",
        "name": "ESG-Forward Shipper",
        "icon": "🌱",
        "summary": "Public carbon commitments (SBTi, CDP). Carbon reduction justifies longer transit or higher fuel cost.",
        "rationale": "Shipper reports Scope-3 emissions and has committed to year-over-year reductions. Willing to accept a slower or more expensive route to hit the emissions target.",
        "weights": {
            "transit_time": 0.10,
            "fuel_cost": 0.15,
            "carbon": 0.45,
            "chargeback": 0.20,
            "accessorial": 0.05,
            "load_utilization": 0.05,
        },
    },
    {
        "id": "cost_discipline",
        "name": "Cost Discipline — 3PL Fleet",
        "icon": "💰",
        "summary": "Thin-margin 3PL. Fuel, accessorial, and wait time dominate. Speed is secondary to efficiency.",
        "rationale": "Carrier P&L drives this profile. Every dollar of lumper, liftgate, or detention is directly margin-negative. Willing to take a longer route if it reduces cost.",
        "weights": {
            "transit_time": 0.10,
            "fuel_cost": 0.40,
            "carbon": 0.10,
            "chargeback": 0.15,
            "accessorial": 0.20,
            "load_utilization": 0.05,
        },
    },
    {
        "id": "costco",
        "name": "Costco — Pallet Pure",
        "icon": "🛒",
        "summary": "Full-pallet replenishment to tight dock windows. Space + MABD both high-weighted.",
        "rationale": "Costco's warehouse-style replenishment is pallet-level. Dock appointments are tight and mis-routed loads drive away day's receiving slot.",
        "weights": {
            "transit_time": 0.25,
            "fuel_cost": 0.05,
            "carbon": 0.05,
            "chargeback": 0.30,
            "accessorial": 0.05,
            "load_utilization": 0.30,
        },
    },
    {
        "id": "balanced",
        "name": "Balanced Default",
        "icon": "⚖️",
        "summary": "Equal-ish weighting. Use when the retailer's preferences are unknown.",
        "rationale": "Fallback profile for new receivers or one-off deliveries without a negotiated contract preference.",
        "weights": {
            "transit_time": 0.20,
            "fuel_cost": 0.20,
            "carbon": 0.15,
            "chargeback": 0.20,
            "accessorial": 0.10,
            "load_utilization": 0.15,
        },
    },
]


def list_profiles() -> list[dict]:
    return PROFILES


def get_profile(profile_id: str) -> dict | None:
    for p in PROFILES:
        if p["id"] == profile_id:
            return p
    return None


def validate_weights(weights: dict) -> dict:
    """Normalize weights to sum to 1.0; backfill missing keys with zeros."""
    keys = ["transit_time", "fuel_cost", "carbon",
            "chargeback", "accessorial", "load_utilization"]
    w = {k: float(weights.get(k, 0.0)) for k in keys}
    total = sum(w.values()) or 1.0
    return {k: v / total for k, v in w.items()}
