import type {
  AIItem,
  Constraint,
  DeliveryRoute,
  Finding,
  Plan,
  Point,
  ShippingDocument,
  StopKind,
  Trip,
} from "../api/types";
import geometry from "./geometry.json";

export const depot: Point = [-83.16511, 40.015636];

const routeInfo = [
  {
    id: "R-01",
    name: "North loop",
    color: "teal",
    vehicle: "Truck 204",
    distance: 42.6,
    duration: "4h 12m",
    departure: "7:30 AM",
    carrier: "Juniper Ridge Transport",
    destinations: [
      "Hearthbend Supply",
      "Copperwick Wholesale",
      "Juniper Row Fulfillment",
      "Merritvale Materials",
      "Foxmere Supply",
      "Ashgrove Fixtures",
      "Northrill Pantry",
      "Pinebarrow Distribution",
    ],
  },
  {
    id: "R-02",
    name: "East loop",
    color: "blue",
    vehicle: "Truck 118",
    distance: 58.2,
    duration: "5h 08m",
    departure: "7:45 AM",
    carrier: "Cinderline Motor Freight",
    destinations: [
      "Wrenmark Wholesale",
      "Gablethorn Paper",
      "Oatmire Foods",
      "Kettlefern Cold Storage",
      "Ridgewick Supply",
      "Holliswake Hardware",
      "Emberfield Receiving",
      "Brindle Fork Pantry",
      "Kestrelbar Trade",
    ],
  },
  {
    id: "R-03",
    name: "South loop",
    color: "violet",
    vehicle: "Truck 306",
    distance: 45.6,
    duration: "3h 45m",
    departure: "8:00 AM",
    carrier: "Hearthspur Cartage",
    destinations: [
      "Mossbelt Supply",
      "Hollowbrick Materials",
      "Ternbrook Mill",
      "Sableglass Packing",
      "Marrowfen Logistics",
      "Lantern Spur Supply",
      "Cinderbough Market",
    ],
  },
] as const;

const streets = [
  "Thistlewick Lane",
  "Cindervale Drive",
  "Hearthspur Avenue",
  "Meadowquill Court",
  "Ironfern Parkway",
  "Alderhook Way",
  "Emberline Crescent",
  "Wickbarrow Lane",
  "Kestrel Hollow Drive",
];

const stopKinds: StopKind[] = [
  "distribution",
  "store",
  "pharmacy",
  "industrial",
  "store",
  "residential",
];

