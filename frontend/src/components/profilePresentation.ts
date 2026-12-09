import { Boxes, Clock3, Leaf, Scale, Snowflake, Wallet, type LucideIcon } from "lucide-react";
import type { ComparisonProfileId, Priorities } from "../api/types";

export const profileIcons: Record<ComparisonProfileId, LucideIcon> = {
  cost: Wallet,
  "on-time": Clock3,
  emissions: Leaf,
  utilization: Boxes,
  "cold-chain": Snowflake,
  balanced: Scale,
};

export const priorityLabels: Record<keyof Priorities, string> = {
  cost: "Cost",
  time: "Time",
  emissions: "Emissions",
  risk: "On-time risk",
  load: "Load utilization",
  labour: "Labour",
};
