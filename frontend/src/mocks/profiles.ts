import {
  defaultPriorities,
  type ComparisonProfileId,
  type OptimizationProfile,
} from "../api/types";

export const optimizationProfiles: Record<ComparisonProfileId, Omit<OptimizationProfile, "id">> = {
  cost: {
    name: "Cost focused",
    description: "Reduce trip spend by putting more weight on fuel and driver costs.",
    priorities: { cost: 95, time: 40, emissions: 35, risk: 55, load: 65, labour: 80 },
  },
  "on-time": {
    name: "On-time focused",
    description: "Protect tight delivery windows, even when the route costs a little more.",
    priorities: { cost: 45, time: 85, emissions: 30, risk: 95, load: 40, labour: 50 },
  },
  emissions: {
    name: "Low emissions",
    description: "Favor routes with lower estimated CO₂, even if they take longer.",
    priorities: { cost: 60, time: 35, emissions: 95, risk: 55, load: 65, labour: 40 },
  },
  utilization: {
    name: "Space utilization",
    description: "Make better use of truck capacity when matching vehicles to loads.",
    priorities: { cost: 65, time: 45, emissions: 40, risk: 55, load: 95, labour: 55 },
  },
  "cold-chain": {
    name: "Cold chain",
    description: "Favor shorter trips and reliable arrivals for temperature-sensitive loads.",
    priorities: { cost: 35, time: 90, emissions: 25, risk: 95, load: 45, labour: 40 },
  },
  balanced: {
    name: "Balanced",
    description: "Balance trip costs and delivery reliability for everyday planning.",
    priorities: defaultPriorities,
  },
};
