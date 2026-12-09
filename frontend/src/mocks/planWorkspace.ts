import type {
  DeliveryRoute,
  OptimizationRequest,
  Plan,
  PlanWorkspaceData,
  RouteReport,
  WorkspaceConstraint,
  WorkspaceDocument,
} from "../api/types";

const extracted: WorkspaceConstraint[] = [
  {
    id: "delivery-window",
    title: "Receiving window",
    text: "East loop, stop 4 has just 2 min of slack before the cutoff.",
    category: "Time",
    severity: "Soft",
    confidence: 94,
    stop: "East loop · Stop 4 · Kettlefern Cold Storage",
    fields: [
      { label: "Opens", value: "9:00 AM" },
      { label: "Cutoff", value: "10:00 AM" },
    ],
    penalty: "$75 per late arrival, cap $75",
    warnings: ["Only 2 min of slack in the current route."],
    source: {
      documentId: "BOL-2091",
      label: "BOL-2091 · p. 2",
      excerpt:
        "Receiving appointments are accepted 9:00–10:00 AM. A late arrival is subject to a $75 rebooking fee.",
    },
  },
  {
    id: "dock-clearance",
    title: "Dock clearance",
    text: "Verify the assigned trailer against the posted maximum.",
    category: "Physical",
    severity: "Hard",
    confidence: 88,
    stop: "North loop · Stop 6 · Ashgrove Fixtures",
    fields: [
      { label: "Max height", value: "13 ft 6 in" },
      { label: "Dock", value: "Dock 2" },
    ],
    warnings: ["Verify trailer height with the dispatcher."],
    source: {
      documentId: "SITE-044",
      label: "SITE-044 · p. 1",
      excerpt:
        "Dock 2 maximum posted clearance is 13 ft 6 in. Verify trailer height before approaching the covered bay.",
    },
  },
  {
    id: "driver-hours",
    title: "Driver hours of service",
    text: "Use the remaining driving time shown in the carrier log.",
    category: "Regulatory",
    severity: "Hard",
    confidence: 99,
    stop: "All stops · Assigned drivers",
    fields: [
      { label: "Driving limit", value: "11 hr" },
      { label: "Off duty", value: "10 hr" },
    ],
    locked: true,
    source: {
      documentId: "BOL-2091",
      label: "BOL-2091 · p. 3",
      excerpt:
        "Apply the 11-hour driving limit after 10 consecutive hours off duty. Check remaining hours against the carrier log.",
    },
  },
  {
    id: "cargo-temperature",
    title: "Cold-chain temperature",
    text: "Retain refrigeration for the assigned chilled freight.",
    category: "Cargo",
    severity: "Hard",
    confidence: 97,
    stop: "East loop · Stop 4 · Kettlefern Cold Storage",
    fields: [
      { label: "Minimum", value: "34 °F" },
      { label: "Maximum", value: "41 °F" },
    ],
    source: {
      documentId: "BOL-2091",
      label: "BOL-2091 · p. 1",
      excerpt:
        "Keep chilled freight between 34 °F and 41 °F in transit and until receiving signs the delivery slip.",
    },
  },
  {
    id: "check-in-buffer",
    title: "Receiving check-in buffer",
    text: "Check-in is requested ahead of the appointment cutoff.",
    category: "Service",
    severity: "Hard",
    confidence: 82,
    stop: "East loop · Stop 4 · Kettlefern Cold Storage",
    fields: [
      { label: "Lead time (min)", value: "20" },
      { label: "Check-in", value: "North gate" },
    ],
    penalty: "$50/hr late, cap $400",
    warnings: ["Verify whether the requested buffer is mandatory."],
    source: {
      documentId: "BOL-2091",
      label: "BOL-2091 · p. 2",
      excerpt:
        "Check in at the north gate 20 minutes before the appointment cutoff. A delay against a preferred slot is assessed at $50/hr, capped at $400.",
    },
  },
];

const passage = (id: string) => ({
  constraintId: id,
  text: extracted.find((item) => item.id === id)!.source.excerpt,
});

const shippingDocs: WorkspaceDocument[] = [
  {
    id: "BOL-2091",
    name: "Kettlefern bill of lading",
    title: "Bill of lading",
    caption: "Alder Freight · Columbus, OH",
    sections: [
      {
        label: "Shipment & handling",
        page: 1,
        passages: [
          {
            text: "Consignee: Kettlefern Cold Storage. Freight: 12 chilled pallets, sealed at loading. Carrier: Alder Freight.",
          },
          passage("cargo-temperature"),
        ],
      },
      {
        label: "Receiving instructions",
        page: 2,
        passages: [
          {
            text: "Reference BOL-2091 at the receiving gate. All times are local. Use the north entrance for inbound trucks.",
          },
          passage("delivery-window"),
          passage("check-in-buffer"),
        ],
      },
      { label: "Carrier compliance", page: 3, passages: [passage("driver-hours")] },
    ],
  },
  {
    id: "SITE-044",
    name: "Ashgrove dock instructions",
    title: "Site instructions",
    caption: "Ashgrove Fixtures · Columbus, OH",
    sections: [
      {
        label: "Site access & clearance",
        page: 1,
        passages: [
          {
            text: "Enter through the signed service drive. Approach Dock 2 from the east side of the facility.",
          },
          passage("dock-clearance"),
        ],
      },
      {
        label: "Receiving procedure",
        page: 2,
        passages: [
          {
            text: "Set the parking brake and wait for a dock attendant before opening the trailer.",
          },
        ],
      },
    ],
  },
];

