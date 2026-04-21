"""
Synthetic Chicago-metro routing graph for the prototype.

In production this module would be replaced by a routing engine integration
(OSRM / HERE / PC*MILER) that returns real travel times, distances, and
edge-level infrastructure attributes (bridge ratings, height limits, hazmat
exclusions). For the prototype we bake in 15 representative nodes with the
metadata the HCO needs to consume.
"""

from __future__ import annotations
from dataclasses import dataclass, asdict, field
from math import radians, sin, cos, asin, sqrt
from typing import Optional


# ---------- Stops ----------
# Chicago hub + 14 delivery stops spread across the metro.
# Each stop carries the properties referenced by the HCO:
#   - dock_height_ft: 0 means ground-level (liftgate required), 48 = standard truck dock
#   - urban_access: True means 53' trailer cannot maneuver; requires smaller vehicle
#   - hazmat_prohibited: True means hazmat loads cannot be routed through this node
#   - cold_storage: True means the stop has on-site refrigerated staging
@dataclass
class Stop:
    id: str
    name: str
    lat: float
    lon: float
    kind: str  # "depot" | "dc" | "retail" | "pharmacy" | "residential"
    dock_height_ft: float = 48.0
    urban_access: bool = False
    hazmat_prohibited: bool = False
    cold_storage: bool = False
    notes: str = ""


STOPS: list[Stop] = [
    Stop("DEPOT", "Chicago Freight Hub (Bedford Park)",
         41.7625, -87.8139, kind="depot", cold_storage=True),
    # Big-box retail DCs — raised docks, standard access
    Stop("DC_BOLING", "MegaMart DC — Bolingbrook",
         41.6986, -88.0684, kind="dc"),
    Stop("DC_JOLIET", "PriceRite DC — Joliet",
         41.5250, -88.0817, kind="dc"),
    Stop("DC_AURORA", "StockCo DC — Aurora",
         41.7606, -88.3201, kind="dc"),
    Stop("DC_ELK", "NorthStar DC — Elk Grove Village",
         42.0036, -87.9703, kind="dc"),
    # Retail with ground-level docks — liftgate required
    Stop("RETAIL_OAK", "Oakbrook Retail Plaza",
         41.8500, -87.9562, kind="retail", dock_height_ft=0.0),
    Stop("RETAIL_EVAN", "Evanston Urban Store",
         42.0451, -87.6877, kind="retail", dock_height_ft=0.0, urban_access=True),
    Stop("RETAIL_LOOP", "Downtown Loop Boutique",
         41.8827, -87.6278, kind="retail", dock_height_ft=0.0,
         urban_access=True, hazmat_prohibited=True,
         notes="Noise curfew 21:00-06:00"),
    # Pharmacies — cold storage for pharma cold-chain scenario
    Stop("PHARM_NAPER", "Naperville Regional Pharmacy",
         41.7508, -88.1535, kind="pharmacy", cold_storage=True),
    Stop("PHARM_SCHAUM", "Schaumburg Specialty Pharmacy",
         42.0334, -88.0834, kind="pharmacy", cold_storage=True),
    Stop("PHARM_OAKPARK", "Oak Park Hospital Pharmacy",
         41.8850, -87.7845, kind="pharmacy", cold_storage=True),
    Stop("PHARM_TINLEY", "Tinley Park Clinic Pharmacy",
         41.5734, -87.7845, kind="pharmacy", cold_storage=True),
    # Industrial delivery points
    Stop("IND_GARY", "Gary Industrial — Steel Plant",
         41.5934, -87.3464, kind="industrial"),
    Stop("IND_CICERO", "Cicero Chemical Facility",
         41.8456, -87.7539, kind="industrial"),
    # Hazmat-prohibited downtown residential
    Stop("RES_LINCOLN", "Lincoln Park Residential Delivery",
         41.9217, -87.6487, kind="residential",
         dock_height_ft=0.0, urban_access=True, hazmat_prohibited=True),
]

