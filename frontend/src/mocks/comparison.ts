import type {
  ComparisonCandidate,
  ComparisonMetrics,
  ComparisonProfileId,
  DeliveryRoute,
  Point,
  RouteComparison,
  RouteMetrics,
} from "../api/types";
import geometry from "./comparisonGeometry.json";
import { optimizationProfiles } from "./profiles";

interface ProfileFixture {
  id: ComparisonProfileId;
  vehicle?: string;
  factors: Omit<ComparisonMetrics, "loadUtilization" | "latePenaltyRisk">;
  utilizationDelta: number;
  riskFactor: number;
  rationale: string;
}

const fixtures: ProfileFixture[] = [
  {
    id: "cost",
    factors: {
      miles: 0.98,
      driveMinutes: 1.07,
      fuelCost: 0.92,
      labourCost: 0.91,
      co2Kg: 0.91,
      totalCost: 0.9,
    },
    utilizationDelta: -2,
    riskFactor: 1.6,
    rationale:
      "Sequences drops from the far end of the loop back toward the depot. Lower fuel and labour estimates reduce total cost, at the expense of less delivery-window slack.",
  },
  {
    id: "on-time",
    vehicle: "Truck 226",
    factors: {
      miles: 1.12,
      driveMinutes: 0.92,
      fuelCost: 1.09,
      labourCost: 0.98,
      co2Kg: 1.1,
      totalCost: 1.032,
    },
    utilizationDelta: -5,
    riskFactor: 0,
    rationale:
      "Moves the fourth stop earlier and uses faster connecting roads. Extra mileage buys more slack at tight receiving windows.",
  },
  {
    id: "emissions",
    vehicle: "Truck 512",
    factors: {
      miles: 0.95,
      driveMinutes: 1.11,
      fuelCost: 0.83,
      labourCost: 1.02,
      co2Kg: 0.76,
      totalCost: 0.968,
    },
    utilizationDelta: -3,
    riskFactor: 1.12,
    rationale:
      "Uses a more fuel-efficient truck and groups nearby drops. The route takes a little longer but has the lowest estimated CO₂ and fuel use.",
  },
  {
    id: "utilization",
    vehicle: "Truck 306",
    factors: {
      miles: 1.035,
      driveMinutes: 1.02,
      fuelCost: 1.03,
      labourCost: 0.96,
      co2Kg: 1.024,
      totalCost: 0.952,
    },
    utilizationDelta: 10,
    riskFactor: 1.18,
    rationale:
      "Uses a vehicle sized for this load and reorders the last drops to match unload access. It improves space utilization, with a modest mileage increase.",
  },
  {
    id: "cold-chain",
    vehicle: "Reefer 415",
    factors: {
      miles: 1.07,
      driveMinutes: 0.98,
      fuelCost: 1.16,
      labourCost: 1.04,
      co2Kg: 1.2,
      totalCost: 1.092,
    },
    utilizationDelta: 2,
    riskFactor: 0.34,
    rationale:
      "Uses a refrigerated truck and moves temperature-sensitive drops earlier. Refrigeration adds fuel cost, but less freight time in transit reduces cold-chain exposure.",
  },
  {
    id: "balanced",
    factors: { miles: 1, driveMinutes: 1, fuelCost: 1, labourCost: 1, co2Kg: 1, totalCost: 1 },
    utilizationDelta: 0,
    riskFactor: 1,
    rationale:
      "Keeps the current stop sequence and vehicle. This option trades some cost and emissions savings for steadier arrival windows and a well-filled truck.",
  },
];

