import {
  AlertTriangle,
  Box,
  Check,
  ChevronDown,
  Clock3,
  ExternalLink,
  Handshake,
  LockKeyhole,
  MapPin,
  Pencil,
  Ruler,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useState, type FormEvent, type Ref } from "react";
import type {
  Category,
  ConstraintReview,
  PlanWorkspaceData,
  WorkspaceConstraint,
} from "../../api/types";
import { Badge, Button, Menu, MenuItem } from "../ui/primitives";
import {
  conflictResolution,
  needsReview,
  resolvedConstraint,
  type ReviewState,
} from "./constraintReview";

const categories: { id: Category; icon: typeof Clock3 }[] = [
  { id: "Time", icon: Clock3 },
  { id: "Physical", icon: Ruler },
  { id: "Regulatory", icon: ShieldCheck },
  { id: "Cargo", icon: Box },
  { id: "Service", icon: Handshake },
];

function ConstraintCard({
  item,
  review,
  active,
  readOnly,
  onLink,
  onReview,
}: {
  item: WorkspaceConstraint;
  review?: ConstraintReview;
  active: boolean;
  readOnly: boolean;
  onLink: (scroll: boolean) => void;
  onReview: (value: ConstraintReview) => void;
}) {
  const [editing, setEditing] = useState(false);
  const applied = resolvedConstraint(item, review);
  const { severity, fields, penalty } = applied;
  const decision = review?.decision;
  const decisionLabel =
    decision === "accepted"
      ? "Accepted by you"
      : decision === "edited"
        ? "Edited by you"
        : "Rejected by you";
  const severityTone = severity === "Hard" ? "hard" : "soft";

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const next = fields.map((field, index) => ({
      ...field,
      value: String(form.get(`field-${index}`) ?? "").trim(),
    }));
    const nextPenalty = String(form.get("penalty") ?? "").trim();
    if (!next.every((field) => field.value) || (severity === "Soft" && !nextPenalty)) return;
    onReview({
      ...review,
      fields: next,
      penalty: severity === "Soft" ? nextPenalty : penalty,
      decision: "edited",
    });
    setEditing(false);
  }

  return (
    <article
      data-constraint={item.id}
      className={`pw-constraint pw-cat-${item.category.toLowerCase()}`}
      data-active={active}
      data-rejected={decision === "rejected"}
      onMouseEnter={() => onLink(false)}
      onClick={(event) => {
        if (event.target instanceof Element && !event.target.closest("button, form")) onLink(true);
      }}
    >
      <div className="pw-constraint-head">
        <button
          type="button"
          className="pw-constraint-name"
          onClick={() => onLink(true)}
          onFocus={() => onLink(false)}
        >
          {item.title}
        </button>
        {item.locked || readOnly ? (
          <Badge
            tone={severityTone}
            title={
              item.locked ? "Regulatory severity is locked" : "Plan is locked after carrier handoff"
            }
          >
            <LockKeyhole size={11} />
            {severity.toUpperCase()}
          </Badge>
        ) : (
          <Menu
            label="Constraint severity"
            trigger={
              <button
                type="button"
                className="pw-severity"
                aria-label={`Change severity for ${item.title}`}
              >
                <Badge tone={severityTone}>
                  {severity.toUpperCase()}
                  <ChevronDown size={11} />
                </Badge>
              </button>
            }
          >
            {(["Hard", "Soft"] as const).map((choice) => (
              <MenuItem
                key={choice}
                checked={severity === choice}
                onSelect={() => {
                  if (choice !== severity) {
                    onReview({
                      ...review,
                      severity: choice,
                      decision: decision === "rejected" ? "rejected" : undefined,
                    });
                    if (choice === "Soft" && !penalty) setEditing(true);
                  }
                }}
              >
                {choice}
              </MenuItem>
            ))}
          </Menu>
        )}
      </div>
      <div className="pw-stop-label">
        <MapPin size={12} />
        {item.stop}
      </div>
      {editing && !readOnly ? (
        <form className="pw-inline-form" onSubmit={save}>
          <div className="pw-field-grid">
            {fields.map((field, index) => (
              <label key={field.label}>
                {field.label}
                <input
                  name={`field-${index}`}
                  defaultValue={field.value}
                  type={field.label === "Lead time (min)" ? "number" : "text"}
                  min={field.label === "Lead time (min)" ? 0 : undefined}
                  required
                />
              </label>
            ))}
          </div>
          {severity === "Soft" && (
            <label>
              Penalty
              <input
                name="penalty"
                defaultValue={penalty}
                required
                placeholder="e.g. $50/hr late, cap $400"
              />
            </label>
          )}
          <div className="pw-form-actions">
            <Button size="sm" variant="outline" type="button" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button size="sm" type="submit">
              <Check size={13} />
              Save edits
            </Button>
          </div>
        </form>
      ) : (
        <>
          <dl className="pw-fields">
            {fields.map((field) => (
              <div key={field.label}>
                <dt>{field.label}</dt>
                <dd>{field.value}</dd>
              </div>
            ))}
          </dl>
          {severity === "Soft" && (
            <p className="pw-penalty">
              <span>Penalty</span> {penalty ?? "Not set"}
            </p>
          )}
        </>
      )}
      {!!item.warnings?.length && (
        <div className="pw-warning">
          <AlertTriangle size={13} />
          <span>{item.warnings.join(" ")}</span>
        </div>
      )}
      <div className="pw-card-meta">
        <button type="button" onClick={() => onLink(true)}>
          <ExternalLink size={12} aria-hidden="true" />
          {item.source.label}
        </button>
        <span className={item.confidence < 90 ? "pw-confidence-low" : ""}>
          {item.confidence}% confidence
        </span>
      </div>
      {(!editing || readOnly) && (
        <div className="pw-card-actions">
          {decision ? (
            <>
              <span
                className={`pw-decision ${decision === "rejected" ? "pw-decision-rejected" : ""}`}
              >
                {decision === "rejected" ? <X size={13} /> : <Check size={13} />}
                {decisionLabel}
              </span>
              {!readOnly && (
                <Button size="sm" variant="ghost" onClick={() => onReview({})}>
                  Undo
                </Button>
              )}
              {!readOnly && decision !== "rejected" && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEditing(true)}
                  aria-label={`Edit ${item.title}`}
                >
                  <Pencil size={13} />
                </Button>
              )}
            </>
          ) : (
            !readOnly && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  className="pw-accept"
                  onClick={() => {
                    if (severity === "Soft" && !penalty) setEditing(true);
                    else onReview({ ...review, decision: "accepted" });
                  }}
                >
                  <Check size={13} />
                  Accept
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
                  <Pencil size={13} />
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onReview({ ...review, decision: "rejected" })}
                >
                  <X size={13} />
                  Reject
                </Button>
              </>
            )
          )}
          {!decision && <span className="pw-ai-label">AI suggested</span>}
        </div>
      )}
    </article>
  );
}

