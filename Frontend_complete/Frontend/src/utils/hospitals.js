const API = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:8000' : 'https://smart-route-aqi3.onrender.com');
const OSRM = 'https://router.project-osrm.org/route/v1/driving';

const isNum = (v) => Number.isFinite(Number(v));

/** Evenly sample up to `max` [lat, lon] pairs from route waypoints ({lat, lon}). */
export function sampleRoutePoints(waypoints, max = 60) {
  if (!Array.isArray(waypoints)) return [];
  const pts = waypoints
    .map((p) => [Number(p?.lat ?? p?.latitude), Number(p?.lon ?? p?.lng ?? p?.longitude)])
    .filter(([a, b]) => isNum(a) && isNum(b));
  if (pts.length <= max) return pts;
  const step = (pts.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => pts[Math.round(i * step)]);
}

export async function fetchNearbyHospitals(body, signal) {
  const token = localStorage.getItem('arogya_access_token');
  const res = await fetch(`${API}/route/nearby-hospitals`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = 'Could not load hospitals right now.';
    try {
      const err = await res.json();
      if (typeof err.detail === 'string') detail = err.detail;
    } catch {
      /* keep default message */
    }
    throw new Error(detail);
  }
  return res.json();
}

/** Driving route between two {lat, lon} points. Falls back to a straight line. */
export async function fetchRoadRoute(from, to, signal) {
  const straight = { path: [[from.lat, from.lon], [to.lat, to.lon]], distance_km: null, duration_min: null, approximate: true };
  try {
    const res = await fetch(
      `${OSRM}/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson`,
      { signal }
    );
    if (!res.ok) return straight;
    const route = (await res.json())?.routes?.[0];
    if (!route?.geometry?.coordinates?.length) return straight;
    return {
      path: route.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
      distance_km: route.distance / 1000,
      duration_min: route.duration / 60,
      approximate: false,
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return straight;
  }
}

export function formatKm(km) {
  if (km == null || Number.isNaN(km)) return '–';
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km < 100 ? km.toFixed(1) : Math.round(km)} km`;
}

export function formatMinutes(min) {
  if (min == null || Number.isNaN(min)) return '–';
  const m = Math.max(1, Math.round(min));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}

export function directionsUrl(from, to) {
  const o = from ? `&origin=${from.lat},${from.lon}` : '';
  return `https://www.google.com/maps/dir/?api=1${o}&destination=${to.lat},${to.lon}&travelmode=driving`;
}
