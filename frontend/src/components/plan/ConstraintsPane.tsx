import {
  AlertTriangle,
  Box,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileText,
  Handshake,
  LockKeyhole,
  MapPin,
  Pencil,
  Ruler,
  ShieldCheck,
  Undo2,
  X,
} from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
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

const categoryOrder: Category[] = ["Time", "Physical", "Regulatory", "Cargo", "Service"];
const categoryIcon: Record<Category, typeof Clock3> = {
  Time: Clock3,
  Physical: Ruler,
  Regulatory: ShieldCheck,
  Cargo: Box,
  Service: Handshake,
};
const CONFLICT = "conflict";

// Words in the source sentence that carry an extracted value, so the pair can mark them.
function valueTokens(value: string) {
  const plain = value.trim();
  const tokens = [plain, plain.replace(/\s*(AM|PM)$/i, "")];
  const lead = plain.match(/^\d+(?::\d{2})?/)?.[0];
  if (lead && lead.length > 1) tokens.push(lead);
  tokens.push(...(plain.match(/\$\d[\d,]*(?:\/hr)?/g) ?? []));
  return tokens.filter((token) => token.length > 1);
}

function MarkedSource({ text, values }: { text: string; values: string[] }) {
  const lower = text.toLowerCase();
  const spans: [number, number][] = [];
  for (const value of values) {
    for (const token of valueTokens(value)) {
      const at = lower.indexOf(token.toLowerCase());
      if (at >= 0 && !spans.some(([a, b]) => at < b && at + token.length > a)) {
        spans.push([at, at + token.length]);
        if (!token.startsWith("$")) break;
      }
    }
  }
  spans.sort((a, b) => a[0] - b[0]);
  const parts: ReactNode[] = [];
  let cursor = 0;
  spans.forEach(([a, b]) => {
    parts.push(text.slice(cursor, a));
    parts.push(<mark key={a}>{text.slice(a, b)}</mark>);
    cursor = b;
  });
  parts.push(text.slice(cursor));
  return <q>{parts}</q>;
}

// "Consignee: Kettlefern. Freight: 12 pallets." reads as labelled lines in the evidence column.
function LabelledPassage({ text }: { text: string }) {
  const sentences = text.split(/(?<=\.)\s+/);
  if (!sentences.every((sentence) => /^[A-Z][\w &/-]{1,24}:\s/.test(sentence))) return <p>{text}</p>;
  return (
    <p className="pw-ev-labelled">
      {sentences.map((sentence) => {
        const at = sentence.indexOf(":");
        return (
          <span key={sentence}>
            <strong>{sentence.slice(0, at + 1)}</strong>
            {sentence.slice(at + 1)}
          </span>
        );
      })}
    </p>
  );
}

type Entry = { key: string; label: string; pending: boolean };

function statusBadge(
  item: WorkspaceConstraint,
  review: ConstraintReview | undefined,
  flagged: boolean,
) {
  const decision = review?.decision;
  if (decision === "accepted") return <Badge tone="green">Accepted</Badge>;
  if (decision === "edited") return <Badge tone="green">Edited</Badge>;
  if (decision === "rejected") return <Badge>Rejected</Badge>;
  if (flagged) return <Badge tone="soft">Needs review</Badge>;
  return <Badge>{item.locked ? "Locked by regulation" : "Clear"}</Badge>;
}

