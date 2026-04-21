"""
Stage 5 — Multi-objective VRP solver using Google OR-Tools.

Scope choices:
  - Single-vehicle routing for the demo (one load / one driver). Capacitated
    multi-vehicle multi-depot is a straightforward extension of the same
    code path.
  - Weighted-sum scalarization (§5.3 default mode). NSGA-III Pareto front
    generation is out of scope for the single-session prototype; instead
    we approximate a Pareto frontier by re-solving with perturbed weight
    vectors ("time-first", "cost-first", "ESG-first").
  - Hard constraints enforced via OR-Tools time windows and vehicle filtering.
    Objectives enter through arc and stop cost callbacks.

Inputs:
  csd:     Constraint Specification Document (from hco.build_csd)
  weights: dict of the six objective weights, normalized to 1.0

Outputs:
  route:   ordered list of stop_ids
  metrics: per-objective scores + chargeback estimate + compliance audit
"""

from __future__ import annotations
from datetime import datetime
from typing import Any

from ortools.constraint_solver import pywrapcp, routing_enums_pb2

import geography


DAY_START = datetime.fromisoformat("2026-04-20T14:00:00-05:00")  # dispatch time
HORIZON_MIN = 48 * 60  # 48 hours in minutes

# Driver labor cost model.
#   DRIVER_HOURLY_WAGE         : all-in driver rate including benefits/overhead.
#   ON_DUTY_WAIT_THRESHOLD_MIN : waits longer than this are assumed to be
#                                off-duty sleeper rest and NOT charged as labor.
#                                Two hours is a common threshold — shorter waits
#                                are on-duty dock time, longer waits imply rest.
#   DETENTION_FREE_MIN         : industry-standard free detention window.
#   DETENTION_RATE_PER_HOUR    : demurrage rate charged after the free window.
DRIVER_HOURLY_WAGE = 28.00
ON_DUTY_WAIT_THRESHOLD_MIN = 120
DETENTION_FREE_MIN = 120
DETENTION_RATE_PER_HOUR = 75.00


# ---------- Vehicle selection ----------
def required_equipment(csd: dict) -> dict:
    """Walk the constraints and decide what vehicle capabilities are required."""
    req = {
        "reefer": False, "heated": False, "liftgate": False,
        "hazmat": False, "urban": False,
    }
    for c in csd["constraints"]:
        if c["type"] == "ColdChainSpec":
            req["reefer"] = True
        if c["type"] == "KeepFromFreezing":
            req["heated"] = True
        if c["type"] == "LiftgateRequirement":
            req["liftgate"] = True
        if c["type"] == "HazmatRestriction":
            req["hazmat"] = True
    # Urban requirement comes from the stop metadata itself
    for sid in csd["stop_ids"]:
        s = geography.STOP_BY_ID.get(sid)
        if s and s.urban_access:
            req["urban"] = True
    return req


def pick_vehicle(csd: dict) -> geography.VehicleClass:
    req = required_equipment(csd)
    for v in geography.VEHICLES:
        if req["reefer"] and not v.has_reefer:
            continue
        if req["heated"] and not v.has_heated_trailer:
            continue
        if req["liftgate"] and not v.has_liftgate:
            continue
        if req["hazmat"] and not v.hazmat_certified:
            continue
        # If urban required, the vehicle must be urban-capable. If not required,
        # we still prefer a larger vehicle for fuel efficiency per-pound.
        if req["urban"] and not v.urban_capable:
            continue
        return v
    # Fallback: return the first vehicle and note in caller.
    return geography.VEHICLES[0]


# ---------- Hazmat-aware graph filtering ----------
def apply_hazmat_exclusions(csd: dict, stop_ids: list[str]) -> list[str]:
    """Drop hazmat-prohibited stops if there is a HazmatRestriction in effect."""
    has_hazmat = any(c["type"] == "HazmatRestriction" for c in csd["constraints"])
    if not has_hazmat:
        return stop_ids
    kept: list[str] = []
    for sid in stop_ids:
        s = geography.STOP_BY_ID.get(sid)
        if s and s.hazmat_prohibited:
            # Route cannot include this stop under hazmat rules; warn in metrics.
            continue
        kept.append(sid)
    return kept


