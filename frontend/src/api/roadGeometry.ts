import type { DeliveryRoute, Point } from "./types";

export type RoadGeometry =
  | { type: "LineString"; coordinates: Point[] }
  | { encodedPolyline: string };

function decodePolyline(encoded: string): Point[] {
  let index = 0;
  let lat = 0;
  let lng = 0;
  const read = () => {
    let value = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length || shift > 25) throw new Error("Invalid polyline");
      byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) throw new Error("Invalid polyline");
      value |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  const points: Point[] = [];
  while (index < encoded.length) {
    lat += read();
    lng += read();
    points.push([lng / 1e5, lat / 1e5]);
  }
  return points;
}

export function displayRoute(route: DeliveryRoute, depot: Point, roadGeometry: boolean) {
  const geometry = roadGeometry ? route.roadGeometry : undefined;
  if (geometry) {
    try {
      const coordinates =
        "encodedPolyline" in geometry
          ? decodePolyline(geometry.encodedPolyline)
          : geometry.coordinates;
      if (
        coordinates.length >= 2 &&
        coordinates.every(([lng, lat]) => Math.abs(lng) <= 180 && Math.abs(lat) <= 90)
      ) {
        return { coordinates, approximate: false };
      }
    } catch {
      // An invalid preview fixture should still render the stop sequence.
    }
  }
  return {
    coordinates: [depot, ...route.stops.map((stop) => stop.coordinates), depot],
    approximate: true,
  };
}
