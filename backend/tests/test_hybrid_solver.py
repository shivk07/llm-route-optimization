"""Tests for hybrid_solver.py (CP-SAT anchors + NSGA-III Pareto solver).

Organized into eight groups, matched to the design discussed for this
module:

  1. Hard-constraint correctness
  2. Vehicle / capacity feasibility
  3. Pareto front / multi-objective behavior
  4. Optimality / solver-internals diagnostics
  5. Fallback-path robustness (no pymoo)
  6. Cost-model consistency (black-box invariants on solve() output)
  7. Cross-solver regression against solver.py
  8. Edge cases

All fixtures build CSDs through the real extractor -> HCO pipeline
(tests/helpers.py::build_csd), using the seven canned synthetic scenarios in
synthetic_docs.py, so these tests exercise the actual production data path
rather than hand-rolled stub CSDs. Four scenarios are themselves written as
adversarial or stress cases:

  - specialty_hazmat_loop_conflict: a mandatory stop sits inside a hazmat
    exclusion zone. The scenario's own dispatch note says not to silently
    drop it.
  - regional_dc_pool: a genuine time/cost tradeoff (visit the tightest
    cutoff first vs. shortest overall tour) exists between its stops, and
    it is the smallest scenario with more than one feasible vehicle.
  - retail_replenishment: DC_AURORA carries a tight same-day 17:00 cutoff
    (see the scenario's own dispatch note) that creates the same kind of
    genuine tradeoff as regional_dc_pool, but with only one feasible
    vehicle throughout - proof that Pareto-front diversity doesn't require
    multiple trucks, a tight-deadline-vs-shortest-route dilemma is enough
    on its own. It produces the richest front of any 5-stop scenario (12
    points) and the most dramatic known instance of the profile-selection
    gap documented in TestCrossSolverRegression below.
  - citywide_consolidation_run: a 9-stop, 4-feasible-vehicle "pool
    consolidation" run (nine unrelated small accounts sharing one trailer -
    a standard real-world pattern for accounts too small to justify a
    dedicated truck). It is deliberately the only scenario in the suite
    where equipment requirements don't collapse the vehicle pool down to a
    single truck, so it is the main place the solver's actual multi-vehicle,
    multi-objective search gets exercised at any real scale. That scale
    comes at a real cost: a single solve() call on this instance takes
    roughly 40 seconds (CP-SAT anchor generation alone runs ~28 weight
    x vehicle combinations at up to a 2-second budget each, before
    NSGA-III even starts). It is therefore solved exactly ONCE per test
    session via the `solved_consolidation` fixture in conftest.py and every
    test that needs its result reads that cached value, rather than each
    test function re-invoking sh.solve() on an unchanged input - the same
    caching fixture pattern (`solved_<name>`) is used for all six feasible
    scenarios for consistency, since solving is deterministic (fixed SEED)
    and re-solving an unchanged input is pure waste.
"""
from __future__ import annotations

import copy
import math

import pytest

import geography
import solver as normal_solver
import hybrid_solver as sh
from tests.helpers import (
    DEFAULT_WEIGHTS,
    OBJ_KEYS,
    add_conflicting_appointment_window,
    clone,
    dominates,
    inflate_all_load_manifests,
    set_hos_cap_hours,
)


# Every scenario with a single feasible vehicle. Cheap to re-solve (<1.5s
# each), so most tests below use them directly via the cached solved_*
# fixtures without worrying about cost.
SMALL_SCENARIOS = ["pharma", "retail", "hazmat", "regional", "furniture"]

# All feasible scenarios, including the 9-stop / 4-vehicle consolidation run.
# Safe to include anywhere that only reads the cached solved_consolidation
# fixture; never call sh.solve() fresh on csd_consolidation inside a test.
ALL_SCENARIOS = SMALL_SCENARIOS + ["consolidation"]


def _first_delivery_stop(csd):
    return csd["stop_ids"][1]


# =============================================================================
# 1. Hard-constraint correctness
# =============================================================================

