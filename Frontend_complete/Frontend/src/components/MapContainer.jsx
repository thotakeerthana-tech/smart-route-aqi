import React, { useEffect, useMemo, useState } from 'react';
import { MapContainer as LeafletMap, TileLayer, Polyline, Marker, Popup, CircleMarker, Tooltip, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useTraffic, TrafficLayers, TrafficOverlay } from './TrafficControl';
import { buildAqiSegments, checkpointAqis, findPeakPoint } from '../utils/aqiSegments';

// Fix default Leaflet marker icon paths in Vite/Webpack builds
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
});

function getAqiColor(aqi) {
  const val = Number(aqi);
  if (Number.isNaN(val)) return '#3b82f6';
  if (val <= 50) return '#10b981';   // Good
  if (val <= 100) return '#f59e0b';  // Moderate
  return '#ef4444';                  // Unhealthy
}

function getRouteAqi(route) {
  if (!route || typeof route !== 'object') return null;
  return (
    route.route_aqi_score ??
    route.aqi_score ??
    route.average_live_aqi ??
    route.average_model_predicted_aqi ??
    route.avg_aqi ??
    route.aqi ??
    route.aqi_category?.score ??
    null
  );
}

/**
 * Normalizes a single point (including nested objects/arrays) into [lat, lng] if valid.
 */
function normalizePoint(pt) {
  if (!pt) return null;

  if (Array.isArray(pt) && pt.length >= 2) {
    const a = Number(pt[0]);
    const b = Number(pt[1]);
    if (Number.isNaN(a) || Number.isNaN(b)) return null;

    if (Math.abs(a) > 60 && Math.abs(b) <= 60) {
      return [b, a];
    }
    if (Math.abs(a) > 90 && Math.abs(b) <= 90) {
      return [b, a];
    }
    return [a, b];
  }

  if (typeof pt === 'object') {
    const lat = Number(
      pt.lat ??
        pt.latitude ??
        pt.location?.lat ??
        pt.location?.latitude ??
        pt.coords?.lat ??
        pt.coords?.latitude
    );
    const lng = Number(
      pt.lng ??
        pt.lon ??
        pt.longitude ??
        pt.location?.lng ??
        pt.location?.lon ??
        pt.location?.longitude ??
        pt.coords?.lng ??
        pt.coords?.lon ??
        pt.coords?.longitude
    );
    if (!Number.isNaN(lat) && !Number.isNaN(lng)) {
      return [lat, lng];
    }

    if (Array.isArray(pt.coordinates)) {
      return normalizePoint(pt.coordinates);
    }
    if (Array.isArray(pt.location?.coordinates)) {
      return normalizePoint(pt.location.coordinates);
    }
  }

  return null;
}

/**
 * Extracts an array of [lat, lng] points from a route object.
 */
function extractRoutePositions(route) {
  if (!route || typeof route !== 'object') return [];

  const candidates = [
    route.coordinates,
    route.route_coordinates,
    route.path,
    route.polyline,
    route.geometry?.coordinates,
    Array.isArray(route.geometry) ? route.geometry : null,
    route.waypoints,
    route.waypoint_live_observations,
  ];

  for (const rawList of candidates) {
    if (Array.isArray(rawList) && rawList.length > 0) {
      const pts = rawList.map(normalizePoint).filter(Boolean);
      if (pts.length > 0) return pts;
    }
  }

  const pointArrays = [route.waypoint_aqi, route.waypoint_predictions, route.points, route.samples];
  for (const arr of pointArrays) {
    if (Array.isArray(arr) && arr.length > 0) {
      const pts = arr.map(normalizePoint).filter(Boolean);
      if (pts.length > 0) return pts;
    }
  }

  return [];
}

/**
 * Snaps a list of [lat, lng] waypoints to actual roads using OSRM.
 * Falls back to raw positions if OSRM is unreachable or points < 2.
 */