function clock(minutes: number) {
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

export const routes: DeliveryRoute[] = routeInfo.map(({ destinations, ...route }, routeIndex) => ({
  ...route,
  line: geometry[route.name].line as Point[],
  roadGeometry: { type: "LineString", coordinates: geometry[route.name].line as Point[] },
  stops: destinations.map((name, i) => {
    const risk = routeIndex === 1 && i === 3;
    const eta = risk ? 598 : 470 + routeIndex * 14 + i * (26 + routeIndex * 2);
    return {
      id: `${route.id}-${i + 1}`,
      name,
      address: `${146 + (i * 214 + routeIndex * 63)} ${streets[(i + routeIndex * 2) % streets.length]}, Columbus, OH`,
      coordinates: geometry[route.name].stops[i] as Point,
      eta: clock(eta),
      window: risk ? "9:00 – 10:00 AM" : `${clock(eta - 15)} – ${clock(eta + 45)}`,
      kind: stopKinds[i % stopKinds.length],
      atRisk: risk,
    };
  }),
}));

export const findings: Finding[] = [
  {
    id: "delivery-window",
    title: "Tight delivery window",
    text: "East loop, stop 4 has just 2 min of slack before its 10:00 AM cutoff.",
    category: "Time",
    severity: "Soft",
    confidence: 94,
    source: {
      label: "BOL-2091 · p. 2",
      documentId: "BOL-2091",
      excerpt:
        "Kettlefern Cold Storage · Receiving window: 9:00–10:00 AM. Late arrivals may be assessed a $75 rebooking fee. The route result currently estimates arrival at 9:58 AM.",
    },
  },
  {
    id: "dock-clearance",
    title: "Verify dock clearance",
    text: "North loop, stop 6 lists a 13′ 6″ height limit. Confirm trailer clearance before dispatch.",
    category: "Physical",
    severity: "Hard",
    confidence: 88,
    source: {
      label: "SITE-044 · p. 1",
      documentId: "SITE-044",
      excerpt:
        "Ashgrove Fixtures · Dock 2 maximum posted clearance: 13 ft 6 in. Drivers must verify trailer height with the dispatcher before approaching the covered bay.",
    },
  },
];

export function makeSummary(runId: string, resultRoutes = routes): AIItem {
  const stops = resultRoutes.flatMap((route) => route.stops);
  const risks = stops.filter((stop) => stop.atRisk).length;
  const vehicleLabel = resultRoutes.length === 1 ? "1 truck" : `${resultRoutes.length} trucks`;
  const riskLabel =
    risks === 0
      ? "No delivery windows are flagged"
      : risks === 1
        ? "One delivery window is at risk"
        : `${risks} delivery windows are at risk`;
  return {
    id: "plan-summary",
    title: "Plan summary",
    text: `All ${stops.length} stops are assigned across ${vehicleLabel}. ${riskLabel}; no hard violations were reported by the optimizer.`,
    confidence: 97,
    source: {
      label: `Optimization run ${runId}`,
      runId,
      excerpt: `External optimizer result · ${resultRoutes.length} routes, ${stops.length} assigned stops, ${stops.length - risks} expected on time, ${risks} time-window risks, 0 reported hard violations.`,
    },
  };
}

const [north, east, south] = routes;
const clearEast = { ...east, stops: east.stops.map((stop) => ({ ...stop, atRisk: false })) };
const planFixtures: (Omit<Plan, "region" | "depot" | "summary" | "lastRun"> & {
  run?: { id: string; time: string };
})[] = [
  {
    id: "PLN-1042",
    name: "Columbus AM Dispatch",
    date: "2026-05-19",
    createdAt: "2026-05-19T11:20:00Z",
    status: "Reviewing",
    stopCount: 24,
    totalCost: 1248.6,
    routes,
    findings,
    run: { id: "RUN-084", time: "8:42 AM" },
  },
  {
    id: "PLN-1041",
    name: "Westbelt Replenishment",
    date: "2026-05-19",
    createdAt: "2026-05-19T10:40:00Z",
    status: "Optimized",
    stopCount: 15,
    totalCost: 762.4,
    routes: [north, south],
    findings: [],
    run: { id: "RUN-083", time: "7:05 AM" },
  },
  {
    id: "PLN-1040",
    name: "Northside Store Drops",
    date: "2026-05-20",
    createdAt: "2026-05-18T20:18:00Z",
    status: "Draft",
    stopCount: 12,
    totalCost: null,
    routes: [],
    findings: [],
  },
  {
    id: "PLN-1039",
    name: "Eastgate AM Run",
    date: "2026-05-18",
    createdAt: "2026-05-18T11:30:00Z",
    status: "Dispatched",
    stopCount: 9,
    totalCost: 486.25,
    routes: [clearEast],
    findings: [],
    run: { id: "RUN-082", time: "7:42 AM" },
  },
  {
    id: "PLN-1038",
    name: "Airport Receiving Loop",
    date: "2026-05-19",
    createdAt: "2026-05-18T10:20:00Z",
    status: "Reviewing",
    stopCount: 9,
    totalCost: 512.8,
    routes: [east],
    findings: [findings[0]],
    run: { id: "RUN-081", time: "4:52 PM" },
  },
  {
    id: "PLN-1037",
    name: "South Columbus Transfer",
    date: "2026-05-18",
    createdAt: "2026-05-17T18:15:00Z",
    status: "Optimized",
    stopCount: 7,
    totalCost: 372.5,
    routes: [south],
    findings: [],
    run: { id: "RUN-080", time: "3:35 PM" },
  },
  {
    id: "PLN-1036",
    name: "Dublin Retail Shuttle",
    date: "2026-05-17",
    createdAt: "2026-05-17T11:58:00Z",
    status: "Dispatched",
    stopCount: 8,
    totalCost: 428.6,
    routes: [north],
    findings: [],
    run: { id: "RUN-079", time: "8:13 AM" },
  },
  {
    id: "PLN-1035",
    name: "Midweek Dock Replenishment",
    date: "2026-05-20",
    createdAt: "2026-05-16T14:46:00Z",
    status: "Draft",
    stopCount: 10,
    totalCost: null,
    routes: [],
    findings: [],
  },
];

export const plans: Plan[] = planFixtures.map(({ run, ...plan }) => ({
  ...plan,
  region: "Columbus, OH",
  depot,
  summary: run && makeSummary(run.id, plan.routes),
  lastRun: run,
}));

export const documents: ShippingDocument[] = [
  {
    id: "BOL-2091",
    name: "Kettlefern bill of lading",
    type: "Bill of lading",
    date: "May 19, 2026",
    pages: 3,
    text: findings[0].source.excerpt,
    findings: [findings[0]],
  },
  {
    id: "SITE-044",
    name: "Ashgrove dock instructions",
    type: "Site instructions",
    date: "May 18, 2026",
    pages: 2,
    text: findings[1].source.excerpt,
    findings: [findings[1]],
  },
  {
    id: "MNF-0322",
    name: "Columbus AM manifest",
    type: "Shipment manifest",
    date: "May 18, 2026",
    pages: 4,
    text: "Alder Freight · Columbus AM dispatch. The manifest lists 24 scheduled deliveries and 3 assigned trucks. Standard receiving instructions apply unless specified on the shipment bill of lading.",
    findings: [],
  },
];

export const constraints: Constraint[] = [
  {
    id: "C-01",
    title: "Driver hours of service",
    category: "Regulatory",
    severity: "Hard",
    detail: "Do not assign work outside recorded driver hours.",
  },
  {
    id: "C-02",
    title: "Receiving window",
    category: "Time",
    severity: "Soft",
    detail: "Prefer the scheduled delivery window; flag late-arrival costs.",
  },
  {
    id: "C-03",
    title: "Dock and trailer clearance",
    category: "Physical",
    severity: "Hard",
    detail: "Assigned equipment must fit the posted clearance and dock limits.",
  },
  {
    id: "C-04",
    title: "Temperature-controlled freight",
    category: "Cargo",
    severity: "Hard",
    detail: "Use compatible equipment for temperature-controlled shipments.",
  },
  {
    id: "C-05",
    title: "Priority customer service",
    category: "Service",
    severity: "Soft",
    detail: "Favor early slots for deliveries with priority service agreements.",
  },
];

export const trips: Trip[] = [
  {
    id: "TRP-320",
    route: "West transfer",
    driver: "Mara Venn",
    truck: "Truck 152",
    delivered: 6,
    total: 8,
    eta: "10:25 AM",
    status: "In progress",
  },
  {
    id: "TRP-321",
    route: "Airport shuttle",
    driver: "Dorian Pell",
    truck: "Truck 226",
    delivered: 3,
    total: 6,
    eta: "11:05 AM",
    status: "At risk",
  },
  {
    id: "TRP-318",
    route: "Dawn pickup",
    driver: "Tessa Rooke",
    truck: "Truck 174",
    delivered: 5,
    total: 5,
    eta: "8:15 AM",
    status: "Completed",
  },
];
