import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Map, {
  AttributionControl,
  Layer,
  Marker,
  NavigationControl,
  Source,
  type MapRef,
} from "react-map-gl/maplibre";
import type { LngLatBoundsLike } from "maplibre-gl";
import type { Point } from "../../api/types";
import type { Area } from "../../api/rerouting";
import { mapStyleUrl } from "../../config";
import { maplibre } from "../mapEngine";

export type MapLine = { id: string; points: Point[]; color: string; dashed?: boolean };
export type MapPin = {
  id: string;
  point: Point;
  label: string;
  icon: ReactNode;
  muted?: boolean;
  onClick?: () => void;
};

function geometry(area: Area) {
  const [[w, s], [e, n]] = area;
  const ring: Point[] = [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
    [w, s],
  ];
  const hatch: Point[][] = Array.from({ length: 15 }, (_, i) => {
    const t = (i + 1) / 8;
    const a = Math.max(0, t - 1);
    const b = Math.min(1, t);
    return [
      [w + a * (e - w), s + b * (n - s)],
      [w + b * (e - w), s + a * (n - s)],
    ];
  });
  return { ring, hatch };
}

export function PreviewMap({
  lines = [],
  pins,
  area,
  onPick,
  label,
  focus,
}: {
  lines?: MapLine[];
  pins: MapPin[];
  area?: Area;
  onPick?: (point: Point) => void;
  label: string;
  focus: string;
}) {
  const unique = useId();
  const map = useRef<MapRef>(null);
  const box = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(() => {
    try {
      return !document.createElement("canvas").getContext("webgl2");
    } catch {
      return true;
    }
  });
  const points = [
    ...pins.map(({ point }) => point),
    ...lines.flatMap(({ points }) => points),
    ...(area ?? []),
  ];
  if (!points.length) points.push([-83.05, 39.99]);
  const w = Math.min(...points.map(([x]) => x)) - 0.008;
  const e = Math.max(...points.map(([x]) => x)) + 0.008;
  const s = Math.min(...points.map(([, y]) => y)) - 0.008;
  const n = Math.max(...points.map(([, y]) => y)) + 0.008;
  const bounds = useMemo<LngLatBoundsLike>(
    () => [
      [w, s],
      [e, n],
    ],
    [w, s, e, n],
  );
  useEffect(() => {
    if (!box.current || fallback) return;
    const resize = new ResizeObserver(() => map.current?.resize());
    resize.observe(box.current);
    return () => resize.disconnect();
  }, [fallback]);
  const locate = ([x, y]: Point) => [((x - w) / (e - w)) * 600, ((n - y) / (n - s)) * 380];
  const zone = area ? geometry(area) : undefined;
  const marker = (pin: MapPin) =>
    pin.onClick ? (
      <button
        type="button"
        className="feature-map-pin"
        data-muted={pin.muted}
        title={pin.label}
        aria-label={pin.label}
        onClick={(event) => {
          event.stopPropagation();
          pin.onClick?.();
        }}
      >
        {pin.icon}
      </button>
    ) : (
      <span
        className="feature-map-pin"
        data-muted={pin.muted}
        title={pin.label}
        aria-label={pin.label}
      >
        {pin.icon}
      </span>
    );
  return (
    <div className="map-canvas feature-map" ref={box} aria-label={label}>
      {fallback ? (
        <>
          <svg
            viewBox="0 0 600 380"
            preserveAspectRatio="none"
            className="feature-map-diagram"
            aria-label={label}
          >
            <defs>
              <pattern
                id={unique}
                width="10"
                height="10"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <path d="M0 0V10" stroke="var(--red)" strokeWidth="3" />
              </pattern>
            </defs>
            {zone && (
              <polygon
                points={zone.ring.map((p) => locate(p).join(",")).join(" ")}
                fill={`url(#${unique})`}
                stroke="var(--red)"
                strokeWidth="2"
              />
            )}
            {lines.map((line) => (
              <polyline
                key={line.id}
                points={line.points.map((p) => locate(p).join(",")).join(" ")}
                stroke={line.color}
                fill="none"
                strokeWidth="3"
                strokeDasharray={line.dashed ? "7 5" : undefined}
              />
            ))}
          </svg>
          {onPick && (
            <button
              type="button"
              tabIndex={-1}
              className="feature-map-picker"
              aria-label="Choose position on schematic map"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                if (!event.detail) return;
                onPick([
                  w + ((event.clientX - rect.left) / rect.width) * (e - w),
                  n - ((event.clientY - rect.top) / rect.height) * (n - s),
                ]);
              }}
            />
          )}
          {pins.map((pin) => {
            const [x, y] = locate(pin.point);
            return (
              <div
                key={pin.id}
                className="feature-pin-fallback"
                style={{ left: `${x / 6}%`, top: `${y / 3.8}%` }}
              >
                {marker(pin)}
              </div>
            );
          })}
          <div className="map-credit">Schematic · basemap unavailable</div>
        </>
      ) : (
        <Map
          key={focus}
          ref={map}
          mapLib={maplibre}
          mapStyle={mapStyleUrl}
          cursor={onPick ? "crosshair" : undefined}
          initialViewState={{ bounds, fitBoundsOptions: { padding: 28, maxZoom: 15 } }}
          dragRotate={false}
          scrollZoom={false}
          attributionControl={false}
          onClick={onPick && ((event) => onPick([event.lngLat.lng, event.lngLat.lat]))}
          onError={(event) => {
            if (!map.current?.getMap().isStyleLoaded() && !("tile" in event)) setFallback(true);
          }}
        >
          <NavigationControl position="top-right" showCompass={false} />
          <AttributionControl
            compact
            position="bottom-right"
            customAttribution={
              '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            }
          />
          {zone && (
            <>
              <Source
                id="preview-area"
                type="geojson"
                data={{ type: "Polygon", coordinates: [zone.ring] }}
              >
                <Layer
                  id="preview-area-fill"
                  type="fill"
                  paint={{
                    "fill-color": "#c73536",
                    "fill-opacity": 0.22,
                    "fill-outline-color": "#a32426",
                  }}
                />
              </Source>
              <Source
                id="preview-hatch"
                type="geojson"
                data={{ type: "MultiLineString", coordinates: zone.hatch }}
              >
                <Layer
                  id="preview-hatch-line"
                  type="line"
                  paint={{ "line-color": "#a32426", "line-opacity": 0.65, "line-width": 1.3 }}
                />
              </Source>
            </>
          )}
          {lines
            .filter(({ points }) => points.length > 1)
            .map((line) => (
              <Source
                key={line.id}
                id={`path-${line.id}`}
                type="geojson"
                data={{ type: "LineString", coordinates: line.points }}
              >
                <Layer
                  id={`stroke-${line.id}`}
                  type="line"
                  layout={{ "line-join": "round", "line-cap": "round" }}
                  paint={{
                    "line-color": line.color,
                    "line-width": 3.5,
                    ...(line.dashed && { "line-dasharray": [2, 2] }),
                  }}
                />
              </Source>
            ))}
          {pins.map((pin) => (
            <Marker key={pin.id} longitude={pin.point[0]} latitude={pin.point[1]}>
              {marker(pin)}
            </Marker>
          ))}
        </Map>
      )}
    </div>
  );
}