class TestHardConstraints:
    def test_hazmat_mandatory_stop_in_exclusion_zone_is_infeasible(self, csd_hazmat_conflict):
        result = sh.solve(csd_hazmat_conflict, DEFAULT_WEIGHTS)
        assert result["feasible"] is False
        assert "RETAIL_LOOP" in result["reason"]

    @pytest.mark.parametrize("name", ALL_SCENARIOS)
    def test_mandatory_stops_are_never_silently_dropped(self, name, request):
        csd = request.getfixturevalue(f"csd_{name}")
        result = request.getfixturevalue(f"solved_{name}")
        assert result["feasible"] is True
        visited = set(result["route"])
        for sid in csd["stop_ids"]:
            assert sid in visited, f"{sid} missing from route {result['route']}"

    def test_conflicting_appointment_window_is_infeasible(self, csd_retail):
        stop_id = _first_delivery_stop(csd_retail)
        mutated = add_conflicting_appointment_window(csd_retail, stop_id)
        result = sh.solve(mutated, DEFAULT_WEIGHTS)
        assert result["feasible"] is False
        assert stop_id in result["reason"]

    def test_hos_cap_too_small_is_infeasible(self, csd_retail):
        mutated = set_hos_cap_hours(csd_retail, 1)
        result = sh.solve(mutated, DEFAULT_WEIGHTS)
        assert result["feasible"] is False
        assert result["reason"]

    def test_duplicate_depot_is_rejected(self, csd_retail):
        mutated = clone(csd_retail)
        mutated["stop_ids"] = ["DEPOT"] + mutated["stop_ids"]
        result = sh.solve(mutated, DEFAULT_WEIGHTS)
        assert result["feasible"] is False
        assert "DEPOT" in result["reason"]

    def test_missing_depot_is_rejected(self, csd_retail):
        mutated = clone(csd_retail)
        mutated["stop_ids"] = mutated["stop_ids"][1:]
        result = sh.solve(mutated, DEFAULT_WEIGHTS)
        assert result["feasible"] is False
        assert "DEPOT" in result["reason"]


# =============================================================================
# 2. Vehicle / capacity feasibility
# =============================================================================

class TestVehicleCapacity:
    def test_overloaded_load_has_no_feasible_vehicle(self, csd_retail):
        mutated = inflate_all_load_manifests(csd_retail, pallet_count=999)
        result = sh.solve(mutated, DEFAULT_WEIGHTS)
        assert result["feasible"] is False
        assert "vehicle" in result["reason"].lower()

    def test_overload_never_falls_back_to_an_undersized_vehicle(self, csd_retail):
        """Unlike solver.py's equipment-only fallback, hybrid_solver must
        refuse rather than silently assign an under-capacity vehicle."""
        mutated = inflate_all_load_manifests(csd_retail, pallet_count=999)
        load = sh.total_load(mutated)
        result = sh.solve(mutated, DEFAULT_WEIGHTS)
        if result["feasible"]:
            vehicle = geography.VEHICLE_BY_ID[result["vehicle"]["id"]]
            assert load["pallets"] <= vehicle.pallet_capacity
        else:
            assert result["feasible"] is False

    def test_cold_chain_requires_reefer(self, csd_pharma, all_profiles):
        for profile in all_profiles:
            result = sh.solve(csd_pharma, profile["weights"])
            assert result["feasible"] is True
            vehicle = geography.VEHICLE_BY_ID[result["vehicle"]["id"]]
            assert vehicle.has_reefer is True

    def test_liftgate_and_cube_capacity_for_furniture_scenario(self, csd_furniture, solved_furniture):
        result = solved_furniture
        assert result["feasible"] is True
        load = sh.total_load(csd_furniture)
        vehicle = geography.VEHICLE_BY_ID[result["vehicle"]["id"]]
        assert vehicle.has_liftgate is True
        assert vehicle.cube_capacity_cuft >= load["cube_cuft"]
        # V_26_LIFT has a liftgate but only 1700 cuft - too small for this
        # 1830 cuft, low-density load. Confirms cube, not just equipment
        # or pallet count, is enforced as a hard constraint.
        assert result["vehicle"]["id"] != "V_26_LIFT"

    @pytest.mark.parametrize("name", ALL_SCENARIOS)
    def test_chosen_vehicle_always_meets_all_three_capacities(self, name, request):
        csd = request.getfixturevalue(f"csd_{name}")
        result = request.getfixturevalue(f"solved_{name}")
        assert result["feasible"] is True
        load = sh.total_load(csd)
        vehicle = geography.VEHICLE_BY_ID[result["vehicle"]["id"]]
        assert load["pallets"] <= vehicle.pallet_capacity
        assert load["cube_cuft"] <= vehicle.cube_capacity_cuft
        assert load["weight_lb"] <= vehicle.payload_capacity_lb

    def test_consolidation_run_has_a_genuinely_multi_vehicle_pool(self, csd_consolidation):
        """The other five feasible scenarios each narrow to exactly one
        legally-allowed vehicle (equipment requirements do all the work).
        citywide_consolidation_run is deliberately equipment-neutral (dry
        ambient freight only, by design per its own dispatch note) so it is
        the one scenario where the solver has to actually choose among
        multiple real candidates rather than confirm the only option fits."""
        feasible = sh.feasible_vehicles(csd_consolidation)
        feasible_ids = {v.id for v in feasible}
        assert len(feasible_ids) >= 3
        assert feasible_ids == {"V_53_DRY", "V_53_REEF", "V_53_LIFT", "V_HAZMAT"}

    def test_consolidation_portfolio_actually_uses_more_than_one_vehicle(
        self, consolidation_portfolio
    ):
        """A genuine multi-vehicle pool is only meaningful if different
        customer priorities can actually land on different vehicles."""
        vehicles_chosen = {
            p["result"]["vehicle"]["id"]
            for p in consolidation_portfolio
            if p["result"]["feasible"]
        }
        assert len(vehicles_chosen) >= 2