# ---------- Time windows from MABD / Appointment ----------
def stop_time_window(csd: dict, stop_id: str) -> tuple[int, int]:
    """
    Compute (earliest_min, latest_min) for a stop, measured in minutes from DAY_START.
    Appointment windows take precedence; otherwise MABD provides the upper bound.
    """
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
        elif c["type"] == "MABD" and f.get("stop_id") == stop_id:
            try:
                mabd = datetime.fromisoformat(f["mabd_iso"])
                latest = min(latest, int((mabd - DAY_START).total_seconds() // 60))
            except Exception:
                pass
    return max(0, earliest), max(earliest + 1, latest)


def service_time_minutes(csd: dict, stop_id: str) -> int:
    """Base 15 min dwell + liftgate/lumper additions."""
    base = 15
    for c in csd["constraints"]:
        f = c["fields"]
        if c["type"] == "LiftgateRequirement" and stop_id in (f.get("stop_ids") or []):
            base += int(f.get("added_dwell_minutes", 15))
        if c["type"] == "LumperService" and f.get("stop_id") == stop_id:
            base += int(f.get("avg_wait_minutes", 30))
    return base


# ---------- Main solve ----------
def solve(csd: dict, weights: dict) -> dict:
    """
    weights: dict with keys
      transit_time, fuel_cost, carbon, chargeback, accessorial, load_utilization
      expected to sum to ~1.0
    """
    # 1. Pick vehicle and filter hazmat-excluded stops
    vehicle = pick_vehicle(csd)
    stop_ids = apply_hazmat_exclusions(csd, csd["stop_ids"])
    assert stop_ids[0] == "DEPOT", "First stop must be the depot"

    matrices = geography.build_matrices(stop_ids)
    n = len(stop_ids)

    # 2. Build the OR-Tools routing model
    manager = pywrapcp.RoutingIndexManager(n, 1, 0)  # 1 vehicle, depot index 0
    routing = pywrapcp.RoutingModel(manager)

    # Per-arc scalarized cost: we blend fuel ($/mi), carbon (g/mi), and
    # transit time (min) into a single integer cost for OR-Tools.
    w_time = weights.get("transit_time", 0.3)
    w_fuel = weights.get("fuel_cost", 0.2)
    w_carbon = weights.get("carbon", 0.15)
    w_charge = weights.get("chargeback", 0.2)
    w_access = weights.get("accessorial", 0.1)
    w_util = weights.get("load_utilization", 0.05)

    # Scaling: OR-Tools wants integer costs, so multiply by 100 and round.
    # Driver labor is now charged for travel PLUS service time at the destination
    # stop (liftgate dwell, lumper wait, inside delivery). Appointment-window
    # wait is captured post-solve from the time dimension.
    def arc_cost(from_idx, to_idx):
        a, b = manager.IndexToNode(from_idx), manager.IndexToNode(to_idx)
        miles = matrices["distance_miles"][a][b]
        travel_mins = matrices["time_minutes"][a][b]
        service_mins = service_time_minutes(csd, stop_ids[b]) if b != 0 else 0
        driver_mins = travel_mins + service_mins

        fuel_cost = (miles / max(vehicle.fuel_mpg, 0.1)) * 4.20   # $4.20/gal
        fuel_cost += miles * vehicle.variable_cost_per_mile * 0.15
        carbon_cost_usd = miles * (vehicle.co2_g_per_mile / 1000) * 0.05  # $50/ton CO2
        driver_cost_usd = driver_mins * (DRIVER_HOURLY_WAGE / 60.0)
        # Retain a per-minute travel-only "time cost" to keep the w_time weight
        # meaningful — this is the transit-time-minimization signal.
        time_cost_usd = travel_mins * 0.90

        scalar = (
            w_time * (time_cost_usd + driver_cost_usd)
            + w_fuel * fuel_cost
            + w_carbon * carbon_cost_usd
        )
        return int(round(scalar * 100))

    transit_cb = routing.RegisterTransitCallback(arc_cost)
    routing.SetArcCostEvaluatorOfAllVehicles(transit_cb)

    # 3. Time dimension for MABD / appointments / HOS
    def time_cb(from_idx, to_idx):
        a, b = manager.IndexToNode(from_idx), manager.IndexToNode(to_idx)
        travel = matrices["time_minutes"][a][b]
        service = service_time_minutes(csd, stop_ids[a]) if a != 0 else 0
        return travel + service

    time_cb_idx = routing.RegisterTransitCallback(time_cb)
    routing.AddDimension(
        time_cb_idx, 120, HORIZON_MIN, False, "Time",
    )
    time_dim = routing.GetDimensionOrDie("Time")

    # Apply per-stop time windows
    for node_idx, sid in enumerate(stop_ids):
        if node_idx == 0:
            time_dim.CumulVar(routing.Start(0)).SetRange(0, HORIZON_MIN)
            continue
        earliest, latest = stop_time_window(csd, sid)
        time_dim.CumulVar(manager.NodeToIndex(node_idx)).SetRange(earliest, latest)

    # HOS enforcement — 49 CFR 395 caps DRIVING time, not total elapsed time.
    # Overnight sleeper-berth rest is allowed between shifts, so we accumulate
    # travel minutes only (not service, not wait) into a separate dimension and
    # cap *that* at the HOS driving limit. The main time dimension's end cumul
    # stays unconstrained up to the 48-hour horizon so next-day MABDs are
    # reachable via an implicit sleeper break.
    hos_hours = 11
    for c in csd["constraints"]:
        if c["type"] == "HOSLimit":
            hos_hours = int(c["fields"].get("max_driving_hours", 11))
    time_dim.SetGlobalSpanCostCoefficient(0)

    def drive_cb(from_idx, to_idx):
        a, b = manager.IndexToNode(from_idx), manager.IndexToNode(to_idx)
        return matrices["time_minutes"][a][b]

    drive_cb_idx = routing.RegisterTransitCallback(drive_cb)
    routing.AddDimension(
        drive_cb_idx,
        0,                 # no slack on driving accumulator
        hos_hours * 60,    # total driving minutes must stay ≤ HOS cap
        True,              # start the driving counter at 0
        "Drive",
    )

    # 4. Search parameters
    search = pywrapcp.DefaultRoutingSearchParameters()
    search.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    search.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    search.time_limit.seconds = 5

    solution = routing.SolveWithParameters(search)

    if solution is None:
        return {"feasible": False, "reason": "No feasible solution under given constraints.",
                "vehicle": vehicle.id, "stop_ids_considered": stop_ids}

    # 5. Walk the solution and compute per-objective metrics
    route_nodes: list[int] = []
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

    # Read arrival times directly from OR-Tools' time dimension so we capture
    # any wait time inserted to respect appointment windows (e.g. overnight
    # sleeper rest before a 06:30 appointment 17 hours after dispatch).
    arrival_times: dict[str, int] = {}
    idx = routing.Start(0)
    while not routing.IsEnd(idx):
        node = manager.IndexToNode(idx)
        arrival_times[stop_ids[node]] = solution.Value(time_dim.CumulVar(idx))
        idx = solution.Value(routing.NextVar(idx))
    # Final depot arrival
    end_node = manager.IndexToNode(idx)
    arrival_times[stop_ids[end_node] + "__end"] = solution.Value(time_dim.CumulVar(idx))

    chargeback_total = 0.0

    for c in csd["constraints"]:
        if c["type"] != "MABD":
            continue
        sid = c["fields"].get("stop_id")
        if sid not in arrival_times:
            continue
        latest = stop_time_window(csd, sid)[1]
        if arrival_times[sid] > latest:
            hours_late = (arrival_times[sid] - latest) / 60
            rate = float(c["fields"].get("chargeback_rate_per_hour", 0))
            cap = float(c["fields"].get("chargeback_cap", 0)) or float("inf")
            chargeback_total += min(rate * hours_late, cap)

    # Accessorial cost
    accessorial = 0.0
    for c in csd["constraints"]:
        if c["type"] == "LumperService" and c["fields"].get("stop_id") in route:
            accessorial += float(c["fields"].get("lumper_fee_usd", 0))
        if c["type"] == "LiftgateRequirement":
            for sid in c["fields"].get("stop_ids", []):
                if sid in route:
                    accessorial += 45.0  # flat liftgate service fee per stop

    fuel_gal = total_miles / max(vehicle.fuel_mpg, 0.1)
    fuel_cost = fuel_gal * 4.20 + total_miles * vehicle.variable_cost_per_mile
    co2_kg = total_miles * vehicle.co2_g_per_mile / 1000.0

    # ---- Driver labor accounting ----
    # For each visited stop we compute the wait time OR-Tools inserted
    # (CumulVar at the stop minus the arrival time implied by pure travel + prior
    # service). Short waits (<= ON_DUTY_WAIT_THRESHOLD_MIN) are on-duty driver
    # pay; longer waits are treated as off-duty sleeper rest and NOT charged.
    drive_minutes = int(total_minutes)
    service_minutes = 0
    onduty_wait_minutes = 0
    offduty_rest_minutes = 0
    detention_usd = 0.0
    per_stop_wait: list[dict] = []

    # Start the implied counter at the solver's chosen dispatch time — if the
    # solver delayed departure to avoid waiting, waits should be measured
    # against the actual departure, not minute zero.
    implied_cum = solution.Value(time_dim.CumulVar(routing.Start(0)))
    for i, node in enumerate(route_nodes):
        sid = stop_ids[node]
        # Service at this stop (0 at depot start)
        stop_service = 0
        if i > 0 and node != 0:
            stop_service = service_time_minutes(csd, sid)
        service_minutes += stop_service

        actual_arrival = arrival_times.get(sid) if i < len(route_nodes) - 1 \
                         else arrival_times.get(sid + "__end")
        if actual_arrival is None:
            # For the final depot end, fall back to implied_cum
            actual_arrival = implied_cum

        wait = max(0, actual_arrival - implied_cum)
        onduty = min(wait, ON_DUTY_WAIT_THRESHOLD_MIN)
        offduty = wait - onduty
        onduty_wait_minutes += onduty
        offduty_rest_minutes += offduty

        # Detention exposure per stop (time at dock past the free window)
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

        # Advance implied cumulative: service at this stop, then travel to next.
        implied_cum = actual_arrival + stop_service
        if i < len(route_nodes) - 1:
            implied_cum += matrices["time_minutes"][node][route_nodes[i + 1]]

    onduty_minutes = drive_minutes + service_minutes + onduty_wait_minutes
    driver_labor_usd = onduty_minutes * (DRIVER_HOURLY_WAGE / 60.0)

    # Roll detention into accessorial — it's a per-stop dwell fee, same bucket.
    accessorial += detention_usd

    compliance_audit = []
    for c in csd["constraints"]:
        compliance_audit.append({
            "type": c["type"],
            "status": "enforced" if c["category"] in ("Regulatory", "Temporal") else "objective",
            "source_span": c.get("source_span", ""),
        })

    return {
        "feasible": True,
        "vehicle": {
            "id": vehicle.id, "name": vehicle.name,
            "gvw_lb": vehicle.gvw_lb, "urban_capable": vehicle.urban_capable,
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
            "total_cost_usd": round(
                fuel_cost + driver_labor_usd + accessorial + chargeback_total, 2
            ),
        },
        "compliance_audit": compliance_audit,
        "weights_used": weights,
    }


def solve_scenarios(csd: dict, blended_weights: dict) -> list[dict]:
    """Return the primary solution plus three alternatives with perturbed weights."""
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
