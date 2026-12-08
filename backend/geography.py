"""
Synthetic Chicago-metro routing graph for the prototype.

Replaceable by a routing engine (OSRM / HERE / PC*MILER) when real road data
is required.
"""

from __future__ import annotations
from dataclasses import dataclass, asdict
from math import radians, sin, cos, asin, sqrt


@dataclass
class Stop:
    id: str
    name: str
    lat: float
    lon: float
    kind: str
    dock_height_ft: float = 48.0
    urban_access: bool = False
    hazmat_prohibited: bool = False
    cold_storage: bool = False
    notes: str = ""


STOPS = [
    Stop("DEPOT", "Chicago Freight Hub (Bedford Park)",
         41.7625, -87.8139, kind="depot", cold_storage=True),
    Stop("DC_BOLING", "MegaMart DC - Bolingbrook",
         41.6986, -88.0684, kind="dc"),
    Stop("DC_JOLIET", "PriceRite DC - Joliet",
         41.5250, -88.0817, kind="dc"),
    Stop("DC_AURORA", "StockCo DC - Aurora",
         41.7606, -88.3201, kind="dc"),
    Stop("DC_ELK", "NorthStar DC - Elk Grove Village",
         42.0036, -87.9703, kind="dc"),
    Stop("RETAIL_OAK", "Oakbrook Retail Plaza",
         41.8500, -87.9562, kind="retail", dock_height_ft=0.0),
    Stop("RETAIL_EVAN", "Evanston Urban Store",
         42.0451, -87.6877, kind="retail", dock_height_ft=0.0, urban_access=True),
    Stop("RETAIL_LOOP", "Downtown Loop Boutique",
         41.8827, -87.6278, kind="retail", dock_height_ft=0.0,
         urban_access=True, hazmat_prohibited=True,
         notes="Noise curfew 21:00-06:00"),
    Stop("PHARM_NAPER", "Naperville Regional Pharmacy",
         41.7508, -88.1535, kind="pharmacy", cold_storage=True),
    Stop("PHARM_SCHAUM", "Schaumburg Specialty Pharmacy",
         42.0334, -88.0834, kind="pharmacy", cold_storage=True),
    Stop("PHARM_OAKPARK", "Oak Park Hospital Pharmacy",
         41.8850, -87.7845, kind="pharmacy", cold_storage=True),
    Stop("PHARM_TINLEY", "Tinley Park Clinic Pharmacy",
         41.5734, -87.7845, kind="pharmacy", cold_storage=True),
    Stop("IND_GARY", "Gary Industrial - Steel Plant",
         41.5934, -87.3464, kind="industrial"),
    Stop("IND_CICERO", "Cicero Chemical Facility",
         41.8456, -87.7539, kind="industrial"),
    Stop("RES_LINCOLN", "Lincoln Park Residential Delivery",
         41.9217, -87.6487, kind="residential",
         dock_height_ft=0.0, urban_access=True, hazmat_prohibited=True),
]

STOP_BY_ID = {s.id: s for s in STOPS}


@dataclass
class VehicleClass:
    id: str
    name: str
    gvw_lb: int
    trailer_len_ft: int
    urban_capable: bool
    has_liftgate: bool
    has_reefer: bool
    has_heated_trailer: bool
    hazmat_certified: bool
    fuel_mpg: float
    co2_g_per_mile: float
    fixed_cost: float
    variable_cost_per_mile: float
    pallet_capacity: int
    cube_capacity_cuft: float
    payload_capacity_lb: int


