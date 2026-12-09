import {
  ArrowUpRight,
  Check,
  Clock3,
  FileText,
  GitCompareArrows,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useRef, useState } from "react";
import type { ActionProposal, AssistantAction, AssistantCard } from "../../api/assistant";
import type { Evidence, Finding, OptimizationProgress } from "../../api/types";
import { features } from "../../config/features";
import { CorrectionFeedback } from "../features/WorkspacePreviews";
import { Badge, Button } from "../ui/primitives";

export function SourceLink({
  source,
  onClick,
}: {
  source: Evidence;
  onClick: (source: Evidence) => void;
}) {
  return (
    <button type="button" className="source-link" onClick={() => onClick(source)}>
      <FileText size={13} aria-hidden="true" />
      {source.label}
      <ArrowUpRight size={12} aria-hidden="true" />
    </button>
  );
}

export function FindingCard({
  item,
  confirmed,
  rejected,
  reviewLabel = "Confirm",
  onConfirm,
  onEvidence,
}: {
  item: Finding;
  confirmed: boolean;
  rejected?: boolean;
  reviewLabel?: string;
  onConfirm?: () => void;
  onEvidence: (source: Evidence) => void;
}) {
  const Icon = item.category === "Time" ? Clock3 : ShieldAlert;
  return (
    <article className="finding-card">
      <div className="finding-heading">
        <span className={`finding-icon ${item.severity.toLowerCase()}`}>
          <Icon size={15} aria-hidden="true" />
        </span>
        <h3>{item.title}</h3>
      </div>
      <div className="finding-tags">
        <Badge tone={item.category.toLowerCase()}>{item.category}</Badge>
        <Badge tone={item.severity.toLowerCase()}>{item.severity}</Badge>
      </div>
      <p>{item.text}</p>
      <div className="finding-meta">
        <SourceLink source={item.source} onClick={onEvidence} />
        <span className="confidence">{item.confidence}% confidence</span>
      </div>
      <div className="finding-review">
        {rejected ? (
          <span>Rejected by you</span>
        ) : confirmed ? (
          <span className="human-confirmed">
            <Check size={13} aria-hidden="true" /> Confirmed by you
          </span>
        ) : (
          <>
            <span>AI suggested</span>
            {onConfirm && (
              <button type="button" onClick={onConfirm}>
                {reviewLabel}
              </button>
            )}
          </>
        )}
      </div>
      {features.modelStatus && <CorrectionFeedback item={item} />}
    </article>
  );
}

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const signedCurrency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  signDisplay: "exceptZero",
});
const signedWeight = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
const metrics = [
  { id: "totalCost", label: "Trip cost", format: currency.format, delta: signedCurrency.format },
  {
    id: "co2Kg",
    label: "CO₂ (kg)",
    format: (number: number) => number.toFixed(1),
    delta: signedWeight.format,
  },
  {
    id: "latePenaltyRisk",
    label: "Late risk",
    format: currency.format,
    delta: signedCurrency.format,
  },
] as const;

export function RoutePreview({
  card,
  onEvidence,
}: {
  card: Extract<AssistantCard, { kind: "comparison" }>;
  onEvidence: (source: Evidence) => void;
}) {
  return (
    <article className="assistant-rich-card">
      <div className="assistant-card-head">
        <span>
          <GitCompareArrows size={15} aria-hidden="true" />
        </span>
        <div>
          <h3>Route comparison</h3>
          <p>
            {card.route} · {card.option}
          </p>
        </div>
      </div>
      <table className="assistant-compare">
        <caption className="sr-only">Estimated metrics before and after, with deltas</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Metric</span>
            </th>
            <th scope="col">Before</th>
            <th scope="col">After</th>
            <th scope="col">Delta</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map(({ id, label, format, delta }) => {
            const difference = Math.round((card.after[id] - card.before[id]) * 100) / 100;
            return (
              <tr key={id}>
                <th scope="row">{label}</th>
                <td>{format(card.before[id])}</td>
                <td>{format(card.after[id])}</td>
                <td data-delta={difference < 0 ? "down" : difference > 0 ? "up" : "same"}>
                  {delta(difference)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="assistant-card-foot">
        <SourceLink source={card.source} onClick={onEvidence} />
        <span>Preview only</span>
      </div>
    </article>
  );
}

export type ExecuteAction = (
  action: AssistantAction,
  onProgress: (progress: OptimizationProgress) => void,
) => Promise<string>;

export function ConfirmationCard({
  proposal,
  blocked,
  onAction,
}: {
  proposal: ActionProposal;
  blocked: string;
  onAction: ExecuteAction;
}) {
  const [status, setStatus] = useState<"pending" | "running" | "complete" | "cancelled" | "failed">(
    "pending",
  );
  const [progress, setProgress] = useState<OptimizationProgress>();
  const [result, setResult] = useState("");
  const interaction = useRef(false);

  async function accept() {
    if (interaction.current || blocked) return;
    interaction.current = true;
    setStatus("running");
    setResult("");
    setProgress(undefined);
    try {
      setResult(await onAction(proposal.action, setProgress));
      setStatus("complete");
    } catch (error) {
      setResult(error instanceof Error ? error.message : "The request failed.");
      setStatus("failed");
      interaction.current = false;
    }
  }

  function cancel() {
    if (interaction.current) return;
    interaction.current = true;
    setStatus("cancelled");
  }

  if (proposal.action.kind === "optimize" && status === "running") {
    return (
      <article className="assistant-rich-card assistant-progress">
        <div className="assistant-card-head">
          <span>
            <LoaderCircle size={15} className="assistant-spinner" aria-hidden="true" />
          </span>
          <div>
            <h3>Running optimization…</h3>
            <p>{proposal.action.id}</p>
          </div>
          <strong>{progress?.progress ?? 0}%</strong>
        </div>
        <progress max={100} value={progress?.progress ?? 0} aria-label="Optimization progress" />
        <p className="assistant-tool" role="status">
          <span className="inline-dot" /> Running optimizer…{" "}
          {progress?.label ?? "Preparing request"}
        </p>
      </article>
    );
  }

  return (
    <article className="assistant-rich-card assistant-confirmation">
      <div className="assistant-card-head">
        <span>
          {status === "complete" ? (
            <Check size={15} aria-hidden="true" />
          ) : (
            <ShieldCheck size={15} aria-hidden="true" />
          )}
        </span>
        <div>
          <h3>{proposal.title}</h3>
          <p>{proposal.detail}</p>
        </div>
      </div>
      {status === "cancelled" ? (
        <p className="assistant-action-status" role="status">
          Cancelled. Nothing changed.
        </p>
      ) : status === "complete" ? (
        <p className="assistant-action-status" role="status">
          {result}
        </p>
      ) : (
        <>
          {status === "failed" && (
            <p className="form-error" role="alert">
              {result}
            </p>
          )}
          {blocked && <p className="assistant-action-status">{blocked}</p>}
          <div className="assistant-action-buttons">
            <Button
              type="button"
              size="sm"
              onClick={() => void accept()}
              disabled={!!blocked || status === "running"}
            >
              Confirm
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={cancel}
              disabled={status === "running"}
            >
              Cancel
            </Button>
          </div>
        </>
      )}
    </article>
  );
}
