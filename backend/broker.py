"""
Carrier broker integration layer.

Abstracts tender submission to third-party carrier brokers (RateLinx,
Navisphere, MercuryGate, etc.). Implementations:
  - MockRateLinxClient: returns realistic fake tender responses. Used for
    demos and when no real credentials are configured.
  - RateLinxClient: stub showing exactly where real HTTP calls slot in.
    Requires API_KEY and API_URL env vars when enabled.

Tender payload follows the industry-standard shape: load metadata +
ordered stop sequence + equipment requirements + commodity description +
pricing. This maps 1:1 to EDI 204 Motor Carrier Load Tender fields.
"""

from __future__ import annotations
import os
import uuid
import random
import time
from abc import ABC, abstractmethod
from datetime import datetime, timedelta


# ---------- Tender payload construction ----------
def build_tender_payload(run, csd, profile=None, shipper_info=None):
    """
    Build a broker-agnostic tender payload from a solved route.
    This shape mirrors EDI 204 field structure and is easily mapped to
    each broker's REST/JSON API variant.
    """
    if shipper_info is None:
        shipper_info = {
            "name": "BrandCo Consumer Goods",
            "scac": "BRND",
            "contact": "Dispatch Desk",
            "phone": "+1-708-555-0100",
            "billing_email": "ap@brandco.example",
        }

    m = run.get("metrics", {})
    v = run.get("vehicle", {})
    route = run.get("route", [])
    arrival_times = run.get("arrival_times_min", {})
    load_by_stop = {c["fields"].get("stop_id"): c["fields"]
                    for c in csd["constraints"] if c["type"] == "LoadManifest"}
    mabd_by_stop = {c["fields"].get("stop_id"): c["fields"]
                    for c in csd["constraints"] if c["type"] == "MABD"}
    apt_by_stop = {c["fields"].get("stop_id"): c["fields"]
                   for c in csd["constraints"] if c["type"] == "AppointmentWindow"}
    liftgate_stops = []
    lumper_stops = {}
    for c in csd["constraints"]:
        if c["type"] == "LiftgateRequirement":
            liftgate_stops = c["fields"].get("stop_ids", [])
        if c["type"] == "LumperService":
            lumper_stops[c["fields"].get("stop_id")] = c["fields"]

    stops_payload = []
    for i, sid in enumerate(route):
        if sid == "DEPOT":
            continue
        load = load_by_stop.get(sid, {})
        services = []
        if sid in liftgate_stops: services.append("LIFTGATE")
        if sid in lumper_stops:
            services.append(f"LUMPER ${lumper_stops[sid].get('lumper_fee_usd', 0)}")
        stop_obj = {
            "sequence": i,
            "stop_id": sid,
            "eta_minutes_from_dispatch": arrival_times.get(sid),
            "pallet_count": load.get("pallet_count", 0),
            "cube_cuft": load.get("cube_cuft", 0),
            "weight_lb": load.get("weight_lb", 0),
            "services": services,
        }
        if sid in mabd_by_stop:
            stop_obj["mabd_iso"] = mabd_by_stop[sid].get("mabd_iso")
        if sid in apt_by_stop:
            stop_obj["appointment_start_iso"] = apt_by_stop[sid].get("window_start_iso")
            stop_obj["appointment_end_iso"] = apt_by_stop[sid].get("window_end_iso")
        stops_payload.append(stop_obj)

    hazmat = next((c["fields"] for c in csd["constraints"]
                   if c["type"] == "HazmatRestriction"), None)
    cold_chain = next((c["fields"] for c in csd["constraints"]
                       if c["type"] == "ColdChainSpec"), None)

    return {
        "tender_id_suggested": f"TND-{datetime.utcnow().strftime('%Y%m%d')}-{uuid.uuid4().hex[:8].upper()}",
        "scenario_id": csd.get("scenario_id"),
        "profile_id": (profile or {}).get("id"),
        "profile_name": (profile or {}).get("name"),
        "shipper": shipper_info,
        "equipment": {
            "vehicle_class_id": v.get("id"),
            "vehicle_class_name": v.get("name"),
            "pallet_capacity": v.get("pallet_capacity"),
            "cube_capacity_cuft": v.get("cube_capacity_cuft"),
        },
        "hazmat": hazmat,
        "cold_chain": cold_chain,
        "stops": stops_payload,
        "totals": {
            "total_miles": m.get("total_miles"),
            "total_drive_minutes": m.get("driver_labor_breakdown", {}).get("drive_minutes"),
            "total_pallets": m.get("utilization", {}).get("pallets_loaded"),
            "utilization_pct": m.get("utilization", {}).get("pallet_util_pct"),
        },
        "pricing": {
            "offered_rate_usd": round(m.get("fuel_cost_usd", 0)
                                      + m.get("driver_labor_usd", 0)
                                      + m.get("accessorial_usd", 0)
                                      + 450.0, 2),  # +$450 broker margin offer
            "fuel_surcharge_usd": round(m.get("fuel_cost_usd", 0) * 0.20, 2),
            "accessorial_usd": m.get("accessorial_usd"),
            "chargeback_exposure_usd": m.get("chargeback_usd"),
        },
    }


# ---------- Client interface ----------
class CarrierBrokerClient(ABC):
    @abstractmethod
    def submit_tender(self, payload: dict) -> dict:
        """Submit a tender. Returns response with tender_id, status, etc."""
        ...

    @abstractmethod
    def get_tender_status(self, tender_id: str) -> dict:
        """Poll for accept/reject status of a previously submitted tender."""
        ...


