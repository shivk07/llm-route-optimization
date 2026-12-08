"""
Stage 5 - CP-SAT + NSGA-III hybrid multi-objective logistics solver.

First, hard-feasibility preprocessing. Mandatory stops never get quietly
dropped, equipment compatibility is a hard filter, and so are pallet/cube/
payload capacity, AppointmentWindow, and the HOS driving cap. MABD is the
one exception: it's soft, priced through chargeback rather than enforced.

Second, CP-SAT builds anchor plans - one scalarised model per useful weight
vector per feasible vehicle, jointly picking stop order and departure time.
These are good feasible seeds, not proven-optimal ones, unless the solver
actually reports OPTIMAL within its time limit.

Third, NSGA-III grows a Pareto front from those anchors with a random-key
route encoding (one gene per stop, plus a vehicle gene and a departure-time
gene), minimising six objectives: transit time (route elapsed minutes), fuel
cost, carbon (kg CO2), chargeback (soft-MABD, USD), accessorial (lumper +
liftgate + detention, USD), and load utilization (unused pallet opportunity
cost - lower is better).

Fourth, profile selection: pick one point off that front per retailer
profile with a normalised weighted sum. The front only has to be built once
no matter how many profiles use it.

"""

from __future__ import annotations

import itertools
import math
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from ortools.sat.python import cp_model

import geography


# --- configuration / cost model ---

DAY_START = datetime.fromisoformat("2026-04-20T14:00:00-05:00")
HORIZON_MIN = 48 * 60

DRIVER_HOURLY_WAGE = 28.00
ON_DUTY_WAIT_THRESHOLD_MIN = 120
DETENTION_FREE_MIN = 120
DETENTION_RATE_PER_HOUR = 75.00

FUEL_PRICE_PER_GAL = 4.20
LIFTGATE_ACCESSORIAL_USD = 45.0
OPPORTUNITY_PER_PALLET_USD = 55.0

SEED = 42
NSGA_PARTITIONS = 4           
NSGA_GENERATIONS = 30
CPSAT_TIME_LIMIT_S = 2.0


EXACT_ENUM_MAX_DELIVERIES = 3
FALLBACK_MAX_PERMUTATIONS = 5040
FALLBACK_DEPARTURE_STEP_MIN = 60
FALLBACK_MAX_PLANS = 100_000
 
MONEY_SCALE = 1000            
WEIGHT_SCALE = 1_000_000_000

_OBJ_KEYS = [
    "transit_time",
    "fuel_cost",
    "carbon",
    "chargeback",
    "accessorial",
    "load_utilization",
]

_UNIT_WEIGHTS = [
    {k: (1.0 if k == key else 0.0) for k in _OBJ_KEYS}
    for key in _OBJ_KEYS
]


try:
    import numpy as np
    from pymoo.algorithms.moo.nsga3 import NSGA3
    from pymoo.core.problem import Problem
    from pymoo.optimize import minimize as pymoo_minimize
    from pymoo.util.ref_dirs import get_reference_directions

    _HAVE_PYMOO = True
except Exception:  
    _HAVE_PYMOO = False


def required_equipment(csd: Dict[str, Any]) -> Dict[str, bool]:
    req = {
        "reefer": False,
        "heated": False,
        "liftgate": False,
        "hazmat": False,
        "urban": False,
    }

    for c in csd.get("constraints", []):
        ctype = c.get("type")
        if ctype == "ColdChainSpec":
            req["reefer"] = True
        elif ctype == "KeepFromFreezing":
            req["heated"] = True
        elif ctype == "LiftgateRequirement":
            req["liftgate"] = True
        elif ctype == "HazmatRestriction":
            req["hazmat"] = True

    for sid in csd.get("stop_ids", []):
        stop = geography.STOP_BY_ID.get(sid)
        if stop is not None and getattr(stop, "urban_access", False):
            req["urban"] = True

    return req


def total_load(csd: Dict[str, Any]) -> Dict[str, Any]:
    pallets = 0
    cube = 0.0
    weight = 0.0
    by_stop: Dict[str, Dict[str, Any]] = {}

    for c in csd.get("constraints", []):
        if c.get("type") != "LoadManifest":
            continue
        f = c.get("fields", {})
        pallets += int(f.get("pallet_count", 0) or 0)
        cube += float(f.get("cube_cuft", 0) or 0)
        weight += float(f.get("weight_lb", 0) or 0)
        by_stop[f.get("stop_id", "")] = f

    return {
        "pallets": pallets,
        "cube_cuft": cube,
        "weight_lb": weight,
        "by_stop": by_stop,
    }


def service_time_minutes(csd: Dict[str, Any], stop_id: str) -> int:
    base = 15
    for c in csd.get("constraints", []):
        f = c.get("fields", {})
        if c.get("type") == "LiftgateRequirement" and stop_id in (f.get("stop_ids") or []):
            base += int(f.get("added_dwell_minutes", 15) or 15)
        if c.get("type") == "LumperService" and f.get("stop_id") == stop_id:
            base += int(f.get("avg_wait_minutes", 30) or 30)
    return base


# --- constraint / data helpers ---

def _minutes_from_start(iso: str) -> float:
    return (datetime.fromisoformat(iso) - DAY_START).total_seconds() / 60.0


def _windows(
    csd: Dict[str, Any],
    stop_id: str,
) -> Tuple[Optional[float], Optional[float], Optional[float]]:
    
    hard_e: Optional[float] = None
    hard_l: Optional[float] = None
    mabd: Optional[float] = None

    for c in csd.get("constraints", []):
        f = c.get("fields", {})
        if c.get("type") == "AppointmentWindow" and f.get("stop_id") == stop_id:
            try:
                s = _minutes_from_start(f["window_start_iso"])
                e = _minutes_from_start(f["window_end_iso"])
                hard_e = s if hard_e is None else max(hard_e, s)
                hard_l = e if hard_l is None else min(hard_l, e)
            except Exception:
                pass
        elif c.get("type") == "MABD" and f.get("stop_id") == stop_id:
            try:
                m = _minutes_from_start(f["mabd_iso"])
                mabd = m if mabd is None else min(mabd, m)
            except Exception:
                pass

    if hard_e is not None:
        hard_e = max(0.0, hard_e)
    if hard_l is not None:
        hard_l = min(float(HORIZON_MIN), hard_l)

    return hard_e, hard_l, mabd


