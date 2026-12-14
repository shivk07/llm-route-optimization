import {
  ArrowRight,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  Circle,
  Clock3,
  LoaderCircle,
  MapPinned,
  Play,
  RotateCcw,
} from "lucide-react";
import { Link } from "react-router";
import {
  defaultPriorities,
  optimizationPhases,
  priorityKeys,
  type DeliveryRoute,
  type OptimizationProfile,
  type OptimizationProgress,
  type Plan,
  type Priorities,
  type RouteMetrics,
  type Stop,
} from "../../api/types";
import { RouteMap } from "../RouteMap";
import { priorityLabels, profileIcons } from "../profilePresentation";
import { Badge, Button, Menu, MenuItem } from "../ui/primitives";

const phaseLabels = [
  "Validate inputs",
  "Submit request",
  "Quick result",
  "Refine routes",
  "Results ready",
];
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function JobTimeline({ progress }: { progress: OptimizationProgress | null }) {
  const phase = progress ? optimizationPhases.indexOf(progress.phase) : 0;
  return (
    <div className="pw-job" aria-live="polite">
      <div className="pw-job-head">
        <strong>{progress?.label ?? "Preparing request…"}</strong>
        <span>{progress?.progress ?? 0}%</span>
      </div>
      <progress max={100} value={progress?.progress ?? 0} aria-label="Optimization progress" />
      <ol className="pw-timeline">
        {phaseLabels.map((label, index) => {
          const done = index < phase || phase === 4;
          return (
            <li key={label} data-tone={done ? "done" : index === phase ? "active" : "waiting"}>
              {done ? (
                <Check size={13} />
              ) : index === phase ? (
                <LoaderCircle size={13} className="pw-spinner" />
              ) : (
                <Circle size={10} />
              )}
              <span>{label}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ResultMetrics({ metrics }: { metrics: RouteMetrics }) {
  const entries = [
    ["Vehicle", metrics.vehicle],
    ["Miles", `${metrics.miles.toFixed(1)} mi`],
    ["Fuel cost", currency.format(metrics.fuelCost)],
    ["Labour", currency.format(metrics.labourCost)],
    ["Penalty risk", currency.format(metrics.latePenaltyRisk)],
    ["Utilization", `${metrics.loadUtilization}%`],
  ];
  return (
    <dl className="pw-report-grid">
      {entries.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Readout({
  metrics,
  route,
  stale,
  quick,
}: {
  metrics: RouteMetrics;
  route: string;
  stale: boolean;
  quick: boolean;
}) {
  const late = metrics.arrivals.filter(({ status }) => status !== "On time").length;
  const rows = [
    ["Total cost", currency.format(metrics.totalCost)],
    ["Drive time", metrics.driveTime],
    ["CO₂", `${metrics.co2Kg.toFixed(1)} kg`],
    [
      "On time",
      `${metrics.arrivals.length - late}/${metrics.arrivals.length}`,
      late ? `${currency.format(metrics.latePenaltyRisk)} penalty risk` : "No penalty risk",
    ],
  ];
  return (
    <section className="pw-readout" aria-label={`${route} result`} data-stale={stale || quick}>
      <header>
        <strong>{route}</strong>
        <span>{quick ? "Provisional" : stale ? "Out of date: re-run to update" : "Latest run"}</span>
      </header>
      <dl>
        {rows.map(([label, value, note]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
            {note && <small>{note}</small>}
          </div>
        ))}
      </dl>
    </section>
  );
}

export function ResultsPane({
  plan,
  dark,
  profiles,
  priorities,
  onPriorities,
  selectedRouteId,
  onRouteSelect,
  readOnly,
  blocked,
  stale,
  running,
  otherJob,
  progress,
  failed,
  onOptimize,
  onStop,
  constraintCounts,
  constraintsPath,
}: {
  plan: Plan;
  dark: boolean;
  profiles: OptimizationProfile[];
  priorities: Priorities;
  onPriorities: (priorities: Priorities) => void;
  selectedRouteId: string;
  onRouteSelect: (id: string) => void;
  readOnly: boolean;
  blocked: string;
  stale: boolean;
  running: boolean;
  otherJob: boolean;
  progress: OptimizationProgress | null;
  failed: boolean;
  onOptimize: () => void;
  onStop: (route: DeliveryRoute, stop: Stop) => void;
  constraintCounts: { hard: number; soft: number };
  constraintsPath: string;
}) {
  const report = running && progress?.quickResult ? progress.quickResult : plan.result;
  const displayPlan =
    running && progress?.previewRoutes ? { ...plan, routes: progress.previewRoutes } : plan;
  const selected =
    selectedRouteId ||
    (displayPlan.routes.find((route) => route.stops.some((stop) => stop.atRisk))?.id ??
      displayPlan.routes[0]?.id ??
      "all");
  const route = displayPlan.routes.find((item) => item.id === selected) ?? displayPlan.routes[0];
  const metrics = report?.routes.find((item) => item.routeId === route?.id);
  const quick = running && !!progress?.quickResult;
  const reason = otherJob ? "Another plan is being optimized." : blocked;

  return (
    <section className="pw-optimize-view" aria-label="Optimize and review routes">
      <div className="pw-view-grid pw-optimize-grid">
        <div className="pw-optimize-map">
          {report && displayPlan.routes.length ? (
            <RouteMap
              plan={displayPlan}
              selected={selected}
              onSelect={onRouteSelect}
              dark={dark}
              onStop={onStop}
            />
          ) : (
            <section className="card pw-map-placeholder" aria-labelledby="pw-map-placeholder-title">
              <header className="section-head">
                <h2 id="pw-map-placeholder-title">Route overview</h2>
              </header>
              <div className="pw-map-placeholder-body">
                <span className="pw-pane-icon">
                  <MapPinned size={22} />
                </span>
                <strong>{running ? "Waiting for a quick result" : "No optimized route yet"}</strong>
                <p>Set priorities and run the optimizer to see a route.</p>
              </div>
            </section>
          )}
        </div>
        <section className="pw-pane pw-priorities" aria-labelledby="pw-priorities-title">
          <header className="pw-pane-head">
            <span className="pw-pane-icon">
              <ChartNoAxesCombined size={17} />
            </span>
            <div>
              <h2 id="pw-priorities-title">Optimization priorities</h2>
              <p>Higher weights give the optimizer more emphasis.</p>
            </div>
            <Badge tone={quick || stale ? "soft" : "neutral"}>
              {quick
                ? "Quick result"
                : stale && !running
                  ? "Re-run needed"
                  : (plan.lastRun?.id ?? "Not run")}
            </Badge>
          </header>
          <div className="pw-results-section">
            <div className="pw-section-title">
              {!readOnly && profiles.length > 0 && (
                <Menu
                  align="start"
                  label="Optimization profiles"
                  trigger={
                    <Button type="button" variant="outline" size="sm" disabled={running}>
                      Apply profile <ChevronDown size={13} aria-hidden="true" />
                    </Button>
                  }
                >
                  {profiles.map((profile) => {
                    const Icon = profileIcons[profile.id];
                    return (
                      <MenuItem key={profile.id} onSelect={() => onPriorities(profile.priorities)}>
                        <Icon size={14} aria-hidden="true" />
                        {profile.name}
                      </MenuItem>
                    );
                  })}
                </Menu>
              )}
              <Button
                size="icon"
                variant="ghost"
                title="Reset priorities"
                aria-label="Reset priorities"
                onClick={() => onPriorities(defaultPriorities)}
                disabled={running || readOnly}
                className="ml-auto"
              >
                <RotateCcw size={15} />
              </Button>
            </div>
            <div className="pw-slider-grid">
              {priorityKeys.map((id) => (
                <label className="pw-slider" key={id}>
                  <span>
                    {priorityLabels[id]}
                    <output>{priorities[id]}</output>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={priorities[id]}
                    disabled={running || readOnly}
                    onChange={(event) =>
                      onPriorities({ ...priorities, [id]: Number(event.target.value) })
                    }
                  />
                </label>
              ))}
            </div>
            <div className="pw-constraint-summary">
              <strong>Constraints in this run</strong>
              <span>
                {constraintCounts.hard + constraintCounts.soft}{" "}
                {constraintCounts.hard + constraintCounts.soft === 1 ? "constraint" : "constraints"} ·{" "}
                {constraintCounts.hard} hard · {constraintCounts.soft} soft
              </span>
              <Link className="pw-text-action pw-sign-link" to={constraintsPath}>
                Review constraints <ArrowRight size={13} aria-hidden="true" />
              </Link>
            </div>
            <div className="pw-optimize-actions">
              <Button onClick={onOptimize} disabled={!!reason || running}>
                {running ? <LoaderCircle size={15} className="pw-spinner" /> : <Play size={15} />}
                {running ? "Optimizing…" : "Optimize"}
              </Button>
              {!!reason && <span>{reason}</span>}
            </div>
            {running && <JobTimeline progress={progress} />}
            {metrics && route && <Readout metrics={metrics} route={route.name} stale={stale} quick={quick} />}
            {failed && (
              <p className="form-error" role="alert">
                Optimization failed. Try again.
              </p>
            )}
          </div>
        </section>
      </div>
      {metrics && route && (
        <section className="card pw-results-section pw-report" aria-labelledby="pw-report-title">
          <div className="pw-section-title">
            <div>
              <h3 id="pw-report-title">Result summary</h3>
              <p>
                {quick
                  ? "Provisional estimate · refining"
                  : `${route.name} · ${report?.label ?? "Latest routes"}`}
              </p>
            </div>
            <Badge>{route.stops.length} stops</Badge>
          </div>
          <ResultMetrics metrics={metrics} />
          <h4 className="pw-arrivals-title">
            <Clock3 size={14} />
            Stop arrivals
          </h4>
          <div className="table-scroll pw-arrivals">
            <table>
              <thead>
                <tr>
                  <th scope="col">Stop</th>
                  <th scope="col">ETA</th>
                  <th scope="col" className="pw-deadline">Deadline</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {metrics.arrivals.map((arrival, index) => {
                  const stop = route.stops.find((item) => item.id === arrival.stopId);
                  return (
                    <tr key={arrival.stopId}>
                      <td>
                        <button
                          type="button"
                          className="pw-arrival-link"
                          onClick={() => stop && onStop(route, { ...stop, eta: arrival.eta })}
                        >
                          <span>{index + 1}</span>
                          {stop?.name ?? arrival.stopId}
                        </button>
                      </td>
                      <td>
                        {arrival.eta}
                        <small className="pw-due">due {arrival.deadline}</small>
                      </td>
                      <td className="pw-deadline">{arrival.deadline}</td>
                      <td>
                        <Badge
                          tone={
                            arrival.status === "Late"
                              ? "hard"
                              : arrival.status === "At risk"
                                ? "soft"
                                : "green"
                          }
                        >
                          {arrival.status}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </section>
  );
}
