"""
Stage 5 - Multi-objective VRP solver using Google OR-Tools.

Features:
  - Weight-aware vehicle selection driven by the profile's objective weights
  - Hard regulatory constraints (HOS driving cap, hazmat zone exclusion)
  - Time dimension with hard appointment-window enforcement and a soft,
    weight-priced MABD deadline (chargeback cost scales with the
    "chargeback" objective weight)
  - Driver labor + detention cost model (on-duty vs off-duty wait split)
  - Load utilization tracking with opportunity cost for unused capacity
  - Portfolio solve: one route per retailer profile
"""

from __future__ import annotations
from datetime import datetime
from typing import Any

from ortools.constraint_solver import pywrapcp, routing_enums_pb2

import geography


DAY_START = datetime.fromisoformat("2026-04-20T14:00:00-05:00")
HORIZON_MIN = 48 * 60

DRIVER_HOURLY_WAGE = 28.00
ON_DUTY_WAIT_THRESHOLD_MIN = 120
DETENTION_FREE_MIN = 120
DETENTION_RATE_PER_HOUR = 75.00


# ---------- Equipment & load helpers ----------
def required_equipment(csd):
    req = {"reefer": False, "heated": False, "liftgate": False,
           "hazmat": False, "urban": False}
    for c in csd["constraints"]:
        if c["type"] == "ColdChainSpec": req["reefer"] = True
        if c["type"] == "KeepFromFreezing": req["heated"] = True
        if c["type"] == "LiftgateRequirement": req["liftgate"] = True
        if c["type"] == "HazmatRestriction": req["hazmat"] = True
    for sid in csd["stop_ids"]:
        s = geography.STOP_BY_ID.get(sid)
        if s and s.urban_access:
            req["urban"] = True
    return req


def total_load(csd):
    pallets = 0
    cube = 0.0
    weight = 0.0
    by_stop = {}
    for c in csd["constraints"]:
        if c["type"] == "LoadManifest":
            f = c["fields"]
            pallets += int(f.get("pallet_count", 0))
            cube += float(f.get("cube_cuft", 0))
            weight += float(f.get("weight_lb", 0))
            by_stop[f.get("stop_id", "")] = f
    return {"pallets": pallets, "cube_cuft": cube,
            "weight_lb": weight, "by_stop": by_stop}


def pick_vehicle(csd, weights=None):
    """Weight-aware vehicle selection from equipment- and load-feasible set."""
    if weights is None:
        weights = {}
    req = required_equipment(csd)
    load = total_load(csd)

    def equipment_ok(v):
        if req["reefer"] and not v.has_reefer: return False
        if req["heated"] and not v.has_heated_trailer: return False
        if req["liftgate"] and not v.has_liftgate: return False
        if req["hazmat"] and not v.hazmat_certified: return False
        # urban is a scoring preference, not hard requirement
        return True

    candidates = []
    for v in geography.VEHICLES:
        if not equipment_ok(v): continue
        if load["pallets"] > v.pallet_capacity: continue
        if load["weight_lb"] > v.payload_capacity_lb: continue
        if load["cube_cuft"] > v.cube_capacity_cuft: continue
        candidates.append(v)

    if not candidates:
        # Fall back to equipment-only filter if no vehicle fits the load.
        for v in geography.VEHICLES:
            if equipment_ok(v): return v
        return geography.VEHICLES[0]

    max_pal = max(v.pallet_capacity for v in candidates)
    max_mpg = max(v.fuel_mpg for v in candidates)
    max_co2 = max(v.co2_g_per_mile for v in candidates)
    max_fixed = max(v.fixed_cost for v in candidates)

    w_util = float(weights.get("load_utilization", 0))
    w_fuel = float(weights.get("fuel_cost", 0))
    w_carbon = float(weights.get("carbon", 0))
    w_access = float(weights.get("accessorial", 0))

    def score(v):
        util = load["pallets"] / v.pallet_capacity if v.pallet_capacity else 0
        util_term = (1.0 - util) * w_util
        fuel_term = (1.0 - v.fuel_mpg / max_mpg) * w_fuel
        carbon_term = (v.co2_g_per_mile / max_co2) * w_carbon
        access_term = (v.fixed_cost / max_fixed) * w_access
        size_bias = v.pallet_capacity / max_pal * 0.02
        urban_term = 0.3 if (req["urban"] and not v.urban_capable) else 0.0
        return util_term + fuel_term + carbon_term + access_term + size_bias + urban_term

    return min(candidates, key=score)