def _mabd_rate(csd: Dict[str, Any], stop_id: str) -> Tuple[float, float]:
    """Return (chargeback_rate_per_hour, chargeback_cap_usd)."""
    rate = 0.0
    cap = 0.0
    for c in csd.get("constraints", []):
        if c.get("type") == "MABD" and c.get("fields", {}).get("stop_id") == stop_id:
            f = c.get("fields", {})
            rate = float(f.get("chargeback_rate_per_hour", 0) or 0)
            cap = float(f.get("chargeback_cap", 0) or 0)
    return rate, cap


def _hos_cap_minutes(csd: Dict[str, Any]) -> int:
    hos = 11
    for c in csd.get("constraints", []):
        if c.get("type") == "HOSLimit":
            hos = int(c.get("fields", {}).get("max_driving_hours", 11) or 11)
    return hos * 60


def _vehicle_fixed_cost(vehicle: Any) -> float:
    return float(getattr(vehicle, "fixed_cost", 0.0) or 0.0)


def _validate_problem(csd: Dict[str, Any]) -> Tuple[Optional[List[str]], Optional[str]]:
    stop_ids = list(csd.get("stop_ids") or [])

    if not stop_ids:
        return None, "CSD contains no stops."
    if stop_ids[0] != "DEPOT":
        return None, "CSD stop_ids must start with DEPOT."
    if stop_ids.count("DEPOT") != 1:
        return None, "DEPOT must appear exactly once in CSD stop_ids."
    if len(stop_ids) != len(set(stop_ids)):
        return None, "CSD stop_ids contains duplicate mandatory stops."

    has_hazmat = any(c.get("type") == "HazmatRestriction" for c in csd.get("constraints", []))
    if has_hazmat:
        blocked = []
        for sid in stop_ids[1:]:
            stop = geography.STOP_BY_ID.get(sid)
            if stop is not None and getattr(stop, "hazmat_prohibited", False):
                blocked.append(sid)
        if blocked:
            return None, (
                "Hazmat shipment cannot legally serve mandatory stop(s): "
                + ", ".join(blocked)
                + ". Configure legal road-level detours in geography.build_matrices() "
                  "if the restriction is road-based rather than stop-based."
            )

    bad_windows = []
    for sid in stop_ids[1:]:
        hard_e, hard_l, _ = _windows(csd, sid)
        if hard_e is not None and hard_l is not None and hard_l < hard_e:
            bad_windows.append(sid)
    if bad_windows:
        return None, (
            "Conflicting AppointmentWindow constraints for stop(s): "
            + ", ".join(bad_windows)
        )

    return stop_ids, None


def feasible_vehicles(csd: Dict[str, Any]) -> List[Any]:
    
    req = required_equipment(csd)
    load = total_load(csd)

    def equipment_ok(v: Any) -> bool:
        if req["reefer"] and not getattr(v, "has_reefer", False):
            return False
        if req["heated"] and not getattr(v, "has_heated_trailer", False):
            return False
        if req["liftgate"] and not getattr(v, "has_liftgate", False):
            return False
        if req["hazmat"] and not getattr(v, "hazmat_certified", False):
            return False
        return True

    fit = []
    for v in geography.VEHICLES:
        if not equipment_ok(v):
            continue
        if load["pallets"] > getattr(v, "pallet_capacity", 0):
            continue
        if load["cube_cuft"] > getattr(v, "cube_capacity_cuft", 0):
            continue
        if load["weight_lb"] > getattr(v, "payload_capacity_lb", 0):
            continue
        fit.append(v)

    return fit


def _fixed_accessorial_usd(csd: Dict[str, Any], order: Sequence[str]) -> float:
    """Accessorials that do not depend on waiting/scheduling."""
    order_set = set(order)
    value = 0.0
    for c in csd.get("constraints", []):
        f = c.get("fields", {})
        if c.get("type") == "LumperService" and f.get("stop_id") in order_set:
            value += float(f.get("lumper_fee_usd", 0) or 0)
        elif c.get("type") == "LiftgateRequirement":
            for sid in f.get("stop_ids", []) or []:
                if sid in order_set:
                    value += LIFTGATE_ACCESSORIAL_USD
    return value


def _compliance_audit(csd: Dict[str, Any]) -> List[Dict[str, Any]]:
    out = []
    for c in csd.get("constraints", []):
        ctype = c.get("type")
        if ctype == "MABD":
            status = "objective"   
        elif c.get("category") in ("Regulatory", "Temporal"):
            status = "enforced"
        else:
            status = "objective"
        out.append({
            "type": ctype,
            "status": status,
            "source_span": c.get("source_span", ""),
        })
    return out


# --- route evaluation ---

