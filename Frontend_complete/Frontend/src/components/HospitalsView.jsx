import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MapContainer as LeafletMap,
  TileLayer,
  Polyline,
  Marker,
  Popup,
  CircleMarker,
  Tooltip,
  useMap,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '../hospitals.css';
import {
  fetchNearbyHospitals,
  fetchRoadRoute,
  sampleRoutePoints,
  formatKm,
  formatMinutes,
  directionsUrl,
} from '../utils/hospitals';

const RADIUS_OPTIONS = {
  radius: [2, 5, 10, 20],
  route: [1, 2, 5, 10],
};
const DEFAULT_RADIUS = { radius: 5, route: 2 };

const hospitalIcon = (selected, emergency) =>
  L.divIcon({
    className: 'hv-pin-wrap',
    html: `<span class="hv-pin${selected ? ' is-selected' : ''}${emergency ? ' is-emergency' : ''}">+</span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -16],
  });

function FitTo({ points, signature }) {
  const map = useMap();
  useEffect(() => {
    map.invalidateSize();
    if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 15 });
    else if (points.length === 1) map.setView(points[0], 13);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, signature]);
  return null;
}

const readCoords = (c) => {
  if (!c) return null;
  const lat = Number(c.latitude ?? c.lat);
  const lon = Number(c.longitude ?? c.lng ?? c.lon);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
};

const SORTS = {
  along: { label: 'Along the route', fn: (a, b) => a.along_route_km - b.along_route_km, routeOnly: true },
  nearest: { label: 'Nearest first', fn: (a, b) => a.distance_km - b.distance_km },
  off_route: { label: 'Closest to route', fn: (a, b) => a.off_route_km - b.off_route_km, routeOnly: true },
  name: { label: 'Name A–Z', fn: (a, b) => a.name.localeCompare(b.name) },
};

function Kpi({ icon, tone, label, value, sub }) {
  return (
    <div className="hv-kpi">
      <span className={`hv-kpi-icon tone-${tone}`} aria-hidden="true">{icon}</span>
      <div>
        <span className="hv-kpi-label">{label}</span>
        <strong className="hv-kpi-value">{value}</strong>
        {sub && <span className="hv-kpi-sub" title={sub}>{sub}</span>}
      </div>
    </div>
  );
}

function SkeletonList() {
  return (
    <div className="hv-list" aria-hidden="true">
      {[0, 1, 2, 3].map((i) => (
        <div className="hv-item hv-skeleton" key={i}>
          <span className="hv-sk-block hv-sk-rank" />
          <div className="hv-sk-lines">
            <span className="hv-sk-block" style={{ width: '60%' }} />
            <span className="hv-sk-block" style={{ width: '85%' }} />
            <span className="hv-sk-block" style={{ width: '40%' }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function HospitalsView({ routeData, selectedRouteIndex = 0, userCoords, onPlanRoute, theme }) {
  const selectedRoute = useMemo(() => {
    if (!routeData) return null;
    return routeData.all_routes?.[selectedRouteIndex] || routeData.recommended_route || routeData.all_routes?.[0] || null;
  }, [routeData, selectedRouteIndex]);

  const routePoints = useMemo(() => sampleRoutePoints(selectedRoute?.waypoints, 60), [selectedRoute]);
  const hasRoute = routePoints.length >= 2;
  const gps = readCoords(userCoords);

  const [preferredMode, setPreferredMode] = useState(hasRoute ? 'route' : 'radius');
  const mode = preferredMode === 'route' && hasRoute ? 'route' : 'radius';
  const [radius, setRadius] = useState(DEFAULT_RADIUS[hasRoute ? 'route' : 'radius']);
  const [emergencyOnly, setEmergencyOnly] = useState(false);
  const [sortKey, setSortKey] = useState(hasRoute ? 'along' : 'nearest');
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);

  const [state, setState] = useState({ status: 'idle', data: null, error: '' });
  const [selectedId, setSelectedId] = useState(null);
  const [path, setPath] = useState(null);
  const [pathBusy, setPathBusy] = useState(false);
  const itemRefs = useRef({});

  // A new route should bring the user back to the "along route" view.
  const routeSignature = hasRoute ? `${routePoints.length}:${routePoints[0]}:${routePoints[routePoints.length - 1]}` : '';
  useEffect(() => {
    if (hasRoute) {
      setPreferredMode('route');
      setRadius(DEFAULT_RADIUS.route);
      setSortKey('along');
    } else {
      setPreferredMode('radius');
      setRadius(DEFAULT_RADIUS.radius);
      setSortKey('nearest');
    }
  }, [routeSignature]); // eslint-disable-line react-hooks/exhaustive-deps

  const origin = mode === 'route' ? { lat: routePoints[0][0], lon: routePoints[0][1] } : gps;
  const destination = mode === 'route' ? { lat: routePoints[routePoints.length - 1][0], lon: routePoints[routePoints.length - 1][1] } : null;
  const originKey = origin ? `${origin.lat.toFixed(4)},${origin.lon.toFixed(4)}` : '';

  const switchMode = (next) => {
    if (next === mode) return;
    setPreferredMode(next);
    setRadius(DEFAULT_RADIUS[next]);
    setSortKey(next === 'route' ? 'along' : 'nearest');
    setSelectedId(null);
  };

  // ── load hospitals ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!origin) {
      setState({ status: 'idle', data: null, error: '' });
      return undefined;
    }
    const ctrl = new AbortController();
    setState((s) => ({ status: 'loading', data: s.data, error: '' }));
    fetchNearbyHospitals(
      {
        latitude: origin.lat,
        longitude: origin.lon,
        radius_km: radius,
        limit: mode === 'route' ? 20 : 15,
        emergency_only: emergencyOnly,
        route_points: mode === 'route' ? routePoints : undefined,
      },
      ctrl.signal
    )
      .then((data) => {
        setState({ status: 'ready', data, error: '' });
        const nearest = [...data.hospitals].sort((a, b) => a.distance_km - b.distance_km)[0];
        setSelectedId((current) => (data.hospitals.some((h) => h.id === current) ? current : nearest?.id ?? null));
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setState({ status: 'error', data: null, error: err.message });
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originKey, mode, radius, emergencyOnly, routeSignature, reload]);

  const hospitals = state.data?.hospitals ?? [];
  const selected = hospitals.find((h) => h.id === selectedId) || null;

  // ── road route from source to the selected hospital ──────────────────────
  useEffect(() => {
    if (!selected || !origin) {
      setPath(null);
      return undefined;
    }

    const fallbackLine = {
      path: [
        [origin.lat, origin.lon],
        [selected.latitude, selected.longitude],
      ],
      distance_km: selected.distance_km,
      duration_min: selected.duration_min,
      approximate: true,
    };

    setPath(fallbackLine);
    const ctrl = new AbortController();
    setPathBusy(true);

    fetchRoadRoute(origin, { lat: selected.latitude, lon: selected.longitude }, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        if (res && Array.isArray(res.path) && res.path.length >= 2) {
          setPath(res);
        } else {
          setPath(fallbackLine);
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setPath(fallbackLine);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setPathBusy(false);
      });

    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, originKey]);

  // ── derived lists & KPIs ─────────────────────────────────────────────────
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorter = (SORTS[sortKey] && (!SORTS[sortKey].routeOnly || mode === 'route') ? SORTS[sortKey] : SORTS.nearest).fn;
    return hospitals
      .filter((h) => !q || h.name.toLowerCase().includes(q) || (h.address || '').toLowerCase().includes(q))
      .sort(sorter);
  }, [hospitals, query, sortKey, mode]);

  const kpis = useMemo(() => {
    if (!hospitals.length) return null;
    const nearest = hospitals.reduce((a, b) => (a.distance_km <= b.distance_km ? a : b));
    const emergencyCount = hospitals.filter((h) => h.emergency).length;
    const closest = mode === 'route' ? hospitals.reduce((a, b) => (a.off_route_km <= b.off_route_km ? a : b)) : null;
    const avg = hospitals.reduce((sum, h) => sum + h.distance_km, 0) / hospitals.length;
    return { nearest, emergencyCount, closest, avg };
  }, [hospitals, mode]);

  const mapPoints = useMemo(() => {
    const pts = [];
    if (origin) pts.push([origin.lat, origin.lon]);
    if (selected) pts.push([selected.latitude, selected.longitude]);
    if (mode === 'route') pts.push(...routePoints);
    visible.forEach((h) => pts.push([h.latitude, h.longitude]));
    return pts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [originKey, mode, routeSignature, visible, selectedId]);

  const fitSignature = `${originKey}|${mode}|${state.data ? state.data.count : 'x'}|${emergencyOnly}|${radius}|${selectedId || ''}`;

  const choose = (id, scroll = false) => {
    setSelectedId(id);
    if (scroll) itemRefs.current[id]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const cartoKey = import.meta.env.VITE_CARTO_API_KEY;
  const tileUrl =
    theme === 'dark' && cartoKey
      ? `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${cartoKey}`
      : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

  const routeLabel = routeData?.source && routeData?.destination ? `${routeData.source} → ${routeData.destination}` : 'your selected route';
  const subtitle = !origin
    ? 'Turn on location access or plan a route to see hospitals.'
    : mode === 'route'
      ? `Within ${radius} km of ${routeLabel}`
      : `Within ${radius} km of your current location`;

  // ── render ───────────────────────────────────────────────────────────────
  return (
    <div className="hv-root">
      <section className="hv-toolbar widget-card">
        <div className="hv-title">
          <span className="hv-title-icon" aria-hidden="true">🏥</span>
          <div>
            <h2>Nearby Hospitals</h2>
            <p>{subtitle}</p>
          </div>
        </div>

        <div className="hv-controls">
          <div className="hv-seg" role="group" aria-label="Search area">
            <button type="button" className="hv-seg-btn" aria-pressed={mode === 'radius'} onClick={() => switchMode('radius')}>
              📍 Around me
            </button>
            <button
              type="button"
              className="hv-seg-btn"
              aria-pressed={mode === 'route'}
              disabled={!hasRoute}
              title={hasRoute ? '' : 'Plan a route first'}
              onClick={() => switchMode('route')}
            >
              🧭 Along my route
            </button>
          </div>

          <label className="hv-field">
            <span>{mode === 'route' ? 'Corridor' : 'Radius'}</span>
            <select value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
              {RADIUS_OPTIONS[mode].map((r) => (
                <option key={r} value={r}>{r} km</option>
              ))}
            </select>
          </label>

          <label className="hv-toggle" title="Only hospitals mapped with an emergency department in OpenStreetMap">
            <input type="checkbox" checked={emergencyOnly} onChange={(e) => setEmergencyOnly(e.target.checked)} />
            <span className="hv-toggle-track" aria-hidden="true" />
            <span>Emergency-tagged only</span>
          </label>

          <button type="button" className="hv-icon-btn" onClick={() => setReload((n) => n + 1)} disabled={!origin || state.status === 'loading'} aria-label="Refresh hospitals" title="Refresh">
            ↻
          </button>
        </div>
      </section>

      {!origin && (
        <section className="hv-state widget-card">
          <span className="hv-state-icon" aria-hidden="true">📡</span>
          <h3>We need a starting point</h3>
          <p>Allow location access in your browser, or plan a route and we will show hospitals along it.</p>
          {onPlanRoute && (
            <button type="button" className="hv-btn hv-btn-primary" onClick={onPlanRoute}>Plan a route</button>
          )}
        </section>
      )}

      {origin && (
        <>
          <div className="hv-kpis">
            <Kpi icon="🏥" tone="red" label="Hospitals found" value={state.status === 'loading' && !state.data ? '…' : hospitals.length} sub={mode === 'route' ? 'along this route' : `within ${radius} km`} />
            <Kpi icon="⏱" tone="green" label="Nearest" value={kpis ? formatKm(kpis.nearest.distance_km) : '–'} sub={kpis ? `${kpis.nearest.name} · ${formatMinutes(kpis.nearest.duration_min)}` : ''} />
            <Kpi icon="🚑" tone="amber" label="Emergency-tagged" value={kpis ? kpis.emergencyCount : '–'} sub="with emergency dept." />
            {mode === 'route' ? (
              <Kpi icon="↔" tone="blue" label="Closest to route" value={kpis ? formatKm(kpis.closest.off_route_km) : '–'} sub={kpis ? kpis.closest.name : ''} />
            ) : (
              <Kpi icon="∅" tone="blue" label="Average distance" value={kpis ? formatKm(kpis.avg) : '–'} sub="by road" />
            )}
          </div>

          {state.status === 'error' && (
            <section className="hv-state widget-card" role="alert">
              <span className="hv-state-icon" aria-hidden="true">⚠️</span>
              <h3>Could not load hospitals</h3>
              <p>{state.error}</p>
              <button type="button" className="hv-btn hv-btn-primary" onClick={() => setReload((n) => n + 1)}>Try again</button>
            </section>
          )}

          {state.status !== 'error' && (
            <div className="hv-grid">
              <section className="hv-map-card widget-card">
                <div className="hv-map">
                  <LeafletMap center={[origin.lat, origin.lon]} zoom={12} style={{ width: '100%', height: '100%' }}>
                    <TileLayer attribution="&copy; OpenStreetMap contributors, &copy; CARTO" url={tileUrl} />
                    <FitTo points={mapPoints} signature={fitSignature} />

                    {path && Array.isArray(path.path) && path.path.length >= 2 && (
                      <Polyline
                        key={`selected-path-${selected?.id || 'none'}`}
                        positions={path.path}
                        pathOptions={{
                          color: '#2563eb',
                          weight: 6,
                          opacity: 0.95,
                          dashArray: path.approximate ? '6 8' : undefined,
                        }}
                      />
                    )}

                    <CircleMarker center={[origin.lat, origin.lon]} radius={9} pathOptions={{ color: '#ffffff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }}>
                      <Tooltip direction="top" offset={[0, -8]}>{mode === 'route' ? 'Source (Route start)' : 'Source (You are here)'}</Tooltip>
                    </CircleMarker>

                    {destination && (
                      <CircleMarker center={[destination.lat, destination.lon]} radius={9} pathOptions={{ color: '#ffffff', weight: 3, fillColor: '#059669', fillOpacity: 1 }}>
                        <Tooltip direction="top" offset={[0, -8]}>Destination</Tooltip>
                      </CircleMarker>
                    )}

                    {visible.map((h) => {
                      const isSelected = h.id === selectedId;
                      return (
                        <Marker
                          key={h.id}
                          position={[h.latitude, h.longitude]}
                          icon={hospitalIcon(isSelected, h.emergency)}
                          zIndexOffset={isSelected ? 1000 : 0}
                          eventHandlers={{ click: () => choose(h.id, true) }}
                        >
                          <Popup>
                            <strong>{h.name}</strong>
                            <br />
                            {formatKm(h.distance_km)} · {formatMinutes(h.duration_min)} by road
                          </Popup>
                          {isSelected && (
                            <Tooltip permanent direction="top" offset={[0, -14]}>
                              {h.name}
                            </Tooltip>
                          )}
                        </Marker>
                      );
                    })}
                  </LeafletMap>

                  {state.status === 'loading' && <div className="hv-map-loading"><span className="hv-spinner" />Finding hospitals…</div>}
                </div>

                <div className="hv-route-strip">
                  {selected ? (
                    <>
                      <div className="hv-route-info">
                        <span className="hv-route-label">Route to</span>
                        <strong title={selected.name}>{selected.name}</strong>
                        <span className="hv-route-meta">
                          {pathBusy
                            ? 'Calculating route…'
                            : path && !path.approximate
                              ? `${formatKm(path.distance_km)} · ${formatMinutes(path.duration_min)}`
                              : `${formatKm(selected.distance_km)} · ${formatMinutes(selected.duration_min)}`}
                          {mode === 'route' ? ' from route start' : ' from you'}
                          {path?.approximate && ' (direct line shown)'}
                        </span>
                      </div>
                      <a
                        className="hv-btn hv-btn-ghost"
                        href={directionsUrl(origin, { lat: selected.latitude, lon: selected.longitude })}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        External map ↗
                      </a>
                    </>
                  ) : (
                    <span className="hv-route-hint">Click any hospital to show the route from source to that hospital on the map.</span>
                  )}
                </div>
              </section>

              <section className="hv-list-card widget-card">
                <div className="hv-list-head">
                  <input
                    type="search"
                    className="hv-search"
                    placeholder="Search by name or area"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    aria-label="Search hospitals"
                  />
                  <select className="hv-sort" value={SORTS[sortKey]?.routeOnly && mode !== 'route' ? 'nearest' : sortKey} onChange={(e) => setSortKey(e.target.value)} aria-label="Sort hospitals">
                    {Object.entries(SORTS)
                      .filter(([, s]) => !s.routeOnly || mode === 'route')
                      .map(([key, s]) => (
                        <option key={key} value={key}>{s.label}</option>
                      ))}
                  </select>
                </div>

                {state.status === 'loading' && !state.data && <SkeletonList />}

                {state.data && visible.length === 0 && (
                  <div className="hv-empty">
                    <span aria-hidden="true">🔍</span>
                    <p>
                      {hospitals.length
                        ? 'No hospitals match your search.'
                        : emergencyOnly
                          ? 'No emergency-tagged hospitals here. Try turning that filter off or widening the search.'
                          : `No hospitals found within ${radius} km. Try a wider ${mode === 'route' ? 'corridor' : 'radius'}.`}
                    </p>
                  </div>
                )}

                {visible.length > 0 && (
                  <ul className="hv-list" aria-live="polite">
                    {visible.map((h, index) => {
                      const active = h.id === selectedId;
                      return (
                        <li
                          key={h.id}
                          ref={(el) => { itemRefs.current[h.id] = el; }}
                          className={`hv-item${active ? ' is-selected' : ''}`}
                          tabIndex={0}
                          onClick={() => choose(h.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              choose(h.id);
                            }
                          }}
                        >
                          <span className="hv-rank">{index + 1}</span>
                          <div className="hv-item-body">
                            <div className="hv-item-top">
                              <h4 title={h.name}>{h.name}</h4>
                              <span className="hv-dist">{formatKm(h.distance_km)}</span>
                            </div>
                            <div className="hv-badges">
                              {h.emergency && <span className="hv-badge hv-badge-emergency">Emergency</span>}
                              {h.ownership && <span className="hv-badge hv-badge-muted">{h.ownership}</span>}
                              <span className="hv-eta">⏱ {formatMinutes(h.duration_min)}</span>
                            </div>
                            {h.address && <p className="hv-addr">{h.address}</p>}
                            {mode === 'route' && (
                              <p className="hv-route-detail">
                                {formatKm(h.along_route_km)} from start · {formatKm(h.off_route_km)} off route
                              </p>
                            )}
                            <div className="hv-actions">
                              <button type="button" className="hv-btn hv-btn-primary" onClick={(e) => { e.stopPropagation(); choose(h.id, true); }}>
                                Show route on map
                              </button>
                              {h.phone && (
                                <a className="hv-btn hv-btn-ghost" href={`tel:${h.phone}`} onClick={(e) => e.stopPropagation()}>
                                  📞 Call
                                </a>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          )}

          <p className="hv-note">
            <strong>In an emergency, call 112</strong> (or 108 for an ambulance in most states) instead of driving yourself.
            Hospital data comes from OpenStreetMap contributors and may be incomplete, so confirm emergency services by phone.
            {state.data?.distance_source !== 'road' && state.data ? ' Road distances are estimates right now.' : ''}
          </p>
        </>
      )}
    </div>
  );
}

export default HospitalsView;

