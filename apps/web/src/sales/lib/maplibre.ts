import "maplibre-gl/dist/maplibre-gl.css";

/** Loads the map library with the map page only, from our own server. */
export async function loadMapLibre(): Promise<void> {
  window.maplibregl ??= (await import("maplibre-gl")).default;
}