def evaluate_route(
    csd: Dict[str, Any],
    vehicle: Any,
    order: Sequence[str],
    stop_ids: Sequence[str],
    matrices: Dict[str, Any],
    departure_min: float = 0.0,
) -> Dict[str, Any]:
    
    load = total_load(csd)
    idx = {sid: k for k, sid in enumerate(stop_ids)}
    D = matrices["distance_miles"]
    T = matrices["time_minutes"]

    order = list(order)
    seq = ["DEPOT"] + order + ["DEPOT"]
    departure_min = max(0.0, min(float(HORIZON_MIN), float(departure_min)))

    service = {sid: service_time_minutes(csd, sid) for sid in order}
    windows = {sid: _windows(csd, sid) for sid in order}

    t = departure_min
    prev = "DEPOT"
    drive_minutes_f = 0.0
    total_miles = 0.0
    tw_violation = 0.0
    per_stop_wait: List[Dict[str, Any]] = []
    arrival_times: Dict[str, int] = {"DEPOT": int(round(departure_min))}
    service_start_exact: Dict[str, float] = {}

    for sid in order:
        leg_time = float(T[idx[prev]][idx[sid]])
        leg_miles = float(D[idx[prev]][idx[sid]])
        drive_minutes_f += leg_time
        total_miles += leg_miles

        raw_arrival = t + leg_time
        hard_e, hard_l, _mabd = windows[sid]
        wait = max(0.0, (hard_e - raw_arrival) if hard_e is not None else 0.0)
        service_start = raw_arrival + wait

        if hard_l is not None and service_start > hard_l:
            tw_violation += service_start - hard_l

        service_start_exact[sid] = float(service_start)
        arrival_times[sid] = int(round(service_start))
        onduty = min(wait, float(ON_DUTY_WAIT_THRESHOLD_MIN))
        offduty = max(0.0, wait - onduty)

        per_stop_wait.append({
            "stop_id": sid,
            "wait_min": int(round(wait)),
            "onduty_min": int(round(onduty)),
            "offduty_min": int(round(offduty)),
            "service_min": int(service[sid]),
        })

        t = service_start + service[sid]
        prev = sid

    if order:
        return_time = float(T[idx[prev]][idx["DEPOT"]])
        return_miles = float(D[idx[prev]][idx["DEPOT"]])
        drive_minutes_f += return_time
        total_miles += return_miles
        t += return_time

    arrival_times["DEPOT__end"] = int(round(t))
    route_elapsed_minutes = max(0.0, t - departure_min)

    hos_cap = _hos_cap_minutes(csd)
    hos_violation = max(0.0, drive_minutes_f - hos_cap)
    horizon_violation = max(0.0, t - HORIZON_MIN)

    drive_minutes = int(round(drive_minutes_f))
    service_minutes = sum(service.values())
    onduty_wait_minutes = sum(w["onduty_min"] for w in per_stop_wait)
    offduty_rest_minutes = sum(w["offduty_min"] for w in per_stop_wait)

    detention_usd = 0.0
    for w in per_stop_wait:
        dock_time = w["service_min"] + w["onduty_min"]
        if dock_time > DETENTION_FREE_MIN:
            detention_usd += (
                (dock_time - DETENTION_FREE_MIN)
                / 60.0
                * DETENTION_RATE_PER_HOUR
            )

    onduty_minutes = drive_minutes + service_minutes + onduty_wait_minutes
    driver_labor_usd = onduty_minutes * (DRIVER_HOURLY_WAGE / 60.0)

    fuel_gal = total_miles / max(float(getattr(vehicle, "fuel_mpg", 0.0)), 0.1)
    fuel_cost = (
        fuel_gal * FUEL_PRICE_PER_GAL
        + total_miles * float(getattr(vehicle, "variable_cost_per_mile", 0.0))
    )
    co2_kg = total_miles * float(getattr(vehicle, "co2_g_per_mile", 0.0)) / 1000.0

    chargeback_total = 0.0
    for sid in order:
        _he, _hl, mabd = windows[sid]
        if mabd is None:
            continue
        actual = service_start_exact[sid]
        if actual <= mabd:
            continue
        hours_late = (actual - mabd) / 60.0
        rate, cap = _mabd_rate(csd, sid)
        raw = rate * hours_late
        chargeback_total += min(raw, cap) if cap > 0 else raw

    fixed_accessorial = _fixed_accessorial_usd(csd, order)
    accessorial = fixed_accessorial + detention_usd

    pal_capacity = float(getattr(vehicle, "pallet_capacity", 0.0) or 0.0)
    cube_capacity = float(getattr(vehicle, "cube_capacity_cuft", 0.0) or 0.0)
    weight_capacity = float(getattr(vehicle, "payload_capacity_lb", 0.0) or 0.0)

    pal_util = load["pallets"] / pal_capacity if pal_capacity else 0.0
    cube_util = load["cube_cuft"] / cube_capacity if cube_capacity else 0.0
    weight_util = load["weight_lb"] / weight_capacity if weight_capacity else 0.0

    unused_pallets = max(0.0, pal_capacity - load["pallets"])
    opportunity_cost_usd = unused_pallets * OPPORTUNITY_PER_PALLET_USD
    fixed_vehicle_cost_usd = _vehicle_fixed_cost(vehicle)

    total_cost = (
        fuel_cost
        + driver_labor_usd
        + accessorial
        + chargeback_total
        + opportunity_cost_usd
        + fixed_vehicle_cost_usd
    )

    result = {
        "feasible": True,
        "vehicle": {
            "id": vehicle.id,
            "name": vehicle.name,
            "gvw_lb": vehicle.gvw_lb,
            "urban_capable": vehicle.urban_capable,
            "pallet_capacity": vehicle.pallet_capacity,
            "cube_capacity_cuft": vehicle.cube_capacity_cuft,
        },
        "route": seq,
        "arrival_times_min": arrival_times,
        "metrics": {
            
            "total_miles": round(total_miles, 1),
            "total_minutes": drive_minutes,
            "route_elapsed_minutes": int(round(route_elapsed_minutes)),
            "departure_min": int(round(departure_min)),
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
                "unused_pallet_positions": int(round(unused_pallets)),
                "opportunity_cost_usd": round(opportunity_cost_usd, 2),
            },
            "total_cost_usd": round(total_cost, 2),
        },
        "compliance_audit": _compliance_audit(csd),
        "weights_used": {},
        "_pareto": {
           
            "F": [
                float(route_elapsed_minutes),
                float(fuel_cost),
                float(co2_kg),
                float(chargeback_total),
                float(accessorial),
                float(opportunity_cost_usd),
            ],
            "tw_violation": float(tw_violation),
            "hos_violation": float(hos_violation),
            "horizon_violation": float(horizon_violation),
        },
    }
    return result


## CP-SAT anchor solve

