"""
Stage 2 - LLM-based constraint extraction using Claude.

Design notes:
  - The HCO CONSTRAINT_SCHEMA is serialized into the system prompt so the
    model knows exactly which constraint types and field names to produce.
  - We request strict JSON output. In the investor build this would be
    replaced by Claude's tool-use with a tool schema = CONSTRAINT_SCHEMA,
    which guarantees schema-valid outputs instead of hoping.
  - Every extraction must include `source_span` (a verbatim substring of
    the input text) - Stage 3 uses this for hallucination detection.
  - If ANTHROPIC_API_KEY is not set, we fall back to a canned extraction
    so the rest of the pipeline still runs.
"""

from __future__ import annotations
import json
import os
import re
from typing import Any

from hco import CONSTRAINT_SCHEMA


MODEL_ID = "claude-sonnet-4-6"


SYSTEM_PROMPT = """\
You are a freight logistics constraint extractor. You will be given a single
freight document (load tender, bill of lading, or similar). Your job is to
extract structured constraint records conforming to the Haulage Constraint
Ontology (HCO).

Output strictly as a JSON object with a single key "constraints" whose value
is a JSON array. Each array element must have this shape:

  {
    "type": one of the HCO constraint type names listed below,
    "fields": object whose keys are the fields for that constraint type,
    "source_span": a verbatim substring from the document that grounds this
                   extraction (max 240 chars). REQUIRED.
    "confidence": number 0-1, your confidence in this extraction
  }

Emit one array element per distinct constraint instance. If a single load has
four MABD stops, emit four MABD elements. Use the exact stop IDs from the
document (they appear in parentheses, e.g. PHARM_NAPER). Convert temperatures
to Celsius and note the original unit via a "temp_unit" field when ambiguous.
Times in the documents are America/Chicago (CT); output ISO 8601 with local
offset. Never invent a value - if a field is not present in the text, omit it
from fields.

HCO CONSTRAINT TYPES AND FIELDS:
""" + json.dumps(CONSTRAINT_SCHEMA, indent=2)


def _call_claude(document_text: str) -> dict:
    """Make the real Claude API call. Returns parsed JSON or raises."""
    import anthropic
    client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    response = client.messages.create(
        model=MODEL_ID,
        max_tokens=4096,
        system=SYSTEM_PROMPT,
        messages=[{"role": "user", "content": document_text}],
    )
    text = "".join(
        block.text for block in response.content
        if getattr(block, "type", "") == "text"
    )
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.M)
    return json.loads(text)