async function snapPositionsToRoad(positions) {
  if (!Array.isArray(positions) || positions.length < 2) {
    return positions || [];
  }

  const maxWaypoints = 25;
  let waypoints = positions;
  if (positions.length > maxWaypoints) {
    const step = (positions.length - 1) / (maxWaypoints - 1);
    waypoints = Array.from({ length: maxWaypoints }, (_, i) => positions[Math.round(i * step)]);
  }

  const coordParam = waypoints.map(([lat, lng]) => `${lng},${lat}`).join(';');
  const url = `https://router.project-osrm.org/route/v1/driving/${coordParam}?overview=full&geometries=geojson`;

  try {
    const res = await fetch(url);
    if (!res.ok) return positions;
    const data = await res.json();
    const coords = data?.routes?.[0]?.geometry?.coordinates;
    if (Array.isArray(coords) && coords.length >= 2) {
      return coords.map(([lng, lat]) => [lat, lng]);
    }
  } catch (err) {
    console.warn('OSRM road snap fallback to raw route points:', err);
  }

  return positions;
}

function FitBoundsController({ allPositions, selectedPositions, userCoords }) {
  const map = useMap();

  useEffect(() => {
    map.invalidateSize();

    const targetPts =
      allPositions && allPositions.length >= 2
        ? allPositions
        : selectedPositions && selectedPositions.length > 0
          ? selectedPositions
          : null;

    if (targetPts && targetPts.length >= 2) {
      const bounds = L.latLngBounds(targetPts);
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 });
      return;
    }

    if (targetPts && targetPts.length === 1) {
      map.setView(targetPts[0], 12);
      return;
    }

    if (userCoords?.lat && userCoords?.lng) {
      map.setView([Number(userCoords.lat), Number(userCoords.lng)], 11);
    }
  }, [map, allPositions, selectedPositions, userCoords]);

  return null;
}