function RuleDetail({
  item,
  review,
  flagged,
  conflictWith,
  readOnly,
  editing,
  onEditing,
  onReview,
  onDecided,
}: {
  item: WorkspaceConstraint;
  review?: ConstraintReview;
  flagged: boolean;
  conflictWith?: string;
  readOnly: boolean;
  editing: boolean;
  onEditing: (on: boolean) => void;
  onReview: (value: ConstraintReview) => void;
  onDecided: () => void;
}) {
  const applied = resolvedConstraint(item, review);
  const { severity, fields, penalty } = applied;
  const decision = review?.decision;
  const severityTone = severity === "Hard" ? "hard" : "soft";
  const Icon = categoryIcon[item.category];
  const reasons = [
    ...(conflictWith ? [`In conflict with ${conflictWith}`] : []),
    ...(item.confidence < 90 ? [`${item.confidence}% confidence`] : []),
    ...(item.warnings ?? []),
  ];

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
    onEditing(false);
    onDecided();
  }

  return (
    <>
      <article
        className="pw-rv-card"
        data-constraint={item.id}
        data-flagged={flagged || !!conflictWith}
        data-rejected={decision === "rejected"}
        aria-labelledby={`pw-rule-${item.id}`}
      >
        <div className="pw-rv-card-head">
          <span className="pw-pair-icon" title={item.category}>
            <Icon size={15} aria-hidden="true" />
          </span>
          <div>
            <h3 id={`pw-rule-${item.id}`}>{item.title}</h3>
            <p className="pw-stop-label">
              <MapPin size={12} aria-hidden="true" />
              {item.category} · {item.stop}
            </p>
          </div>
          {item.locked || readOnly ? (
            <Badge
              tone={severityTone}
              title={
                item.locked ? "Regulatory severity is locked" : "Plan is locked after carrier handoff"
              }
            >
              <LockKeyhole size={11} />
              {severity}
            </Badge>
          ) : (
            <Menu
              label="Constraint severity"
              trigger={
                <button
                  type="button"
                  className="pw-severity"
                  aria-label={`Severity for ${item.title}: ${severity}. Change`}
                >
                  <Badge tone={severityTone}>
                    {severity}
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
                    if (choice === severity) return;
                    onReview({
                      ...review,
                      severity: choice,
                      decision: decision === "rejected" ? "rejected" : undefined,
                    });
                    if (choice === "Soft" && !penalty) onEditing(true);
                  }}
                >
                  {choice}
                </MenuItem>
              ))}
            </Menu>
          )}
        </div>
        {decision ? (
          <p className={`pw-decision ${decision === "rejected" ? "pw-decision-rejected" : ""}`}>
            {decision === "rejected" ? <X size={14} /> : <Check size={14} />}
            {decision === "accepted"
              ? "Accepted by you"
              : decision === "edited"
                ? "Edited by you"
                : "Rejected by you. The optimizer will ignore this rule."}
          </p>
        ) : flagged || conflictWith ? (
          <p className="pw-pair-reason">
            <AlertTriangle size={14} aria-hidden="true" />
            {reasons.join(" · ") || "Needs your review"}
          </p>
        ) : (
          <p className="pw-pair-clear">
            {item.locked ? "Locked by regulation" : `Clear · ${item.confidence}% confidence`}
          </p>
        )}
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
              <Button size="sm" variant="outline" type="button" onClick={() => onEditing(false)}>
                Cancel
              </Button>
              <Button size="sm" type="submit">
                <Check size={13} />
                Save edits
              </Button>
            </div>
          </form>
        ) : (
          <dl className="pw-pair-values">
            {fields.map((field, index) => {
              const was = item.fields[index]?.value;
              return (
                <div key={field.label}>
                  <dt>{field.label}</dt>
                  <dd className={field.value.length > 14 ? "pw-long" : ""}>{field.value}</dd>
                  {was && was !== field.value && <small>was {was}</small>}
                </div>
              );
            })}
            {severity === "Soft" && (
              <div>
                <dt>Penalty</dt>
                <dd className={penalty ? "pw-long" : "pw-long pw-missing"}>
                  {penalty ?? "Not set"}
                </dd>
              </div>
            )}
          </dl>
        )}
        <blockquote className="pw-pair-source">
          <span className="pw-pair-cite">
            <FileText size={13} aria-hidden="true" />
            {item.source.label} · {item.confidence}% confidence
          </span>
          <MarkedSource
            text={item.source.excerpt}
            values={[...item.fields.map(({ value }) => value), ...(penalty ? [penalty] : [])]}
          />
        </blockquote>
      </article>
      {!readOnly && !editing && (
        <div className="pw-rv-actions">
          {decision ? (
            <>
              {decision !== "rejected" && (
                <Button variant="outline" onClick={() => onEditing(true)}>
                  <Pencil size={15} />
                  Edit
                </Button>
              )}
              <Button variant="outline" onClick={() => onReview({})}>
                <Undo2 size={15} />
                Undo
              </Button>
            </>
          ) : (
            <>
              <Button
                aria-label={`Accept ${item.title}`}
                onClick={() => {
                  if (severity === "Soft" && !penalty) onEditing(true);
                  else {
                    onReview({ ...review, decision: "accepted" });
                    onDecided();
                  }
                }}
              >
                <Check size={15} />
                Accept
              </Button>
              <Button
                variant="outline"
                aria-label={`Edit ${item.title}`}
                onClick={() => onEditing(true)}
              >
                <Pencil size={15} />
                Edit
              </Button>
              <Button
                variant="outline"
                aria-label={`Reject ${item.title}`}
                onClick={() => {
                  onReview({ ...review, decision: "rejected" });
                  onDecided();
                }}
              >
                <X size={15} />
                Reject
              </Button>
            </>
          )}
        </div>
      )}
    </>
  );
}

