import {
  Building2,
  ChevronDown,
  Cross,
  Crosshair,
  Factory,
  House,
  Layers3,
  Minus,
  Plus,
  Store,
  Warehouse,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Map, { Layer, Marker, Source, type MapRef } from "react-map-gl/maplibre";
import type { LngLatBoundsLike, StyleSpecification } from "maplibre-gl";
import type { DeliveryRoute, Plan, Stop, StopKind } from "../api/types";
import { displayRoute } from "../api/roadGeometry";
import { mapStyleUrl } from "../config";
import { features } from "../config/features";
import { maplibre } from "./mapEngine";
import { Badge, Button, Menu, MenuItem } from "./ui/primitives";

// Route series are told apart by stroke pattern, not hue: sign yellow stays reserved for wayfinding.
export const routeColors = { teal: "#0b0b0b", blue: "#55595f", violet: "#2f3d57" };
const routeColorsDark = { teal: "#f4f4f4", blue: "#a9adb3", violet: "#9fb0d0" };
const routeDash = { teal: [1, 0], blue: [2, 1.4], violet: [0.6, 1.4] };
const stopLegend: Record<StopKind, { label: string; icon: typeof Warehouse }> = {
  distribution: { label: "Distribution centre", icon: Building2 },
  store: { label: "Store", icon: Store },
  pharmacy: { label: "Pharmacy", icon: Cross },
  industrial: { label: "Industrial", icon: Factory },
  residential: { label: "Residential", icon: House },
};
const defaultBounds: LngLatBoundsLike = [
  [-83.214, 39.937],
  [-82.774, 40.089],
];
type MapPlan = Pick<Plan, "region" | "routes" | "depot">;

const blankStyle = (dark: boolean): StyleSpecification => ({
  version: 8,
  sources: {},
  layers: [
    {
      id: "ground",
      type: "background",
      paint: { "background-color": dark ? "#202933" : "#eef1f2" },
    },
  ],
});

function supportsMap() {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

function MarkerButton({
  stop,
  route,
  number,
  onClick,
}: {
  stop: Stop;
  route: DeliveryRoute;
  number: number;
  onClick: () => void;
}) {
  const { icon: Icon, label } = stopLegend[stop.kind];
  return (
    <button
      type="button"
      className={`map-stop ${stop.atRisk ? "map-stop-risk" : ""}`}
      aria-label={`${route.name}, stop ${number}: ${stop.name}, ${label}${stop.atRisk ? ", at risk" : ""}`}
      style={{ "--marker": routeColors[route.color] } as React.CSSProperties}
      title={`${stop.name} · ${stop.eta}`}
      onClick={onClick}
    >
      <Icon size={12} aria-hidden="true" />
      <span className="map-stop-number">{number}</span>
    </button>
  );
}

export function RouteMap({
  plan,
  selected,
  onSelect,
  dark,
  onStop,
  preview,
}: {
  plan: MapPlan;
  selected: string;
  onSelect?: (id: string) => void;
  dark: boolean;
  onStop: (route: DeliveryRoute, stop: Stop) => void;
  preview?: { label: string; details: ReactNode };
}) {
  const map = useRef<MapRef>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [roads, setRoads] = useState(true);
  const [markers, setMarkers] = useState(true);
  const [mapAvailable, setMapAvailable] = useState(supportsMap);
  const [fallbackZoom, setFallbackZoom] = useState(1);
  const style = useMemo(() => (roads ? mapStyleUrl : blankStyle(dark)), [dark, roads]);
  useEffect(() => {
    if (!mapAvailable || !canvas.current) return;
    const observer = new ResizeObserver(() => map.current?.resize());
    observer.observe(canvas.current);
    return () => observer.disconnect();
  }, [mapAvailable]);
  const visible = useMemo(
    () => (selected === "all" ? plan.routes : plan.routes.filter((route) => route.id === selected)),
    [plan.routes, selected],
  );
  const bounds = useMemo<LngLatBoundsLike>(() => {
    if (selected === "all" || !visible.length) return defaultBounds;
    const points = visible.flatMap(
      (route) => displayRoute(route, plan.depot, features.roadGeometry).coordinates,
    );
    return [
      [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1]))],
      [Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))],
    ];
  }, [selected, visible, plan.depot]);
  const fit = useCallback(
    (duration = 400) => {
      map.current?.fitBounds(bounds, {
        padding: { top: 20, bottom: 20, left: 48, right: 48 },
        maxZoom: 12,
        duration,
      });
    },
    [bounds],
  );
  const isPreview = !!preview;
  useEffect(() => {
    if (isPreview) fit(window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 260);
  }, [fit, isPreview]);
  const lineData = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: visible.map((route) => ({
        type: "Feature" as const,
        properties: { color: (dark ? routeColorsDark : routeColors)[route.color], dash: route.color },
        geometry: {
          type: "LineString" as const,
          coordinates: displayRoute(route, plan.depot, features.roadGeometry).coordinates,
        },
      })),
    }),
    [visible, plan.depot],
  );
  const approximate = visible.some(
    (route) => displayRoute(route, plan.depot, features.roadGeometry).approximate,
  );

  return (
    <section className="card map-card" aria-labelledby="map-heading">
      <div className="section-head">
        <div>
          <h2 id="map-heading">{preview ? "Route preview" : "Route overview"}</h2>
          <p>
            {plan.region} <span className="inline-dot" />{" "}
            {visible.reduce((count, route) => count + route.stops.length, 0)} stops
          </p>
          {visible.length > 0 && (
            <Badge className="map-path-label">
              {approximate ? "Approximate path" : "Road geometry · demo"}
            </Badge>
          )}
        </div>
        <div className="section-actions">
          {preview ? (
            <Badge tone="regulatory">{preview.label}</Badge>
          ) : (
            onSelect && (
              <Menu
                label="Filter routes"
                trigger={
                  <Button size="sm" variant="outline">
                    {visible.length === 1 && selected !== "all" ? visible[0].name : "All routes"}{" "}
                    <ChevronDown size={14} />
                  </Button>
                }
              >
                <MenuItem checked={selected === "all"} onSelect={() => onSelect("all")}>
                  All routes
                </MenuItem>
                {plan.routes.map((route) => (
                  <MenuItem
                    key={route.id}
                    checked={route.id === selected}
                    onSelect={() => onSelect(route.id)}
                  >
                    <span className={`route-dot ${route.color}`} />
                    {route.name}
                  </MenuItem>
                ))}
              </Menu>
            )
          )}
          <Menu
            label="Map layers"
            trigger={
              <Button
                size="icon"
                variant="outline"
                className="small-icon"
                aria-label="Map layers"
                title="Map layers"
              >
                <Layers3 size={16} />
              </Button>
            }
          >
            <MenuItem
              checked={roads && mapAvailable}
              disabled={!mapAvailable}
              onSelect={() => setRoads(!roads)}
            >
              Roads and labels
            </MenuItem>
            <MenuItem checked={markers} onSelect={() => setMarkers(!markers)}>
              Stop markers
            </MenuItem>
          </Menu>
        </div>
      </div>
      <div className="map-canvas" ref={canvas}>
        {mapAvailable ? (
          <Map
            key={selected}
            ref={map}
            mapLib={maplibre}
            initialViewState={{
              bounds,
              fitBoundsOptions: {
                padding: { top: 19, bottom: 19, left: 48, right: 48 },
                maxZoom: 12,
              },
            }}
            mapStyle={style}
            attributionControl={false}
            scrollZoom={false}
            dragRotate={false}
            touchPitch={false}
            maxZoom={16}
            minZoom={7}
            onError={(event) => {
              if (!map.current?.getMap().isStyleLoaded() && !("tile" in event))
                setMapAvailable(false);
            }}
            onLoad={(event) => {
              event.target.touchZoomRotate.disableRotation();
            }}
          >
            <Source id="delivery-routes" type="geojson" data={lineData}>
              <Layer
                id="route-outline"
                type="line"
                layout={{ "line-cap": "round", "line-join": "round" }}
                paint={{
                  "line-color": dark ? "#1b2630" : "#fff",
                  "line-width": 7,
                  "line-opacity": 0.94,
                }}
              />
              <Layer
                id="route-color"
                type="line"
                layout={{ "line-cap": "round", "line-join": "round" }}
                filter={["==", ["get", "dash"], "teal"]}
                paint={{ "line-color": ["get", "color"], "line-width": 3.5 }}
              />
              <Layer
                id="route-color-dashed"
                type="line"
                layout={{ "line-join": "round" }}
                filter={["==", ["get", "dash"], "blue"]}
                paint={{ "line-color": ["get", "color"], "line-width": 3.5, "line-dasharray": routeDash.blue }}
              />
              <Layer
                id="route-color-dotted"
                type="line"
                layout={{ "line-cap": "round", "line-join": "round" }}
                filter={["==", ["get", "dash"], "violet"]}
                paint={{ "line-color": ["get", "color"], "line-width": 3.5, "line-dasharray": routeDash.violet }}
              />
            </Source>
            <Marker longitude={plan.depot[0]} latitude={plan.depot[1]}>
              <span className="depot-marker" title="Alder Freight depot">
                <Warehouse size={13} />
              </span>
            </Marker>
            {markers &&
              visible.flatMap((route) =>
                route.stops.map((stop, index) => (
                  <Marker
                    key={stop.id}
                    longitude={stop.coordinates[0]}
                    latitude={stop.coordinates[1]}
                  >
                    <MarkerButton
                      stop={stop}
                      route={route}
                      number={index + 1}
                      onClick={() => onStop(route, stop)}
                    />
                  </Marker>
                )),
              )}
          </Map>
        ) : (
          <FallbackMap
            plan={plan}
            routes={visible}
            markers={markers}
            zoom={fallbackZoom}
            onStop={onStop}
          />
        )}
        <div className="map-controls">
          <div className="map-buttons">
            <button
              aria-label="Zoom in"
              title="Zoom in"
              onClick={() =>
                mapAvailable
                  ? map.current?.zoomIn({ duration: 220 })
                  : setFallbackZoom((z) => Math.min(z + 0.2, 2))
              }
            >
              <Plus size={17} />
            </button>
            <button
              aria-label="Zoom out"
              title="Zoom out"
              onClick={() =>
                mapAvailable
                  ? map.current?.zoomOut({ duration: 220 })
                  : setFallbackZoom((z) => Math.max(z - 0.2, 0.6))
              }
            >
              <Minus size={17} />
            </button>
          </div>
          <div className="map-buttons">
            <button
              aria-label="Fit routes to map"
              title="Fit routes to map"
              onClick={() => (mapAvailable ? fit() : setFallbackZoom(1))}
            >
              <Crosshair size={16} />
            </button>
          </div>
        </div>
        {roads && mapAvailable && (
          <div className="map-credit">
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
              © OpenStreetMap
            </a>{" "}
            <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">
              OpenFreeMap
            </a>{" "}
            <a href="https://openmaptiles.org/" target="_blank" rel="noreferrer">
              © OpenMapTiles
            </a>
          </div>
        )}
        {!mapAvailable && <div className="map-credit">Basemap unavailable · route diagram</div>}
        {!plan.routes.length && (
          <div className="map-empty">Run optimization to show routes here.</div>
        )}
      </div>
      <div className="map-legend" aria-label="Map legend">
        {plan.routes.map((route) =>
          onSelect && !preview ? (
            <button
              key={route.id}
              aria-pressed={selected === route.id}
              onClick={() => onSelect(selected === route.id ? "all" : route.id)}
              title={`Filter ${route.name}`}
            >
              <i className={`route-line ${route.color}`} />
              {route.name}
            </button>
          ) : (
            <span key={route.id}>
              <i className={`route-line ${route.color}`} />
              {route.name}
            </span>
          ),
        )}
        <span className="legend-depot">
          <Warehouse size={13} /> Depot
        </span>
        {Object.values(stopLegend).map(({ label, icon: Icon }) => (
          <span key={label}>
            <Icon size={12} />
            {label}
          </span>
        ))}
        {plan.routes.some((route) => route.stops.some((stop) => stop.atRisk)) && (
          <span className="legend-risk">
            <i /> At risk
          </span>
        )}
      </div>
      {preview?.details}
    </section>
  );
}

