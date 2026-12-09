import { routes } from "../mocks/workspace";
import type { Point, Trip } from "./types";

export type Area = [Point, Point];
export type Blockage = { area: Area; reason: string; minutes: number; vehicles: string[] };
export type BlockageRequest = { id: string; location: string; tripId?: string };
export type Detour = {
  tripId: string;
  before: Point[];
  after: Point[];
  risk: string[];
  miles: number;
  minutes: number;
};
export type Reroute = {
  label: string;
  changes: Detour[];
  miles: number;
  minutes: number;
  cost: number;
  co2: number;
  risk: number;
};
export type AcceptedDetour = { blockage: Blockage; option: Reroute };

export function reportedClosure(message: string) {
  const match = message.match(
    /\b(?:road(?:way)?\s+(?:(?:is|was)\s+)?(?:closed|blocked)|(?:road\s+)?(?:closure|blockage))\s+(?:near|at|by|on)\s+([^\r\n!?;]{2,120})/i,
  );
  const location = match?.[1]
    .split(/,\s*(?:can|could|please|reroute)\b/i)[0]
    .trim()
    .replace(/[.,]+$/, "");
  return location || undefined;
}

const mix = (a: Point, b: Point, t: number): Point => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];
const distance = (a: Point, b: Point) => Math.hypot((a[0] - b[0]) * 53, (a[1] - b[1]) * 69);
const miles = (path: Point[]) => path.slice(1).reduce((sum, p, i) => sum + distance(path[i], p), 0);

export function tripMapData(trip: Trip) {
  const route = routes[trip.id === "TRP-320" ? 0 : trip.id === "TRP-321" ? 1 : 2];
  const stops = route.stops.slice(0, trip.total);
  const next = stops[trip.delivered];
  const previous = stops[trip.delivered - 1]?.coordinates ?? route.line[0];
  const position = next ? mix(previous, next.coordinates, 0.4) : previous;
  return {
    stops,
    next,
    position,
    remaining: next
      ? [position, ...stops.slice(trip.delivered).map((stop) => stop.coordinates), route.line[0]]
      : [position],
  };
}

export function areaBetween(a: Point, b: Point): Area {
  const center = mix(a, b, 0.5);
  const dx = Math.max(Math.abs(a[0] - b[0]) / 2, 0.0018);
  const dy = Math.max(Math.abs(a[1] - b[1]) / 2, 0.0014);
  return [
    [center[0] - dx, center[1] - dy],
    [center[0] + dx, center[1] + dy],
  ];
}

export function estimateArea(trip: Trip, near?: string): Area {
  const { next, stops, position } = tripMapData(trip);
  const term = near?.toLowerCase().trim();
  const match =
    term &&
    stops
      .slice(trip.delivered)
      .find(
        ({ name, address }) =>
          name.toLowerCase().includes(term) || address.toLowerCase().includes(term),
      );
  const point = match ? match.coordinates : next ? mix(position, next.coordinates, 0.65) : position;
  return areaBetween(point, point);
}

export function snapToPath(point: Point, path: Point[]) {
  let closest = point;
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const denominator = dx * dx + dy * dy;
    if (!denominator) continue;
    const t = Math.max(
      0,
      Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / denominator),
    );
    const candidate = mix(a, b, t);
    const offset = distance(point, candidate);
    if (offset < best) {
      best = offset;
      closest = candidate;
    }
  }
  return closest;
}

function contains([[x1, y1], [x2, y2]]: Area, [x, y]: Point) {
  return x >= x1 && x <= x2 && y >= y1 && y <= y2;
}

function intersects(a: Point, b: Point, area: Area) {
  let low = 0;
  let high = 1;
  for (const axis of [0, 1] as const) {
    const delta = b[axis] - a[axis];
    const min = area[0][axis];
    const max = area[1][axis];
    if (!delta) {
      if (a[axis] < min || a[axis] > max) return false;
      continue;
    }
    const t1 = (min - a[axis]) / delta;
    const t2 = (max - a[axis]) / delta;
    low = Math.max(low, Math.min(t1, t2));
    high = Math.min(high, Math.max(t1, t2));
    if (low > high) return false;
  }
  return true;
}

function around(start: Point, end: Point, area: Area, north: boolean): Point[] {
  if (!intersects(start, end, area)) return [end];
  const [[w, s], [e, n]] = area;
  const padding = 0.002;
  const points: Point[] = [
    start,
    end,
    [w - padding, n + padding],
    [e + padding, n + padding],
    [w - padding, s - padding],
    [e + padding, s - padding],
  ];
  const costs = [0, Infinity, Infinity, Infinity, Infinity, Infinity];
  const parents = points.map(() => -1);
  const visited = new Set<number>();
  while (visited.size < points.length) {
    const next = costs.reduce(
      (best, cost, i) => (!visited.has(i) && (best < 0 || cost < costs[best]) ? i : best),
      -1,
    );
    if (next === 1 || !Number.isFinite(costs[next])) break;
    visited.add(next);
    points.forEach((point, i) => {
      if (visited.has(i) || intersects(points[next], point, area)) return;
      const bias = i >= 2 && (north ? i >= 4 : i <= 3) ? 4 : 0;
      const cost = costs[next] + distance(points[next], point) + bias;
      if (cost < costs[i]) {
        costs[i] = cost;
        parents[i] = next;
      }
    });
  }
  const detour: Point[] = [];
  for (let i = 1; i > 0 && parents[i] !== -1; i = parents[i]) detour.unshift(points[i]);
  return detour;
}

export function simulateReroutes(trips: Trip[], blockage: Blockage): Reroute[] {
  if (!blockage.reason.trim() || !Number.isFinite(blockage.minutes) || blockage.minutes < 1)
    return [];
  const options = [true, false].map((north) => {
    const changes = trips.flatMap((trip): Detour[] => {
      if (trip.status === "Completed" || !blockage.vehicles.includes(trip.id)) return [];
      const { stops, position, remaining } = tripMapData(trip);
      if (
        contains(blockage.area, position) ||
        !remaining.slice(1).some((p, i) => intersects(remaining[i], p, blockage.area))
      )
        return [];
      const pending = stops.slice(trip.delivered);
      const risk = pending
        .filter((stop) => contains(blockage.area, stop.coordinates))
        .map(({ name }) => name);
      const after: Point[] = [position];
      for (const stop of pending) {
        if (!contains(blockage.area, stop.coordinates))
          after.push(...around(after.at(-1)!, stop.coordinates, blockage.area, north));
      }
      const depot = remaining.at(-1)!;
      if (!contains(blockage.area, depot))
        after.push(...around(after.at(-1)!, depot, blockage.area, north));
      if (after.length < 2) return [];
      const delta = miles(after) - miles(remaining);
      const minutes = Math.round(delta * 3 + 5 + risk.length * 4);
      if (minutes >= 8 && pending[0] && !risk.includes(pending[0].name)) risk.push(pending[0].name);
      return [{ tripId: trip.id, before: remaining, after, risk, miles: delta, minutes }];
    });
    const delta = changes.reduce((sum, change) => sum + change.miles, 0);
    const minutes = changes.reduce((sum, change) => sum + change.minutes, 0);
    return {
      label: north ? "North bypass" : "South bypass",
      changes,
      miles: delta,
      minutes,
      cost: delta * 2.4 + minutes * 0.6,
      co2: delta * 1.12,
      risk: changes.reduce((sum, change) => sum + change.risk.length, 0),
    };
  });
  return options.filter(
    (option, i) =>
      option.changes.length &&
      (i === 0 || JSON.stringify(option.changes) !== JSON.stringify(options[0].changes)),
  );
}
