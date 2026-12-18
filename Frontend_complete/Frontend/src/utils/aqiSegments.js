// Helpers for colouring a route by air quality and finding its peak checkpoint.

export function aqiColor(aqi) {
  const v = Number(aqi);
  if (Number.isNaN(v)) return '#3b82f6';
  if (v <= 50) return '#10b981';   // Good
  if (v <= 100) return '#f59e0b';  // Moderate
  if (v <= 150) return '#f97316';  // Unhealthy for Sensitive Groups
  if (v <= 200) return '#ef4444';  // Unhealthy
  return '#b91c1c';                // Very Unhealthy / Hazardous
}

/**
 * One AQI value per sampled checkpoint along a route.
 * Prefers the backend's `checkpoint_aqi`; otherwise takes the higher of the model
 * prediction and the live estimate (the same rule the backend uses for the route score).
 */
export function checkpointAqis(route) {
  if (!route) return [];
  if (Array.isArray(route.checkpoint_aqi) && route.checkpoint_aqi.length) {
    return route.checkpoint_aqi.map(Number);
  }
  const pred = Array.isArray(route.waypoint_model_predicted_aqi) ? route.waypoint_model_predicted_aqi : [];
  const live = Array.isArray(route.waypoint_live_aqi) ? route.waypoint_live_aqi : [];
  return pred.map((p, i) => Math.round(Math.max(Number(p) || 0, Number(live[i]) || 0)));
}

/**
 * Splits a road line (array of [lat, lng]) into consecutive coloured chunks.
 * Each vertex takes the AQI of the checkpoint nearest to it along the route, and
 * neighbouring vertices with the same colour are merged into one polyline.
 * Returns [{ color, aqi, positions }].
 */
export function buildAqiSegments(positions, aqis) {
  if (!Array.isArray(positions) || positions.length < 2 || !Array.isArray(aqis) || aqis.length === 0) {
    return [];
  }
  const n = positions.length;
  const m = aqis.length;
  const segments = [];
  let current = null;

  for (let k = 0; k < n; k += 1) {
    const ci = Math.min(m - 1, Math.round((k / Math.max(n - 1, 1)) * (m - 1)));
    const aqi = aqis[ci];
    const color = aqiColor(aqi);
    if (!current || current.color !== color) {
      // Share the boundary vertex so the coloured chunks join without gaps
      if (current) current.positions.push(positions[k]);
      current = { color, aqi, positions: [positions[k]] };
      segments.push(current);
    } else {
      current.positions.push(positions[k]);
    }
  }
  return segments.filter((s) => s.positions.length >= 2);
}

/** Peak checkpoint {checkpoint, latitude, longitude, aqi}, from the backend or computed. */
export function findPeakPoint(route) {
  if (!route) return null;
  if (route.peak_point && Number.isFinite(Number(route.peak_point.aqi))) return route.peak_point;
  const aqis = checkpointAqis(route);
  const obs = Array.isArray(route.waypoint_live_observations) ? route.waypoint_live_observations : [];
  if (!aqis.length) return null;
  let peak = 0;
  aqis.forEach((a, i) => { if (a > aqis[peak]) peak = i; });
  const o = obs[peak];
  return {
    checkpoint: peak + 1,
    latitude: o?.latitude ?? null,
    longitude: o?.longitude ?? null,
    aqi: aqis[peak],
  };
}