def _money_mills(value_usd: float) -> int:
    return int(round(float(value_usd) * MONEY_SCALE))


def _objective_scales(
    csd: Dict[str, Any],
    vehicle: Any,
    stop_ids: Sequence[str],
    matrices: Dict[str, Any],
) -> List[int]:
    """Conservative positive scales used to normalise CP-SAT scalarisation."""
    D = matrices["distance_miles"]
    T = matrices["time_minutes"]
    n = max(1, len(stop_ids))

    max_fuel_arc = 1
    max_carbon_arc = 1
    mpg = max(float(getattr(vehicle, "fuel_mpg", 0.0)), 0.1)
    var_cost = float(getattr(vehicle, "variable_cost_per_mile", 0.0))
    co2_rate = float(getattr(vehicle, "co2_g_per_mile", 0.0))

    for i in range(len(stop_ids)):
        for j in range(len(stop_ids)):
            if i == j:
                continue
            miles = float(D[i][j])
            fuel = (miles / mpg) * FUEL_PRICE_PER_GAL + miles * var_cost
            max_fuel_arc = max(max_fuel_arc, _money_mills(fuel))
            max_carbon_arc = max(max_carbon_arc, int(round(miles * co2_rate)))

    charge_scale = 1
    for sid in stop_ids[1:]:
        rate, cap = _mabd_rate(csd, sid)
        if cap > 0:
            charge_scale += _money_mills(cap)
        else:
            charge_scale += _money_mills(rate * HORIZON_MIN / 60.0)

    fixed_access = _money_mills(_fixed_accessorial_usd(csd, stop_ids[1:]))
    det_per_min_mills = _money_mills(DETENTION_RATE_PER_HOUR / 60.0)
    max_det = sum(
        max(0, service_time_minutes(csd, sid)) * det_per_min_mills
        for sid in stop_ids[1:]
    )

    util_scale = max(
        1,
        _money_mills(
            max(0.0, float(getattr(vehicle, "pallet_capacity", 0.0)))
            * OPPORTUNITY_PER_PALLET_USD
        ),
    )

    return [
        max(1, HORIZON_MIN),
        max(1, n * max_fuel_arc),
        max(1, n * max_carbon_arc),
        max(1, charge_scale),
        max(1, fixed_access + max_det),
        util_scale,
    ]


def _normalised_weight_coefficients(weights: Dict[str, float], scales: Sequence[int]) -> List[int]:
    raw = [max(0.0, float(weights.get(k, 0.0))) for k in _OBJ_KEYS]
    total = sum(raw)
    if total <= 0:
        raw = [1.0] * len(_OBJ_KEYS)
        total = float(len(_OBJ_KEYS))
    norm = [v / total for v in raw]

    coeffs = []
    for w, scale in zip(norm, scales):
        if w <= 0:
            coeffs.append(0)
        else:
            coeffs.append(max(1, int(round(w * WEIGHT_SCALE / max(1, scale)))))
    return coeffs


