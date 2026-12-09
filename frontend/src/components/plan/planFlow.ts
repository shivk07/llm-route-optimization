import {
  defaultPriorities,
  type OptimizationRequest,
  type Plan,
  type PlanWorkspaceData,
  type Priorities,
} from "../../api/types";
import {
  optimizationReviewBlocker,
  optimizerConstraints,
  type ReviewState,
} from "./constraintReview";

export const planSteps = ["document", "constraints", "optimize", "compare", "dispatch"] as const;
export type PlanStep = (typeof planSteps)[number];
export const stepLabels: Record<PlanStep, string> = {
  document: "Document",
  constraints: "Constraints",
  optimize: "Optimize",
  compare: "Compare",
  dispatch: "Dispatch",
};

export interface PlanDraft {
  reviews: ReviewState;
  priorities?: Priorities;
  documentReviewed?: boolean;
  documentId?: string;
  intakeDocumentIds?: string[];
  routeId?: string;
  options?: Record<string, string>;
}

export const emptyPlanDraft: PlanDraft = { reviews: {} };
export const planPath = (id: string, step?: PlanStep) =>
  `/plans/${encodeURIComponent(id)}${step ? `/${step}` : ""}`;

export function comparisonRoute(plan: Plan, routeId?: string) {
  const routes = plan.routes.filter((route) =>
    plan.result?.routes.some((result) => result.routeId === route.id),
  );
  return {
    routes,
    route:
      routes.find((item) => item.id === routeId) ??
      routes.find((item) => item.stops.some((stop) => stop.atRisk)) ??
      routes[0],
  };
}

export function planFlow(plan: Plan, data: PlanWorkspaceData, draft: PlanDraft, running: boolean) {
  const dispatched = plan.status === "Dispatched";
  const priorities = draft.priorities ?? plan.result?.inputs?.priorities ?? defaultPriorities;
  const inputs: OptimizationRequest = {
    planId: plan.id,
    priorities,
    constraints: optimizerConstraints(data, draft.reviews),
  };
  const previousInputs = plan.result?.inputs ?? {
    planId: plan.id,
    priorities: defaultPriorities,
    constraints: optimizerConstraints(data, {}),
  };
  const stale = !!plan.result && JSON.stringify(previousInputs) !== JSON.stringify(inputs);
  const reviewReason = optimizationReviewBlocker(data, draft.reviews);
  const { route: optionRoute } = comparisonRoute(plan, draft.routeId);
  const optionKey = optionRoute && plan.result ? `${plan.result.id}/${optionRoute.id}` : undefined;
  const selection = optionKey ? draft.options?.[optionKey] : undefined;
  const documentDone = plan.status !== "Draft" || !!draft.documentReviewed;
  const documentReason = documentDone
    ? ""
    : "Review the document and continue to Constraints first.";
  const compareReason =
    documentReason ||
    reviewReason ||
    (running
      ? "Wait for optimization to finish."
      : !optionRoute
        ? "Finish an optimization run first."
        : stale
          ? "Run optimization again to apply your changes."
          : "");
  const blockers: Record<PlanStep, string> = {
    document: "",
    constraints: "",
    optimize: documentReason || reviewReason,
    compare: compareReason,
    dispatch: compareReason || (!selection ? "Select an option in Compare first." : ""),
  };
  const completed: Record<PlanStep, boolean> = {
    document: documentDone,
    constraints: documentDone && !reviewReason,
    optimize: !compareReason,
    compare: !blockers.dispatch,
    dispatch: dispatched,
  };
  if (dispatched) {
    for (const step of planSteps) {
      blockers[step] = "";
      completed[step] = true;
    }
  }
  const furthest: PlanStep = dispatched
    ? "dispatch"
    : !documentDone
      ? "document"
      : blockers.optimize
        ? "constraints"
        : blockers.compare
          ? "optimize"
          : blockers.dispatch
            ? "compare"
            : "dispatch";
  return { blockers, completed, furthest, inputs, stale, optionRoute, optionKey, selection };
}