# ---------- Mock implementation (used for demo) ----------
CARRIER_POOL = [
    {"scac": "HDNT", "name": "Heartland Temp-Controlled Freight",
     "specialties": ["reefer", "pharma"], "avg_response_s": 45},
    {"scac": "MWEX", "name": "Midwest Express Logistics",
     "specialties": ["dry_van", "retail_dc"], "avg_response_s": 20},
    {"scac": "HZLN", "name": "HazLine Transport Inc.",
     "specialties": ["hazmat"], "avg_response_s": 90},
    {"scac": "URBX", "name": "UrbanBox Last-Mile",
     "specialties": ["urban", "liftgate"], "avg_response_s": 15},
    {"scac": "CNSO", "name": "Consolidated Freight Services",
     "specialties": ["dry_van"], "avg_response_s": 25},
]


class MockRateLinxClient(CarrierBrokerClient):
    """
    Fake broker that immediately 'accepts' a tender by matching it to a
    plausible carrier from CARRIER_POOL based on equipment/specialty.
    """

    def __init__(self):
        self._store: dict[str, dict] = {}

    def _match_carrier(self, payload: dict) -> dict:
        specialties = []
        vclass = (payload.get("equipment") or {}).get("vehicle_class_id", "")
        if "REEF" in vclass: specialties.append("reefer")
        if payload.get("cold_chain"): specialties.append("pharma")
        if payload.get("hazmat"): specialties.append("hazmat")
        if "26" in vclass: specialties.append("urban")
        any_liftgate = any("LIFTGATE" in s.get("services", [])
                           for s in payload.get("stops", []))
        if any_liftgate: specialties.append("liftgate")
        if not specialties: specialties.append("dry_van")

        ranked = sorted(
            CARRIER_POOL,
            key=lambda c: -len(set(c["specialties"]) & set(specialties))
        )
        return ranked[0]

    def submit_tender(self, payload: dict) -> dict:
        tid = payload.get("tender_id_suggested", f"TND-{uuid.uuid4().hex[:10].upper()}")
        carrier = self._match_carrier(payload)
        # Simulate a small delay variance for realism.
        accept_eta_s = carrier["avg_response_s"] + random.randint(-5, 15)
        response = {
            "tender_id": tid,
            "broker": "RateLinx (mock)",
            "status": "ACCEPTED",
            "assigned_carrier": carrier,
            "confirmation_number": f"RL-{uuid.uuid4().hex[:8].upper()}",
            "accepted_rate_usd": payload.get("pricing", {}).get("offered_rate_usd"),
            "submitted_at": datetime.utcnow().isoformat() + "Z",
            "carrier_ack_in_seconds": accept_eta_s,
            "notes": (f"Auto-matched to {carrier['name']} based on "
                      f"specialties: {', '.join(carrier['specialties'])}."),
            "tracking_url": f"https://ratelinx.example/tenders/{tid}",
        }
        self._store[tid] = response
        return response

    def get_tender_status(self, tender_id: str) -> dict:
        return self._store.get(tender_id, {
            "tender_id": tender_id,
            "status": "NOT_FOUND",
            "error": "No tender with that ID in mock store.",
        })


# ---------- Real adapter stub (to be wired when creds are available) ----------
class RateLinxClient(CarrierBrokerClient):
    """
    Real RateLinx client stub. Replace the TODOs with actual HTTP calls
    when you have API credentials and docs.

    Expected env vars when enabled:
      RATELINX_API_KEY        bearer token
      RATELINX_API_BASE       e.g. https://api.ratelinx.com/v2
      RATELINX_TENANT_ID      customer tenant identifier
    """
    def __init__(self):
        self.api_key = os.environ.get("RATELINX_API_KEY")
        self.api_base = os.environ.get("RATELINX_API_BASE",
                                       "https://api.ratelinx.com/v2")
        self.tenant_id = os.environ.get("RATELINX_TENANT_ID")

    def submit_tender(self, payload: dict) -> dict:
        if not self.api_key:
            raise RuntimeError(
                "RATELINX_API_KEY not set. Use MockRateLinxClient for demo.")
        # TODO: replace with real HTTP POST to {self.api_base}/tenders
        #   headers={"Authorization": f"Bearer {self.api_key}",
        #            "X-Tenant": self.tenant_id}
        #   json=map_payload_to_ratelinx_schema(payload)
        # Parse the response and return a dict with tender_id + status.
        raise NotImplementedError("Real RateLinx submit_tender not yet wired.")

    def get_tender_status(self, tender_id: str) -> dict:
        if not self.api_key:
            raise RuntimeError("RATELINX_API_KEY not set.")
        # TODO: GET {self.api_base}/tenders/{tender_id}
        raise NotImplementedError("Real RateLinx get_tender_status not yet wired.")


# ---------- Factory ----------
def get_broker_client() -> CarrierBrokerClient:
    """
    Return the configured broker client.
    If RATELINX_API_KEY is set, use the real client; otherwise fall back
    to the mock. This mirrors the same env-var-controlled fallback that
    the extractor uses.
    """
    if os.environ.get("RATELINX_API_KEY"):
        try:
            return RateLinxClient()
        except Exception:
            pass
    return MockRateLinxClient()