export function makePlanWorkspace(plan: Plan): PlanWorkspaceData {
  if (plan.id === "PLN-1042")
    return {
      documents: shippingDocs,
      constraints: extracted,
      conflict: {
        title: "Check-in buffer vs. receiving cutoff",
        detail:
          "East stop 4 has 2 min of slack, less than the 20 min check-in buffer. Keep the cutoff and soften the buffer, or revise one of the rules.",
        windowId: "delivery-window",
        serviceId: "check-in-buffer",
        referenceArrival: "9:58 AM",
      },
    };
  if (plan.findings.some((finding) => finding.id === "delivery-window")) {
    const sections = shippingDocs[0].sections.map((section) => ({
      ...section,
      passages: section.passages.filter(
        ({ constraintId }) =>
          !constraintId || constraintId === "delivery-window" || constraintId === "driver-hours",
      ),
    }));
    return {
      documents: [{ ...shippingDocs[0], sections }],
      constraints: [extracted[0], extracted[2]],
    };
  }
  const docId = `MNF-${plan.id.slice(4)}`;
  const driverRule: WorkspaceConstraint = {
    ...extracted[2],
    source: { ...extracted[2].source, documentId: docId, label: `${docId} · p. 1` },
  };
  return {
    documents: [
      {
        id: docId,
        name: "Sample dispatch manifest",
        title: "Dispatch manifest",
        caption: `${plan.name} · ${plan.region}`,
        sections: [
          {
            label: "Carrier instructions",
            page: 1,
            passages: [
              {
                text: "Sample manifest for the planning workspace. Drivers check receiving instructions with the dispatcher before departure.",
              },
              { text: driverRule.source.excerpt, constraintId: driverRule.id },
            ],
          },
        ],
      },
    ],
    constraints: [driverRule],
  };
}

const benchmarks: Record<
  string,
  { driveTime: string; fuel: number; labour: number; co2: number; utilization: number }
> = {
  "R-01": { driveTime: "1h 24m", fuel: 37.4, labour: 150.2, co2: 61.8, utilization: 82 },
  "R-02": { driveTime: "1h 53m", fuel: 48.9, labour: 179.65, co2: 79.4, utilization: 87 },
  "R-03": { driveTime: "1h 28m", fuel: 39.5, labour: 130.9, co2: 64.2, utilization: 79 },
};

export function makeRouteReport(
  id: string,
  routes: DeliveryRoute[],
  total: number,
  request?: OptimizationRequest,
  quick = false,
): RouteReport {
  const profile = request && Object.entries(request.priorities).sort((a, b) => b[1] - a[1])[0]?.[0];
  const profileLabel = (
    {
      cost: "Cost first",
      time: "Travel time first",
      emissions: "Emissions first",
      risk: "On-time first",
      load: "Utilization first",
      labour: "Labour first",
    } as Record<string, string>
  )[profile ?? ""];
  return {
    id,
    label: quick ? "Quick estimate" : profileLabel || "Current plan",
    inputs: request,
    routes: routes.map((route, index) => {
      const baseline = benchmarks[route.id] ?? benchmarks["R-02"];
      const risk = route.stops.some((stop) => stop.atRisk);
      const share = routes.length === 3 ? [0.31, 0.4, 0.29][index] : 1 / routes.length;
      return {
        routeId: route.id,
        vehicle: route.vehicle,
        miles: route.distance,
        driveTime: baseline.driveTime,
        fuelCost: baseline.fuel,
        labourCost: baseline.labour,
        co2Kg: baseline.co2,
        latePenaltyRisk: risk ? (quick ? 75 : 25) : 0,
        loadUtilization: baseline.utilization,
        totalCost: Math.round(total * share * (quick ? 1.07 : 1) * 100) / 100,
        arrivals: route.stops.map((stop) => ({
          stopId: stop.id,
          eta: quick && stop.atRisk ? "10:03 AM" : stop.eta,
          deadline: stop.window.split(" – ")[1] ?? stop.window,
          status: stop.atRisk ? (quick ? "Late" : "At risk") : "On time",
        })),
      };
    }),
  };
}
