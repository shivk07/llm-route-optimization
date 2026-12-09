import type {
  CarrierDispatch,
  ComparisonCandidate,
  DispatchPayload,
  Plan,
  StopKind,
} from "../api/types";

const equipment: Record<string, string[]> = {
  "R-01": ["48 ft dry van", "Two load bars and a pallet jack"],
  "R-02": ["Refrigerated trailer", "Working temperature recorder and a pallet jack"],
  "R-03": ["Dry van with liftgate", "Pallet jack and four cargo straps"],
};

const instructions: Record<StopKind, string> = {
  distribution: "Check in at the receiving office before backing to an assigned bay.",
  store: "Use the service entrance and request signed proof of delivery.",
  pharmacy: "Hand over the sealed shipment to the designated receiving contact.",
  industrial: "Follow the posted truck lane and wait for a dock attendant.",
  residential: "Call the recipient on arrival. Do not block the driveway.",
};

export function makeDispatchPayload(
  plan: Plan,
  routeId: string,
  option?: { candidate: ComparisonCandidate; name: string },
): DispatchPayload {
  const run = plan.result;
  const route = option?.candidate.route ?? plan.routes.find((item) => item.id === routeId);
  const estimate = run?.routes.find((item) => item.routeId === routeId);
  if (!run || !route || !estimate) throw new Error("Optimize this route before dispatching.");
  const candidate = option?.candidate;
  const minutes = candidate?.metrics.driveMinutes;

  const rules = run.inputs?.constraints;
  const applied = (id: string) => rules?.find((item) => item.id === id);
  const field = (id: string, label: string) =>
    applied(id)?.fields.find((item) => item.label === label)?.value;
  const clearance =
    field("dock-clearance", "Max height") ?? (!rules && plan.id === "PLN-1042" ? "13 ft 6 in" : "");
  const minimumTemp =
    field("cargo-temperature", "Minimum") ?? (!rules && plan.id === "PLN-1042" ? "34 °F" : "");
  const maximumTemp =
    field("cargo-temperature", "Maximum") ?? (!rules && plan.id === "PLN-1042" ? "41 °F" : "");
  const equipmentRequirements = [
    ...(equipment[/^reefer\b/i.test(route.vehicle) ? "R-02" : route.id] ?? [
      "Confirm assigned trailer and cargo restraints",
    ]),
  ];
  if (routeId === "R-01" && clearance)
    equipmentRequirements.push(`Verify trailer meets the Ashgrove dock clearance of ${clearance}.`);
  if (routeId === "R-02" && minimumTemp && maximumTemp)
    equipmentRequirements.push(
      `Maintain chilled freight between ${minimumTemp} and ${maximumTemp}.`,
    );

  return {
    mode: "demo",
    planId: plan.id,
    runId: run.id,
    serviceDate: plan.date,
    timeZone: "America/New_York",
    carrier: route.carrier,
    ...(option && { option: { id: option.candidate.id, name: option.name } }),
    offeredRate: { amount: candidate?.metrics.totalCost ?? estimate.totalCost, currency: "USD" },
    route: {
      id: route.id,
      name: route.name,
      vehicle: candidate ? route.vehicle : estimate.vehicle,
      departure: route.departure,
      miles: candidate?.metrics.miles ?? estimate.miles,
      duration:
        minutes === undefined ? route.duration : `${Math.floor(minutes / 60)}h ${minutes % 60}m`,
      equipmentRequirements,
      stops: route.stops.map((stop, index) => {
        const notes = [instructions[stop.kind]];
        let timeWindow = stop.window;
        if (stop.id === "R-01-6" && clearance)
          notes.push(
            `Check in at ${field("dock-clearance", "Dock") ?? "Dock 2"}; verify the posted ${clearance} clearance.`,
          );
        if (stop.id === "R-02-4") {
          const opens = field("delivery-window", "Opens");
          const cutoff = field("delivery-window", "Cutoff");
          if (opens && cutoff) timeWindow = `${opens} – ${cutoff}`;
          if (plan.id === "PLN-1042") notes.push("Reference BOL-2091 at the receiving gate.");
          const gate = field("check-in-buffer", "Check-in");
          const lead = field("check-in-buffer", "Lead time (min)");
          if (gate && lead)
            notes.push(
              `${applied("check-in-buffer")?.severity === "Soft" ? "When possible, check in" : "Check in"} at ${gate} ${lead} min before cutoff.`,
            );
        }
        return {
          sequence: index + 1,
          stopId: stop.id,
          name: stop.name,
          address: stop.address,
          timeWindow,
          plannedArrival:
            estimate.arrivals.find((arrival) => arrival.stopId === stop.id)?.eta ?? stop.eta,
          instructions: notes,
        };
      }),
    },
  };
}

export function makeCarrierDispatch(
  payload: DispatchPayload,
  confirmationNumber: string,
  acceptedAt: string,
): CarrierDispatch {
  return {
    carrier: payload.carrier,
    confirmationNumber,
    acceptedRate: payload.offeredRate,
    status: "Accepted",
    acceptedAt,
    payload,
  };
}

export function makeHistoricalDispatches(plan: Plan): CarrierDispatch[] {
  return plan.routes.map((route, index) =>
    makeCarrierDispatch(
      makeDispatchPayload(plan, route.id),
      `CNF-${plan.id.slice(4)}-${index + 1}`,
      `${plan.date}T12:10:00.000Z`,
    ),
  );
}
