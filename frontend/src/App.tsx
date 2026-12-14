import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  Check,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Command,
  FileText,
  MapPin,
  Moon,
  PanelRightOpen,
  Route,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Truck,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, Outlet, useLocation, useMatches, useNavigate } from "react-router";
import type { AssistantAction, AssistantContext } from "./api/assistant";
import { attachSampleDocument, simulateIntake, type IntakeEntry } from "./api/documentIntake";
import type { AcceptedDetour, BlockageRequest } from "./api/rerouting";
import { defaultPriorities } from "./api/types";
import type {
  ConstraintReview,
  DeliveryRoute,
  DispatchPayload,
  Evidence,
  OptimizationProgress,
  OptimizationRequest,
  Plan,
  ShippingDocument,
  Stop,
  Trip,
} from "./api/types";
import {
  applyCarrierDispatch,
  createPlan,
  getDocuments,
  getPlanWorkspace,
  getPlans,
  getProfiles,
  getTrips,
  importDocument,
  keys,
  sendToCarrier,
  streamOptimization,
} from "./api/workspace";
import { Assistant } from "./components/Assistant";
import {
  IntakeQueue,
  NewLocations,
  UploadDropzone,
  type IntakeInput,
} from "./components/features/DocumentIntake";
import { LiveTripsPreview } from "./components/features/LiveTripsPreview";
import {
  ModelStatusPopover,
  OrganizationControls,
  OrganizationSettings,
  organizations,
  type Organization,
} from "./components/features/WorkspacePreviews";
import type { PlannerRouteContext } from "./components/Planner";
import {
  optimizationReviewBlocker,
  optimizerConstraints,
  resolvedConstraint,
} from "./components/plan/constraintReview";
import { emptyPlanDraft, planPath, planSteps, type PlanDraft } from "./components/plan/planFlow";
import { PlansList } from "./components/PlansList";
import { ProfilesPage } from "./components/ProfilesPage";
import {
  DocumentDetail,
  DocumentsPage,
  SettingsPage,
  TripDetail,
  TripsPage,
} from "./components/WorkspacePages";
import { Badge, Button, Dialog } from "./components/ui/primitives";
import { features } from "./config/features";
import "./components/features/previews.css";

const navigation = [
  { id: "plans", label: "Plans", icon: ClipboardList },
  { id: "trips", label: "Live trips", icon: Truck },
  { id: "documents", label: "Documents", icon: FileText },
  { id: "profiles", label: "Profiles", icon: SlidersHorizontal },
  { id: "settings", label: "Settings", icon: Settings },
] as const;
type Page = (typeof navigation)[number]["id"];
type Modal =
  | { type: "search" | "new" | "import" | "help" }
  | { type: "route"; route: DeliveryRoute }
  | { type: "stop"; route: DeliveryRoute; stop: Stop }
  | { type: "evidence"; evidence: Evidence };