# =============================================================================
# 3. Pareto front / multi-objective behavior
# =============================================================================

class TestParetoFront:
    @pytest.mark.parametrize("name", ["regional", "consolidation", "retail"])
    def test_front_has_multiple_points(self, name, request):
        result = request.getfixturevalue(f"solved_{name}")
        assert result["feasible"] is True
        assert len(result["pareto_front"]) > 1

    @pytest.mark.parametrize("name", ["regional", "consolidation", "retail"])
    def test_front_is_non_dominated(self, name, request):
        result = request.getfixturevalue(f"solved_{name}")
        points = result["pareto_front"]
        for i, a in enumerate(points):
            for j, b in enumerate(points):
                if i == j:
                    continue
                assert not dominates(a["objectives"], b["objectives"]), (
                    f"point {i} dominates point {j} on a front that should "
                    "already be filtered"
                )

    @pytest.mark.parametrize("name", ["regional", "consolidation", "retail"])
    def test_exactly_one_front_point_is_selected(self, name, request):
        result = request.getfixturevalue(f"solved_{name}")
        selected = [p for p in result["pareto_front"] if p["selected"]]
        assert len(selected) == 1

    @pytest.mark.parametrize("name", ["regional", "retail"])
    def test_profiles_with_different_priorities_pick_different_routes(
        self, name, profile_by_id, request
    ):
        """Both regional_dc_pool and retail_replenishment are built around
        the same genuine tradeoff: one stop (DC_AURORA in both) has a tight
        cutoff, and visiting it on time isn't the shortest overall tour. A
        chargeback-dominant profile (walmart_otif, weight 0.50) should
        behave differently from a chargeback-light one (cost_discipline,
        weight 0.15). retail_replenishment's version of this tradeoff is
        the more dramatic of the two: cost_discipline eats the full $2,000
        chargeback cap rather than detour for Aurora, a ~$1,810 swing versus
        walmart_otif's on-time route."""
        csd = request.getfixturevalue(f"csd_{name}")
        otif = sh.solve(csd, profile_by_id["walmart_otif"]["weights"])
        cost = sh.solve(csd, profile_by_id["cost_discipline"]["weights"])
        assert otif["feasible"] and cost["feasible"]
        assert otif["route"] != cost["route"]
        assert otif["metrics"]["chargeback_usd"] < cost["metrics"]["chargeback_usd"]


# =============================================================================
# 4. Optimality / solver-internals diagnostics
# =============================================================================

