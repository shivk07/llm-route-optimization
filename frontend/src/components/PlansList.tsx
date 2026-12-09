import { ArrowDown, ArrowUp, ChevronRight, ClipboardList, Plus, Search, Truck } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { planStatuses, type Plan, type PlanStatus } from "../api/types";
import { PlanBadge } from "./PlanBadge";
import { Badge, Button } from "./ui/primitives";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "America/New_York",
});
const costFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function PlansList({
  plans,
  loading,
  onNewPlan,
  onPlanSelect,
}: {
  plans: Plan[];
  loading: boolean;
  onNewPlan: () => void;
  onPlanSelect: (id: string) => void;
}) {
  const [status, setStatus] = useState<PlanStatus | "All">("All");
  const [search, setSearch] = useState("");
  const [newestFirst, setNewestFirst] = useState(true);
  const term = search.trim().toLowerCase();
  const visible = plans
    .filter(
      (plan) =>
        (status === "All" || plan.status === status) &&
        `${plan.name} ${plan.id}`.toLowerCase().includes(term),
    )
    .sort((a, b) =>
      newestFirst ? b.createdAt.localeCompare(a.createdAt) : a.createdAt.localeCompare(b.createdAt),
    );
  const categories = [
    { status: "All" as const, label: "All plans", count: plans.length },
    ...planStatuses.map((status) => ({
      status,
      label: status,
      count: plans.filter((plan) => plan.status === status).length,
    })),
  ];

  return (
    <div className="page plans-page">
      <header className="page-heading">
        <div>
          <h1>Delivery plans</h1>
          <p>Review, optimize, and dispatch your truck delivery plans.</p>
        </div>
        <Button onClick={onNewPlan}>
          <Plus size={17} />
          New plan
        </Button>
      </header>

      <section className="card plans-list" aria-labelledby="plans-list-title">
        <div className="section-head plans-list-head">
          <div className="table-title">
            <h2 id="plans-list-title">Route plans</h2>
            {!loading && <Badge>{plans.length}</Badge>}
          </div>
          <label className="plans-search">
            <Search size={15} />
            <input
              type="search"
              aria-label="Filter plans by name or ID"
              placeholder="Search plans…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
        </div>
        <div className="plans-filters" role="group" aria-label="Filter plans by status">
          {categories.map((category) => (
            <button
              key={category.status}
              aria-pressed={status === category.status}
              onClick={() => setStatus(category.status)}
            >
              {category.label}
              <span>{category.count}</span>
            </button>
          ))}
        </div>
        <div className="table-scroll plans-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Plan name</th>
                <th scope="col" aria-sort={newestFirst ? "descending" : "ascending"}>
                  <button
                    className="plans-sort"
                    onClick={() => setNewestFirst(!newestFirst)}
                    title={newestFirst ? "Sort oldest first" : "Sort newest first"}
                  >
                    Created
                    {newestFirst ? <ArrowDown size={12} /> : <ArrowUp size={12} />}
                  </button>
                </th>
                <th scope="col">Status</th>
                <th scope="col" className="numeric">
                  Stops
                </th>
                <th scope="col">Vehicle</th>
                <th scope="col" className="numeric">
                  Total cost
                </th>
                <th scope="col">On-time risk</th>
                <th scope="col">
                  <span className="sr-only">Open plan</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((plan) => {
                const vehicles = [...new Set(plan.routes.map((route) => route.vehicle))];
                const risks = plan.routes.reduce(
                  (count, route) => count + route.stops.filter((stop) => stop.atRisk).length,
                  0,
                );
                return (
                  <tr
                    key={plan.id}
                    className="interactive-row"
                    onClick={() => onPlanSelect(plan.id)}
                  >
                    <td>
                      <div className="route-name">
                        <span className="table-route-icon teal">
                          <ClipboardList size={15} />
                        </span>
                        <div>
                          <strong>{plan.name}</strong>
                          <span>{plan.id}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <time dateTime={plan.createdAt}>
                        {dateFormat.format(new Date(plan.createdAt))}
                      </time>
                    </td>
                    <td>
                      <PlanBadge status={plan.status} />
                    </td>
                    <td className="numeric">{plan.stopCount}</td>
                    <td>
                      {vehicles.length ? (
                        <span className="vehicle" title={vehicles.join(", ")}>
                          <Truck size={14} />
                          {vehicles.length === 1 ? vehicles[0] : `${vehicles.length} trucks`}
                        </span>
                      ) : (
                        <span className="unavailable-value">Unassigned</span>
                      )}
                    </td>
                    <td className="numeric">
                      {plan.totalCost === null ? (
                        <span className="unavailable-value" title="Cost not estimated">
                          —
                        </span>
                      ) : (
                        costFormat.format(plan.totalCost)
                      )}
                    </td>
                    <td>
                      {!plan.routes.length ? (
                        <span className="unavailable-value">
                          <span className="sr-only">Risk not estimated</span>—
                        </span>
                      ) : (
                        <Badge tone={risks ? "soft" : "green"}>
                          <span className="status-dot" />
                          {risks ? `${risks} at risk` : "On track"}
                        </Badge>
                      )}
                    </td>
                    <td>
                      <Button asChild variant="ghost" size="icon" className="table-arrow">
                        <Link
                          to={`/plans/${plan.id}`}
                          aria-label={`Open ${plan.name}`}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <ChevronRight size={16} />
                        </Link>
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!visible.length && (
          <div className="empty-state" role="status">
            {loading ? (
              "Loading delivery plans…"
            ) : (
              <>
                <ClipboardList size={21} />
                <strong>{plans.length ? "No matching plans" : "No delivery plans yet"}</strong>
                {plans.length ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setStatus("All");
                      setSearch("");
                    }}
                  >
                    Clear filters
                  </Button>
                ) : (
                  <p>Create a plan to get started.</p>
                )}
              </>
            )}
          </div>
        )}
        {!loading && (
          <div className="table-footer">
            <span role="status">
              Showing {visible.length} of {plans.length} {plans.length === 1 ? "plan" : "plans"}
            </span>
            <span>Estimated costs in USD</span>
          </div>
        )}
      </section>
    </div>
  );
}
