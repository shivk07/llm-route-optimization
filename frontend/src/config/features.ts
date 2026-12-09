/** Opt-in previews. Overrides are public build settings, not credentials. */
export const features = {
  documentUpload: import.meta.env.VITE_DOCUMENT_UPLOAD === "true",
  liveRerouting: import.meta.env.VITE_LIVE_REROUTING === "true",
  roadGeometry: import.meta.env.VITE_ROAD_GEOMETRY === "true",
  modelStatus: import.meta.env.VITE_MODEL_STATUS === "true",
  multiTenant: import.meta.env.VITE_MULTI_TENANT === "true",
} as const;
