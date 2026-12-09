import type { RoadGeometry } from "./roadGeometry";

export type Category = "Regulatory" | "Time" | "Physical" | "Cargo" | "Service";
export type Severity = "Hard" | "Soft";
export type Point = [number, number];
export type RouteColor = "teal" | "blue" | "violet";
export type StopKind = "distribution" | "store" | "pharmacy" | "industrial" | "residential";
export const planStatuses = ["Draft", "Reviewing", "Optimized", "Dispatched"] as const;
export type PlanStatus = (typeof planStatuses)[number];

export interface Stop {
  id: string;
  name: string;
  address: string;
  coordinates: Point;
  eta: string;
  window: string;
  kind: StopKind;
  atRisk?: boolean;
}

export interface DeliveryRoute {
  id: string;
  name: string;
  color: RouteColor;
  vehicle: string;
  distance: number;
  duration: string;
  departure: string;
  carrier: string;
  line: Point[];
  roadGeometry?: RoadGeometry;
  stops: Stop[];
}

export interface Evidence {
  label: string;
  excerpt: string;
  documentId?: string;
  runId?: string;
}

export interface AIItem {
  id: string;
  title: string;
  text: string;
  confidence: number;
  source: Evidence;
}

export interface Finding extends AIItem {
  category: Category;
  severity: Severity;
}

export interface Plan {
  id: string;
  name: string;
  region: string;
  date: string;
  createdAt: string;
  status: PlanStatus;
  stopCount: number;
  totalCost: number | null;
  depot: Point;
  routes: DeliveryRoute[];
  summary?: AIItem;
  findings: Finding[];
  lastRun?: { id: string; time: string };
  result?: RouteReport;
  previousResult?: RouteReport;
  dispatches?: CarrierDispatch[];
}

export interface DriverStop {
  sequence: number;
  stopId: string;
  name: string;
  address: string;
  timeWindow: string;
  plannedArrival: string;
  instructions: string[];
}

export interface DispatchPayload {
  mode: "demo";
  planId: string;
  runId: string;
  serviceDate: string;
  timeZone: "America/New_York";
  carrier: string;
  option?: { id: string; name: string };
  offeredRate: { amount: number; currency: "USD" };
  route: {
    id: string;
    name: string;
    vehicle: string;
    departure: string;
    miles: number;
    duration: string;
    equipmentRequirements: string[];
    stops: DriverStop[];
  };
}

export interface CarrierDispatch {
  carrier: string;
  confirmationNumber: string;
  acceptedRate: DispatchPayload["offeredRate"];
  status: "Accepted";
  acceptedAt: string;
  payload: DispatchPayload;
}

export interface ShippingDocument {
  id: string;
  name: string;
  type: string;
  date: string;
  pages: number;
  text: string;
  findings: Finding[];
  sample?: boolean;
}

export interface Constraint {
  id: string;
  title: string;
  category: Category;
  severity: Severity;
  detail: string;
}

export interface Trip {
  id: string;
  route: string;
  driver: string;
  truck: string;
  delivered: number;
  total: number;
  eta: string;
  status: "In progress" | "At risk" | "Completed";
}

export interface WorkspaceConstraint extends Finding {
  stop: string;
  fields: { label: string; value: string }[];
  penalty?: string;
  warnings?: string[];
  locked?: boolean;
}

export interface WorkspaceDocument {
  id: string;
  name: string;
  title: string;
  caption: string;
  sections: {
    label: string;
    page: number;
    passages: { text: string; constraintId?: string }[];
  }[];
}

export interface PlanWorkspaceData {
  documents: WorkspaceDocument[];
  constraints: WorkspaceConstraint[];
  conflict?: {
    title: string;
    detail: string;
    windowId: string;
    serviceId: string;
    referenceArrival: string;
  };
}

export type ConstraintDecision = "accepted" | "edited" | "rejected";
export interface ConstraintReview {
  decision?: ConstraintDecision;
  severity?: Severity;
  fields?: WorkspaceConstraint["fields"];
  penalty?: string;
}

export const priorityKeys = ["cost", "time", "emissions", "risk", "load", "labour"] as const;
export type Priorities = Record<(typeof priorityKeys)[number], number>;
export const defaultPriorities: Priorities = {
  cost: 75,
  time: 60,
  emissions: 35,
  risk: 85,
  load: 50,
  labour: 45,
};
export const optimizationPhases = ["validate", "submit", "quick", "refine", "complete"] as const;
export type OptimizationPhase = (typeof optimizationPhases)[number];

export interface OptimizationRequest {
  planId: string;
  priorities: Priorities;
  constraints: Pick<WorkspaceConstraint, "id" | "severity" | "fields" | "stop" | "penalty">[];
}

export interface RouteMetrics {
  routeId: string;
  vehicle: string;
  miles: number;
  driveTime: string;
  fuelCost: number;
  labourCost: number;
  co2Kg: number;
  latePenaltyRisk: number;
  loadUtilization: number;
  totalCost: number;
  arrivals: {
    stopId: string;
    eta: string;
    deadline: string;
    status: "On time" | "At risk" | "Late";
  }[];
}

export interface RouteReport {
  id: string;
  routes: RouteMetrics[];
  label: string;
  inputs?: OptimizationRequest;
}

export const comparisonProfileIds = [
  "cost",
  "on-time",
  "emissions",
  "utilization",
  "cold-chain",
  "balanced",
] as const;
export type ComparisonProfileId = (typeof comparisonProfileIds)[number];

export interface OptimizationProfile {
  id: ComparisonProfileId;
  name: string;
  description: string;
  priorities: Priorities;
}

export type ComparisonMetrics = Omit<
  RouteMetrics,
  "routeId" | "vehicle" | "driveTime" | "arrivals"
> & {
  driveMinutes: number;
};

export interface ComparisonCandidate {
  id: string;
  route: DeliveryRoute;
  metrics: ComparisonMetrics;
  rationale: string;
}

export interface ProfilePick {
  id: ComparisonProfileId;
  name: string;
  candidateId: string;
}

export interface RouteComparison {
  runId: string;
  profiles: ProfilePick[];
  candidates: ComparisonCandidate[];
}

export type OptimizationProgress = {
  type: "progress";
  phase: OptimizationPhase;
  progress: number;
  label: string;
  quickResult?: RouteReport;
  previewRoutes?: DeliveryRoute[];
};

export type OptimizationEvent = OptimizationProgress | { type: "result"; plan: Plan };

export interface NewPlan {
  name: string;
  date: string;
}
