import { skipToken, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronRight,
  FileText,
  LockKeyhole,
  Play,
  Send,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, Outlet, useOutletContext } from "react-router";
import type { IntakeEntry } from "../api/documentIntake";
import type {
  ConstraintReview,
  DeliveryRoute,
  DispatchPayload,
  OptimizationProgress,
  OptimizationProfile,
  OptimizationRequest,
  Plan,
  PlanWorkspaceData,
  ShippingDocument,
  Stop,
} from "../api/types";
import { getDispatchPacket, keys } from "../api/workspace";
import { features } from "../config/features";
import {
  IntakeQueue,
  NewLocations,
  UploadDropzone,
  type IntakeInput,
} from "./features/DocumentIntake";
import { PlanBadge } from "./PlanBadge";
import { CompareWorkspace } from "./plan/CompareWorkspace";
import { ConstraintsPane } from "./plan/ConstraintsPane";
import { DocumentPane, DocumentSidebar } from "./plan/DocumentPane";
import { DispatchWorkspace } from "./plan/DispatchWorkspace";
import { ResultsPane } from "./plan/ResultsPane";
import { needsReview } from "./plan/constraintReview";
import {
  planFlow,
  planPath,
  planSteps,
  stepLabels,
  type PlanDraft,
  type PlanStep,
} from "./plan/planFlow";
import { Button } from "./ui/primitives";
import "./plan/workspace.css";

const formatDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const bandCurrency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export interface PlannerRouteContext {
  plan?: Plan;
  plansPending: boolean;
  plansFailed: boolean;
  refetchPlans: () => void;
  step?: PlanStep;
  dark: boolean;
  data?: PlanWorkspaceData;
  workspaceFailed: boolean;
  refetchWorkspace: () => void;
  profiles: OptimizationProfile[];
  documents: ShippingDocument[];
  intakeEntries: IntakeEntry[];
  onIntake: (files: IntakeInput[]) => void;
  onOpenIntake: (entry: IntakeEntry) => void;
  draft: PlanDraft;
  updateDraft: (update: (draft: PlanDraft) => PlanDraft) => void;
  onReview: (id: string, review: ConstraintReview) => void;
  onOptimize: (request: OptimizationRequest) => void;
  progress: OptimizationProgress | null;
  running: boolean;
  otherJob: boolean;
  failed: boolean;
  onStop: (route: DeliveryRoute, stop: Stop) => void;
  pendingDispatch: DispatchPayload | null;
  failedDispatchRouteId?: string;
  onDispatch: (payload: DispatchPayload) => void;
}

export function Planner() {
  const context = useOutletContext<PlannerRouteContext>();
  const { plan, plansPending, plansFailed, refetchPlans } = context;
  if (!plan) {
    return (
      <div className="page">
        <div className="card empty-state" role={plansFailed ? "alert" : "status"}>
          <strong>
            {plansPending
              ? "Loading delivery plan…"
              : plansFailed
                ? "Could not load delivery plan"
                : "Delivery plan not found"}
          </strong>
          {plansFailed && (
            <Button variant="outline" onClick={refetchPlans}>
              Try again
            </Button>
          )}
          {!plansPending && (
            <Button asChild variant="outline">
              <Link to="/plans">All plans</Link>
            </Button>
          )}
        </div>
      </div>
    );
  }
  return <PlanLayout key={plan.id} {...context} plan={plan} />;
}

export function PlanStepOutlet() {
  return useOutletContext<ReactNode>();
}

function WorkflowAction({
  children,
  to,
  run,
  reason,
}: {
  children: ReactNode;
  to?: string;
  run?: () => void;
  reason?: string;
}) {
  return to && !reason ? (
    <Button asChild>
      <Link to={to}>{children}</Link>
    </Button>
  ) : (
    <Button
      type="button"
      aria-disabled={!!reason || undefined}
      title={reason || undefined}
      onClick={reason ? undefined : run}
    >
      {children}
    </Button>
  );
}

