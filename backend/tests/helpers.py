"""Shared CSD-building and mutation helpers for hybrid_solver tests.

Not collected by pytest (no test_ prefix); imported by conftest.py and the
test modules.
"""
from __future__ import annotations

import copy
from typing import Any

import synthetic_docs
import extractor
import hco

OBJ_KEYS = [
    "transit_time", "fuel_cost", "carbon",
    "chargeback", "accessorial", "load_utilization",
]

DEFAULT_WEIGHTS = {
    "transit_time": 0.30, "fuel_cost": 0.20, "carbon": 0.15,
    "chargeback": 0.20, "accessorial": 0.10, "load_utilization": 0.05,
}


def build_csd(scenario_id: str) -> dict[str, Any]:
    """Run the real extraction -> normalization pipeline for a canned scenario."""
    scenario = synthetic_docs.get_scenario(scenario_id)
    extraction = extractor.extract_constraints(scenario["text"], scenario_id)
    instances = hco.normalize_extraction(extraction["constraints"])
    conflicts = hco.detect_conflicts(instances)
    return hco.build_csd(instances, conflicts, scenario_id, scenario["stop_ids"])


def clone(csd: dict[str, Any]) -> dict[str, Any]:
    return copy.deepcopy(csd)


def inflate_all_load_manifests(csd: dict[str, Any], pallet_count: int) -> dict[str, Any]:
    """Set every LoadManifest's pallet_count to an unfillable value."""
    out = clone(csd)
    for c in out["constraints"]:
        if c["type"] == "LoadManifest":
            c["fields"]["pallet_count"] = pallet_count
    return out


def set_hos_cap_hours(csd: dict[str, Any], hours: float) -> dict[str, Any]:
    out = clone(csd)
    for c in out["constraints"]:
        if c["type"] == "HOSLimit":
            c["fields"]["max_driving_hours"] = hours
            return out
    out["constraints"].append({
        "type": "HOSLimit", "category": "Regulatory",
        "fields": {"max_driving_hours": hours, "max_on_duty_hours": hours,
                   "eld_required": True},
        "source_span": "(test)", "confidence": 1.0, "warnings": [],
    })
    return out


def add_conflicting_appointment_window(csd: dict[str, Any], stop_id: str) -> dict[str, Any]:
    """Append a second AppointmentWindow for stop_id whose end precedes its start.

    _windows() intersects all AppointmentWindow entries for the same stop
    (max of starts, min of ends), so this reliably produces hard_l < hard_e.
    """
    out = clone(csd)
    out["constraints"].append({
        "type": "AppointmentWindow", "category": "Temporal",
        "fields": {
            "stop_id": stop_id,
            "window_start_iso": "2026-04-20T18:00:00-05:00",
            "window_end_iso": "2026-04-20T17:00:00-05:00",
        },
        "source_span": "(test)", "confidence": 1.0, "warnings": [],
    })
    return out


def dominates(a: dict[str, float], b: dict[str, float]) -> bool:
    """True if objective dict a Pareto-dominates b (all six axes, all minimised)."""
    keys = list(a.keys())
    le_all = all(a[k] <= b[k] for k in keys)
    lt_any = any(a[k] < b[k] for k in keys)
    return le_all and lt_any