export function ConstraintsPane({
  data,
  reviews,
  activeId,
  pending,
  filter,
  readOnly,
  onFilter,
  onLink,
  onReview,
  paneRef,
  documentToggle,
}: {
  data: PlanWorkspaceData;
  reviews: ReviewState;
  activeId: string;
  pending: number;
  filter: boolean;
  readOnly: boolean;
  onFilter: (needsReview: boolean) => void;
  onLink: (id: string, scroll: boolean) => void;
  onReview: (id: string, review: ConstraintReview) => void;
  paneRef: Ref<HTMLElement>;
  documentToggle?: React.ReactNode;
}) {
  const resolution = conflictResolution(data, reviews);
  const accepted = data.constraints.filter(({ id }) => {
    const decision = reviews[id]?.decision;
    return decision === "accepted" || decision === "edited";
  }).length;
  const visible = data.constraints.filter((item) => !filter || needsReview(item, reviews[item.id]));
  return (
    <section
      className="pw-pane pw-constraints"
      ref={paneRef}
      aria-labelledby="pw-constraints-title"
    >
      <header className="pw-pane-head">
        <span className="pw-pane-icon">
          <SlidersHorizontal size={17} />
        </span>
        <div>
          <h2 id="pw-constraints-title">Constraints</h2>
          <p>Review extracted rules</p>
        </div>
        {readOnly && <Badge>Read only</Badge>}
        {documentToggle}
      </header>
      <div className="pw-review-progress">
        <div>
          <strong>{data.constraints.length} constraints</strong>
          <span>{accepted} accepted</span>
          <Badge tone={pending ? "soft" : "green"}>{pending} need review</Badge>
        </div>
        <progress
          aria-label="Constraints clear of required review"
          max={Math.max(data.constraints.length, 1)}
          value={data.constraints.length - pending}
        />
      </div>
      {data.conflict && !resolution ? (
        <section className="pw-conflicts pw-open-conflict" aria-label="Open constraint conflicts">
          <div className="pw-conflicts-head">
            <AlertTriangle size={15} />
            <h3>Constraint conflict</h3>
            <Badge tone="soft">1 open</Badge>
          </div>
          <strong>{data.conflict.title}</strong>
          <p>{data.conflict.detail}</p>
          {!readOnly && (
            <button
              type="button"
              className="pw-text-action"
              onClick={() => {
                const id = data.conflict!.serviceId;
                onReview(id, { ...reviews[id], severity: "Soft", decision: "edited" });
                onLink(id, true);
              }}
            >
              Keep cutoff; soften buffer
            </button>
          )}
        </section>
      ) : (
        <details className="pw-conflicts pw-no-conflicts">
          <summary>
            <ShieldCheck size={15} /> No conflicts
          </summary>
          <p>{resolution ?? "No conflicting requirements in the current set."}</p>
        </details>
      )}
      <div className="pw-constraint-filter" role="group" aria-label="Filter constraints">
        <button type="button" aria-pressed={!filter} onClick={() => onFilter(false)}>
          All constraints <span>{data.constraints.length}</span>
        </button>
        <button type="button" aria-pressed={filter} onClick={() => onFilter(true)}>
          Needs review <span>{pending}</span>
        </button>
      </div>
      <div className="pw-scroll pw-constraint-scroll">
        {categories.map(({ id, icon: Icon }) => {
          const group = visible.filter((item) => item.category === id);
          return (
            group.length > 0 && (
              <section className={`pw-group pw-cat-${id.toLowerCase()}`} key={id}>
                <h3>
                  <Icon size={14} />
                  {id}
                  <span>{group.length}</span>
                </h3>
                {group.map((item) => (
                  <ConstraintCard
                    key={item.id}
                    item={item}
                    review={reviews[item.id]}
                    active={activeId === item.id}
                    readOnly={readOnly}
                    onLink={(scroll) => onLink(item.id, scroll)}
                    onReview={(review) => onReview(item.id, review)}
                  />
                ))}
              </section>
            )
          );
        })}
        {!visible.length && (
          <div className="pw-filter-empty">
            <Check size={18} />
            <strong>
              {filter ? "No constraints need review" : "No constraints were extracted"}
            </strong>
            {filter && <span>Unflagged suggestions are included unless rejected.</span>}
          </div>
        )}
      </div>
    </section>
  );
}
