import { depot, documents, makeSummary, plans, routes, trips } from "../mocks/workspace";
import { makePlanWorkspace, makeRouteReport } from "../mocks/planWorkspace";
import { makeRouteComparison } from "../mocks/comparison";
import { optimizationProfiles } from "../mocks/profiles";
import {
  makeCarrierDispatch,
  makeDispatchPayload,
  makeHistoricalDispatches,
} from "../mocks/dispatch";
import {
  comparisonProfileIds,
  priorityKeys,
  type CarrierDispatch,
  type ComparisonProfileId,
  type DispatchPayload,
  type NewPlan,
  type OptimizationEvent,
  type OptimizationProfile,
  type OptimizationProgress,
  type OptimizationRequest,
  type Plan,
  type Priorities,
  type RouteComparison,
  type ShippingDocument,
} from "./types";

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let nextPlan = 1043;
let nextRun = 85;
let nextDocument = 1;
let nextConfirmation = 30801;
const carrierReceipts = new Map<string, CarrierDispatch>();
const profileOverrides = new Map<ComparisonProfileId, Priorities>();

export const keys = {
  plans: ["plans"],
  documents: ["documents"],
  profiles: ["profiles"],
  trips: ["trips"],
  planDraft: (id: string) => ["plan-draft", id] as const,
  planWorkspace: (id: string) => ["plan-workspace", id] as const,
  comparison: (id: string, runId: string, routeId: string) =>
    ["plan-comparison", id, runId, routeId] as const,
  dispatchPacket: (id: string, runId: string, routeId: string, optionId?: string) =>
    ["dispatch-packet", id, runId, routeId, optionId] as const,
} as const;

export async function getPlans(): Promise<Plan[]> {
  await wait(160);
  return plans.map((plan) => {
    if (!plan.lastRun || plan.totalCost === null) return plan;
    const updated = {
      ...plan,
      result: makeRouteReport(plan.lastRun.id, plan.routes, plan.totalCost),
      previousResult: makeRouteReport(
        `${plan.lastRun.id} · quick`,
        plan.routes,
        plan.totalCost,
        undefined,
        true,
      ),
    };
    return plan.status === "Dispatched"
      ? { ...updated, dispatches: makeHistoricalDispatches(updated) }
      : updated;
  });
}

export async function getPlanWorkspace(plan: Plan) {
  await wait(140);
  return makePlanWorkspace(plan);
}

function routeComparison(plan: Plan, routeId: string): RouteComparison {
  const route = plan.routes.find((item) => item.id === routeId);
  const report = plan.result;
  const baseline = report?.routes.find((item) => item.routeId === routeId);
  if (!report || !route || !baseline) throw new Error("No optimization result for this route.");
  return makeRouteComparison(report.id, route, baseline);
}

export async function getRouteComparison(plan: Plan, routeId: string): Promise<RouteComparison> {
  await wait(170);
  return routeComparison(plan, routeId);
}

export async function getDocuments() {
  await wait(190);
  return documents;
}

function readProfile(id: ComparisonProfileId): OptimizationProfile {
  const profile = optimizationProfiles[id];
  return { id, ...profile, priorities: { ...(profileOverrides.get(id) ?? profile.priorities) } };
}

export async function getProfiles(): Promise<OptimizationProfile[]> {
  await wait(200);
  return comparisonProfileIds.map(readProfile);
}

export async function updateProfile(
  id: ComparisonProfileId,
  priorities: Priorities,
): Promise<OptimizationProfile> {
  const weights = { ...priorities };
  await wait(240);
  if (!comparisonProfileIds.includes(id)) throw new Error("Profile not found.");
  const updated = readProfile(id).priorities;
  for (const key of priorityKeys) {
    const value = weights[key];
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      throw new Error("Priority weights must be whole numbers from 0 to 100.");
    }
    updated[key] = value;
  }
  profileOverrides.set(id, updated);
  return readProfile(id);
}

export async function getTrips() {
  await wait(210);
  return trips;
}

export async function createPlan(input: NewPlan): Promise<Plan> {
  await wait(280);
  return {
    ...input,
    id: `PLN-${nextPlan++}`,
    region: "Columbus, OH",
    createdAt: new Date().toISOString(),
    status: "Draft",
    stopCount: 0,
    totalCost: null,
    depot,
    routes: [],
    findings: [],
  };
}

function dispatchPacket(plan: Plan, routeId: string, optionId?: string) {
  if (!optionId) return makeDispatchPayload(plan, routeId);
  const { candidates, profiles } = routeComparison(plan, routeId);
  const candidate = candidates.find(({ id }) => id === optionId);
  if (!candidate) throw new Error("The selected route option is no longer available.");
  const name =
    profiles.find(({ candidateId }) => candidateId === optionId)?.name ?? `Candidate ${optionId}`;
  return makeDispatchPayload(plan, routeId, { candidate, name });
}