function PlanLayout({
  plan,
  step,
  data,
  workspaceFailed,
  refetchWorkspace,
  dark,
  profiles,
  documents,
  intakeEntries,
  onIntake,
  onOpenIntake,
  draft,
  updateDraft,
  onReview,
  onOptimize,
  progress,
  running,
  otherJob,
  failed,
  onStop,
  pendingDispatch,
  failedDispatchRouteId,
  onDispatch,
}: PlannerRouteContext & { plan: Plan }) {
  const [active, setActive] = useState("");
  const [scrollRequest, setScrollRequest] = useState<string>();
  const documentRef = useRef<HTMLElement>(null);
  const docId =
    data?.documents.find(({ id }) => id === draft.documentId)?.id ?? data?.documents[0]?.id ?? "";
  const flow = data ? planFlow(plan, data, draft, running) : undefined;
  const dispatched = plan.status === "Dispatched";
  const locked = dispatched || !!plan.dispatches?.length || pendingDispatch?.planId === plan.id;
  const runId = plan.result?.id ?? "";
  const receipt =
    plan.dispatches?.find(({ payload }) => payload.route.id === draft.routeId) ??
    plan.dispatches?.[0];
  const dispatchRoute = dispatched
    ? plan.routes.find(({ id }) => id === receipt?.payload.route.id)
    : flow?.optionRoute;
  const optionId = flow?.selection;
  const packetRouteId =
    step === "dispatch" && !flow?.blockers.dispatch && !dispatched && optionId
      ? dispatchRoute?.id
      : undefined;
  const {
    data: preparedPacket,
    isError: packetFailed,
    refetch: refetchPacket,
  } = useQuery({
    queryKey: keys.dispatchPacket(plan.id, runId, packetRouteId ?? "", optionId),
    queryFn: packetRouteId ? () => getDispatchPacket(plan, packetRouteId, optionId) : skipToken,
  });
  const packet = dispatched ? receipt?.payload : preparedPacket;

  useEffect(() => {
    if (step === "constraints" && data && !draft.documentReviewed) {
      updateDraft((previous) => ({ ...previous, documentReviewed: true }));
    }
  }, [step, data, draft.documentReviewed, updateDraft]);

  useEffect(() => {
    if (!scrollRequest) return;
    const target = documentRef.current?.querySelector(
      `[data-highlight="${CSS.escape(scrollRequest)}"]`,
    );
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!reduceMotion) {
      target?.animate(
        [{ outline: "3px solid var(--accent-ink)" }, { outline: "3px solid transparent" }],
        { duration: 900 },
      );
    }
    setScrollRequest(undefined);
  }, [scrollRequest]);

  if (!step && flow) return <Navigate to={planPath(plan.id, flow.furthest)} replace />;
  const current = step ?? "document";
  const index = planSteps.indexOf(current);
  const previous = planSteps[index - 1];
  const next = planSteps[index + 1];
  const waiting = workspaceFailed
    ? "The planning workspace could not be loaded."
    : "Waiting for the planning workspace.";
  const reason = flow?.blockers[current] ?? waiting;
  // Visiting Constraints completes document review; the CTA can advance as soon as the review is clear.
  const nextReason = next ? (flow?.blockers[next] ?? waiting) : "";
  const optimizeReason = locked
    ? "This plan is locked for dispatch."
    : otherJob
      ? "Another plan is being optimized."
      : running
        ? "Optimization is already running."
        : (flow?.blockers.optimize ?? waiting);
  const sendReason = dispatched
    ? "Carrier accepted this route."
    : reason ||
      (pendingDispatch
        ? "A carrier request is in progress."
        : packetFailed
          ? "The carrier tender could not be prepared."
          : !packet
            ? "Waiting for the carrier tender."
            : "");
  const pendingReview =
    data?.constraints.filter((item) => needsReview(item, draft.reviews[item.id])).length ?? 0;
  const activeId = active || data?.constraints[0]?.id || "";
  const selectDocument = (id: string) =>
    updateDraft((previous) => ({ ...previous, documentId: id }));
  const selectRoute = (id: string) => updateDraft((previous) => ({ ...previous, routeId: id }));

  function showExcerpt(id: string) {
    setActive(id);
    setScrollRequest(id);
  }
  function selectConstraint(id: string) {
    setActive(id);
    const sourceId = data?.constraints.find((item) => item.id === id)?.source.documentId;
    if (sourceId && sourceId !== docId) selectDocument(sourceId);
  }
  function linkHighlight(id: string, scroll: boolean) {
    setActive(id);
    if (scroll) showExcerpt(id);
  }
  function run() {
    if (flow && !optimizeReason) onOptimize(flow.inputs);
  }
  function send() {
    if (packet && !sendReason) onDispatch(packet);
  }

  const continueAction = next && (
    <WorkflowAction to={planPath(plan.id, next)} reason={nextReason}>
      Continue to {stepLabels[next].toLowerCase()} <ArrowRight size={15} />
    </WorkflowAction>
  );
  const sendAction = dispatched ? (
    <WorkflowAction to="/plans">
      All plans <ArrowRight size={15} />
    </WorkflowAction>
  ) : (
    <WorkflowAction run={send} reason={sendReason}>
      <Send size={15} />{" "}
      {pendingDispatch?.planId === plan.id ? "Sending to carrier…" : "Send to carrier"}
    </WorkflowAction>
  );
  const primary =
    current === "dispatch" ? (
      sendAction
    ) : current === "compare" ? (
      <WorkflowAction to={planPath(plan.id, "dispatch")} reason={nextReason}>
        Select option and continue <ArrowRight size={15} />
      </WorkflowAction>
    ) : current === "optimize" && !flow?.completed.optimize ? (
      <WorkflowAction run={run} reason={optimizeReason}>
        <Play size={15} /> {running ? "Optimizing…" : "Optimize"}
      </WorkflowAction>
    ) : (
      continueAction
    );

  let content: ReactNode;
  if (!data || !flow) {
    content = (
      <div className="card empty-state" role={workspaceFailed ? "alert" : "status"}>
        <strong>
          {workspaceFailed ? "Could not load the planning workspace" : "Loading plan workspace…"}
        </strong>
        {workspaceFailed && (
          <Button variant="outline" onClick={refetchWorkspace}>
            Try again
          </Button>
        )}
      </div>
    );
  } else if (reason) {
    content = (
      <div className="card empty-state">
        <LockKeyhole size={21} />
        <strong>{stepLabels[current]} isn’t ready yet</strong>
        <p>{reason}</p>
        <Button asChild variant="outline">
          <Link to={planPath(plan.id, flow.furthest)}>
            Go to {stepLabels[flow.furthest].toLowerCase()}
          </Link>
        </Button>
      </div>
    );
  } else if (current === "document" || current === "constraints") {
    const record = documents.find(({ id }) => id === docId);
    const canAttach = features.documentUpload && !locked && !running;
    const pane = (
      <DocumentPane
        data={data}
        documentId={docId}
        activeId={activeId}
        onDocument={selectDocument}
        onLink={linkHighlight}
        paneRef={documentRef}
        showSwitcher={false}
      />
    );
    content =
      current === "document" ? (
        <div className="pw-view-grid pw-document-grid">
          {pane}
          <div className="document-side-stack">
            <DocumentSidebar
              data={data}
              id={docId}
              record={record}
              onDocument={selectDocument}
              onExcerpt={showExcerpt}
              tools={
                features.documentUpload && (
                  <div className="plan-intake-tools">
                    {canAttach && (
                      <div className="feature-actions">
                        <UploadDropzone compact onFiles={onIntake} />
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            onIntake([{ name: "Lantern Spur receiving.pdf", format: "PDF" }])
                          }
                        >
                          <FileText size={14} /> Use sample document
                        </Button>
                      </div>
                    )}
                    <IntakeQueue
                      compact
                      entries={intakeEntries}
                      onOpen={canAttach ? onOpenIntake : undefined}
                    />
                  </div>
                )
              }
            />
            {features.documentUpload && record && draft.intakeDocumentIds?.includes(docId) && (
              <NewLocations document={record} />
            )}
          </div>
        </div>
      ) : (
        <ConstraintsPane
          data={data}
          reviews={draft.reviews}
          readOnly={locked || running}
          documentId={docId}
          onDocument={selectDocument}
          onSelect={selectConstraint}
          onReview={onReview}
        />
      );
  } else if (current === "optimize") {
    const hard = flow.inputs.constraints.filter(({ severity }) => severity === "Hard").length;
    content = (
      <ResultsPane
        plan={plan}
        dark={dark}
        profiles={profiles}
        priorities={flow.inputs.priorities}
        onPriorities={(priorities) => updateDraft((previous) => ({ ...previous, priorities }))}
        selectedRouteId={draft.routeId ?? ""}
        onRouteSelect={selectRoute}
        readOnly={locked}
        blocked={running ? "" : optimizeReason}
        stale={flow.stale && !dispatched}
        running={running}
        otherJob={otherJob}
        failed={failed}
        progress={progress}
        onOptimize={run}
        onStop={onStop}
        constraintCounts={{ hard, soft: flow.inputs.constraints.length - hard }}
        constraintsPath={planPath(plan.id, "constraints")}
      />
    );
  } else if (current === "compare") {
    content = (
      <CompareWorkspace
        plan={plan}
        routeId={draft.routeId ?? ""}
        onRouteSelect={selectRoute}
        dark={dark}
        onStop={onStop}
        backTo={planPath(plan.id, "optimize")}
        selection={optionId ?? ""}
        onSelect={(candidate) => {
          const key = flow.optionKey;
          if (key)
            updateDraft((previous) => ({
              ...previous,
              options: { ...previous.options, [key]: candidate },
            }));
        }}
      />
    );
  } else {
    content = (
      <DispatchWorkspace
        plan={plan}
        route={dispatchRoute}
        packet={packet}
        receipt={dispatched ? receipt : undefined}
        isError={packetFailed}
        refetch={() => void refetchPacket()}
        onRouteSelect={selectRoute}
        blocked={sendReason}
        pending={pendingDispatch}
        failedRouteId={failedDispatchRouteId}
        onSend={send}
        backTo={planPath(plan.id, "compare")}
      />
    );
  }

  // The decision band re-signs on every step change: where you are, and the next decision.
  const bandRoute =
    plan.routes.find(({ id }) => id === draft.routeId) ??
    plan.routes.find(({ stops }) => stops.some(({ atRisk }) => atRisk)) ??
    plan.routes[0];
  const bandMetrics = plan.result?.routes.find(({ routeId }) => routeId === bandRoute?.id);
  const onTime = bandMetrics?.arrivals.filter(({ status }) => status === "On time").length ?? 0;
  const decided =
    current === "document" && data
      ? `${docId || "Document"} read: ${data.constraints.length} constraints found, ${
          pendingReview ? `${pendingReview} to review.` : "all reviewed."
        }`
      : current === "constraints" && data
        ? `All ${data.constraints.length} constraints reviewed. Ready to optimize.`
        : current === "optimize" && bandRoute && bandMetrics
          ? `${bandRoute.name} ready: ${bandCurrency.format(bandMetrics.totalCost)}, ${
              bandMetrics.driveTime
            }, ${onTime} of ${bandMetrics.arrivals.length} stops on time. Compare it against the other profiles.`
          : "";
  const band: { label: string; message: string } =
    !data || !flow
      ? { label: "Loading", message: waiting }
      : reason
        ? { label: "Not ready", message: reason }
        : current === "optimize" && !flow.completed.optimize
          ? {
              label: running ? "Optimizing" : "Next",
              message: optimizeReason || "Set your priorities, then run the optimizer.",
            }
          : current === "dispatch"
            ? {
                label: dispatched ? "Done" : "Next",
                message: sendReason || "Send this route to the carrier.",
              }
            : next && nextReason
              ? { label: `Before ${stepLabels[next].toLowerCase()}`, message: nextReason }
              : next
                ? {
                    label: "Next",
                    message: decided || `Continue to ${stepLabels[next].toLowerCase()}.`,
                  }
                : { label: "Next", message: "" };

  return (
    <div className="page plan-workspace">
      <header className="pw-header">
        <Link className="plans-back" to="/plans">
          <ArrowLeft size={14} /> All plans
        </Link>
        <div className="pw-heading">
          <h1>{plan.name}</h1>
          <PlanBadge status={plan.status} />
        </div>
        <p>
          <span>{plan.id}</span>
          <span className="inline-dot" />
          <span>{plan.region}</span>
          <span className="inline-dot" />
          <span>
            <CalendarDays size={13} />
            {formatDate.format(new Date(plan.date))}
          </span>
        </p>
      </header>
      {features.stepBand ? (
        <section className="pw-band" aria-label="Current step">
          <span className="pw-band-number" aria-hidden="true">
            {index + 1}
          </span>
          <div className="pw-band-where">
            <h2>
              <span className="pw-sr">
                Step {index + 1} of {planSteps.length}:{" "}
              </span>
              {stepLabels[current]}
            </h2>
          </div>
          <div className="pw-band-next" key={`${current}:${band.message}`} aria-live="polite">
            <small>{band.label}</small>
            <p>{band.message}</p>
          </div>
          <div className="pw-band-action">{primary}</div>
        </section>
      ) : (
        <h2 className="pw-sr">
          Step {index + 1} of {planSteps.length}: {stepLabels[current]}
        </h2>
      )}
      <nav className="pw-stepper" aria-label="Plan workflow">
        <ol>
          {planSteps.map((item, position) => {
            const blocked = flow?.blockers[item] ?? waiting;
            const status = blocked
              ? "blocked"
              : dispatched
                ? "completed"
                : item === current
                  ? "current"
                  : flow?.completed[item]
                    ? "completed"
                    : "available";
            const marker = blocked ? (
              <LockKeyhole size={12} />
            ) : status === "completed" ? (
              <Check size={13} />
            ) : (
              position + 1
            );
            const label = (
              <>
                <span className="pw-step-number" aria-hidden="true">
                  {marker}
                </span>
                <span>{stepLabels[item]}</span>
              </>
            );
            return (
              <li key={item}>
                {blocked ? (
                  <button
                    type="button"
                    aria-disabled="true"
                    title={blocked}
                    aria-current={item === current ? "step" : undefined}
                    data-status={status}
                  >
                    {label}
                    <span className="sr-only">: {blocked}</span>
                  </button>
                ) : (
                  <Link
                    to={planPath(plan.id, item)}
                    aria-current={item === current ? "step" : undefined}
                    data-status={status}
                  >
                    {label}
                    {status === "completed" && <span className="sr-only">, complete</span>}
                  </Link>
                )}
                {position < planSteps.length - 1 && (
                  <ChevronRight size={15} className="pw-step-arrow" aria-hidden="true" />
                )}
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="pw-step-content" aria-label={`${stepLabels[current]} step`}>
        {step ? <Outlet context={content} /> : content}
      </div>
      <footer className="pw-step-footer" aria-label="Step navigation">
        <div>
          {previous && (
            <Button asChild variant="outline">
              <Link to={planPath(plan.id, previous)}>
                <ArrowLeft size={15} />
                <span>
                  Back<span className="pw-back-step"> to {stepLabels[previous].toLowerCase()}</span>
                </span>
              </Link>
            </Button>
          )}
        </div>
        <div className="pw-footer-next" data-duplicate={features.stepBand ? "band" : undefined}>
          {(next ? nextReason : !dispatched && sendReason) && (
            <span>{next ? nextReason : sendReason}</span>
          )}
          {next ? continueAction : sendAction}
        </div>
      </footer>
    </div>
  );
}