function FallbackMap({
  plan,
  routes,
  markers,
  zoom,
  onStop,
}: {
  plan: MapPlan;
  routes: DeliveryRoute[];
  markers: boolean;
  zoom: number;
  onStop: (route: DeliveryRoute, stop: Stop) => void;
}) {
  const paths = routes.map((route) => ({
    route,
    ...displayRoute(route, plan.depot, features.roadGeometry),
  }));
  const points = [plan.depot, ...paths.flatMap(({ coordinates }) => coordinates)];
  const minX = Math.min(...points.map(([x]) => x));
  const maxX = Math.max(...points.map(([x]) => x));
  const minY = Math.min(...points.map(([, y]) => y));
  const maxY = Math.max(...points.map(([, y]) => y));
  const longitudeScale = Math.cos((((minY + maxY) / 2) * Math.PI) / 180);
  const scale =
    Math.min(
      510 / Math.max((maxX - minX) * longitudeScale, 0.01),
      325 / Math.max(maxY - minY, 0.01),
    ) * zoom;
  const position = ([x, y]: [number, number]) => [
    300 + (x - (minX + maxX) / 2) * longitudeScale * scale,
    210 - (y - (minY + maxY) / 2) * scale,
  ];
  return (
    <svg
      className="map-fallback"
      viewBox="0 0 600 420"
      preserveAspectRatio="xMidYMid meet"
      aria-label="Columbus delivery route map"
    >
      {paths.map(({ route, coordinates }) => {
        const points = coordinates.map((point) => position(point).join(",")).join(" ");
        return (
          <g key={route.id} fill="none" strokeLinejoin="round" strokeLinecap="round">
            <polyline points={points} stroke="var(--card)" strokeWidth="7" />
            <polyline points={points} stroke={routeColors[route.color]} strokeWidth="3.5" />
          </g>
        );
      })}
      {markers &&
        routes.flatMap((route) =>
          route.stops.map((stop, index) => {
            const [x, y] = position(stop.coordinates);
            return (
              <foreignObject key={stop.id} x={x - 13} y={y - 17} width="32" height="34">
                <MarkerButton
                  stop={stop}
                  route={route}
                  number={index + 1}
                  onClick={() => onStop(route, stop)}
                />
              </foreignObject>
            );
          }),
        )}
      <foreignObject
        x={position(plan.depot)[0] - 12}
        y={position(plan.depot)[1] - 12}
        width="24"
        height="24"
      >
        <span className="depot-marker" title="Alder Freight depot">
          <Warehouse size={13} />
        </span>
      </foreignObject>
    </svg>
  );
}