VEHICLES = [
    VehicleClass("V_53_DRY", "53' Dry Van", gvw_lb=80000, trailer_len_ft=53,
                 urban_capable=False, has_liftgate=False,
                 has_reefer=False, has_heated_trailer=False,
                 hazmat_certified=False, fuel_mpg=6.5,
                 co2_g_per_mile=1620, fixed_cost=300, variable_cost_per_mile=1.85,
                 pallet_capacity=26, cube_capacity_cuft=3800,
                 payload_capacity_lb=45000),
    VehicleClass("V_53_REEF", "53' Reefer", gvw_lb=80000, trailer_len_ft=53,
                 urban_capable=False, has_liftgate=False,
                 has_reefer=True, has_heated_trailer=True,
                 hazmat_certified=False, fuel_mpg=5.8,
                 co2_g_per_mile=1820, fixed_cost=420, variable_cost_per_mile=2.15,
                 pallet_capacity=24, cube_capacity_cuft=3400,
                 payload_capacity_lb=42000),
    VehicleClass("V_26_REEF", "26' Reefer Box (urban)", gvw_lb=26000,
                 trailer_len_ft=26, urban_capable=True, has_liftgate=True,
                 has_reefer=True, has_heated_trailer=True,
                 hazmat_certified=False, fuel_mpg=8.2,
                 co2_g_per_mile=1280, fixed_cost=260, variable_cost_per_mile=1.55,
                 pallet_capacity=12, cube_capacity_cuft=1500,
                 payload_capacity_lb=14000),
    VehicleClass("V_26_LIFT", "26' Box Truck w/ Liftgate", gvw_lb=26000,
                 trailer_len_ft=26, urban_capable=True, has_liftgate=True,
                 has_reefer=False, has_heated_trailer=False,
                 hazmat_certified=False, fuel_mpg=9.0,
                 co2_g_per_mile=1170, fixed_cost=210, variable_cost_per_mile=1.25,
                 pallet_capacity=12, cube_capacity_cuft=1700,
                 payload_capacity_lb=18000),
    VehicleClass("V_53_LIFT", "53' Dry Van w/ Liftgate", gvw_lb=80000,
                 trailer_len_ft=53, urban_capable=False, has_liftgate=True,
                 has_reefer=False, has_heated_trailer=False,
                 hazmat_certified=False, fuel_mpg=6.3,
                 co2_g_per_mile=1680, fixed_cost=330, variable_cost_per_mile=1.95,
                 pallet_capacity=24, cube_capacity_cuft=3500,
                 payload_capacity_lb=42000),
    VehicleClass("V_HAZMAT", "48' Hazmat-Certified Tractor", gvw_lb=80000,
                 trailer_len_ft=48, urban_capable=False, has_liftgate=False,
                 has_reefer=False, has_heated_trailer=False,
                 hazmat_certified=True, fuel_mpg=6.2,
                 co2_g_per_mile=1700, fixed_cost=380, variable_cost_per_mile=2.00,
                 pallet_capacity=24, cube_capacity_cuft=3300,
                 payload_capacity_lb=42000),
]

VEHICLE_BY_ID = {v.id: v for v in VEHICLES}


URBAN_DETOUR = 1.30
AVG_SPEED_MPH = 38.0


def haversine_miles(lat1, lon1, lat2, lon2):
    R = 3958.8
    lat1, lon1, lat2, lon2 = map(radians, (lat1, lon1, lat2, lon2))
    dlat, dlon = lat2 - lat1, lon2 - lon1
    a = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
    return 2 * R * asin(sqrt(a))


def road_miles(a, b):
    return haversine_miles(a.lat, a.lon, b.lat, b.lon) * URBAN_DETOUR


def travel_minutes(a, b):
    return max(1, round(road_miles(a, b) / AVG_SPEED_MPH * 60))


def build_matrices(stop_ids):
    n = len(stop_ids)
    stops = [STOP_BY_ID[sid] for sid in stop_ids]
    dist = [[0.0] * n for _ in range(n)]
    time = [[0] * n for _ in range(n)]
    for i in range(n):
        for j in range(n):
            if i == j: continue
            dist[i][j] = round(road_miles(stops[i], stops[j]), 2)
            time[i][j] = travel_minutes(stops[i], stops[j])
    return {
        "stop_ids": stop_ids,
        "distance_miles": dist,
        "time_minutes": time,
    }


def stops_as_dicts():
    return [asdict(s) for s in STOPS]


def vehicles_as_dicts():
    return [asdict(v) for v in VEHICLES]
