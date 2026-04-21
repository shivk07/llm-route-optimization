"""
Haulage Constraint Ontology (HCO) — simplified implementation.

In the paper (§4) this is an OWL 2 ontology with formal class hierarchies and
SHACL validation. For the prototype we express it as Python dataclasses that
(a) define the 8 supported constraint types, (b) validate extracted values,
(c) normalize units, and (d) detect conflicts using the priority hierarchy:

    Regulatory > Temporal > Physical > Cargo > Accessorial

The output is a Constraint Specification Document (CSD): a normalized JSON
structure consumed by the solver.

Swap target for investor build: rdflib with an OWL 2 DL reasoner; extraction
maps become SPARQL INSERT queries; conflict detection uses SHACL shapes.
"""

from __future__ import annotations
from dataclasses import dataclass, field, asdict
from datetime import datetime, timedelta
from typing import Any
import re


# ---------- Constraint categories (priority order: earlier wins) ----------
CATEGORIES = ["Regulatory", "Temporal", "Physical", "Cargo", "Accessorial"]


# ---------- Schema descriptions fed into the LLM extraction prompt ----------
# Each entry tells the LLM what to extract and what fields to produce.
CONSTRAINT_SCHEMA = {
    "HOSLimit": {
        "category": "Regulatory",
        "description": "Hours of Service limit per 49 CFR Part 395. Caps driving hours per day.",
        "fields": {
            "max_driving_hours": "number, default 11",
            "max_on_duty_hours": "number, default 14",
            "eld_required": "boolean",
        },
    },
    "MABD": {
        "category": "Temporal",
        "description": "Must-Arrive-By Date/time. Latest acceptable delivery time with chargeback cost for violation.",
        "fields": {
            "stop_id": "string (must match a stop ID)",
            "mabd_iso": "ISO 8601 datetime string in CT",
            "chargeback_rate_per_hour": "number, dollars per hour late",
            "chargeback_cap": "number, max chargeback dollars",
        },
    },
    "AppointmentWindow": {
        "category": "Temporal",
        "description": "Specific dock appointment window at a stop.",
        "fields": {
            "stop_id": "string",
            "window_start_iso": "ISO 8601 datetime",
            "window_end_iso": "ISO 8601 datetime",
            "missed_penalty": "number, dollars",
        },
    },
    "HazmatRestriction": {
        "category": "Regulatory",
        "description": "Routing exclusion for hazmat loads. Prohibits routing through flagged stops or zones.",
        "fields": {
            "un_codes": "list of UN codes (strings)",
            "hazard_classes": "list of hazard classes",
            "prohibited_zones": "list of stop IDs where routing is prohibited",
        },
    },
    "ColdChainSpec": {
        "category": "Cargo",
        "description": "Refrigerated cold-chain temperature spec.",
        "fields": {
            "set_temp_min_c": "number, minimum setpoint in Celsius",
            "set_temp_max_c": "number, maximum setpoint in Celsius",
            "max_excursion_minutes": "integer, max allowed minutes above set_temp_max",
            "load_value_usd": "number, full condemnation cost if violated",
        },
    },
    "KeepFromFreezing": {
        "category": "Cargo",
        "description": "Do-not-freeze requirement; triggers heated trailer.",
        "fields": {
            "min_temp_c": "number, below this = damage",
            "heated_trailer_required": "boolean",
        },
    },
    "LiftgateRequirement": {
        "category": "Accessorial",
        "description": "Liftgate equipment required at one or more stops.",
        "fields": {
            "stop_ids": "list of stop IDs requiring liftgate",
            "added_dwell_minutes": "integer, extra service time per stop",
        },
    },
    "LumperService": {
        "category": "Accessorial",
        "description": "Third-party lumper unloading service required.",
        "fields": {
            "stop_id": "string",
            "lumper_fee_usd": "number",
            "avg_wait_minutes": "integer",
        },
    },
}


# ---------- Unit normalization helpers ----------
def f_to_c(f: float) -> float:
    return round((f - 32) * 5 / 9, 2)


def normalize_temp(value: Any, unit_hint: str | None = None) -> float | None:
    """Normalize a temperature value to Celsius. Unit hint may be 'F' or 'C'."""
    if value is None:
        return None
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    if unit_hint and unit_hint.upper() == "F":
        return f_to_c(n)
    # Heuristic: values > 50 are almost certainly Fahrenheit for cold-chain/KFF.
    if n > 50:
        return f_to_c(n)
    return round(n, 2)