class TestOptimalityDiagnostics:
    @pytest.mark.parametrize("name", SMALL_SCENARIOS)
    def test_cpsat_anchors_reach_optimal_on_small_instances(self, name, request):
        """Every scenario here has <=6 stops; a 2s-per-anchor CP-SAT budget
        should comfortably prove optimality rather than merely FEASIBLE.
        citywide_consolidation_run (9 stops) is deliberately excluded - see
        test_large_instance_anchors_are_not_all_proven_optimal below."""
        result = request.getfixturevalue(f"solved_{name}")
        assert result["feasible"] is True
        diagnostics = result["optimization_diagnostics"]["anchor_diagnostics"]
        solved = [d for d in diagnostics if d.get("status") != "INFEASIBLE_OR_UNKNOWN"]
        assert solved, "expected at least one anchor to solve"
        for d in solved:
            assert d["optimal"] is True
            assert d["relative_gap"] < 1e-6

    def test_large_instance_anchors_are_not_all_proven_optimal(self, solved_consolidation):
        """Documents a real scale limit rather than assuming it away: on the
        9-stop consolidation run, CP-SAT's fixed 2-second-per-anchor budget
        is not always enough to prove optimality (several anchors return
        FEASIBLE with a nonzero gap, some at the 2s cutoff). At least one
        anchor still reaches OPTIMAL, and the solver still returns a
        feasible, fully-costed route - the impact is a weaker optimality
        guarantee, not a wrong or missing answer."""
        diagnostics = solved_consolidation["optimization_diagnostics"]["anchor_diagnostics"]
        solved = [d for d in diagnostics if d.get("status") != "INFEASIBLE_OR_UNKNOWN"]
        assert solved
        assert any(d["optimal"] for d in solved)
        assert any(not d["optimal"] for d in solved), (
            "if this now fails because every anchor reaches OPTIMAL, the "
            "solver's CP-SAT budget or heuristics improved - tighten this "
            "test's claims rather than deleting it"
        )

    def test_backend_selection_matches_instance_size(
        self, solved_hazmat, solved_regional, solved_consolidation
    ):
        # hazmat_distribution has 2 delivery stops (<= EXACT_ENUM_MAX_DELIVERIES=3).
        assert solved_hazmat["optimization_diagnostics"]["backend"] == "enumeration"

        # regional_dc_pool (4 stops) and citywide_consolidation_run (9 stops)
        # both exceed that threshold and pymoo is available.
        assert solved_regional["optimization_diagnostics"]["backend"] == "nsga3"
        assert solved_regional["optimization_diagnostics"]["pymoo_available"] is True
        assert solved_consolidation["optimization_diagnostics"]["backend"] == "nsga3"
        assert solved_consolidation["optimization_diagnostics"]["pymoo_available"] is True


# =============================================================================
# 5. Fallback-path robustness (no pymoo)
# =============================================================================

class TestFallbackRobustness:
    def test_sampled_fallback_still_feasible_without_pymoo(self, csd_regional, monkeypatch):
        # Deliberately not tested against csd_consolidation: with pymoo
        # disabled, a 9-delivery-stop instance falls into the pseudo-random
        # permutation sampler (up to FALLBACK_MAX_PLANS=100,000 candidate
        # routes fully evaluated), which is a multi-minute run, not a unit
        # test. regional_dc_pool (4 stops) exercises the same fallback code
        # path cheaply.
        monkeypatch.setattr(sh, "_HAVE_PYMOO", False)
        result = sh.solve(csd_regional, DEFAULT_WEIGHTS)
        assert result["feasible"] is True
        assert result["optimization_diagnostics"]["pymoo_available"] is False
        assert result["optimization_diagnostics"]["backend"] == "enumeration"

    def test_repeated_solve_is_deterministic(self, csd_regional):
        first = sh.solve(csd_regional, DEFAULT_WEIGHTS)
        second = sh.solve(csd_regional, DEFAULT_WEIGHTS)
        assert first["route"] == second["route"]
        assert first["vehicle"]["id"] == second["vehicle"]["id"]
        assert first["metrics"]["total_cost_usd"] == second["metrics"]["total_cost_usd"]


# =============================================================================
# 6. Cost-model consistency (black-box invariants on solve() output)
# =============================================================================