def _cpsat_route(
    csd: Dict[str, Any],
    vehicle: Any,
    stop_ids: Sequence[str],
    matrices: Dict[str, Any],
    weights: Dict[str, float],
    time_limit: float = CPSAT_TIME_LIMIT_S,
) -> Optional[Dict[str, Any]]:
    
    n = len(stop_ids)
    if n <= 1:
        return {
            "order": [],
            "departure_min": 0,
            "status": "TRIVIAL",
            "optimal": True,
            "objective_value": 0.0,
            "best_bound": 0.0,
            "relative_gap": 0.0,
        }

    D = matrices["distance_miles"]
    T = matrices["time_minutes"]
    model = cp_model.CpModel()
 
    x = {
        (i, j): model.NewBoolVar(f"x_{i}_{j}")
        for i in range(n)
        for j in range(n)
        if i != j
    }
    model.AddCircuit([(i, j, var) for (i, j), var in x.items()])

    depart = model.NewIntVar(0, HORIZON_MIN, "depart")
    return_t = model.NewIntVar(0, HORIZON_MIN, "return_t")

    service_start: Dict[int, cp_model.IntVar] = {}
    wait: Dict[int, cp_model.IntVar] = {}
    onduty_wait: Dict[int, cp_model.IntVar] = {}
    detention_excess: Dict[int, cp_model.IntVar] = {}
    late: Dict[int, cp_model.IntVar] = {}
    charge_mills: Dict[int, cp_model.IntVar] = {}

    det_rate_per_min_mills = _money_mills(DETENTION_RATE_PER_HOUR / 60.0)

    for j in range(1, n):
        sid = stop_ids[j]
        service_start[j] = model.NewIntVar(0, HORIZON_MIN, f"service_start_{j}")
        wait[j] = model.NewIntVar(0, HORIZON_MIN, f"wait_{j}")
        onduty_wait[j] = model.NewIntVar(
            0, ON_DUTY_WAIT_THRESHOLD_MIN, f"onduty_wait_{j}"
        )
        model.AddMinEquality(
            onduty_wait[j],
            [wait[j], ON_DUTY_WAIT_THRESHOLD_MIN],
        )

        svc = int(service_time_minutes(csd, sid))
        dock_time = model.NewIntVar(0, HORIZON_MIN + svc, f"dock_time_{j}")
        model.Add(dock_time == svc + onduty_wait[j])
        detention_excess[j] = model.NewIntVar(0, HORIZON_MIN, f"det_excess_{j}")
        model.AddMaxEquality(
            detention_excess[j],
            [dock_time - DETENTION_FREE_MIN, 0],
        )

        hard_e, hard_l, mabd = _windows(csd, sid)
        if hard_e is not None:
            model.Add(service_start[j] >= int(math.ceil(hard_e)))
        if hard_l is not None:
            model.Add(service_start[j] <= int(math.floor(hard_l)))

        if mabd is not None:
            late[j] = model.NewIntVar(0, HORIZON_MIN, f"late_{j}")
            model.AddMaxEquality(
                late[j],
                [service_start[j] - int(round(mabd)), 0],
            )

            rate, cap = _mabd_rate(csd, sid)
            rate_per_min_mills = _money_mills(rate / 60.0)
            max_raw = max(0, HORIZON_MIN * rate_per_min_mills)
            raw_charge = model.NewIntVar(0, max_raw, f"raw_charge_{j}")
            model.Add(raw_charge == rate_per_min_mills * late[j])

            if cap > 0:
                cap_mills = _money_mills(cap)
                charge_mills[j] = model.NewIntVar(0, cap_mills, f"charge_{j}")
                model.AddMinEquality(charge_mills[j], [raw_charge, cap_mills])
            else:
                charge_mills[j] = raw_charge
 
    for (i, j), arc in x.items():
        if j == 0:
            if i == 0:
                continue
            svc_i = int(service_time_minutes(csd, stop_ids[i]))
            model.Add(
                return_t == service_start[i] + svc_i + int(round(T[i][0]))
            ).OnlyEnforceIf(arc)
            continue

        if i == 0:
            model.Add(
                service_start[j]
                == depart + int(round(T[0][j])) + wait[j]
            ).OnlyEnforceIf(arc)
        else:
            svc_i = int(service_time_minutes(csd, stop_ids[i]))
            model.Add(
                service_start[j]
                == service_start[i]
                + svc_i
                + int(round(T[i][j]))
                + wait[j]
            ).OnlyEnforceIf(arc)

    route_elapsed = model.NewIntVar(0, HORIZON_MIN, "route_elapsed")
    model.Add(route_elapsed == return_t - depart)

    drive_expr = sum(int(round(T[i][j])) * arc for (i, j), arc in x.items())
    model.Add(drive_expr <= _hos_cap_minutes(csd))

    # objective components
    mpg = max(float(getattr(vehicle, "fuel_mpg", 0.0)), 0.1)
    var_cost = float(getattr(vehicle, "variable_cost_per_mile", 0.0))
    co2_rate = float(getattr(vehicle, "co2_g_per_mile", 0.0))

    fuel_expr_terms = []
    carbon_expr_terms = []
    for (i, j), arc in x.items():
        miles = float(D[i][j])
        fuel_usd = (miles / mpg) * FUEL_PRICE_PER_GAL + miles * var_cost
        fuel_expr_terms.append(_money_mills(fuel_usd) * arc)
        carbon_expr_terms.append(int(round(miles * co2_rate)) * arc)  # grams

    fuel_expr = sum(fuel_expr_terms)
    carbon_expr = sum(carbon_expr_terms)
    charge_expr = sum(charge_mills.values()) if charge_mills else 0

    fixed_access_mills = _money_mills(_fixed_accessorial_usd(csd, stop_ids[1:]))
    detention_expr = sum(det_rate_per_min_mills * v for v in detention_excess.values())
    accessorial_expr = fixed_access_mills + detention_expr

    load = total_load(csd)
    unused_pallets = max(0, int(round(vehicle.pallet_capacity - load["pallets"])))
    opportunity_expr = _money_mills(unused_pallets * OPPORTUNITY_PER_PALLET_USD)

    components = [
        route_elapsed,
        fuel_expr,
        carbon_expr,
        charge_expr,
        accessorial_expr,
        opportunity_expr,
    ]

    scales = _objective_scales(csd, vehicle, stop_ids, matrices)
    coeffs = _normalised_weight_coefficients(weights, scales)

    primary = sum(c * comp for c, comp in zip(coeffs, components))
    # A strict secondary tie-break that cannot overturn a one-unit difference
    # in the primary integer scalarisation.
    tie_scale = HORIZON_MIN + 1
    model.Minimize(primary * tie_scale + route_elapsed)

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(time_limit)
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = SEED

    status = solver.Solve(model)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return None

    succ = {i: j for (i, j), arc in x.items() if solver.Value(arc)}
    order: List[str] = []
    cur = succ.get(0)
    seen = {0}
    while cur is not None and cur != 0 and cur not in seen:
        order.append(stop_ids[cur])
        seen.add(cur)
        cur = succ.get(cur)

    if len(order) != n - 1:
        return None

    objective_value = float(solver.ObjectiveValue())
    best_bound = float(solver.BestObjectiveBound())
    gap = abs(objective_value - best_bound) / max(1.0, abs(objective_value))

    return {
        "order": order,
        "departure_min": int(solver.Value(depart)),
        "status": solver.StatusName(status),
        "optimal": status == cp_model.OPTIMAL,
        "objective_value": objective_value,
        "best_bound": best_bound,
        "relative_gap": gap,
    }


def generate_anchors(
    csd: Dict[str, Any],
    stop_ids: Sequence[str],
    matrices: Dict[str, Any],
    vehicles: Sequence[Any],
    weight_vectors: Sequence[Dict[str, float]],
) -> Tuple[List[Tuple[Any, List[str], int]], List[Dict[str, Any]]]:
    """Generate deduplicated CP-SAT anchor plans and diagnostics."""
    seen = set()
    anchors: List[Tuple[Any, List[str], int]] = []
    diagnostics: List[Dict[str, Any]] = []

    for w_idx, weights in enumerate(weight_vectors):
        for vehicle in vehicles:
            plan = _cpsat_route(csd, vehicle, stop_ids, matrices, weights)
            if plan is None:
                diagnostics.append({
                    "weight_vector_index": w_idx,
                    "vehicle_id": vehicle.id,
                    "status": "INFEASIBLE_OR_UNKNOWN",
                })
                continue

            key = (vehicle.id, tuple(plan["order"]), int(plan["departure_min"]))
            if key not in seen:
                seen.add(key)
                anchors.append((vehicle, list(plan["order"]), int(plan["departure_min"])))

            diagnostics.append({
                "weight_vector_index": w_idx,
                "vehicle_id": vehicle.id,
                "status": plan["status"],
                "optimal": plan["optimal"],
                "relative_gap": round(float(plan["relative_gap"]), 6),
            })

    return anchors, diagnostics

 

