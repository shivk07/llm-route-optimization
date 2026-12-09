import * as maplibre from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";

// Vite moves the dependency bundle away from its default sibling worker URL.
maplibre.setWorkerUrl(new URL(workerUrl, window.location.href).href);

export { maplibre };