export const MapContainer = ({
  routeData,
  selectedRouteIndex = 0,
  onSelectRoute,
  userCoords,
}) => {
  const [snappedByIndex, setSnappedByIndex] = useState({});

  const routesList = useMemo(() => {
    if (!routeData || typeof routeData !== 'object') return [];
    if (Array.isArray(routeData.all_routes) && routeData.all_routes.length > 0) {
      return routeData.all_routes;
    }
    if (Array.isArray(routeData.routes) && routeData.routes.length > 0) {
      return routeData.routes;
    }
    if (routeData.recommended_route && typeof routeData.recommended_route === 'object') {
      return [routeData.recommended_route];
    }
    return [];
  }, [routeData]);

  const rawParsedRoutes = useMemo(() => {
    return routesList.map((r, idx) => {
      const positions = extractRoutePositions(r);
      const aqi = getRouteAqi(r);
      return {
        index: idx,
        raw: r,
        positions,
        aqi,
        color: getAqiColor(aqi),
      };
    });
  }, [routesList]);

  useEffect(() => {
    let cancelled = false;

    if (rawParsedRoutes.length === 0) {
      setSnappedByIndex({});
      return;
    }

    (async () => {
      const nextSnapped = {};
      for (const route of rawParsedRoutes) {
        if (route.positions.length >= 2) {
          // Only snap primary route (index 0) to roads so secondary detour paths keep their distinct shape
          if (route.index === 0) {
            nextSnapped[route.index] = await snapPositionsToRoad(route.positions);
          } else {
            nextSnapped[route.index] = route.positions;
          }
          if (cancelled) return;
        } else {
          nextSnapped[route.index] = route.positions;
        }
      }
      if (!cancelled) {
        setSnappedByIndex(nextSnapped);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [rawParsedRoutes]);

  const parsedRoutes = useMemo(() => {
    return rawParsedRoutes.map((route) => ({
      ...route,
      positions: snappedByIndex[route.index] || route.positions,
    }));
  }, [rawParsedRoutes, snappedByIndex]);

  const activeRoute = parsedRoutes[selectedRouteIndex] || parsedRoutes[0] || null;

  const activeSegments = useMemo(
    () => (activeRoute ? buildAqiSegments(activeRoute.positions, checkpointAqis(activeRoute.raw)) : []),
    [activeRoute]
  );
  const activePeak = useMemo(() => (activeRoute ? findPeakPoint(activeRoute.raw) : null), [activeRoute]);

  const allPositions = useMemo(() => {
    return parsedRoutes.flatMap((r) => r.positions);
  }, [parsedRoutes]);

  const defaultCenter = useMemo(() => {
    if (activeRoute?.positions?.[0]) return activeRoute.positions[0];
    if (userCoords?.lat && userCoords?.lng) return [Number(userCoords.lat), Number(userCoords.lng)];
    return [18.4386, 79.1288]; // Telangana fallback
  }, [activeRoute, userCoords]);

  const traffic = useTraffic({
    routeKey: `${routeData?.source}|${routeData?.destination}|${routeData?.start_time}|${activeRoute?.index}`,
    positions: activeRoute?.positions,
    durationSeconds: routesList[activeRoute?.index]?.duration_seconds,
    departure: routeData?.start_time,
  });

  const startPoint = activeRoute?.positions?.[0] || null;
  const endPoint =
    activeRoute?.positions && activeRoute.positions.length > 1
      ? activeRoute.positions[activeRoute.positions.length - 1]
      : null;

  return (
    <div style={{ width: '100%', height: '500px', minHeight: '380px', position: 'relative' }}>
      <LeafletMap
        center={defaultCenter}
        zoom={8}
        style={{ width: '100%', height: '100%', zIndex: 1 }}
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        <FitBoundsController
          allPositions={allPositions}
          selectedPositions={activeRoute?.positions}
          userCoords={userCoords}
        />

        {/* Traffic highlights sit under the route lines */}
        <TrafficLayers open={traffic.open} data={traffic.data} selected={traffic.selected} select={traffic.select} />

        {/* Render non-selected routes first */}
        {parsedRoutes.map((route) => {
          if (!route.positions || route.positions.length < 2) return null;
          const isSelected = activeRoute && route.index === activeRoute.index;
          if (isSelected) return null;

          return (
            <Polyline
              key={`route-bg-${route.index}`}
              positions={route.positions}
              pathOptions={{
                color: '#6366f1',
                weight: 4,
                opacity: 0.75,
                dashArray: '6 6',
              }}
              eventHandlers={{
                click: () => onSelectRoute && onSelectRoute(route.index),
              }}
            />
          );
        })}

        {/* Render selected route prominently on top, coloured by AQI along the way */}
        {activeRoute && activeRoute.positions.length >= 2 && (
          (activeSegments.length > 0 ? activeSegments : [{ color: activeRoute.color, positions: activeRoute.positions }]).map((seg, i) => (
            <Polyline
              key={`route-active-${activeRoute.index}-${i}`}
              positions={seg.positions}
              pathOptions={{
                color: seg.color,
                weight: 6,
                opacity: 0.95,
              }}
            />
          ))
        )}

        {/* Peak pollution checkpoint on the selected route */}
        {activePeak && Number.isFinite(Number(activePeak.latitude)) && Number.isFinite(Number(activePeak.longitude)) && (
          <CircleMarker
            center={[Number(activePeak.latitude), Number(activePeak.longitude)]}
            radius={11}
            pathOptions={{ color: '#ef4444', weight: 3, fillColor: '#ef4444', fillOpacity: 0.3 }}
          >
            <Tooltip permanent direction="top" offset={[0, -8]}>
              Peak AQI {Math.round(activePeak.aqi)}
            </Tooltip>
          </CircleMarker>
        )}

        {startPoint && (
          <Marker position={startPoint}>
            <Popup>
              <strong>Start</strong>
              {routeData?.source ? `: ${routeData.source}` : ''}
            </Popup>
          </Marker>
        )}

        {endPoint && (
          <Marker position={endPoint}>
            <Popup>
              <strong>Destination</strong>
              {routeData?.destination ? `: ${routeData.destination}` : ''}
            </Popup>
          </Marker>
        )}
      </LeafletMap>
      <TrafficOverlay {...traffic} />
    </div>
  );
};

export default MapContainer;