function ConflictDetail({
  data,
  names,
  resolution,
  readOnly,
  onSelect,
  onReview,
  onRevise,
  onDecided,
  reviews,
}: {
  data: PlanWorkspaceData;
  names: string[];
  resolution?: string;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onReview: (id: string, review: ConstraintReview) => void;
  onRevise: (id: string) => void;
  onDecided: () => void;
  reviews: ReviewState;
}) {
  const conflict = data.conflict!;
  const [choice, setChoice] = useState(0);
  const options = [
    { label: "Keep cutoff; soften buffer", target: conflict.serviceId, recommended: true },
    { label: `Revise ${names[1].toLowerCase()}`, target: conflict.windowId },
    { label: `Revise ${names[0].toLowerCase()}`, target: conflict.serviceId },
  ];
  const option = options[choice];
  const targetName = names[option.target === conflict.serviceId ? 0 : 1];

  return (
    <>
      <section
        className="pw-conflict-sign"
        data-resolved={!!resolution}
        aria-labelledby="pw-conflict-title"
      >
        <span className="pw-conflict-icon">
          {resolution ? (
            <ShieldCheck size={19} aria-hidden="true" />
          ) : (
            <AlertTriangle size={19} aria-hidden="true" />
          )}
        </span>
        <h3 id="pw-conflict-title">Conflict: {conflict.title}</h3>
        <p>{resolution ?? conflict.detail}</p>
        <div className="pw-conflict-foot">
          <span>Rules involved</span>
          {[conflict.serviceId, conflict.windowId].map((id, index) => (
            <button key={id} type="button" className="pw-conflict-rule" onClick={() => onSelect(id)}>
              {names[index]}
            </button>
          ))}
        </div>
      </section>
      {!resolution && !readOnly && (
        <>
          <h3 className="pw-rv-options-title" id="pw-resolve-title">
            Resolve conflict
          </h3>
          <div className="pw-rv-options" role="radiogroup" aria-labelledby="pw-resolve-title">
            {options.map((item, index) => (
              <label key={item.label} data-checked={choice === index}>
                <input
                  type="radio"
                  name="pw-conflict-choice"
                  checked={choice === index}
                  onChange={() => setChoice(index)}
                />
                <span>
                  {item.label}
                  {item.recommended && <em> (recommended)</em>}
                </span>
              </label>
            ))}
          </div>
          <div className="pw-rv-actions">
            <Button
              onClick={() => {
                if (choice === 0) {
                  const id = conflict.serviceId;
                  onReview(id, { ...reviews[id], severity: "Soft", decision: "edited" });
                  onDecided();
                } else onRevise(option.target);
              }}
            >
              <Check size={15} />
              Accept
            </Button>
            <Button
              variant="outline"
              aria-label={`Edit ${targetName}`}
              onClick={() => onRevise(option.target)}
            >
              <Pencil size={15} />
              Edit
            </Button>
            <Button
              variant="outline"
              aria-label={`Reject ${targetName}`}
              title={`Reject the ${targetName.toLowerCase()} rule`}
              onClick={() => {
                onReview(option.target, { ...reviews[option.target], decision: "rejected" });
                onDecided();
              }}
            >
              <X size={15} />
              Reject
            </Button>
          </div>
        </>
      )}
    </>
  );
}

