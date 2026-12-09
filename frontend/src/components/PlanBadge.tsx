import type { PlanStatus } from "../api/types";
import { Badge } from "./ui/primitives";

const tones: Record<PlanStatus, string> = {
  Draft: "neutral",
  Reviewing: "soft",
  Optimized: "green",
  Dispatched: "blue",
};

export function PlanBadge({ status }: { status: PlanStatus }) {
  return (
    <Badge tone={tones[status]}>
      <span className="status-dot" />
      {status}
    </Badge>
  );
}