CANNED = {
    "pharma_cold_chain": {
        "constraints": [
            {"type": "ColdChainSpec", "fields": {
                "set_temp_min_c": 2, "set_temp_max_c": 8,
                "max_excursion_minutes": 15, "load_value_usd": 185000,
                "temp_unit": "C"},
             "source_span": "Set temperature: 2C to 8C ... Maximum excursion above 8C: 15 minutes",
             "confidence": 0.97},
            {"type": "KeepFromFreezing", "fields": {
                "min_temp_c": 2, "heated_trailer_required": True, "temp_unit": "C"},
             "source_span": "KEEP FROM FREEZING: Do not allow product to fall below 2C",
             "confidence": 0.95},
            {"type": "MABD", "fields": {
                "stop_id": "PHARM_OAKPARK",
                "mabd_iso": "2026-04-21T10:00:00-05:00",
                "chargeback_rate_per_hour": 250, "chargeback_cap": 2000},
             "source_span": "Oak Park Hospital Pharmacy ... MABD: 04/21/2026 by 10:00 CT",
             "confidence": 0.94},
            {"type": "MABD", "fields": {
                "stop_id": "PHARM_NAPER",
                "mabd_iso": "2026-04-21T14:00:00-05:00",
                "chargeback_rate_per_hour": 250, "chargeback_cap": 2000},
             "source_span": "Naperville Regional Pharmacy ... MABD: 04/21/2026 by 14:00 CT",
             "confidence": 0.94},
            {"type": "MABD", "fields": {
                "stop_id": "PHARM_SCHAUM",
                "mabd_iso": "2026-04-21T16:30:00-05:00",
                "chargeback_rate_per_hour": 250, "chargeback_cap": 2000},
             "source_span": "Schaumburg Specialty Pharmacy ... MABD: 04/21/2026 by 16:30 CT",
             "confidence": 0.93},
            {"type": "MABD", "fields": {
                "stop_id": "PHARM_TINLEY",
                "mabd_iso": "2026-04-21T18:00:00-05:00",
                "chargeback_rate_per_hour": 250, "chargeback_cap": 2000},
             "source_span": "Tinley Park Clinic Pharmacy ... MABD: 04/21/2026 by 18:00 CT",
             "confidence": 0.92},
            {"type": "HOSLimit", "fields": {
                "max_driving_hours": 11, "max_on_duty_hours": 14, "eld_required": True},
             "source_span": "ELD required per 49 CFR Part 395",
             "confidence": 0.96},
            {"type": "LoadManifest", "fields": {"stop_id": "PHARM_OAKPARK",
                "pallet_count": 2, "cube_cuft": 32, "weight_lb": 1850},
             "source_span": "Load: 2 pallets / 32 cuft / 1,850 lb",
             "confidence": 0.95},
            {"type": "LoadManifest", "fields": {"stop_id": "PHARM_NAPER",
                "pallet_count": 3, "cube_cuft": 45, "weight_lb": 2700},
             "source_span": "Load: 3 pallets / 45 cuft / 2,700 lb",
             "confidence": 0.95},
            {"type": "LoadManifest", "fields": {"stop_id": "PHARM_SCHAUM",
                "pallet_count": 2, "cube_cuft": 30, "weight_lb": 2100},
             "source_span": "Load: 2 pallets / 30 cuft / 2,100 lb",
             "confidence": 0.95},
            {"type": "LoadManifest", "fields": {"stop_id": "PHARM_TINLEY",
                "pallet_count": 1, "cube_cuft": 18, "weight_lb": 950},
             "source_span": "Load: 1 pallet / 18 cuft / 950 lb",
             "confidence": 0.95},
        ]
    },

    "retail_replenishment": {
        "constraints": [
            {"type": "MABD", "fields": {"stop_id": "DC_BOLING",
                "mabd_iso": "2026-04-21T07:00:00-05:00",
                "chargeback_rate_per_hour": 0, "chargeback_cap": 0},
             "source_span": "MegaMart DC Bolingbrook ... MABD 04/21 by 07:00",
             "confidence": 0.92},
            {"type": "AppointmentWindow", "fields": {
                "stop_id": "DC_BOLING",
                "window_start_iso": "2026-04-21T06:30:00-05:00",
                "window_end_iso": "2026-04-21T07:30:00-05:00",
                "missed_penalty": 500},
             "source_span": "Dock appt: 06:30-07:30",
             "confidence": 0.9},
            {"type": "MABD", "fields": {"stop_id": "DC_JOLIET",
                "mabd_iso": "2026-04-21T09:00:00-05:00",
                "chargeback_rate_per_hour": 150, "chargeback_cap": 1500},
             "source_span": "Must arrive by 0900 04/21/26",
             "confidence": 0.88},
            {"type": "MABD", "fields": {"stop_id": "DC_AURORA",
                "mabd_iso": "2026-04-21T12:00:00-05:00",
                "chargeback_rate_per_hour": 150, "chargeback_cap": 1500},
             "source_span": "MABD 4/21/26, window 10:00-12:00",
             "confidence": 0.87},
            {"type": "LumperService", "fields": {
                "stop_id": "DC_AURORA", "lumper_fee_usd": 185, "avg_wait_minutes": 45},
             "source_span": "LUMPER REQUIRED - $185 cash or Comdata ... budget ~45 min wait",
             "confidence": 0.95},
            {"type": "MABD", "fields": {"stop_id": "RETAIL_OAK",
                "mabd_iso": "2026-04-21T14:00:00-05:00",
                "chargeback_rate_per_hour": 150, "chargeback_cap": 1500},
             "source_span": "Oakbrook Retail Plaza ... MABD 4/21 by 2pm",
             "confidence": 0.9},
            {"type": "LiftgateRequirement", "fields": {
                "stop_ids": ["RETAIL_OAK", "RETAIL_EVAN"],
                "added_dwell_minutes": 15},
             "source_span": "LIFTGATE REQUIRED (ground-level loading only, no dock)",
             "confidence": 0.97},
            {"type": "MABD", "fields": {"stop_id": "RETAIL_EVAN",
                "mabd_iso": "2026-04-21T16:00:00-05:00",
                "chargeback_rate_per_hour": 150, "chargeback_cap": 1500},
             "source_span": "Evanston Urban Store ... MABD 4/21/26 by 16:00",
             "confidence": 0.89},
            {"type": "HOSLimit", "fields": {
                "max_driving_hours": 11, "max_on_duty_hours": 14, "eld_required": True},
             "source_span": "HOS remaining must be >=10hr at start. ELD required.",
             "confidence": 0.9},
            {"type": "LoadManifest", "fields": {"stop_id": "DC_BOLING",
                "pallet_count": 5, "cube_cuft": 620, "weight_lb": 9400},
             "source_span": "Load: 5 pallets / 620 cuft / 9,400 lb",
             "confidence": 0.94},
            {"type": "LoadManifest", "fields": {"stop_id": "DC_JOLIET",
                "pallet_count": 6, "cube_cuft": 700, "weight_lb": 10200},
             "source_span": "Load: 6 pallets / 700 cuft / 10,200 lb",
             "confidence": 0.94},
            {"type": "LoadManifest", "fields": {"stop_id": "DC_AURORA",
                "pallet_count": 8, "cube_cuft": 950, "weight_lb": 13800},
             "source_span": "Load: 8 pallets / 950 cuft / 13,800 lb",
             "confidence": 0.94},
            {"type": "LoadManifest", "fields": {"stop_id": "RETAIL_OAK",
                "pallet_count": 3, "cube_cuft": 340, "weight_lb": 4100},
             "source_span": "Load: 3 pallets / 340 cuft / 4,100 lb",
             "confidence": 0.93},
            {"type": "LoadManifest", "fields": {"stop_id": "RETAIL_EVAN",
                "pallet_count": 2, "cube_cuft": 240, "weight_lb": 3700},
             "source_span": "Load: 2 pallets / 240 cuft / 3,700 lb",
             "confidence": 0.92},
        ]
    },

    "hazmat_distribution": {
        "constraints": [
            {"type": "HazmatRestriction", "fields": {
                "un_codes": ["UN1824", "UN1993"],
                "hazard_classes": ["Class 8", "Class 3"],
                "prohibited_zones": ["RETAIL_LOOP", "RES_LINCOLN"]},
             "source_span": "PROHIBITED: All City of Chicago tunnels ... Residential zones within City of Chicago",
             "confidence": 0.93},
            {"type": "AppointmentWindow", "fields": {
                "stop_id": "IND_GARY",
                "window_start_iso": "2026-04-21T08:00:00-05:00",
                "window_end_iso": "2026-04-21T16:00:00-05:00",
                "missed_penalty": 150},
             "source_span": "Gary Industrial ... Delivery window: 04/21/2026 08:00-16:00",
             "confidence": 0.92},
            {"type": "MABD", "fields": {"stop_id": "IND_CICERO",
                "mabd_iso": "2026-04-22T12:00:00-05:00",
                "chargeback_rate_per_hour": 0, "chargeback_cap": 0},
             "source_span": "Cicero Chemical Facility ... MABD: 04/22/2026 by 12:00 CT",
             "confidence": 0.9},
            {"type": "HOSLimit", "fields": {
                "max_driving_hours": 11, "max_on_duty_hours": 14, "eld_required": True},
             "source_span": "HOS compliance mandatory - no exemptions for hazmat loads.",
             "confidence": 0.95},
            {"type": "LoadManifest", "fields": {"stop_id": "IND_GARY",
                "pallet_count": 6, "cube_cuft": 560, "weight_lb": 14800},
             "source_span": "Load: 6 pallets / 560 cuft / 14,800 lb",
             "confidence": 0.94},
            {"type": "LoadManifest", "fields": {"stop_id": "IND_CICERO",
                "pallet_count": 4, "cube_cuft": 380, "weight_lb": 7600},
             "source_span": "Load: 4 pallets / 380 cuft / 7,600 lb",
             "confidence": 0.93},
        ]
    },
}


def extract_constraints(document_text: str, scenario_id: str) -> dict:
    """
    Extract constraints from a document. Returns a dict with a 'constraints'
    list and a 'source' indicator ('llm' | 'canned').
    """
    if os.environ.get("ANTHROPIC_API_KEY"):
        try:
            result = _call_claude(document_text)
            result["source"] = "llm"
            return result
        except Exception as e:
            fallback = dict(CANNED.get(scenario_id, {"constraints": []}))
            fallback["source"] = "canned_fallback"
            fallback["fallback_reason"] = f"{type(e).__name__}: {e}"
            return fallback
    result = dict(CANNED.get(scenario_id, {"constraints": []}))
    result["source"] = "canned"
    return result