export async function getDispatchPacket(
  plan: Plan,
  routeId: string,
  optionId?: string,
): Promise<DispatchPayload> {
  await wait(140);
  return (
    plan.dispatches?.find((item) => item.payload.route.id === routeId)?.payload ??
    dispatchPacket(plan, routeId, optionId)
  );
}

export async function sendToCarrier(
  plan: Plan,
  payload: DispatchPayload,
): Promise<CarrierDispatch> {
  await wait(640);
  if (payload.planId !== plan.id || payload.runId !== plan.result?.id) {
    throw new Error("The selected dispatch packet is out of date.");
  }
  const key = `${plan.id}/${payload.runId}`;
  const existing =
    plan.dispatches?.find((item) => item.payload.route.id === payload.route.id) ??
    carrierReceipts.get(key);
  if (existing && JSON.stringify(existing.payload) === JSON.stringify(payload)) return existing;
  if (
    existing ||
    plan.status === "Dispatched" ||
    JSON.stringify(dispatchPacket(plan, payload.route.id, payload.option?.id)) !==
      JSON.stringify(payload)
  ) {
    throw new Error("This route is not ready to send.");
  }
  const receipt = makeCarrierDispatch(
    payload,
    `CNF-${nextConfirmation++}`,
    new Date().toISOString(),
  );
  carrierReceipts.set(key, receipt);
  return receipt;
}

export function applyCarrierDispatch(plan: Plan, receipt: CarrierDispatch): Plan {
  const { planId, runId, route } = receipt.payload;
  if (
    plan.id !== planId ||
    plan.result?.id !== runId ||
    !plan.routes.some((item) => item.id === route.id) ||
    plan.dispatches?.some((item) => item.payload.route.id === route.id)
  )
    return plan;
  return {
    ...plan,
    dispatches: [...(plan.dispatches ?? []), receipt],
    status: "Dispatched",
  };
}

export async function importDocument(name: string): Promise<ShippingDocument> {
  await wait(720);
  const id = `DOC-${String(nextDocument++).padStart(4, "0")}`;
  const text =
    "Sample receiving instructions: appointments are accepted between 9:00 AM and 10:00 AM. Late arrivals may incur a rebooking fee.";
  return {
    id,
    name,
    type: "Imported sample",
    date: new Date().toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }),
    pages: 1,
    text,
    sample: true,
    findings: [
      {
        id,
        title: "Receiving window",
        text: "Example receiving window: 9:00–10:00 AM.",
        confidence: 92,
        category: "Time",
        severity: "Soft",
        source: { documentId: id, label: `${id} · sample p. 1`, excerpt: text },
      },
    ],
  };
}

export async function* streamOptimization(
  plan: Plan,
  request: OptimizationRequest,
): AsyncGenerator<OptimizationEvent> {
  if (request.planId !== plan.id || plan.status === "Dispatched" || plan.dispatches?.length) {
    throw new Error("This plan cannot be optimized.");
  }
  const id = `RUN-${String(nextRun++).padStart(3, "0")}`;
  const resultRoutes = plan.routes.length ? plan.routes : routes;
  const baseCost = plans.find((fixture) => fixture.id === plan.id)?.totalCost ?? 1248.6;
  const totalCost = Math.round(baseCost * (request.priorities.cost >= 80 ? 0.96 : 1) * 100) / 100;
  const quickResult = makeRouteReport(`${id} · quick`, resultRoutes, totalCost, request, true);
  const phases: Omit<OptimizationProgress, "type">[] = [
    { phase: "validate", progress: 12, label: "Validating constraints and priorities" },
    { phase: "submit", progress: 34, label: "Request sent to the optimizer" },
    {
      phase: "quick",
      progress: 62,
      label: "Quick result received",
      quickResult,
      previewRoutes: resultRoutes,
    },
    {
      phase: "refine",
      progress: 88,
      label: "Quick result → refining…",
      quickResult,
      previewRoutes: resultRoutes,
    },
    { phase: "complete", progress: 100, label: "Refined result received" },
  ];
  for (const step of phases) {
    await wait(step.phase === "validate" ? 220 : step.phase === "complete" ? 1150 : 660);
    yield { type: "progress", ...step };
  }
  const time = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });
  yield {
    type: "result",
    plan: {
      ...plan,
      status: "Optimized",
      routes: resultRoutes,
      stopCount: resultRoutes.reduce((total, route) => total + route.stops.length, 0),
      totalCost,
      summary: makeSummary(id, resultRoutes),
      lastRun: { id, time },
      previousResult: plan.result ?? quickResult,
      result: makeRouteReport(id, resultRoutes, totalCost, request),
    },
  };
}