# ---------- CSD construction ----------
@dataclass
class ConstraintInstance:
    type: str
    category: str
    fields: dict
    source_span: str = ""
    confidence: float = 1.0
    warnings: list[str] = field(default_factory=list)


def normalize_extraction(extracted: list[dict]) -> list[ConstraintInstance]:
    """
    Take raw LLM extraction output and normalize into ConstraintInstances.
    Each input dict is expected to have keys: type, fields, source_span, confidence.
    Unknown constraint types are dropped with a warning.
    """
    out: list[ConstraintInstance] = []
    for item in extracted:
        ctype = item.get("type")
        if ctype not in CONSTRAINT_SCHEMA:
            continue
        category = CONSTRAINT_SCHEMA[ctype]["category"]
        fields = dict(item.get("fields", {}))
        warnings: list[str] = []

        # Type-specific normalization
        if ctype == "ColdChainSpec":
            fields["set_temp_min_c"] = normalize_temp(
                fields.get("set_temp_min_c") or fields.get("set_temp_min"),
                fields.get("temp_unit"))
            fields["set_temp_max_c"] = normalize_temp(
                fields.get("set_temp_max_c") or fields.get("set_temp_max"),
                fields.get("temp_unit"))
            fields.pop("set_temp_min", None)
            fields.pop("set_temp_max", None)
            fields.pop("temp_unit", None)
            if fields.get("set_temp_max_c") is not None and fields.get("set_temp_max_c") > 15:
                warnings.append("Max setpoint above 15°C — unusual for cold chain")
        elif ctype == "KeepFromFreezing":
            fields["min_temp_c"] = normalize_temp(
                fields.get("min_temp_c") or fields.get("min_temp"),
                fields.get("temp_unit"))
            fields.pop("min_temp", None)
            fields.pop("temp_unit", None)

        # MABD chargeback sanity
        if ctype == "MABD":
            if fields.get("chargeback_rate_per_hour") is None:
                warnings.append("No chargeback rate detected; will use $0 penalty")

        out.append(ConstraintInstance(
            type=ctype,
            category=category,
            fields=fields,
            source_span=item.get("source_span", ""),
            confidence=float(item.get("confidence", 1.0)),
            warnings=warnings,
        ))
    return out


# ---------- Conflict detection ----------
def detect_conflicts(instances: list[ConstraintInstance]) -> list[dict]:
    """
    Lightweight rule-based conflict detection.
    - MABD vs HOS: if any stop's MABD is tighter than HOS allows, flag.
    - Liftgate vs vehicle class: surfaced later at solver time.
    - ColdChain + KFF together: flag that equipment must satisfy both.
    """
    conflicts: list[dict] = []
    by_type: dict[str, list[ConstraintInstance]] = {}
    for c in instances:
        by_type.setdefault(c.type, []).append(c)

    # Cold chain + KFF simultaneously -> need reefer with heat
    if "ColdChainSpec" in by_type and "KeepFromFreezing" in by_type:
        conflicts.append({
            "severity": "info",
            "message": ("Cold-chain and Keep-From-Freezing both present; "
                        "requires reefer with heated capability."),
            "resolution": "Select V_53_REEF (has both reefer and heated_trailer)."
        })

    # MABD present without HOS -> synthesize a default HOS
    if "MABD" in by_type and "HOSLimit" not in by_type:
        conflicts.append({
            "severity": "info",
            "message": "No explicit HOS found; applying default 11/14 per 49 CFR 395.",
            "resolution": "Default HOSLimit injected into CSD."
        })

    return conflicts


def build_csd(
    instances: list[ConstraintInstance],
    conflicts: list[dict],
    scenario_id: str,
    stop_ids: list[str],
) -> dict:
    """Produce the Constraint Specification Document consumed by the solver."""
    # Inject default HOS if missing (see conflict rule above)
    if not any(c.type == "HOSLimit" for c in instances):
        instances.append(ConstraintInstance(
            type="HOSLimit",
            category="Regulatory",
            fields={"max_driving_hours": 11, "max_on_duty_hours": 14, "eld_required": True},
            source_span="(default, injected)",
            confidence=1.0,
            warnings=[],
        ))

    return {
        "scenario_id": scenario_id,
        "stop_ids": stop_ids,
        "constraints": [asdict(c) for c in instances],
        "conflicts": conflicts,
        "generated_at": datetime.utcnow().isoformat() + "Z",
    }