def apply_hazmat_exclusions(csd, stop_ids):
    has_hazmat = any(c["type"] == "HazmatRestriction" for c in csd["constraints"])
    if not has_hazmat:
        return stop_ids
    kept = []
    for sid in stop_ids:
        s = geography.STOP_BY_ID.get(sid)
        if s and s.hazmat_prohibited:
            continue
        kept.append(sid)
    return kept


def stop_time_window(csd, stop_id):
    """Hard dock window for a stop. Only AppointmentWindow is hard here -
    MABD is a soft deadline, priced via chargeback (see mabd_info() and its
    use in solve()), so it must not shrink this hard range."""
    earliest, latest = 0, HORIZON_MIN
    for c in csd["constraints"]:
        f = c["fields"]
        if c["type"] == "AppointmentWindow" and f.get("stop_id") == stop_id:
            try:
                ws = datetime.fromisoformat(f["window_start_iso"])
                we = datetime.fromisoformat(f["window_end_iso"])
                earliest = max(earliest, int((ws - DAY_START).total_seconds() // 60))
                latest = min(latest, int((we - DAY_START).total_seconds() // 60))
            except Exception:
                pass
    return max(0, earliest), max(earliest + 1, latest)


def mabd_info(csd, stop_id):
    """Return (deadline_minutes, chargeback_rate_per_hour, chargeback_cap)
    for stop_id's MABD constraint, or None if it has no MABD."""
    for c in csd["constraints"]:
        if c["type"] == "MABD" and c["fields"].get("stop_id") == stop_id:
            f = c["fields"]
            try:
                deadline = datetime.fromisoformat(f["mabd_iso"])
                deadline_min = int((deadline - DAY_START).total_seconds() // 60)
            except Exception:
                continue
            rate = float(f.get("chargeback_rate_per_hour", 0))
            cap = float(f.get("chargeback_cap", 0)) or float("inf")
            return deadline_min, rate, cap
    return None


def service_time_minutes(csd, stop_id):
    base = 15
    for c in csd["constraints"]:
        f = c["fields"]
        if c["type"] == "LiftgateRequirement" and stop_id in (f.get("stop_ids") or []):
            base += int(f.get("added_dwell_minutes", 15))
        if c["type"] == "LumperService" and f.get("stop_id") == stop_id:
            base += int(f.get("avg_wait_minutes", 30))
    return base


# ---------- Main solve ----------
def solve(csd, weights):
    vehicle = pick_vehicle(csd, weights)
    stop_ids = apply_hazmat_exclusions(csd, csd["stop_ids"])
    assert stop_ids[0] == "DEPOT", "First stop must be the depot"
    load = total_load(csd)

    matrices = geography.build_matrices(stop_ids)
    n = len(stop_ids)

    manager = pywrapcp.RoutingIndexManager(n, 1, 0)
    routing = pywrapcp.RoutingModel(manager)

    w_time = float(weights.get("transit_time", 0.3))
    w_fuel = float(weights.get("fuel_cost", 0.2))
    w_carbon = float(weights.get("carbon", 0.15))
    w_chargeback = float(weights.get("chargeback", 0.0))

    def arc_cost(from_idx, to_idx):
        a = manager.IndexToNode(from_idx)
        b = manager.IndexToNode(to_idx)
        miles = matrices["distance_miles"][a][b]
        travel_mins = matrices["time_minutes"][a][b]
        service_mins = service_time_minutes(csd, stop_ids[b]) if b != 0 else 0
        driver_mins = travel_mins + service_mins
        fuel_cost = (miles / max(vehicle.fuel_mpg, 0.1)) * 4.20
        fuel_cost += miles * vehicle.variable_cost_per_mile * 0.15
        carbon_cost_usd = miles * (vehicle.co2_g_per_mile / 1000) * 0.05
        driver_cost_usd = driver_mins * (DRIVER_HOURLY_WAGE / 60.0)
        time_cost_usd = travel_mins * 0.90
        scalar = (w_time * (time_cost_usd + driver_cost_usd)
                  + w_fuel * fuel_cost
                  + w_carbon * carbon_cost_usd)
        return int(round(scalar * 100))

    transit_cb = routing.RegisterTransitCallback(arc_cost)
    routing.SetArcCostEvaluatorOfAllVehicles(transit_cb)

    def time_cb(from_idx, to_idx):
        a = manager.IndexToNode(from_idx)
        b = manager.IndexToNode(to_idx)
        travel = matrices["time_minutes"][a][b]
        service = service_time_minutes(csd, stop_ids[a]) if a != 0 else 0
        return travel + service

    time_cb_idx = routing.RegisterTransitCallback(time_cb)
    routing.AddDimension(time_cb_idx, 120, HORIZON_MIN, False, "Time")
    time_dim = routing.GetDimensionOrDie("Time")

    for node_idx, sid in enumerate(stop_ids):
        if node_idx == 0:
            time_dim.CumulVar(routing.Start(0)).SetRange(0, HORIZON_MIN)
            continue
        earliest, latest = stop_time_window(csd, sid)
        index = manager.NodeToIndex(node_idx)
        time_dim.CumulVar(index).SetRange(earliest, latest)

        # Soft MABD deadline: arriving after it is allowed (unlike
        # AppointmentWindow) but costs w_chargeback * rate-per-minute for
        # every minute late, so the chargeback slider actually steers the
        # route/stop-order search instead of only being reported after the
        # fact.
        info = mabd_info(csd, sid)
        if info is not None:
            deadline_min, rate, _cap = info
            coeff = int(round(w_chargeback * (rate / 60.0) * 100))
            if coeff > 0:
                time_dim.SetCumulVarSoftUpperBound(index, deadline_min, coeff)

    hos_hours = 11
    for c in csd["constraints"]:
        if c["type"] == "HOSLimit":
            hos_hours = int(c["fields"].get("max_driving_hours", 11))
    time_dim.SetGlobalSpanCostCoefficient(0)

    def drive_cb(from_idx, to_idx):
        a = manager.IndexToNode(from_idx)
        b = manager.IndexToNode(to_idx)
        return matrices["time_minutes"][a][b]

    drive_cb_idx = routing.RegisterTransitCallback(drive_cb)
    routing.AddDimension(drive_cb_idx, 0, hos_hours * 60, True, "Drive")

    search = pywrapcp.DefaultRoutingSearchParameters()
    search.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    search.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    search.time_limit.seconds = 5

    solution = routing.SolveWithParameters(search)

    if solution is None:
        return {"feasible": False,
                "reason": "No feasible solution under given constraints.",
                "vehicle": vehicle.id,
                "stop_ids_considered": stop_ids}

    route_nodes = []
    idx = routing.Start(0)
    while not routing.IsEnd(idx):
        route_nodes.append(manager.IndexToNode(idx))
        idx = solution.Value(routing.NextVar(idx))
    route_nodes.append(manager.IndexToNode(idx))

    total_miles = 0.0
    total_minutes = 0
    for i in range(len(route_nodes) - 1):
        a, b = route_nodes[i], route_nodes[i + 1]
        total_miles += matrices["distance_miles"][a][b]
        total_minutes += matrices["time_minutes"][a][b]

    route = [stop_ids[n] for n in route_nodes]

    arrival_times = {}
    idx = routing.Start(0)
    while not routing.IsEnd(idx):
        node = manager.IndexToNode(idx)
        arrival_times[stop_ids[node]] = solution.Value(time_dim.CumulVar(idx))
        idx = solution.Value(routing.NextVar(idx))
    end_node = manager.IndexToNode(idx)
    arrival_times[stop_ids[end_node] + "__end"] = solution.Value(time_dim.CumulVar(idx))

    chargeback_total = 0.0
    for c in csd["constraints"]:
        if c["type"] != "MABD":
            continue
        sid = c["fields"].get("stop_id")
        if sid not in arrival_times:
            continue
        info = mabd_info(csd, sid)
        if info is None:
            continue
        deadline_min, rate, cap = info
        if arrival_times[sid] > deadline_min:
            hours_late = (arrival_times[sid] - deadline_min) / 60
            chargeback_total += min(rate * hours_late, cap)

    accessorial = 0.0
    for c in csd["constraints"]:
        if c["type"] == "LumperService" and c["fields"].get("stop_id") in route:
            accessorial += float(c["fields"].get("lumper_fee_usd", 0))
        if c["type"] == "LiftgateRequirement":
            for sid in c["fields"].get("stop_ids", []):
                if sid in route:
                    accessorial += 45.0

    fuel_gal = total_miles / max(vehicle.fuel_mpg, 0.1)
    fuel_cost = fuel_gal * 4.20 + total_miles * vehicle.variable_cost_per_mile
    co2_kg = total_miles * vehicle.co2_g_per_mile / 1000.0

    # Driver labor (drive + service + on-duty wait, with off-duty split).
    drive_minutes = int(total_minutes)
    service_minutes = 0
    onduty_wait_minutes = 0
    offduty_rest_minutes = 0
    detention_usd = 0.0
    per_stop_wait = []

    implied_cum = solution.Value(time_dim.CumulVar(routing.Start(0)))
    for i, node in enumerate(route_nodes):
        sid = stop_ids[node]
        stop_service = 0
        if i > 0 and node != 0:
            stop_service = service_time_minutes(csd, sid)
        service_minutes += stop_service

        if i < len(route_nodes) - 1:
            actual_arrival = arrival_times.get(sid)
        else:
            actual_arrival = arrival_times.get(sid + "__end")
        if actual_arrival is None:
            actual_arrival = implied_cum

        wait = max(0, actual_arrival - implied_cum)
        onduty = min(wait, ON_DUTY_WAIT_THRESHOLD_MIN)
        offduty = wait - onduty
        onduty_wait_minutes += onduty
        offduty_rest_minutes += offduty

        dock_time = stop_service + onduty
        if dock_time > DETENTION_FREE_MIN and i > 0 and node != 0:
            detention_usd += ((dock_time - DETENTION_FREE_MIN) / 60.0
                              * DETENTION_RATE_PER_HOUR)

        per_stop_wait.append({
            "stop_id": sid,
            "wait_min": wait,
            "onduty_min": onduty,
            "offduty_min": offduty,
            "service_min": stop_service,
        })

        implied_cum = actual_arrival + stop_service
        if i < len(route_nodes) - 1:
            implied_cum += matrices["time_minutes"][node][route_nodes[i + 1]]

    onduty_minutes = drive_minutes + service_minutes + onduty_wait_minutes
    driver_labor_usd = onduty_minutes * (DRIVER_HOURLY_WAGE / 60.0)
    accessorial += detention_usd

    # Load utilization
    pal_util = (load["pallets"] / vehicle.pallet_capacity) if vehicle.pallet_capacity else 0.0
    cube_util = (load["cube_cuft"] / vehicle.cube_capacity_cuft) if vehicle.cube_capacity_cuft else 0.0
    weight_util = (load["weight_lb"] / vehicle.payload_capacity_lb) if vehicle.payload_capacity_lb else 0.0
    unused_pallets = max(0, vehicle.pallet_capacity - load["pallets"])
    opportunity_cost_usd = unused_pallets * 55.0
    fixed_vehicle_cost_usd = float(getattr(vehicle, "fixed_cost", 0.0) or 0.0)

    compliance_audit = []
    for c in csd["constraints"]:
        if c["type"] == "MABD":
            status = "priced"  # soft deadline, violation costs chargeback
        elif c["category"] in ("Regulatory", "Temporal"):
            status = "enforced"
        else:
            status = "objective"
        compliance_audit.append({
            "type": c["type"],
            "status": status,
            "source_span": c.get("source_span", ""),
        })

    total_cost = (fuel_cost + driver_labor_usd + accessorial
                  + chargeback_total + opportunity_cost_usd
                  + fixed_vehicle_cost_usd)

    return {
        "feasible": True,
        "vehicle": {
            "id": vehicle.id, "name": vehicle.name,
            "gvw_lb": vehicle.gvw_lb, "urban_capable": vehicle.urban_capable,
            "pallet_capacity": vehicle.pallet_capacity,
            "cube_capacity_cuft": vehicle.cube_capacity_cuft,
        },
        "route": route,
        "arrival_times_min": arrival_times,
        "metrics": {
            "total_miles": round(total_miles, 1),
            "total_minutes": int(total_minutes),
            "fuel_gal": round(fuel_gal, 1),
            "fuel_cost_usd": round(fuel_cost, 2),
            "co2_kg": round(co2_kg, 1),
            "chargeback_usd": round(chargeback_total, 2),
            "accessorial_usd": round(accessorial, 2),
            "vehicle_fixed_cost_usd": round(fixed_vehicle_cost_usd, 2),
            "driver_labor_usd": round(driver_labor_usd, 2),
            "driver_labor_breakdown": {
                "drive_minutes": drive_minutes,
                "service_minutes": service_minutes,
                "onduty_wait_minutes": onduty_wait_minutes,
                "offduty_rest_minutes": offduty_rest_minutes,
                "onduty_minutes_total": onduty_minutes,
                "hourly_wage_usd": DRIVER_HOURLY_WAGE,
            },
            "detention_usd": round(detention_usd, 2),
            "per_stop_wait": per_stop_wait,
            "utilization": {
                "pallets_loaded": load["pallets"],
                "pallet_capacity": vehicle.pallet_capacity,
                "pallet_util_pct": round(pal_util * 100, 1),
                "cube_util_pct": round(cube_util * 100, 1),
                "weight_util_pct": round(weight_util * 100, 1),
                "unused_pallet_positions": unused_pallets,
                "opportunity_cost_usd": round(opportunity_cost_usd, 2),
            },
            "total_cost_usd": round(total_cost, 2),
        },
        "compliance_audit": compliance_audit,
        "weights_used": weights,
    }


def solve_scenarios(csd, blended_weights):
    runs = [
        ("primary", blended_weights),
        ("time_first", {"transit_time": 0.55, "fuel_cost": 0.15, "carbon": 0.05,
                        "chargeback": 0.20, "accessorial": 0.03, "load_utilization": 0.02}),
        ("cost_first", {"transit_time": 0.15, "fuel_cost": 0.45, "carbon": 0.05,
                        "chargeback": 0.15, "accessorial": 0.15, "load_utilization": 0.05}),
        ("esg_first", {"transit_time": 0.15, "fuel_cost": 0.15, "carbon": 0.45,
                       "chargeback": 0.15, "accessorial": 0.05, "load_utilization": 0.05}),
    ]
    out = []
    for label, w in runs:
        result = solve(csd, w)
        result["label"] = label
        out.append(result)
    return out


def solve_portfolio(csd, profiles):
    """Run solver once per retailer profile; return enriched portfolio."""
    portfolio = []
    for profile in profiles:
        result = solve(csd, profile["weights"])
        portfolio.append({
            "profile_id": profile["id"],
            "profile_name": profile["name"],
            "profile_icon": profile.get("icon", ""),
            "profile_summary": profile.get("summary", ""),
            "profile_rationale": profile.get("rationale", ""),
            "weights": profile["weights"],
            "result": result,
        })
    return portfolio