function Evidence({
  data,
  documentId,
  focus,
  onDocument,
  onSelect,
}: {
  data: PlanWorkspaceData;
  documentId: string;
  focus: string[];
  onDocument: (id: string) => void;
  onSelect: (id: string) => void;
}) {
  const doc = data.documents.find(({ id }) => id === documentId) ?? data.documents[0];
  const focusKey = `${doc?.id}:${focus.join(",")}`;
  const defaults = () =>
    new Set(
      doc?.sections
        .filter(({ passages }) => passages.some(({ constraintId }) => focus.includes(constraintId ?? "")))
        .map(({ label }) => label) ?? [],
    );
  const [open, setOpen] = useState(() => ({ key: focusKey, labels: defaults() }));
  // A new selection re-opens the sections that hold its evidence.
  if (open.key !== focusKey) setOpen({ key: focusKey, labels: defaults() });
  const toggle = (label: string) => {
    const labels = new Set(open.labels);
    if (!labels.delete(label)) labels.add(label);
    setOpen({ key: focusKey, labels });
  };

  return (
    <aside className="pw-rv-col pw-rv-evidence" aria-labelledby="pw-evidence-title">
      <header className="pw-rv-head">
        <h2 id="pw-evidence-title">Source evidence</h2>
        <Badge>{data.documents.length}</Badge>
      </header>
      {doc ? (
        <>
          {data.documents.length > 1 ? (
            <Menu
              align="start"
              label="Shipping documents"
              trigger={
                <Button variant="outline" className="pw-ev-doc">
                  <FileText size={15} />
                  <span>{doc.name}</span>
                  <ChevronDown size={15} />
                </Button>
              }
            >
              {data.documents.map((item) => (
                <MenuItem
                  key={item.id}
                  checked={item.id === doc.id}
                  onSelect={() => onDocument(item.id)}
                >
                  <FileText size={14} />
                  {item.name}
                </MenuItem>
              ))}
            </Menu>
          ) : (
            <p className="pw-ev-doc pw-ev-doc-static">
              <FileText size={15} />
              <span>{doc.name}</span>
            </p>
          )}
          <h3 className="pw-ev-count">Excerpts ({doc.sections.length})</h3>
          <div className="pw-ev-list">
            {doc.sections.map((section) => {
              const expanded = open.labels.has(section.label);
              const bodyId = `pw-ev-${doc.id}-${section.page}-${section.label}`.replace(/\W+/g, "-");
              return (
                <section key={section.label} className="pw-ev-section" data-open={expanded}>
                  <h4>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={bodyId}
                      onClick={() => toggle(section.label)}
                    >
                      <ChevronRight size={16} aria-hidden="true" />
                      <span>{section.label}</span>
                      <small>p. {section.page}</small>
                    </button>
                  </h4>
                  {expanded && (
                    <div className="pw-ev-body" id={bodyId}>
                      {section.passages.map((passage) => {
                        const item = data.constraints.find(
                          ({ id }) => id === passage.constraintId,
                        );
                        return item ? (
                          <p key={passage.text}>
                            <button
                              type="button"
                              className="pw-highlight"
                              data-lit={focus.includes(item.id)}
                              title={`${item.title} · ${item.confidence}% confidence`}
                              onClick={() => onSelect(item.id)}
                            >
                              {passage.text}
                            </button>
                          </p>
                        ) : (
                          <LabelledPassage key={passage.text} text={passage.text} />
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </>
      ) : (
        <p className="empty-state">No shipping document attached.</p>
      )}
    </aside>
  );
}

export function ConstraintsPane({
  data,
  reviews,
  readOnly,
  documentId,
  onDocument,
  onSelect,
  onReview,
}: {
  data: PlanWorkspaceData;
  reviews: ReviewState;
  readOnly: boolean;
  documentId: string;
  onDocument: (id: string) => void;
  onSelect: (id: string) => void;
  onReview: (id: string, review: ConstraintReview) => void;
}) {
  const conflict = data.conflict;
  const resolution = conflictResolution(data, reviews);
  const names = conflict
    ? [conflict.serviceId, conflict.windowId].map(
        (id) => data.constraints.find((item) => item.id === id)?.title ?? id,
      )
    : [];
  // Order by the extraction's own flags so a rule doesn't jump in the queue once reviewed.
  const rules = [...data.constraints].sort(
    (a, b) =>
      Number(needsReview(b, undefined)) - Number(needsReview(a, undefined)) ||
      categoryOrder.indexOf(a.category) - categoryOrder.indexOf(b.category),
  );
  const entries: Entry[] = [
    ...(conflict ? [{ key: CONFLICT, label: `Conflict: ${conflict.title}`, pending: !resolution }] : []),
    ...rules.map((item) => ({
      key: item.id,
      label: item.title,
      pending: needsReview(item, reviews[item.id]),
    })),
  ];
  const pendingCount = entries.filter(({ pending }) => pending).length;

  const [selected, setSelected] = useState(
    () => (entries.find(({ pending }) => pending) ?? entries[0])?.key ?? "",
  );
  const [editing, setEditing] = useState("");
  const index = Math.max(
    0,
    entries.findIndex(({ key }) => key === selected),
  );
  const current = entries[index];
  const item = data.constraints.find(({ id }) => id === current?.key);

  function select(key: string, edit = false) {
    setSelected(key);
    setEditing(edit ? key : "");
    const id = key === CONFLICT ? conflict?.serviceId : key;
    if (id) onSelect(id);
  }
  // After a decision, move on to the next entry that still needs review.
  function advance() {
    const after = [...entries.slice(index + 1), ...entries.slice(0, index)];
    const next = after.find(({ pending }) => pending);
    if (next) select(next.key);
  }

  const focus =
    current?.key === CONFLICT && conflict
      ? [conflict.serviceId, conflict.windowId]
      : current
        ? [current.key]
        : [];
  const conflictWith =
    conflict && !resolution && item
      ? item.id === conflict.serviceId
        ? names[1]
        : item.id === conflict.windowId
          ? names[0]
          : undefined
      : undefined;

  return (
    <section className="pw-review" aria-labelledby="pw-queue-title">
      <nav className="pw-rv-col pw-rv-queue" aria-labelledby="pw-queue-title">
        <header className="pw-rv-head">
          <div>
            <h2 id="pw-queue-title">Review queue ({entries.length})</h2>
            <p>{pendingCount ? `${pendingCount} need review` : "All reviewed"}</p>
          </div>
          {readOnly && <Badge>Read only</Badge>}
        </header>
        <ol>
          {entries.map((entry, position) => (
            <li key={entry.key}>
              <button
                type="button"
                aria-current={entry.key === current?.key ? "true" : undefined}
                data-pending={entry.pending}
                data-conflict={entry.key === CONFLICT}
                onClick={() => select(entry.key)}
              >
                <span className="pw-rv-marker" aria-hidden="true">
                  {entry.pending ? position + 1 : <Check size={14} />}
                </span>
                <span>{entry.label}</span>
                <span className="sr-only">{entry.pending ? ", needs review" : ", done"}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <div className="pw-rv-col pw-rv-detail" aria-live="polite">
        {current ? (
          <>
            <header className="pw-rv-detail-head">
              <p>
                <strong>
                  {index + 1} of {entries.length}
                </strong>
                <span className="inline-dot" aria-hidden="true" />
                {current.key === CONFLICT ? (
                  <Badge tone={resolution ? "green" : "soft"}>
                    {resolution ? "Resolved" : "Needs review"}
                  </Badge>
                ) : (
                  item && statusBadge(item, reviews[item.id], current.pending)
                )}
              </p>
              <div className="pw-rv-pager">
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Previous item"
                  disabled={index === 0}
                  onClick={() => select(entries[index - 1].key)}
                >
                  <ChevronLeft size={17} />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  aria-label="Next item"
                  disabled={index === entries.length - 1}
                  onClick={() => select(entries[index + 1].key)}
                >
                  <ChevronRight size={17} />
                </Button>
              </div>
            </header>
            {current.key === CONFLICT ? (
              <ConflictDetail
                data={data}
                names={names}
                resolution={resolution}
                readOnly={readOnly}
                reviews={reviews}
                onSelect={(id) => select(id)}
                onReview={onReview}
                onRevise={(id) => select(id, true)}
                onDecided={advance}
              />
            ) : (
              item && (
                <RuleDetail
                  key={item.id}
                  item={item}
                  review={reviews[item.id]}
                  flagged={current.pending}
                  conflictWith={conflictWith}
                  readOnly={readOnly}
                  editing={editing === item.id}
                  onEditing={(on) => setEditing(on ? item.id : "")}
                  onReview={(review) => onReview(item.id, review)}
                  onDecided={advance}
                />
              )
            )}
          </>
        ) : (
          <div className="pw-filter-empty">
            <Check size={18} />
            <strong>No rules were extracted</strong>
          </div>
        )}
      </div>
      <Evidence
        data={data}
        documentId={documentId}
        focus={focus}
        onDocument={onDocument}
        onSelect={(id) => select(id)}
      />
    </section>
  );
}