class TestCostModelConsistency:
    @pytest.mark.parametrize("name", ALL_SCENARIOS)
    def test_total_cost_equals_sum_of_components(self, name, request):
        result = request.getfixturevalue(f"solved_{name}")
        m = result["metrics"]
        expected = (
            m["fuel_cost_usd"] + m["driver_labor_usd"] + m["accessorial_usd"]
            + m["chargeback_usd"] + m["utilization"]["opportunity_cost_usd"]
            + m["vehicle_fixed_cost_usd"]
        )
        assert m["total_cost_usd"] == pytest.approx(expected, abs=0.02)

    @pytest.mark.parametrize("name", ALL_SCENARIOS)
    def test_driver_labor_matches_its_own_breakdown(self, name, request):
        result = request.getfixturevalue(f"solved_{name}")
        breakdown = result["metrics"]["driver_labor_breakdown"]
        expected = breakdown["onduty_minutes_total"] * (breakdown["hourly_wage_usd"] / 60.0)
        assert result["metrics"]["driver_labor_usd"] == pytest.approx(expected, abs=0.02)

    @pytest.mark.parametrize("name", ALL_SCENARIOS)
    def test_onduty_wait_capped_and_wait_split_is_consistent(self, name, request):
        result = request.getfixturevalue(f"solved_{name}")
        for stop in result["metrics"]["per_stop_wait"]:
            assert stop["onduty_min"] <= 120
            assert stop["onduty_min"] + stop["offduty_min"] == stop["wait_min"]

    @pytest.mark.parametrize("name", ALL_SCENARIOS)
    def test_detention_matches_dock_time_over_threshold(self, name, request):
        result = request.getfixturevalue(f"solved_{name}")
        expected = 0.0
        for stop in result["metrics"]["per_stop_wait"]:
            dock_time = stop["service_min"] + stop["onduty_min"]
            if dock_time > 120:
                expected += (dock_time - 120) / 60.0 * 75.0
        assert result["metrics"]["detention_usd"] == pytest.approx(expected, abs=0.02)

    @pytest.mark.parametrize("name", ALL_SCENARIOS)
    def test_hos_driving_cap_is_respected(self, name, request):
        """drive minutes must never exceed the 11-hour (660-minute) default
        HOS cap, on the smallest scenario (2 stops) through the largest
        (9 stops, ~330 driving minutes at the chosen route)."""
        result = request.getfixturevalue(f"solved_{name}")
        assert result["metrics"]["total_minutes"] <= 11 * 60


# =============================================================================
# 7. Cross-solver regression against solver.py
# =============================================================================