const alternates: {
  layout: ComparisonProfileId;
  cost: number;
  emissions: number;
  utilization: number;
  risk: number;
}[] = [
  { layout: "cost", cost: 0.918, emissions: 0.984, utilization: -5, risk: 2.1 },
  { layout: "cost", cost: 0.934, emissions: 0.868, utilization: -1, risk: 1.75 },
  { layout: "emissions", cost: 0.991, emissions: 0.826, utilization: -6, risk: 1.38 },
  { layout: "emissions", cost: 1.022, emissions: 0.88, utilization: -2, risk: 0.78 },
  { layout: "on-time", cost: 1.06, emissions: 1.047, utilization: -6, risk: 0.2 },
  { layout: "on-time", cost: 0.976, emissions: 1.095, utilization: -8, risk: 0.65 },
  { layout: "utilization", cost: 0.989, emissions: 1.15, utilization: 6, risk: 1.43 },
  { layout: "utilization", cost: 1.025, emissions: 1.168, utilization: 8, risk: 1.25 },
  { layout: "cold-chain", cost: 1.068, emissions: 1.14, utilization: 1, risk: 0.59 },
  { layout: "balanced", cost: 1.052, emissions: 0.946, utilization: -4, risk: 0.54 },
];

function round(value: number, precision = 100) {
  return Math.round(value * precision) / precision;
}

function fixtureRoute(
  route: DeliveryRoute,
  layout: ComparisonProfileId,
  vehicle: string,
  miles: number,
) {
  const path =
    layout === "balanced" ? undefined : geometry[route.name as keyof typeof geometry]?.[layout];
  return {
    ...route,
    vehicle,
    distance: miles,
    line: path ? (path.line as Point[]) : route.line,
    roadGeometry: path
      ? { type: "LineString" as const, coordinates: path.line as Point[] }
      : route.roadGeometry,
    stops: path ? path.order.map((index) => route.stops[index]) : route.stops,
  };
}

export function makeRouteComparison(
  runId: string,
  route: DeliveryRoute,
  baseline: RouteMetrics,
): RouteComparison {
  const time = /(?:(\d+)h)?\s*(\d+)m/.exec(baseline.driveTime);
  const minutes = time ? Number(time[1] ?? 0) * 60 + Number(time[2]) : 0;
  function candidate(
    profile: ProfileFixture,
    number: number,
    alternate?: (typeof alternates)[number],
  ): ComparisonCandidate {
    const factors = profile.factors;
    const metrics: ComparisonMetrics = {
      miles: round(baseline.miles * factors.miles, 10),
      driveMinutes: round(minutes * factors.driveMinutes, 1),
      fuelCost: round(baseline.fuelCost * factors.fuelCost),
      labourCost: round(baseline.labourCost * factors.labourCost),
      co2Kg: round(baseline.co2Kg * (alternate?.emissions ?? factors.co2Kg), 10),
      latePenaltyRisk: round(baseline.latePenaltyRisk * (alternate?.risk ?? profile.riskFactor)),
      loadUtilization: Math.max(
        0,
        Math.min(
          100,
          baseline.loadUtilization + (alternate?.utilization ?? profile.utilizationDelta),
        ),
      ),
      totalCost: round(baseline.totalCost * (alternate?.cost ?? factors.totalCost)),
    };
    return {
      id: `OPT-${String(number).padStart(2, "0")}`,
      route: fixtureRoute(route, profile.id, profile.vehicle ?? route.vehicle, metrics.miles),
      metrics,
      rationale: alternate
        ? `An unselected alternative from the ${optimizationProfiles[profile.id].name.toLowerCase()} search. It uses the same stop sequence with a different cost, emissions, and delivery-risk estimate.`
        : profile.rationale,
    };
  }
  const picks = fixtures.map((profile, index) => candidate(profile, index + 1));
  return {
    runId,
    profiles: fixtures.map(({ id }, index) => ({
      id,
      name: optimizationProfiles[id].name,
      candidateId: picks[index].id,
    })),
    candidates: [
      ...picks,
      ...alternates.map((alternate, index) =>
        candidate(
          fixtures.find(({ id }) => id === alternate.layout)!,
          picks.length + index + 1,
          alternate,
        ),
      ),
    ],
  };
}