def _dominates(a: Sequence[float], b: Sequence[float]) -> bool:
    return all(x <= y for x, y in zip(a, b)) and any(x < y for x, y in zip(a, b))


def _pareto_filter(results: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Incrementally keep only non-dominated, objective-distinct results."""
    front: List[Dict[str, Any]] = []
    objective_keys = set()

    for r in results:
        f = r["_pareto"]["F"]
        rounded = tuple(round(v, 6) for v in f)
        if rounded in objective_keys:
            continue

        if any(_dominates(existing["_pareto"]["F"], f) for existing in front):
            continue

        survivors = []
        for existing in front:
            if not _dominates(f, existing["_pareto"]["F"]):
                survivors.append(existing)
            else:
                objective_keys.discard(tuple(round(v, 6) for v in existing["_pareto"]["F"]))

        survivors.append(r)
        front = survivors
        objective_keys.add(rounded)

    return front


def _critical_departures(csd: Dict[str, Any], step: int = FALLBACK_DEPARTURE_STEP_MIN) -> List[int]:
    values = {0, HORIZON_MIN}
    for minute in range(0, HORIZON_MIN + 1, max(1, step)):
        values.add(minute)

    for sid in csd.get("stop_ids", [])[1:]:
        hard_e, hard_l, mabd = _windows(csd, sid)
        for value in (hard_e, hard_l, mabd):
            if value is None:
                continue
            v = int(round(value))
            for delta in (-1, 0, 1):
                values.add(max(0, min(HORIZON_MIN, v + delta)))

    return sorted(values)


def run_exact_tiny(
    stop_ids: Sequence[str],
    vehicles: Sequence[Any],
) -> List[Tuple[Any, List[str], int]]:
    """Exact over all permutations and every integer departure minute.

    Used only for <= EXACT_ENUM_MAX_DELIVERIES delivery stops.
    """
    order_stops = [s for s in stop_ids if s != "DEPOT"]
    plans: List[Tuple[Any, List[str], int]] = []
    for perm in itertools.permutations(order_stops):
        route = list(perm)
        for vehicle in vehicles:
            for depart in range(HORIZON_MIN + 1):
                plans.append((vehicle, route, depart))
    return plans


def run_sampled_fallback(
    csd: Dict[str, Any],
    stop_ids: Sequence[str],
    vehicles: Sequence[Any],
) -> List[Tuple[Any, List[str], int]]:
    """Deterministic fallback when pymoo is unavailable for non-tiny cases."""
    order_stops = [s for s in stop_ids if s != "DEPOT"]
    departures = _critical_departures(csd)

    if len(order_stops) <= 7:
        perms_iter: Iterable[Tuple[str, ...]] = itertools.islice(
            itertools.permutations(order_stops),
            FALLBACK_MAX_PERMUTATIONS,
        )
        perms = list(perms_iter)
    else: 
        import random

        rng = random.Random(SEED)
        seen = set()
        perms = []
        base = list(order_stops)
        while len(perms) < FALLBACK_MAX_PERMUTATIONS:
            p = list(base)
            rng.shuffle(p)
            key = tuple(p)
            if key in seen:
                continue
            seen.add(key)
            perms.append(key)
            if len(seen) >= math.factorial(min(len(base), 8)) and len(base) <= 8:
                break

    plans: List[Tuple[Any, List[str], int]] = []
    for perm in perms:
        route = list(perm)
        for vehicle in vehicles:
            for depart in departures:
                plans.append((vehicle, route, depart))
                if len(plans) >= FALLBACK_MAX_PLANS:
                    return plans
    return plans


## NSGA-III

if _HAVE_PYMOO:

    class _RouteProblem(Problem):
        """Random-key route + vehicle + departure encoding.

        Genes:
            0..M-1 : random keys; argsort -> stop permutation
            M      : vehicle selector in [0, 1]
            M+1    : departure time selector in [0, 1]
        """

        def __init__(
            self,
            csd: Dict[str, Any],
            stop_ids: Sequence[str],
            matrices: Dict[str, Any],
            vehicles: Sequence[Any],
            order_stops: Sequence[str],
        ):
            self._csd = csd
            self._stop_ids = list(stop_ids)
            self._matrices = matrices
            self._vehicles = list(vehicles)
            self._order_stops = list(order_stops)
            super().__init__(
                n_var=len(order_stops) + 2,
                n_obj=6,
                n_ieq_constr=3,
                xl=0.0,
                xu=1.0,
            )

        def _decode(self, x: Sequence[float]) -> Tuple[List[str], Any, int]:
            m = len(self._order_stops)
            perm = sorted(range(m), key=lambda i: x[i])
            order = [self._order_stops[i] for i in perm]

            vi = int(float(x[m]) * len(self._vehicles))
            vi = min(len(self._vehicles) - 1, max(0, vi))

            depart = int(round(float(x[m + 1]) * HORIZON_MIN))
            depart = min(HORIZON_MIN, max(0, depart))
            return order, self._vehicles[vi], depart

        def _evaluate(self, X, out, *args, **kwargs):
            F = np.zeros((len(X), 6), dtype=float)
            G = np.zeros((len(X), 3), dtype=float)

            for row, x in enumerate(X):
                order, vehicle, depart = self._decode(x)
                result = evaluate_route(
                    self._csd,
                    vehicle,
                    order,
                    self._stop_ids,
                    self._matrices,
                    depart,
                )
                p = result["_pareto"]
                F[row, :] = p["F"]
                G[row, 0] = p["tw_violation"]
                G[row, 1] = p["hos_violation"]
                G[row, 2] = p["horizon_violation"]

            out["F"] = F
            out["G"] = G


def run_nsga3(
    csd: Dict[str, Any],
    stop_ids: Sequence[str],
    matrices: Dict[str, Any],
    vehicles: Sequence[Any],
    anchors: Sequence[Tuple[Any, List[str], int]],
) -> List[Tuple[Any, List[str], int]]:
    if not _HAVE_PYMOO:
        return []

    order_stops = [s for s in stop_ids if s != "DEPOT"]
    m = len(order_stops)
    problem = _RouteProblem(csd, stop_ids, matrices, vehicles, order_stops)

    ref_dirs = get_reference_directions(
        "das-dennis",
        6,
        n_partitions=NSGA_PARTITIONS,
    )

    seeds: List[List[float]] = []
    for vehicle, order, depart in anchors:
        if m:
            rank = {sid: i for i, sid in enumerate(order)}
            keys = [(rank[s] + 0.5) / m for s in order_stops]
        else:
            keys = []

        vidx = next((i for i, v in enumerate(vehicles) if v.id == vehicle.id), 0)
        vehicle_gene = (vidx + 0.5) / max(1, len(vehicles))
        depart_gene = float(depart) / float(HORIZON_MIN)
        seeds.append(keys + [vehicle_gene, depart_gene])

    pop_size = max(len(ref_dirs), len(seeds), 8)
    rng = np.random.default_rng(SEED)
    while len(seeds) < pop_size:
        seeds.append(list(rng.random(m + 2)))

    X0 = np.array(seeds[:pop_size], dtype=float)
    algo = NSGA3(pop_size=pop_size, ref_dirs=ref_dirs, sampling=X0)

    res = pymoo_minimize(
        problem,
        algo,
        ("n_gen", NSGA_GENERATIONS),
        seed=SEED,
        verbose=False,
    )

    if res.X is None:
        return []

    X = np.atleast_2d(res.X)
    plans = []
    for x in X:
        order, vehicle, depart = problem._decode(x)
        plans.append((vehicle, order, depart))
    return plans


# --- front construction / selection ---

def _build_front(
    csd: Dict[str, Any],
    weight_vectors: Sequence[Dict[str, float]],
) -> Tuple[Optional[List[Dict[str, Any]]], List[str], Optional[str], Dict[str, Any]]:
    stop_ids, problem_error = _validate_problem(csd)
    if problem_error is not None:
        return None, list(csd.get("stop_ids") or []), problem_error, {}
    assert stop_ids is not None

    vehicles = feasible_vehicles(csd)
    if not vehicles:
        load = total_load(csd)
        reason = (
            "No vehicle satisfies all hard equipment/capacity constraints "
            f"(load: {load['pallets']} pallets, {round(load['cube_cuft'], 1)} cu ft, "
            f"{round(load['weight_lb'], 1)} lb)."
        )
        return None, stop_ids, reason, {}

    matrices = geography.build_matrices(stop_ids)
 
    weight_pool: List[Dict[str, float]] = []
    seen_w = set()
    for w in list(weight_vectors) + _UNIT_WEIGHTS:
        key = tuple(round(float(w.get(k, 0.0)), 8) for k in _OBJ_KEYS)
        if key not in seen_w:
            seen_w.add(key)
            weight_pool.append(dict(w))

    anchors, anchor_diagnostics = generate_anchors(
        csd,
        stop_ids,
        matrices,
        vehicles,
        weight_pool,
    )

    n_delivery = len(stop_ids) - 1
    candidates: List[Tuple[Any, List[str], int]] = list(anchors)

    if n_delivery == 0:
        for vehicle in vehicles:
            candidates.append((vehicle, [], 0))
    elif n_delivery <= EXACT_ENUM_MAX_DELIVERIES:
        candidates.extend(run_exact_tiny(stop_ids, vehicles))
    elif _HAVE_PYMOO:
        candidates.extend(run_nsga3(csd, stop_ids, matrices, vehicles, anchors))
    else:
        candidates.extend(run_sampled_fallback(csd, stop_ids, vehicles))
 
    seen_plans = set()
    plans: List[Tuple[Any, List[str], int]] = []
    for vehicle, order, depart in candidates:
        key = (vehicle.id, tuple(order), int(round(depart)))
        if key in seen_plans:
            continue
        seen_plans.add(key)
        plans.append((vehicle, list(order), int(round(depart))))

    if not plans:
        return None, stop_ids, "No candidate route could be generated.", {
            "anchor_diagnostics": anchor_diagnostics,
        }

    evaluated = [
        evaluate_route(csd, vehicle, order, stop_ids, matrices, depart)
        for vehicle, order, depart in plans
    ]

    hard_ok = [
        r
        for r in evaluated
        if r["_pareto"]["tw_violation"] <= 1e-9
        and r["_pareto"]["hos_violation"] <= 1e-9
        and r["_pareto"]["horizon_violation"] <= 1e-9
    ]

    if not hard_ok: 
        best_violation = min(
            evaluated,
            key=lambda r: (
                r["_pareto"]["tw_violation"]
                + r["_pareto"]["hos_violation"]
                + r["_pareto"]["horizon_violation"]
            ),
        )
        p = best_violation["_pareto"]
        reason = (
            "No route satisfying all hard AppointmentWindow/HOS/horizon constraints "
            "was found by the current search. "
            f"Best sampled overflow was "
            f"{round(p['tw_violation'] + p['hos_violation'] + p['horizon_violation'], 1)} min."
        )
        return None, stop_ids, reason, {
            "anchor_diagnostics": anchor_diagnostics,
            "candidate_count": len(plans),
        }

    front = _pareto_filter(hard_ok)
    diagnostics = {
        "backend": "nsga3" if (_HAVE_PYMOO and n_delivery > EXACT_ENUM_MAX_DELIVERIES) else "enumeration",
        "candidate_count": len(plans),
        "feasible_candidate_count": len(hard_ok),
        "pareto_front_size": len(front),
        "anchor_count": len(anchors),
        "anchor_diagnostics": anchor_diagnostics,
        "pymoo_available": _HAVE_PYMOO,
    }
    return front, stop_ids, None, diagnostics


def _normalised_profile_weights(weights: Dict[str, float]) -> List[float]:
    w = [max(0.0, float(weights.get(k, 0.0))) for k in _OBJ_KEYS]
    total = sum(w)
    if total <= 0:
        return [1.0 / len(_OBJ_KEYS)] * len(_OBJ_KEYS)
    return [v / total for v in w]


def _scalarize_select(
    front: Sequence[Dict[str, Any]],
    weights: Dict[str, float],
) -> Optional[Dict[str, Any]]: 
    if not front:
        return None

    w = _normalised_profile_weights(weights)
    cols = list(zip(*[r["_pareto"]["F"] for r in front]))
    lo = [min(c) for c in cols]
    hi = [max(c) for c in cols]
    span = [max(1e-9, hi[i] - lo[i]) for i in range(len(_OBJ_KEYS))]

    best: Optional[Dict[str, Any]] = None
    best_key = None

    for r in front:
        f = r["_pareto"]["F"]
        score = sum(w[i] * ((f[i] - lo[i]) / span[i]) for i in range(len(_OBJ_KEYS)))
        key = (
            round(score, 12),
            r["vehicle"]["id"],
            tuple(r["route"]),
            r["metrics"].get("departure_min", 0),
        )
        if best_key is None or key < best_key:
            best = r
            best_key = key

    return best


def _finalize(
    result: Optional[Dict[str, Any]],
    weights: Dict[str, float],
    stop_ids: Sequence[str],
    reason: Optional[str] = None,
    diagnostics: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    if result is None:
        out = {
            "feasible": False,
            "reason": reason or "No feasible route found.",
            "vehicle": None,
            "stop_ids_considered": list(stop_ids),
            "weights_used": weights,
        }
        if diagnostics:
            out["optimization_diagnostics"] = diagnostics
        return out

    out = {k: v for k, v in result.items() if k != "_pareto"}
    out["weights_used"] = weights
    if diagnostics:
        out["optimization_diagnostics"] = diagnostics
    return out


def _plan_identity(r: Dict[str, Any]) -> Tuple[Any, Tuple[str, ...], int]:
    return (
        r["vehicle"]["id"],
        tuple(r["route"]),
        int(r["metrics"].get("departure_min", 0)),
    )


def _project_front(
    front: Optional[Sequence[Dict[str, Any]]],
    selected: Optional[Dict[str, Any]],
) -> List[Dict[str, Any]]:
     
    if not front:
        return []

    sel_key = _plan_identity(selected) if selected else None
    points: List[Dict[str, Any]] = []
    for r in front:
        f = r["_pareto"]["F"]
        m = r["metrics"]
        points.append({
            "objectives": {
                "transit_time": round(float(f[0]), 1),
                "fuel_cost": round(float(f[1]), 2),
                "carbon": round(float(f[2]), 1),
                "chargeback": round(float(f[3]), 2),
                "accessorial": round(float(f[4]), 2),
                "load_utilization": round(float(f[5]), 2),
            },
            "total_cost_usd": m.get("total_cost_usd"),
            "total_miles": m.get("total_miles"),
            "route_elapsed_minutes": m.get("route_elapsed_minutes"),
            "vehicle": r["vehicle"]["name"],
            "route": list(r["route"]),
            "selected": _plan_identity(r) == sel_key,
        })

    points.sort(key=lambda p: (
        p["route_elapsed_minutes"] if p["route_elapsed_minutes"] is not None else 0.0,
        p["total_cost_usd"] if p["total_cost_usd"] is not None else 0.0,
    ))
    return points


 

def solve(csd: Dict[str, Any], weights: Dict[str, float]) -> Dict[str, Any]:
    front, stop_ids, reason, diagnostics = _build_front(csd, [weights])
    pick = _scalarize_select(front, weights) if front else None
    out = _finalize(pick, weights, stop_ids, reason, diagnostics)
    out["pareto_front"] = _project_front(front, pick)
    return out


def solve_portfolio(
    csd: Dict[str, Any],
    profiles: Sequence[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    weight_vectors = [p["weights"] for p in profiles]
    front, stop_ids, reason, diagnostics = _build_front(csd, weight_vectors)

    portfolio = []
    for p in profiles:
        pick = _scalarize_select(front, p["weights"]) if front else None
        result = _finalize(pick, p["weights"], stop_ids, reason, diagnostics)
        result["pareto_front"] = _project_front(front, pick)
        portfolio.append({
            "profile_id": p["id"],
            "profile_name": p["name"],
            "profile_icon": p.get("icon", ""),
            "profile_summary": p.get("summary", ""),
            "profile_rationale": p.get("rationale", ""),
            "weights": p["weights"],
            "result": result,
        })

    return portfolio


def solve_scenarios(
    csd: Dict[str, Any],
    blended_weights: Dict[str, float],
) -> List[Dict[str, Any]]:
    presets = [
        ("primary", blended_weights),
        (
            "time_first",
            {
                "transit_time": 0.55,
                "fuel_cost": 0.15,
                "carbon": 0.05,
                "chargeback": 0.20,
                "accessorial": 0.03,
                "load_utilization": 0.02,
            },
        ),
        (
            "cost_first",
            {
                "transit_time": 0.15,
                "fuel_cost": 0.45,
                "carbon": 0.05,
                "chargeback": 0.15,
                "accessorial": 0.15,
                "load_utilization": 0.05,
            },
        ),
        (
            "esg_first",
            {
                "transit_time": 0.15,
                "fuel_cost": 0.15,
                "carbon": 0.45,
                "chargeback": 0.15,
                "accessorial": 0.05,
                "load_utilization": 0.05,
            },
        ),
    ]

    front, stop_ids, reason, diagnostics = _build_front(
        csd,
        [w for _, w in presets],
    )

    out = []
    for label, weights in presets:
        pick = _scalarize_select(front, weights) if front else None
        result = _finalize(pick, weights, stop_ids, reason, diagnostics)
        result["label"] = label
        result["pareto_front"] = _project_front(front, pick)
        out.append(result)

    return out
