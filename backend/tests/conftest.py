import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import pytest

import profiles as profiles_mod
import hybrid_solver as sh
from tests.helpers import DEFAULT_WEIGHTS, build_csd


@pytest.fixture(scope="session")
def all_profiles():
    return profiles_mod.list_profiles()


@pytest.fixture(scope="session")
def profile_by_id(all_profiles):
    return {p["id"]: p for p in all_profiles}


@pytest.fixture(scope="session")
def csd_pharma():
    return build_csd("pharma_cold_chain")


@pytest.fixture(scope="session")
def csd_retail():
    return build_csd("retail_replenishment")


@pytest.fixture(scope="session")
def csd_hazmat():
    return build_csd("hazmat_distribution")


@pytest.fixture(scope="session")
def csd_regional():
    return build_csd("regional_dc_pool")


@pytest.fixture(scope="session")
def csd_furniture():
    return build_csd("furniture_cubeout_urban")


@pytest.fixture(scope="session")
def csd_hazmat_conflict():
    return build_csd("specialty_hazmat_loop_conflict")


@pytest.fixture(scope="session")
def csd_consolidation():
    """9-stop, 4-feasible-vehicle scenario. See test_hybrid_solver.py module
    docstring: this instance takes ~40s to solve, so its result is cached via
    solved_consolidation below rather than re-solved per test function."""
    return build_csd("citywide_consolidation_run")


# ---------------------------------------------------------------------------
# Cached default-weights solves.
#
# Several tests only need "the result of solving this scenario at
# DEFAULT_WEIGHTS" and don't care how many other tests also need it. Solving
# is deterministic (fixed SEED in hybrid_solver.py) and pure, so it's safe to
# compute each one exactly once per test session and have every test that
# wants it read from the same cached fixture, instead of every test function
# re-invoking sh.solve() on an unchanged input. This matters most for
# csd_consolidation (9 stops, ~40s per solve) but is applied uniformly.
# ---------------------------------------------------------------------------

@pytest.fixture(scope="session")
def solved_pharma(csd_pharma):
    return sh.solve(csd_pharma, DEFAULT_WEIGHTS)


@pytest.fixture(scope="session")
def solved_retail(csd_retail):
    return sh.solve(csd_retail, DEFAULT_WEIGHTS)


@pytest.fixture(scope="session")
def solved_hazmat(csd_hazmat):
    return sh.solve(csd_hazmat, DEFAULT_WEIGHTS)


@pytest.fixture(scope="session")
def solved_regional(csd_regional):
    return sh.solve(csd_regional, DEFAULT_WEIGHTS)


@pytest.fixture(scope="session")
def solved_furniture(csd_furniture):
    return sh.solve(csd_furniture, DEFAULT_WEIGHTS)


@pytest.fixture(scope="session")
def solved_consolidation(csd_consolidation):
    return sh.solve(csd_consolidation, DEFAULT_WEIGHTS)


@pytest.fixture(scope="session")
def consolidation_portfolio(csd_consolidation, all_profiles):
    """solve_portfolio() builds one shared front from ALL profile weight
    vectors at once (see hybrid_solver._build_front), so this is its own
    expensive call distinct from solved_consolidation above - cached
    separately rather than invoked fresh inside a test."""
    return sh.solve_portfolio(csd_consolidation, all_profiles)