STOP_BY_ID = {s.id: s for s in STOPS}


# ---------- Vehicle classes ----------
@dataclass
class VehicleClass:
    id: str
    name: str
    gvw_lb: int
    trailer_len_ft: int
    urban_capable: bool       # can this vehicle make urban-access stops?
    has_liftgate: bool
    has_reefer: bool           # refrigerated trailer
    has_heated_trailer: bool   # KFF-capable
    hazmat_certified: bool
    fuel_mpg: float
    co2_g_per_mile: float      # CO2-equivalent emissions per mile
    fixed_cost: float          # daily fixed cost ($)
    variable_cost_per_mile: float


VEHICLES: list[VehicleClass] = [
    VehicleClass("V_53_DRY", "53' Dry Van", gvw_lb=80000, trailer_len_ft=53,
                 urban_capable=False, has_liftgate=False,
                 has_reefer=False, has_heated_trailer=False,
                 hazmat_certified=False, fuel_mpg=6.5,
                 co2_g_per_mile=1620, fixed_cost=300, variable_cost_per_mile=1.85),
    VehicleClass("V_53_REEF", "53' Reefer", gvw_lb=80000, trailer_len_ft=53,
                 urban_capable=False, has_liftgate=False,
                 has_reefer=True, has_heated_trailer=True,
                 hazmat_certified=False, fuel_mpg=5.8,
                 co2_g_per_mile=1820, fixed_cost=420, variable_cost_per_mile=2.15),
    VehicleClass("V_26_LIFT", "26' Box Truck w/ Liftgate", gvw_lb=26000,
                 trailer_len_ft=26, urban_capable=True, has_liftgate=True,
                 has_reefer=False, has_heated_trailer=False,
                 hazmat_certified=False, fuel_mpg=9.0,
                 co2_g_per_mile=1170, fixed_cost=210, variable_cost_per_mile=1.25),
    VehicleClass("V_HAZMAT", "48' Hazmat-Certified Tractor", gvw_lb=80000,
                 trailer_len_ft=48, urban_capable=False, has_liftgate=False,
                 has_reefer=False, has_heated_trailer=False,
                 hazmat_certified=True, fuel_mpg=6.2,
                 co2_g_per_mile=1700, fixed_cost=380, variable_cost_per_mile=2.00),
]

VEHICLE_BY_ID = {v.id: v for v in VEHICLES}


# ---------- Distance / travel time ----------
def haversine_miles(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in miles between two points."""
    R = 3958.8  # Earth radius in miles
    lat1, lon1, lat2, lon2 = map(radians, (lat1, lon1, lat2, lon2))
    dlat, dlon = lat2 - lat1, lon2 - lon1
    a = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
    return 2 * R * asin(sqrt(a))


# Urban detour factor: real road distance is ~1.3x great-circle in dense metros.
URBAN_DETOUR = 1.30
AVG_SPEED_MPH = 38.0  # metro average including urban segments


def road_miles(a: Stop, b: Stop) -> float:
    return haversine_miles(a.lat, a.lon, b.lat, b.lon) * URBAN_DETOUR


def travel_minutes(a: Stop, b: Stop) -> int:
    return max(1, round(road_miles(a, b) / AVG_SPEED_MPH * 60))


def build_matrices(stop_ids: list[str]) -> dict:
    """Return distance (miles) and travel-time (minutes) matrices for a subset."""
    n = len(stop_ids)
    stops = [STOP_BY_ID[sid] for sid in stop_ids]
    dist = [[0.0] * n for _ in range(n)]
    time = [[0] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            dist[i][j] = round(road_miles(stops[i], stops[j]), 2)
            time[i][j] = travel_minutes(stops[i], stops[j])
    return {
        "stop_ids": stop_ids,
        "distance_miles": dist,
        "time_minutes": time,
    }


def stops_as_dicts() -> list[dict]:
    return [asdict(s) for s in STOPS]


def vehicles_as_dicts() -> list[dict]:
    return [asdict(v) for v in VEHICLES]