class TestCrossSolverRegression:
    """hybrid_solver explores CP-SAT anchors plus an NSGA-III/enumerated
    population, a strictly larger candidate set than solver.py's single GLS
    pass, so the hybrid front should always contain a point at least as
    cheap as solver.py's answer for the same weights - even when the
    profile scalarizer doesn't end up selecting that exact point (see the
    xfail below)."""

    @pytest.mark.parametrize("fixture_name,profile_id", [
        ("csd_pharma", "balanced"),
        ("csd_retail", "balanced"),
        ("csd_retail", "cost_discipline"),
        ("csd_regional", "walmart_otif"),
        ("csd_furniture", "balanced"),
    ])
    def test_hybrid_front_contains_a_point_as_good_as_normal_solver(
        self, fixture_name, profile_id, profile_by_id, request
    ):
        csd = request.getfixturevalue(fixture_name)
        weights = profile_by_id[profile_id]["weights"]
        normal_result = normal_solver.solve(csd, weights)
        hybrid_result = sh.solve(csd, weights)
        assert normal_result["feasible"] and hybrid_result["feasible"]
        front_costs = [p["total_cost_usd"] for p in hybrid_result["pareto_front"]]
        assert min(front_costs) <= normal_result["metrics"]["total_cost_usd"] + 0.5

    def test_hybrid_front_beats_normal_solver_on_consolidation_run(
        self, csd_consolidation, solved_consolidation
    ):
        """Same check as above, specialized to reuse the cached hybrid
        result (solved_consolidation) at DEFAULT_WEIGHTS instead of paying
        another ~40s hybrid solve - only solver.py needs a fresh call here."""
        normal_result = normal_solver.solve(csd_consolidation, DEFAULT_WEIGHTS)
        assert normal_result["feasible"] and solved_consolidation["feasible"]
        front_costs = [p["total_cost_usd"] for p in solved_consolidation["pareto_front"]]
        assert min(front_costs) <= normal_result["metrics"]["total_cost_usd"] + 0.5

    @pytest.mark.xfail(
        reason=(
            "Known gap: _scalarize_select (hybrid_solver.py) picks a front "
            "point using only the 6 Pareto objectives, which exclude "
            "driver_labor_usd and vehicle_fixed_cost_usd. On regional_dc_pool "
            "the balanced/cost_discipline profiles therefore select a "
            "$1184-$1250 route while a $1079.76 route sits on the same "
            "front. retail_replenishment shows a far more dramatic instance "
            "of the same gap: balanced/cost_discipline select the single "
            "MOST expensive point on a 12-point front ($3136.87, the full "
            "$2,000 Aurora chargeback cap) while a $1218.09 route sits on "
            "that same front - a ~$1,919 miss, not just a suboptimal pick. "
            "Selected total_cost_usd is not guaranteed to be the cheapest "
            "point on the front."
        ),
        strict=True,
    )
    @pytest.mark.parametrize("fixture_name,profile_id", [
        ("csd_regional", "balanced"),
        ("csd_regional", "cost_discipline"),
        ("csd_retail", "balanced"),
        ("csd_retail", "cost_discipline"),
    ])
    def test_selected_point_is_the_cheapest_point_on_the_front(
        self, fixture_name, profile_id, profile_by_id, request
    ):
        csd = request.getfixturevalue(fixture_name)
        weights = profile_by_id[profile_id]["weights"]
        result = sh.solve(csd, weights)
        front_costs = [p["total_cost_usd"] for p in result["pareto_front"]]
        assert result["metrics"]["total_cost_usd"] == pytest.approx(min(front_costs), abs=0.02)


# =============================================================================
# 8. Edge cases
# =============================================================================

class TestEdgeCases:
    def test_zero_delivery_stops_is_trivially_feasible(self, csd_retail):
        mutated = clone(csd_retail)
        mutated["stop_ids"] = ["DEPOT"]
        result = sh.solve(mutated, DEFAULT_WEIGHTS)
        assert result["feasible"] is True
        assert result["route"] == ["DEPOT", "DEPOT"]

    def test_single_delivery_stop_uses_enumeration_backend(self, csd_retail):
        mutated = clone(csd_retail)
        mutated["stop_ids"] = ["DEPOT", csd_retail["stop_ids"][1]]
        result = sh.solve(mutated, DEFAULT_WEIGHTS)
        assert result["feasible"] is True
        assert result["optimization_diagnostics"]["backend"] == "enumeration"

    def test_empty_weight_vector_falls_back_to_uniform(self, csd_retail):
        result = sh.solve(csd_retail, {})
        assert result["feasible"] is True

    def test_all_zero_weight_vector_falls_back_to_uniform(self, csd_retail):
        result = sh.solve(csd_retail, {k: 0.0 for k in OBJ_KEYS})
        assert result["feasible"] is True

    def test_negative_weight_is_clamped_not_rejected(self, csd_retail):
        weights = dict(DEFAULT_WEIGHTS)
        weights["transit_time"] = -5.0
        result = sh.solve(csd_retail, weights)
        assert result["feasible"] is True

    def test_missing_constraints_key_does_not_crash(self, csd_retail):
        mutated = clone(csd_retail)
        del mutated["constraints"]
        result = sh.solve(mutated, DEFAULT_WEIGHTS)
        assert result["feasible"] is True

    def test_solve_portfolio_covers_every_profile(self, csd_retail, all_profiles):
        portfolio = sh.solve_portfolio(csd_retail, all_profiles)
        assert len(portfolio) == len(all_profiles)
        assert {p["profile_id"] for p in portfolio} == {p["id"] for p in all_profiles}
        for entry in portfolio:
            assert entry["result"]["feasible"] is True