export default function App() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const matches = useMatches();
  const screen = matches.find(({ id }) => id.startsWith("screen-"))?.id;
  const match = matches.at(-1);
  const page = navigation.find(({ id }) => `screen-${id}` === screen)?.id ?? "plans";
  const itemId = match?.params.planId ?? match?.params.itemId ?? "";
  const step = planSteps.find((value) => match?.id === `step-${value}`);
  const notFound = match?.id === "not-found";
  const main = useRef<HTMLElement>(null);
  const {
    data: plans = [],
    isPending: plansPending,
    isError: plansFailed,
    refetch: refetchPlans,
  } = useQuery({
    queryKey: keys.plans,
    queryFn: getPlans,
  });
  const { data: baseDocuments } = useQuery({ queryKey: keys.documents, queryFn: getDocuments });
  const {
    data: profiles = [],
    isPending: profilesPending,
    isError: profilesFailed,
    refetch: refetchProfiles,
  } = useQuery({ queryKey: keys.profiles, queryFn: getProfiles });
  const { data: trips = [] } = useQuery({ queryKey: keys.trips, queryFn: getTrips });
  const [listAssistantOpen, setListAssistantOpen] = useState(() => window.innerWidth >= 1100);
  const [workspaceAssistantOpen, setWorkspaceAssistantOpen] = useState(false);
  const [dark, setDark] = useState(() => localStorage.getItem("wayline-theme") === "dark");
  const [modal, setModal] = useState<Modal | null>(null);
  const [query, setQuery] = useState("");
  const [confirmed, setConfirmed] = useState<Record<string, Set<string>>>({});
  const [progress, setProgress] = useState<OptimizationProgress | null>(null);
  const jobLock = useRef<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [toast, setToast] = useState("");
  const [organization, setOrganization] = useState<Organization>(organizations[0]);
  const [intake, setIntake] = useState<IntakeEntry[]>([]);
  const [openingIntake, setOpeningIntake] = useState(false);
  const intakeLock = useRef(false);
  const [blockageRequest, setBlockageRequest] = useState<BlockageRequest>();
  const [acceptedDetours, setAcceptedDetours] = useState<Record<string, AcceptedDetour>>({});
  const documents = useMemo(
    () => [
      ...intake.flatMap(({ document }) => (document ? [document] : [])),
      ...(baseDocuments ?? []),
    ],
    [baseDocuments, intake],
  );
  const activePlan = page === "plans" ? plans.find((item) => item.id === itemId) : undefined;
  const plan = activePlan ?? (page === "plans" && !itemId ? plans[0] : undefined);
  const inWorkspace = !!activePlan;
  const activeDocument =
    page === "documents" ? documents.find(({ id }) => id === itemId) : undefined;
  const activeTrip = page === "trips" ? trips.find(({ id }) => id === itemId) : undefined;
  const {
    data: basePlanData,
    isError: workspaceFailed,
    refetch: refetchWorkspace,
  } = useQuery({
    queryKey: keys.planWorkspace(activePlan?.id ?? ""),
    queryFn: activePlan ? () => getPlanWorkspace(activePlan) : skipToken,
  });
  const draftKey = keys.planDraft(plan?.id ?? "");
  const { data: draft = emptyPlanDraft } = useQuery<PlanDraft>({
    queryKey: draftKey,
    queryFn: skipToken,
    initialData: emptyPlanDraft,
    gcTime: Infinity,
  });
  const planData = useMemo(() => {
    if (!basePlanData || !features.documentUpload || !draft.intakeDocumentIds?.length)
      return basePlanData;
    return documents.reduce(
      (data, document) =>
        draft.intakeDocumentIds?.includes(document.id)
          ? attachSampleDocument(data, document)
          : data,
      basePlanData,
    );
  }, [basePlanData, documents, draft.intakeDocumentIds]);
  function updateDraft(update: (previous: PlanDraft) => PlanDraft) {
    if (activePlan) {
      queryClient.setQueryData<PlanDraft>(draftKey, (previous) =>
        update(previous ?? emptyPlanDraft),
      );
    }
  }
  const assistantOpen = inWorkspace ? workspaceAssistantOpen : listAssistantOpen;
  const setAssistantOpen = inWorkspace ? setWorkspaceAssistantOpen : setListAssistantOpen;
  const reviewed = (key: string) => confirmed[key] ?? new Set<string>();
  const currentReviews = draft.reviews;
  const planPriorities = draft.priorities ?? plan?.result?.inputs?.priorities ?? defaultPriorities;
  const confirmedPlan = new Set(
    Object.keys(currentReviews).filter(
      (id) =>
        currentReviews[id].decision === "accepted" || currentReviews[id].decision === "edited",
    ),
  );
  const rejectedPlan = new Set(
    Object.keys(currentReviews).filter((id) => currentReviews[id].decision === "rejected"),
  );
  const section = navigation.find((item) => item.id === page)!;

  useEffect(() => {
    main.current?.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [pathname]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setQuery("");
        setModal({ type: "search" });
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("keydown", handleKey);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("wayline-theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(""), 3800);
    return () => clearTimeout(timeout);
  }, [toast]);

  function go(next: Page, id = "") {
    void navigate(`/${next}${id ? `/${encodeURIComponent(id)}` : ""}`);
  }
  function selectPlan(id: string) {
    go("plans", id);
  }
  function updatePlan(updated: Plan) {
    queryClient.setQueryData<Plan[]>(keys.plans, (previous = []) =>
      previous.some((item) => item.id === updated.id)
        ? previous.map((item) => (item.id === updated.id ? updated : item))
        : [updated, ...previous],
    );
  }
  function confirm(scope: string, id: string) {
    setConfirmed((items) => ({ ...items, [scope]: new Set([...(items[scope] ?? []), id]) }));
  }
  function reviewPlan(id: string, review: ConstraintReview) {
    if (
      plan &&
      plan.status !== "Dispatched" &&
      !plan.dispatches?.length &&
      pendingDispatch?.planId !== plan.id
    )
      updateDraft((previous) => ({
        ...previous,
        reviews: { ...previous.reviews, [id]: review },
      }));
  }
  function showDocument(doc: ShippingDocument) {
    go("documents", doc.id);
    setModal(null);
  }
  const showEvidence = (evidence: Evidence) => setModal({ type: "evidence", evidence });
  const showSearch = () => {
    setQuery("");
    setModal({ type: "search" });
  };

  const creation = useMutation({
    mutationFn: createPlan,
    onSuccess: (created) => {
      updatePlan(created);
      selectPlan(created.id);
      setModal(null);
      setToast("Draft plan created.");
    },
  });
  function showNewPlan() {
    creation.reset();
    setModal({ type: "new" });
  }
  const job = useMutation({
    mutationFn: async ({
      requested,
      inputs,
      onProgress,
    }: {
      requested: Plan;
      inputs: OptimizationRequest;
      onProgress?: (progress: OptimizationProgress) => void;
    }) => {
      for await (const event of streamOptimization(requested, inputs)) {
        if (event.type === "progress") {
          setProgress(event);
          onProgress?.(event);
        } else return event.plan;
      }
      throw new Error("The job ended without a result.");
    },
    onSuccess: (result) => {
      updatePlan(result);
      setToast(`Optimization ${result.lastRun?.id ?? ""} completed.`);
    },
  });
  const dispatch = useMutation({
    mutationFn: ({ plan, payload }: { plan: Plan; payload: DispatchPayload }) =>
      sendToCarrier(plan, payload),
    onSuccess: (receipt) => {
      queryClient.setQueryData<Plan[]>(keys.plans, (previous = []) =>
        previous.map((item) =>
          item.id === receipt.payload.planId ? applyCarrierDispatch(item, receipt) : item,
        ),
      );
      setToast(`${receipt.payload.route.name} accepted by ${receipt.carrier}.`);
    },
  });
  const pendingDispatch = dispatch.isPending ? (dispatch.variables?.payload ?? null) : null;
  const planLocked =
    !!plan &&
    (plan.status === "Dispatched" ||
      !!plan.dispatches?.length ||
      pendingDispatch?.planId === plan.id);

  function queueIntake(files: IntakeInput[], planId?: string) {
    if (!features.documentUpload) return;
    const entries = files.map((file): IntakeEntry => ({
      ...file,
      id: crypto.randomUUID(),
      planId,
      stage: "Uploading",
    }));
    setIntake((previous) => [...entries, ...previous]);
    for (const entry of entries) void processIntake(entry);
  }

  async function processIntake(entry: IntakeEntry) {
    const patch = (changes: Partial<IntakeEntry>) =>
      setIntake((previous) =>
        previous.map((item) => (item.id === entry.id ? { ...item, ...changes } : item)),
      );
    try {
      for await (const progress of simulateIntake(entry.name, entry.format)) patch(progress);
    } catch {
      patch({ stage: "Failed" });
    }
  }

  async function openIntake(entry: IntakeEntry) {
    if (!features.documentUpload || !entry.document || intakeLock.current) return;
    const document = entry.document;
    const source = plans.find(({ id }) => id === entry.planId);
    if (
      source &&
      (source.status === "Dispatched" ||
        source.dispatches?.length ||
        pendingDispatch?.planId === source.id ||
        jobLock.current === source.id)
    ) {
      setToast("This plan is locked or optimizing. The extraction is still in Documents.");
      return;
    }
    intakeLock.current = true;
    setOpeningIntake(true);
    try {
      const target =
        source ??
        (await createPlan({
          name: `Intake · ${document.name}`.slice(0, 64),
          date: new Date().toISOString().slice(0, 10),
        }));
      if (!source) {
        updatePlan(target);
        setIntake((previous) =>
          previous.map((item) => (item.id === entry.id ? { ...item, planId: target.id } : item)),
        );
      }
      queryClient.setQueryData<PlanDraft>(
        keys.planDraft(target.id),
        (previous = emptyPlanDraft) => {
          const ids = previous.intakeDocumentIds ?? [];
          return ids.includes(document.id)
            ? { ...previous, documentId: document.id }
            : {
                ...previous,
                documentId: document.id,
                documentReviewed: false,
                intakeDocumentIds: [...ids, document.id],
              };
        },
      );
      void navigate(planPath(target.id, "document"));
    } catch {
      setToast("Could not open the extraction in a plan. Try again.");
    } finally {
      intakeLock.current = false;
      setOpeningIntake(false);
    }
  }

  const assistantContext: AssistantContext = plan
    ? {
        kind: "plan",
        plan,
        editable: inWorkspace && !planLocked,
        findings:
          planData?.constraints
            .filter(({ id }) => !rejectedPlan.has(id))
            .map((item) => resolvedConstraint(item, currentReviews[item.id])) ?? plan.findings,
        priorities: planPriorities,
        step,
        document:
          step === "document" || step === "constraints"
            ? (planData?.documents.find(({ id }) => id === draft.documentId) ??
              planData?.documents[0])
            : undefined,
        routeId: draft.routeId,
      }
    : activeDocument
      ? { kind: "document", document: activeDocument }
      : activeTrip
        ? { kind: "trip", trip: activeTrip }
        : { kind: "workspace", label: section.label };

  function optimizationBlocker() {
    if (!activePlan || !planData) return "Open a plan and wait for its constraints to load.";
    if (planLocked) return "This plan is locked for dispatch.";
    if (activePlan.status === "Draft" && !draft.documentReviewed)
      return "Review the document and continue to Constraints first.";
    if (job.isPending || jobLock.current) return "Wait for the active optimization to finish.";
    return optimizationReviewBlocker(planData, currentReviews);
  }

  async function runOptimization(
    inputs: OptimizationRequest,
    onProgress?: (event: OptimizationProgress) => void,
  ) {
    const blocked = optimizationBlocker();
    if (blocked) throw new Error(blocked);
    if (!activePlan || activePlan.id !== inputs.planId) throw new Error("The active plan changed.");
    jobLock.current = activePlan.id;
    setProgress(null);
    updateDraft((previous) => ({ ...previous, priorities: inputs.priorities }));
    try {
      return await job.mutateAsync({ requested: activePlan, inputs, onProgress });
    } finally {
      jobLock.current = null;
    }
  }

  function assistantActionBlocker(action: AssistantAction) {
    if (action.kind === "preview-blockage") {
      if (!features.liveRerouting) return "Live rerouting is not available.";
      if (
        !trips.some(
          (trip) => trip.status !== "Completed" && (!action.tripId || trip.id === action.tripId),
        )
      )
        return action.tripId
          ? "This trip is no longer on the road."
          : "No active trips are available.";
      return "";
    }
    if (action.kind === "optimize") {
      if (activePlan?.id !== action.id) return "This proposal is for a different plan.";
      if (activePlan.result?.id !== action.runId) return "The plan result changed. Ask again.";
      return optimizationBlocker();
    }
    if (action.target === "document") {
      if (
        activeDocument?.id !== action.id ||
        !activeDocument.findings.some(({ id }) => id === action.findingId)
      )
        return "This extraction is no longer open.";
      return reviewed(action.id).has(action.findingId)
        ? "This extraction is already reviewed."
        : "";
    }
    if (
      activePlan?.id !== action.id ||
      !planData?.constraints.some(({ id }) => id === action.findingId)
    )
      return "This constraint is no longer open.";
    if (planLocked) return "This plan is locked for dispatch.";
    if (job.isPending || jobLock.current) return "Wait for the active optimization to finish.";
    return currentReviews[action.findingId]?.decision ? "This constraint is already reviewed." : "";
  }

  async function executeAssistantAction(
    action: AssistantAction,
    onProgress: (event: OptimizationProgress) => void,
  ) {
    const blocked = assistantActionBlocker(action);
    if (blocked) throw new Error(blocked);
    if (action.kind === "preview-blockage") {
      setBlockageRequest({
        id: crypto.randomUUID(),
        location: action.location,
        tripId: action.tripId,
      });
      go("trips", action.tripId);
      return "The blockage report is ready to review on the map. No detour was accepted.";
    }
    if (action.kind === "optimize" && planData) {
      const result = await runOptimization(
        {
          planId: action.id,
          priorities: action.priorities,
          constraints: optimizerConstraints(planData, currentReviews),
        },
        onProgress,
      );
      return `${result.lastRun?.id ?? "Optimization"} completed. No route was dispatched.`;
    }
    if (action.kind !== "confirm-finding") throw new Error("Planning data is unavailable.");
    if (action.target === "document") confirm(action.id, action.findingId);
    else
      reviewPlan(action.findingId, { ...currentReviews[action.findingId], decision: "accepted" });
    return "Review saved.";
  }
  const upload = useMutation({
    mutationFn: importDocument,
    onSuccess: (doc) => {
      queryClient.setQueryData<ShippingDocument[]>(keys.documents, (previous = []) => [
        doc,
        ...previous,
      ]);
      showDocument(doc);
      setToast("Sample extraction ready for review.");
    },
  });

  const filter = query.toLowerCase().trim();
  const searchItems = [
    ...plans.map((item) => ({
      id: item.id,
      name: item.name,
      detail: `Plan · ${item.id}`,
      icon: ClipboardList,
      action: () => {
        selectPlan(item.id);
        setModal(null);
      },
    })),
    ...plans.flatMap((item) =>
      item.routes.map((route) => ({
        id: `${item.id}/${route.id}`,
        name: route.name,
        detail: `Route · ${item.id} · ${route.vehicle}`,
        icon: Route,
        action: () => {
          selectPlan(item.id);
          setModal({ type: "route", route });
        },
      })),
    ),
    ...documents.map((doc) => ({
      id: doc.id,
      name: doc.name,
      detail: `Document · ${doc.id}`,
      icon: FileText,
      action: () => showDocument(doc),
    })),
    ...trips.map((trip: Trip) => ({
      id: trip.id,
      name: trip.route,
      detail: `Trip · ${trip.id}`,
      icon: Truck,
      action: () => {
        go("trips", trip.id);
        setModal(null);
      },
    })),
  ].filter((item) => `${item.name} ${item.detail}`.toLowerCase().includes(filter));
  const matchingJob = !!plan && job.variables?.requested.id === plan.id;

  return (
    <div
      className={`app-shell ${assistantOpen ? "assistant-open" : ""} ${inWorkspace ? "workspace-active" : ""}`}
    >
      <aside className="sidebar" aria-label="Workspace navigation">
        <button className="wordmark" onClick={() => go("plans")} aria-label="Wayline home">
          <span className="brand-icon">
            <Route size={20} strokeWidth={2.2} />
          </span>
          <span className="brand-name">
            Wayline<span>.</span>
          </span>
        </button>
        <div className="sidebar-content">
          <div className="workspace-switch workspace-identity">
            <span className="workspace-icon">
              <Building2 size={16} />
            </span>
            <span className="workspace-name">
              <strong>{organization}</strong>
              <small>Operations workspace</small>
            </span>
          </div>
          <div className="nav-label micro-label">WORKSPACE</div>
          <nav className="nav-links">
            {navigation.map(({ id, label, icon: Icon }) => (
              <Link
                to={`/${id}`}
                key={id}
                aria-current={id === page ? "page" : undefined}
                title={label}
              >
                <Icon size={18} />
                <span>{label}</span>
                {id === "documents" && documents.length > 0 && <small>{documents.length}</small>}
              </Link>
            ))}
          </nav>
        </div>
        <div className="sidebar-bottom">
          <button
            className="support-link"
            title="Help & information"
            onClick={() => setModal({ type: "help" })}
          >
            <CircleHelp size={17} />
            <span>Help & information</span>
          </button>
          <div className="demo-indicator" title="Demo workspace">
            <span className="demo-dot" />
            <span className="demo-short">Demo data</span>
            <div>
              <strong>Demo workspace</strong>
              <small>Mock data enabled</small>
            </div>
          </div>
        </div>
      </aside>
      <header className="topbar">
        <div className="breadcrumb">
          <span>{organization}</span>
          <ChevronRight size={14} />
          <strong>{section.label}</strong>
        </div>
        <div className="top-tools">
          <button className="global-search" onClick={showSearch} aria-label="Search workspace">
            <Search size={16} />
            <span>Search workspace…</span>
            <kbd>
              <Command size={11} /> K
            </kbd>
          </button>
          {features.modelStatus && <ModelStatusPopover />}
          {(features.modelStatus || features.multiTenant) && <div className="top-divider" />}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setDark(!dark)}
            aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
            title={dark ? "Switch to light theme" : "Switch to dark theme"}
          >
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </Button>
          {!assistantOpen && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Open assistant"
              title="Open assistant"
              aria-controls="planning-assistant"
              onClick={() => setAssistantOpen(true)}
            >
              <PanelRightOpen size={18} />
            </Button>
          )}
          {features.multiTenant && (
            <OrganizationControls
              organization={organization}
              onOrganization={setOrganization}
              onSettings={() => go("settings")}
            />
          )}
        </div>
      </header>
      <main className="main" id="main-content" ref={main}>
        {notFound && (
          <div className="page">
            <div className="card empty-state">
              <strong>Page not found</strong>
              <Button asChild variant="outline">
                <Link to="/plans">All plans</Link>
              </Button>
            </div>
          </div>
        )}
        {page === "plans" &&
          !itemId &&
          !notFound &&
          (plansFailed ? (
            <div className="page">
              <div className="card empty-state" role="alert">
                <strong>Could not load plans</strong>
                <Button variant="outline" onClick={() => void refetchPlans()}>
                  Try again
                </Button>
              </div>
            </div>
          ) : (
            <PlansList
              plans={plans}
              loading={plansPending}
              onNewPlan={showNewPlan}
              onPlanSelect={selectPlan}
            />
          ))}
        <Outlet
          context={
            {
              plan: activePlan,
              plansPending,
              plansFailed,
              refetchPlans,
              step,
              dark,
              data: planData,
              workspaceFailed,
              refetchWorkspace,
              profiles,
              documents,
              intakeEntries: intake.filter(({ planId }) => planId === activePlan?.id),
              onIntake: (files) => queueIntake(files, activePlan?.id),
              onOpenIntake: (entry) => {
                void openIntake(entry);
              },
              draft,
              updateDraft,
              onReview: reviewPlan,
              onOptimize: (inputs) => {
                void runOptimization(inputs).catch(() => {
                  // The mutation reports failures in the Results pane.
                });
              },
              running: matchingJob && job.isPending,
              otherJob: !matchingJob && job.isPending,
              failed: matchingJob && job.isError,
              progress: matchingJob ? progress : null,
              onStop: (route, stop) => setModal({ type: "stop", route, stop }),
              pendingDispatch,
              failedDispatchRouteId:
                dispatch.isError && dispatch.variables?.plan.id === activePlan?.id
                  ? dispatch.variables?.payload.route.id
                  : undefined,
              onDispatch: (payload) => {
                if (activePlan && !dispatch.isPending && jobLock.current !== activePlan.id) {
                  dispatch.mutate({ plan: activePlan, payload });
                }
              },
            } satisfies PlannerRouteContext
          }
        />
        {page === "trips" &&
          (features.liveRerouting ? (
            <LiveTripsPreview
              key={`${itemId}/${blockageRequest?.id ?? ""}`}
              trips={trips}
              trip={activeTrip}
              accepted={acceptedDetours}
              request={blockageRequest?.tripId === activeTrip?.id ? blockageRequest : undefined}
              onClearRequest={() => setBlockageRequest(undefined)}
              onAccept={(detour) =>
                setAcceptedDetours((previous) => ({
                  ...previous,
                  ...Object.fromEntries(
                    detour.option.changes.map(({ tripId }) => [tripId, detour]),
                  ),
                }))
              }
            />
          ) : activeTrip ? (
            <TripDetail trip={activeTrip} />
          ) : (
            <TripsPage trips={trips} />
          ))}
        {page === "documents" &&
          (activeDocument ? (
            <DocumentDetail
              document={activeDocument}
              confirmed={reviewed(activeDocument.id)}
              onConfirm={(id) => confirm(activeDocument.id, id)}
              onEvidence={showEvidence}
              locations={
                features.documentUpload &&
                intake.some(({ document }) => document?.id === activeDocument.id) ? (
                  <NewLocations document={activeDocument} />
                ) : undefined
              }
            />
          ) : (
            <DocumentsPage
              documents={documents}
              onImport={
                features.documentUpload
                  ? undefined
                  : () => {
                      upload.reset();
                      setFile(null);
                      setModal({ type: "import" });
                    }
              }
              intake={
                features.documentUpload && (
                  <>
                    <UploadDropzone onFiles={queueIntake} />
                    <IntakeQueue
                      entries={intake}
                      busy={openingIntake}
                      onOpen={(entry) => {
                        void openIntake(entry);
                      }}
                    />
                  </>
                )
              }
              onDocument={showDocument}
            />
          ))}
        {page === "profiles" && (
          <ProfilesPage
            profiles={profiles}
            loading={profilesPending}
            failed={profilesFailed}
            onRetry={() => void refetchProfiles()}
            onSave={(profile) => setToast(`${profile.name} profile saved.`)}
          />
        )}
        {page === "settings" && (
          <SettingsPage
            dark={dark}
            onTheme={setDark}
            organizationSettings={
              features.multiTenant ? (
                <OrganizationSettings organization={organization} />
              ) : undefined
            }
          />
        )}
      </main>
      {assistantOpen && (
        <button
          className="assistant-backdrop"
          aria-label="Close assistant overlay"
          onClick={() => setAssistantOpen(false)}
        />
      )}
      <Assistant
        key={`${page}/${itemId || plan?.id || ""}`}
        open={assistantOpen}
        context={assistantContext}
        profiles={profiles}
        confirmed={activeDocument ? reviewed(activeDocument.id) : confirmedPlan}
        rejected={rejectedPlan}
        actionBlocker={assistantActionBlocker}
        onAction={executeAssistantAction}
        onEvidence={showEvidence}
        onClose={() => setAssistantOpen(false)}
      />
      {toast && (
        <div className="toast" role="status">
          <span>
            <Check size={15} />
          </span>
          {toast}
          <Button
            size="icon"
            variant="ghost"
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
          >
            <X size={15} />
          </Button>
        </div>
      )}

      {modal?.type === "search" && (
        <Dialog
          open
          onOpenChange={() => setModal(null)}
          title="Search workspace"
          description="Find a plan, route, shipping document, or trip."
        >
          <label className="dialog-search">
            <Search size={17} />
            <input
              aria-label="Search plans, routes, and documents"
              placeholder="Search by name or ID…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoFocus
            />
          </label>
          <div className="search-results">
            {searchItems.length ? (
              searchItems.map(({ id, name, detail, icon: Icon, action }) => (
                <button key={id} onClick={action}>
                  <span className="table-route-icon teal">
                    <Icon size={15} />
                  </span>
                  <span>
                    <strong>{name}</strong>
                    <small>{detail}</small>
                  </span>
                  <ChevronRight size={15} />
                </button>
              ))
            ) : (
              <p>No results for “{query}”.</p>
            )}
          </div>
        </Dialog>
      )}

      {modal?.type === "new" && (
        <Dialog
          open
          onOpenChange={() => setModal(null)}
          title="New delivery plan"
          description="Create a draft plan for the Columbus operations region."
        >
          <form
            className="dialog-form"
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              const name = String(values.get("name") ?? "").trim();
              const date = String(values.get("date") ?? "");
              if (name && date) creation.mutate({ name, date });
            }}
          >
            <label>
              Plan name
              <input
                autoFocus
                name="name"
                placeholder="e.g. Columbus PM Dispatch"
                required
                maxLength={64}
              />
            </label>
            <label>
              Dispatch date
              <input type="date" name="date" required defaultValue={plan?.date} />
            </label>
            {creation.isError && (
              <p className="form-error" role="alert">
                Could not create the plan.
              </p>
            )}
            <div className="dialog-actions">
              <Button type="button" variant="outline" onClick={() => setModal(null)}>
                Cancel
              </Button>
              <Button disabled={creation.isPending}>
                {creation.isPending ? "Creating…" : "Create plan"}
              </Button>
            </div>
          </form>
        </Dialog>
      )}

      {modal?.type === "import" && (
        <Dialog
          open
          onOpenChange={() => setModal(null)}
          title="Import shipping document"
          description="Choose a local file to preview the review workflow. No file content is uploaded or parsed; the demo returns a sample extraction."
        >
          <form
            className="dialog-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (file) upload.mutate(file.name);
            }}
          >
            <label>
              Shipping file
              <input
                type="file"
                accept=".pdf,.txt,.csv,.png,.jpg,.jpeg"
                required
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </label>
            {upload.isError && (
              <p className="form-error" role="alert">
                Could not load the sample extraction.
              </p>
            )}
            <div className="dialog-actions">
              <Button type="button" variant="outline" onClick={() => setModal(null)}>
                Cancel
              </Button>
              <Button disabled={!file || upload.isPending}>
                {upload.isPending ? "Preparing…" : "Preview extraction"}
              </Button>
            </div>
          </form>
        </Dialog>
      )}

      {modal?.type === "evidence" && (
        <Dialog
          open
          onOpenChange={() => setModal(null)}
          title="Source evidence"
          description={modal.evidence.label}
        >
          <div className="document-excerpt">
            <span className="micro-label">SOURCE EXCERPT</span>
            <p>{modal.evidence.excerpt}</p>
          </div>
          <div className="dialog-actions">
            {modal.evidence.documentId &&
              (() => {
                const doc = documents.find((item) => item.id === modal.evidence.documentId);
                return (
                  doc && (
                    <Button variant="outline" onClick={() => showDocument(doc)}>
                      <FileText size={15} />
                      View document
                    </Button>
                  )
                );
              })()}
            <Button onClick={() => setModal(null)}>Done</Button>
          </div>
        </Dialog>
      )}

      {modal?.type === "route" && (
        <Dialog
          open
          onOpenChange={() => setModal(null)}
          title={modal.route.name}
          description={`${modal.route.id} · ${modal.route.vehicle} · ${modal.route.carrier}`}
          className="dialog-wide"
        >
          <div className="route-detail-metrics">
            <Badge>{modal.route.stops.length} stops</Badge>
            <Badge>{modal.route.distance.toFixed(1)} mi</Badge>
            <Badge>{modal.route.duration}</Badge>
            <Badge>Departs {modal.route.departure}</Badge>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Stop</th>
                  <th>ETA</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {modal.route.stops.map((stop, index) => (
                  <tr key={stop.id}>
                    <td>
                      <button
                        className="stop-detail-link"
                        onClick={() => setModal({ type: "stop", route: modal.route, stop })}
                      >
                        <span>{index + 1}</span>
                        {stop.name}
                      </button>
                    </td>
                    <td>{stop.eta}</td>
                    <td>
                      <Badge tone={stop.atRisk ? "soft" : "green"}>
                        {stop.atRisk ? "At risk" : "On track"}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Dialog>
      )}

      {modal?.type === "stop" && (
        <Dialog
          open
          onOpenChange={() => setModal(null)}
          title={modal.stop.name}
          description={`${modal.route.name} · ${modal.stop.id}`}
        >
          <div className="stop-details">
            <p>
              <MapPin size={17} />
              {modal.stop.address}
            </p>
            <dl>
              <div>
                <dt>Estimated arrival</dt>
                <dd>{modal.stop.eta}</dd>
              </div>
              <div>
                <dt>Receiving window</dt>
                <dd>{modal.stop.window}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <Badge tone={modal.stop.atRisk ? "soft" : "green"}>
                    {modal.stop.atRisk ? "At risk" : "On track"}
                  </Badge>
                </dd>
              </div>
            </dl>
          </div>
          <div className="dialog-actions">
            <Button
              variant="outline"
              onClick={() => setModal({ type: "route", route: modal.route })}
            >
              View route
            </Button>
          </div>
        </Dialog>
      )}

      {modal?.type === "help" && (
        <Dialog
          open
          onOpenChange={() => setModal(null)}
          title="About this workspace"
          description="Wayline is a demo freight operations workspace."
        >
          <div className="document-excerpt">
            <p>
              Open a plan to review its routes, use the assistant’s source links to verify
              suggestions, and run an optimization job to see progress. Demo changes reset on
              reload.
            </p>
          </div>
          <div className="dialog-actions">
            <Button onClick={showSearch}>
              <Search size={15} />
              Search workspace
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
