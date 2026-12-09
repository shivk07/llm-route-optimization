import type { ComparisonMetrics } from "../../api/types";

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const wholeDollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

interface MetricDefinition {
  key: keyof ComparisonMetrics;
  label: string;
  axisLabel: string;
  format: (value: number) => string;
  tick?: (value: number) => string;
  higherIsBetter?: boolean;
}

const units = (symbol: string) => (value: number) => `${value.toFixed(1)} ${symbol}`;
const money = (value: number) => dollars.format(value);
const tickMoney = (value: number) => wholeDollars.format(value);

export const comparisonMetrics: MetricDefinition[] = [
  { key: "miles", label: "Miles", axisLabel: "Distance (mi)", format: units("mi") },
  {
    key: "driveMinutes",
    label: "Drive time",
    axisLabel: "Drive time (min)",
    format: (value) =>
      value >= 60
        ? `${Math.floor(value / 60)}h ${String(value % 60).padStart(2, "0")}m`
        : `${value}m`,
  },
  { key: "fuelCost", label: "Fuel", axisLabel: "Fuel cost ($)", format: money, tick: tickMoney },
  {
    key: "labourCost",
    label: "Labour",
    axisLabel: "Labour cost ($)",
    format: money,
    tick: tickMoney,
  },
  { key: "co2Kg", label: "CO₂", axisLabel: "CO₂ (kg)", format: units("kg") },
  {
    key: "latePenaltyRisk",
    label: "Penalty risk",
    axisLabel: "Penalty risk ($)",
    format: money,
    tick: tickMoney,
  },
  {
    key: "loadUtilization",
    label: "Utilization",
    axisLabel: "Load utilization (%)",
    format: (value) => `${value}%`,
    higherIsBetter: true,
  },
  {
    key: "totalCost",
    label: "Total cost",
    axisLabel: "Total cost ($)",
    format: money,
    tick: tickMoney,
  },
];

export function bestMetrics(rows: ComparisonMetrics[]) {
  return Object.fromEntries(
    comparisonMetrics.map(({ key, higherIsBetter }) => [
      key,
      (higherIsBetter ? Math.max : Math.min)(...rows.map((row) => row[key])),
    ]),
  ) as ComparisonMetrics;
}
