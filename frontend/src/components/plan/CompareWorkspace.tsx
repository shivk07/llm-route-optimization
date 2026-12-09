import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, GitCompareArrows, Info, Route, Star } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";
import type { DeliveryRoute, Plan, RouteComparison, Stop } from "../../api/types";
import { getRouteComparison, keys } from "../../api/workspace";
import { RouteMap } from "../RouteMap";
import { profileIcons } from "../profilePresentation";
import { Badge, Button, Menu, MenuItem } from "../ui/primitives";
import { TradeoffChart } from "./TradeoffChart";
import { bestMetrics, comparisonMetrics } from "./comparisonMetrics";
import { comparisonRoute } from "./planFlow";
import "./comparison.css";

function CandidateComparison({
  data,
  plan,
  dark,
  onStop,
  selection,
  onSelect,
}: {
  data: RouteComparison;
  plan: Plan;
  dark: boolean;
  onStop: (route: DeliveryRoute, stop: Stop) => void;
  selection: string;
  onSelect: (candidateId: string) => void;
}) {
  const byId = new Map(data.candidates.map((candidate) => [candidate.id, candidate]));
  const rows = data.profiles.flatMap((profile) => {
    const candidate = byId.get(profile.candidateId);
    return candidate ? [{ profile, candidate }] : [];
  });
  const best = bestMetrics(rows.map(({ candidate }) => candidate.metrics));
  const selected =
    byId.get(selection) ??
    byId.get(data.profiles.find(({ id }) => id === "balanced")?.candidateId ?? "") ??
    data.candidates[0];
  const selectedProfile = data.profiles.find(({ candidateId }) => candidateId === selected.id);
  const previewLabel = selectedProfile?.name ?? `Candidate ${selected.id}`;
  const previewPlan = useMemo(
    () => ({ region: plan.region, depot: plan.depot, routes: [selected.route] }),
    [plan.region, plan.depot, selected.route],
  );

  return (
    <>
      <section className="card cmp-table-card" aria-labelledby="cmp-table-title">
        <header className="section-head">
          <div className="table-title">
            <h3 id="cmp-table-title">Profile comparison</h3>
            <Badge>{rows.length} profiles</Badge>
          </div>
          <div className="cmp-table-legend" aria-label="Table highlights">
            <span>
              <Star size={13} className="cmp-star" />
              Lowest total cost
            </span>
            <span>
              <i className="cmp-best-key" />
              Best in column
            </span>
          </div>
        </header>
        <div className="table-scroll cmp-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Optimization profile</th>
                <th scope="col">Vehicle</th>
                {comparisonMetrics.map((metric) => (
                  <th className="numeric" key={metric.key} scope="col">
                    {metric.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ profile, candidate }) => {
                const Icon = profileIcons[profile.id];
                const cheapest = candidate.metrics.totalCost === best.totalCost;
                const active = selection === candidate.id;
                return (
                  <tr
                    key={profile.id}
                    data-selected={active}
                    className="interactive-row"
                    onClick={() => onSelect(candidate.id)}
                  >
                    <td>
                      <button
                        type="button"
                        className="cmp-profile-button"
                        aria-pressed={active}
                        onClick={(event) => {
                          event.stopPropagation();
                          onSelect(candidate.id);
                        }}
                      >
                        <span className={`cmp-profile-icon cmp-tone-${profile.id}`}>
                          <Icon size={15} />
                        </span>
                        <strong>{profile.name}</strong>
                        {cheapest && (
                          <span title="Lowest total cost">
                            <Star size={13} className="cmp-star" />
                            <span className="sr-only">Lowest total cost</span>
                          </span>
                        )}
                      </button>
                    </td>
                    <td>{candidate.route.vehicle}</td>
                    {comparisonMetrics.map(({ key, format }) => (
                      <td key={key} className="numeric">
                        <span
                          className={`cmp-cell-value ${candidate.metrics[key] === best[key] ? "cmp-cell-best" : ""} ${key === "totalCost" ? "cmp-cell-total" : ""}`}
                        >
                          {format(candidate.metrics[key])}
                          {candidate.metrics[key] === best[key] && (
                            <span className="sr-only">, best in column</span>
                          )}
                        </span>
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <footer className="table-footer cmp-table-footer">
          <span>Lower is better for ranked metrics, except utilization.</span>
          <span>
            <Info size={12} />
            {selection
              ? "Selected option will carry through to Dispatch."
              : "Select a row or chart point to continue."}
          </span>
        </footer>
      </section>

      <div className="cmp-detail-grid">
        <TradeoffChart data={data} selected={selection} onSelect={onSelect} />
        <div className="compare-preview">
          <RouteMap
            plan={previewPlan}
            selected={selected.route.id}
            dark={dark}
            onStop={onStop}
            preview={{
              label: previewLabel,
              details: (
                <div className="cmp-rationale" aria-live="polite">
                  <div className="cmp-rationale-heading">
                    <GitCompareArrows size={15} />
                    <strong>Why this route?</strong>
                    <span>
                      {selected.id} · {data.runId}
                    </span>
                  </div>
                  <p>{selected.rationale}</p>
                </div>
              ),
            }}
          />
        </div>
      </div>
    </>
  );
}

export function CompareWorkspace({
  plan,
  routeId,
  onRouteSelect,
  dark,
  onStop,
  backTo,
  selection,
  onSelect,
}: {
  plan: Plan;
  routeId: string;
  onRouteSelect: (id: string) => void;
  dark: boolean;
  onStop: (route: DeliveryRoute, stop: Stop) => void;
  backTo: string;
  selection: string;
  onSelect: (candidateId: string) => void;
}) {
  const runId = plan.result?.id ?? "";
  const { routes, route } = comparisonRoute(plan, routeId);
  const { data, isError, refetch } = useQuery({
    queryKey: keys.comparison(plan.id, runId, route?.id ?? ""),
    queryFn: () => getRouteComparison(plan, route!.id),
    enabled: !!runId && !!route,
  });

  return (
    <section className="compare-workspace" aria-labelledby="cmp-title">
      <header className="cmp-heading">
        <div>
          <h2 id="cmp-title">Compare optimization profiles</h2>
          <p>
            Preview how each profile trades off cost, delivery risk, and resources for the same
            stops.
          </p>
        </div>
        {route && (
          <div className="cmp-heading-tools">
            <Badge>{runId}</Badge>
            <Menu
              label="Delivery route"
              trigger={
                <Button variant="outline" aria-label={`Compare route: ${route.name}`}>
                  <Route size={15} />
                  {route.name}
                  <ChevronDown size={14} />
                </Button>
              }
            >
              {routes.map((item) => (
                <MenuItem
                  key={item.id}
                  checked={route.id === item.id}
                  onSelect={() => onRouteSelect(item.id)}
                >
                  <span className={`route-dot ${item.color}`} />
                  {item.name}
                </MenuItem>
              ))}
            </Menu>
          </div>
        )}
      </header>
      {!route ? (
        <div className="card empty-state">
          <GitCompareArrows size={23} />
          <strong>No route candidates yet</strong>
          <p>Run optimization to compare profile picks and alternative routes.</p>
          <Button asChild variant="outline" size="sm">
            <Link to={backTo}>
              <ArrowLeft size={14} /> Back to Optimize
            </Link>
          </Button>
        </div>
      ) : isError ? (
        <div className="card empty-state" role="alert">
          <strong>Could not load profile comparisons</strong>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : data ? (
        data.candidates.length ? (
          <CandidateComparison
            key={`${data.runId}/${route.id}`}
            data={data}
            plan={plan}
            dark={dark}
            onStop={onStop}
            selection={selection}
            onSelect={onSelect}
          />
        ) : (
          <div className="card empty-state">No route candidates were returned for this run.</div>
        )
      ) : (
        <div className="card empty-state" role="status">
          Loading profile picks and route candidates…
        </div>
      )}
    </section>
  );
}
