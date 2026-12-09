import { ChartScatter, ChevronDown, Diamond, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  type ScatterShapeProps,
} from "recharts";
import type { ComparisonMetrics, ProfilePick, RouteComparison } from "../../api/types";
import { Button, Menu, MenuItem } from "../ui/primitives";
import { comparisonMetrics } from "./comparisonMetrics";

type Axis = keyof ComparisonMetrics;
type PlotPoint = { id: string; x: number; y: number; profile?: ProfilePick };

const shortProfile: Record<ProfilePick["id"], string> = {
  cost: "Cost",
  "on-time": "On-time",
  emissions: "Low CO₂",
  utilization: "Space",
  "cold-chain": "Cold chain",
  balanced: "Balanced",
};

function axisDomain(points: PlotPoint[], axis: "x" | "y", bounded: boolean): [number, number] {
  const values = points.map((point) => point[axis]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const padding = Math.max((max - min) * 0.15, 1);
  return [
    Math.max(0, Math.floor(min - padding)),
    Math.min(bounded ? 100 : Infinity, Math.ceil(max + padding)),
  ];
}

function AxisMenu({
  axis,
  value,
  other,
  onSelect,
}: {
  axis: "X" | "Y";
  value: Axis;
  other: Axis;
  onSelect: (value: Axis) => void;
}) {
  const metric = comparisonMetrics.find(({ key }) => key === value)!;
  return (
    <Menu
      label={`${axis}-axis metric`}
      trigger={
        <Button
          variant="outline"
          size="sm"
          className="cmp-axis-button"
          aria-label={`${axis}-axis: ${metric.label}`}
        >
          <span>{axis}</span>
          {metric.label}
          <ChevronDown size={12} />
        </Button>
      }
    >
      {comparisonMetrics.map((item) => (
        <MenuItem
          key={item.key}
          checked={value === item.key}
          disabled={other === item.key}
          onSelect={() => onSelect(item.key)}
        >
          {item.label}
        </MenuItem>
      ))}
    </Menu>
  );
}

export function TradeoffChart({
  data,
  selected,
  onSelect,
}: {
  data: RouteComparison;
  selected: string;
  onSelect: (id: string) => void;
}) {
  const [xAxis, setXAxis] = useState<Axis>("totalCost");
  const [yAxis, setYAxis] = useState<Axis>("co2Kg");
  const xMetric = comparisonMetrics.find(({ key }) => key === xAxis)!;
  const yMetric = comparisonMetrics.find(({ key }) => key === yAxis)!;
  const profiles = new Map(data.profiles.map((profile) => [profile.candidateId, profile]));
  const points = data.candidates
    .map((candidate): PlotPoint => ({
      id: candidate.id,
      x: candidate.metrics[xAxis],
      y: candidate.metrics[yAxis],
      profile: profiles.get(candidate.id),
    }))
    .sort(
      (a, b) =>
        Number(a.id === selected) - Number(b.id === selected) ||
        Number(!!a.profile) - Number(!!b.profile),
    );
  const xDomain = axisDomain(points, "x", xAxis === "loadUtilization");
  const yDomain = axisDomain(points, "y", yAxis === "loadUtilization");

  function renderPoint({ cx, cy, payload }: ScatterShapeProps) {
    const point = payload as PlotPoint | undefined;
    if (cx === undefined || cy === undefined || !point) return <g />;
    const active = point.id === selected;
    const name = point.profile?.name ?? `Candidate ${point.id}`;
    const leftLabel = point.x >= xDomain[0] + (xDomain[1] - xDomain[0]) * 0.77;
    const crowded = points.some(
      (other) =>
        other.id !== point.id &&
        other.profile &&
        Math.abs(other.x - point.x) < (xDomain[1] - xDomain[0]) * 0.16 &&
        Math.abs(other.y - point.y) < (yDomain[1] - yDomain[0]) * 0.07,
    );
    return (
      <g
        className={`cmp-plot-point ${point.profile ? `cmp-tone-${point.profile.id}` : ""}`}
        data-selected={active}
        tabIndex={0}
        role="button"
        aria-label={`${name}: ${xMetric.label} ${xMetric.format(point.x)}, ${yMetric.label} ${yMetric.format(point.y)}`}
        aria-pressed={active}
        onClick={() => onSelect(point.id)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onSelect(point.id);
          }
        }}
      >
        <circle className="cmp-plot-hit" cx={cx} cy={cy} r={11} fill="transparent" />
        <circle className="cmp-plot-ring" cx={cx} cy={cy} r={9} fill="none" />
        {point.profile ? (
          <path
            className="cmp-plot-pick"
            d={`M${cx},${cy - 6} L${cx + 6},${cy} ${cx},${cy + 6} ${cx - 6},${cy} Z`}
          />
        ) : (
          <circle className="cmp-plot-option" cx={cx} cy={cy} r={4} />
        )}
        {(active || (point.profile && !crowded)) && (
          <text
            x={cx + (leftLabel ? -12 : 12)}
            y={cy + 3}
            textAnchor={leftLabel ? "end" : "start"}
            className="cmp-plot-label"
          >
            {point.profile ? shortProfile[point.profile.id] : point.id}
          </text>
        )}
      </g>
    );
  }

  return (
    <section className="card cmp-chart" aria-labelledby="cmp-chart-title">
      <header className="section-head">
        <div>
          <h3 id="cmp-chart-title">
            <ChartScatter size={16} />
            Trade-off chart
          </h3>
          <p>{data.candidates.length} candidates · Select a point to preview its route</p>
        </div>
      </header>
      <div className="cmp-axis-bar">
        <SlidersHorizontal size={14} className="cmp-axis-icon" />
        <AxisMenu axis="X" value={xAxis} other={yAxis} onSelect={setXAxis} />
        <AxisMenu axis="Y" value={yAxis} other={xAxis} onSelect={setYAxis} />
      </div>
      <div className="cmp-plot">
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 12, right: 27, bottom: 20, left: 8 }}>
            <CartesianGrid stroke="var(--line)" strokeDasharray="3 3" />
            <XAxis
              type="number"
              dataKey="x"
              name={xMetric.label}
              domain={xDomain}
              tickCount={6}
              tick={{ fill: "var(--muted)", fontSize: 10 }}
              tickLine={false}
              axisLine={{ stroke: "var(--line-strong)" }}
              tickFormatter={xMetric.tick}
              label={{
                value: xMetric.axisLabel,
                position: "insideBottom",
                offset: -11,
                fill: "var(--muted)",
                fontSize: 10.5,
              }}
            />
            <YAxis
              type="number"
              dataKey="y"
              name={yMetric.label}
              domain={yDomain}
              tickCount={5}
              width={52}
              tick={{ fill: "var(--muted)", fontSize: 10 }}
              tickLine={false}
              axisLine={{ stroke: "var(--line-strong)" }}
              tickFormatter={yMetric.tick}
              label={{
                value: yMetric.axisLabel,
                angle: -90,
                position: "insideLeft",
                offset: 4,
                fill: "var(--muted)",
                fontSize: 10.5,
              }}
            />
            <Tooltip
              cursor={{ stroke: "var(--line-strong)", strokeDasharray: "3 3" }}
              isAnimationActive={false}
              content={({ active, payload }) => {
                const point = payload?.[0]?.payload as PlotPoint | undefined;
                if (!active || !point) return null;
                return (
                  <div className="cmp-tooltip">
                    <strong>{point.profile?.name ?? point.id}</strong>
                    <span>
                      {xMetric.label} <b>{xMetric.format(point.x)}</b>
                    </span>
                    <span>
                      {yMetric.label} <b>{yMetric.format(point.y)}</b>
                    </span>
                  </div>
                );
              }}
            />
            <Scatter data={points} isAnimationActive={false} shape={renderPoint} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
      <footer className="cmp-chart-legend">
        <span>
          <i className="cmp-legend-option" />
          Candidate
        </span>
        <span>
          <Diamond size={12} />
          Profile pick
        </span>
        <span>
          <i className="cmp-legend-selected" />
          Selected preview
        </span>
      </footer>
    </section>
  );
}
