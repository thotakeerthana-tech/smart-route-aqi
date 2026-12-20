import React, { useEffect, useRef, useState } from 'react';
import { TileLayer, Polyline, Marker, Popup, Tooltip, useMap } from 'react-leaflet';
import L from 'leaflet';
import { useLanguage } from '../context/LanguageContext';

const API = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:8000' : 'https://smart-route-aqi3.onrender.com');
const CACHE_MS = 3 * 60 * 1000;

export const LEVEL_COLOR = { light: '#10b981', moderate: '#f59e0b', heavy: '#ef4444' };

const evenly = (items, n) => {
  if (items.length <= n) return items;
  const step = (items.length - 1) / (n - 1);
  return Array.from({ length: n }, (_, i) => items[Math.round(i * step)]);
};

/** Loads traffic details for the selected route the first time the Traffic option is opened. */
export function useTraffic({ routeKey, positions, durationSeconds, departure }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(-1);
  const [state, setState] = useState({ status: 'idle', data: null });
  const cache = useRef({});

  useEffect(() => { setSelected(-1); }, [routeKey, open]);

  useEffect(() => {
    if (!open || !positions || positions.length < 2) return undefined;
    const hit = cache.current[routeKey];
    if (hit && Date.now() - hit.at < CACHE_MS) {
      setState({ status: 'done', data: hit.data });
      return undefined;
    }
    const ctrl = new AbortController();
    setState({ status: 'loading', data: null });
    fetch(`${API}/route/traffic`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        points: evenly(positions, 150),
        duration_seconds: durationSeconds || null,
        departure: departure || null,
      }),
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        cache.current[routeKey] = { at: Date.now(), data };
        setState({ status: 'done', data });
      })
      .catch((err) => { if (err.name !== 'AbortError') setState({ status: 'error', data: null }); });
    return () => ctrl.abort();
  }, [open, routeKey]);

  return { open, toggle: () => setOpen((v) => !v), close: () => setOpen(false), selected, select: setSelected, ...state };
}

const KIND_ICON = {
  accident: '💥', jam: '🚗', road_closed: '⛔', lane_closed: '🚧', road_works: '🚧', broken_down: '🔧',
  dangerous: '⚠️', fog: '🌫️', rain: '🌧️', ice: '🧊', wind: '💨', flooding: '🌊', other: '⚠️', estimate: '🚦',
};

const iconCache = {};
function pin(kind, level, big, selected, estimated) {
  const key = `${kind}|${level}|${big}|${selected}|${estimated}`;
  if (!iconCache[key]) {
    const size = (big ? 38 : 30) + (selected ? 8 : 0);
    iconCache[key] = L.divIcon({
      className: '',
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
      html: `<div style="width:${size}px;height:${size}px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:${Math.round(size * 0.55)}px;background:#fff;border:${big ? 4 : 3}px ${estimated ? 'dashed' : 'solid'} ${LEVEL_COLOR[level]};box-shadow:0 0 0 ${selected ? 5 : 0}px rgba(37,99,235,.55),0 2px 8px rgba(0,0,0,.45)">${KIND_ICON[kind] || '⚠️'}</div>`,
    });
  }
  return iconCache[key];
}

const isBig = (s) => s.accident || s.level === 'heavy';

function FlyTo({ target }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo([target.lat, target.lon], Math.max(map.getZoom(), 12), { duration: 0.8 });
  }, [target, map]);
  return null;
}

/** Map layers: live traffic-flow colours, jam/incident stretches and clear pins for accidents and heavy traffic. */
export function TrafficLayers({ open, data, selected, select }) {
  if (!open || !data) return null;
  let labelled = 0;
  return (
    <>
      {data.tiles && (
        <TileLayer key="traffic-flow" url={`${API}/route/traffic/tiles/{z}/{x}/{y}.png`} opacity={0.85} zIndex={5} attribution="Traffic © TomTom" />
      )}
      {selected >= 0 && data.stretches[selected] && <FlyTo target={data.stretches[selected]} />}
      {data.stretches.map((s, i) => (
        s.path?.length > 1 && (
          <Polyline
            key={`line-${i}`}
            positions={s.path}
            pathOptions={{ color: LEVEL_COLOR[s.level], weight: i === selected ? 16 : 12, opacity: 0.6, lineCap: 'round', dashArray: s.estimated ? '2 12' : undefined }}
            eventHandlers={{ click: () => select(i) }}
          />
        )
      ))}
      {data.stretches.map((s, i) => {
        const showLabel = i === selected || (isBig(s) && labelled++ < 8);
        const text = `${s.label}${s.road ? ` · ${s.road}` : ''}${s.delayMin ? ` · +${s.delayMin} min` : ''}`;
        return (
          <Marker
            key={`pin-${i}`}
            position={[s.lat, s.lon]}
            icon={pin(s.kind, s.level, isBig(s), i === selected, !!s.estimated)}
            zIndexOffset={s.accident ? 1000 : isBig(s) ? 500 : 0}
            eventHandlers={{ click: () => select(i) }}
          >
            <Tooltip permanent={showLabel} direction="top" offset={[0, -(isBig(s) ? 20 : 16)]}>{text}</Tooltip>
            <Popup>
              <strong>{s.label}</strong>
              {s.estimated ? ' (estimated)' : ''}<br />
              {s.road && <>{s.road}<br /></>}
              {(s.from || s.to) && <>{s.from}{s.from && s.to ? ' → ' : ''}{s.to}<br /></>}
              {s.detail && <>{s.detail}<br /></>}
              km {s.fromKm}{s.toKm > s.fromKm ? `–${s.toKm}` : ''}
              {s.lengthKm ? ` · ${s.lengthKm} km long` : ''}
              {s.speedKmh ? ` · ${s.speedKmh} km/h` : ''}
              {s.delayMin ? ` · +${s.delayMin} min` : ''}
              {s.since ? <><br />since {new Date(s.since).toLocaleString()}</> : null}
            </Popup>
          </Marker>
        );
      })}
    </>
  );
}

const fmt = (min) => {
  if (min == null) return '–';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60} min`;
};

const hourLabel = (h) => `${h % 12 || 12} ${h % 24 < 12 ? 'am' : 'pm'}`;

const card = { flex: '1 1 45%', background: '#f3f4f6', borderRadius: 8, padding: '6px 8px' };

/** The "Traffic" button and, once clicked, the traffic details panel. */
export function TrafficOverlay({ open, toggle, close, status, data, selected, select }) {
  const { t } = useLanguage();
  const levelLabel = data && {
    light: t('traffic.level_light', 'Light traffic'),
    moderate: t('traffic.level_moderate', 'Moderate traffic'),
    heavy: t('traffic.level_heavy', 'Heavy traffic'),
  }[data.level];

  return (
    <>
      <button
        type="button"
        onClick={toggle}
        aria-pressed={open}
        style={{
          position: 'absolute', top: 12, right: 12, zIndex: 1000, cursor: 'pointer', fontWeight: 700,
          padding: '8px 14px', borderRadius: 999, border: '1px solid #10b981', fontSize: 13,
          background: open ? '#10b981' : '#fff', color: open ? '#fff' : '#065f46', boxShadow: '0 2px 8px rgba(0,0,0,.3)',
        }}
      >
        🚦 {t('traffic.button', 'Traffic')}
      </button>

      {open && (
        <div
          style={{
            position: 'absolute', top: 54, right: 12, zIndex: 1000, width: 'min(330px, calc(100% - 24px))',
            maxHeight: 'calc(100% - 66px)', overflowY: 'auto', background: '#fff', color: '#111827',
            borderRadius: 12, boxShadow: '0 8px 28px rgba(0,0,0,.4)', padding: 12, fontSize: 13,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <b style={{ flex: 1 }}>🚦 {t('traffic.title', 'Traffic on this route')}</b>
            <button type="button" aria-label="Close" onClick={close} style={{ border: 0, background: 'transparent', cursor: 'pointer', fontSize: 16 }}>✕</button>
          </div>

          {status === 'loading' && <div>{t('traffic.loading', 'Checking traffic…')}</div>}
          {status === 'error' && <div style={{ color: '#b91c1c' }}>{t('traffic.error', 'Could not load traffic details. Please try again.')}</div>}

          {status === 'done' && data && (
            <>
              <div style={{ display: 'inline-block', padding: '3px 10px', borderRadius: 999, color: '#fff', fontWeight: 700, background: LEVEL_COLOR[data.level], marginBottom: 6 }}>
                {levelLabel}
              </div>
              <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 8 }}>
                {data.live ? `● ${t('traffic.live_source', 'Live traffic data')}` : `○ ${t('traffic.estimate_source', 'Estimated from typical traffic patterns')}`}
                {data.note ? ` · ${data.note}` : ''}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                <div style={card}><div style={{ fontSize: 11, color: '#6b7280' }}>{t('traffic.normal_time', 'Normal drive time')}</div><b>{fmt(data.freeFlowMin)}</b></div>
                <div style={card}><div style={{ fontSize: 11, color: '#6b7280' }}>{t('traffic.with_traffic', 'With traffic')}</div><b>{fmt(data.withTrafficMin)}</b></div>
                <div style={card}><div style={{ fontSize: 11, color: '#6b7280' }}>{t('traffic.extra_delay', 'Extra delay')}</div><b style={{ color: data.delayMin > 0 ? '#b45309' : '#047857' }}>+{fmt(data.delayMin)}</b></div>
                <div style={card}><div style={{ fontSize: 11, color: '#6b7280' }}>{t('traffic.avg_speed', 'Average speed')}</div><b>{data.avgSpeedKmh} km/h</b></div>
              </div>

              {!data.live && (
                <div style={{ marginBottom: 8, padding: 8, borderRadius: 8, background: '#fffbeb', color: '#92400e', fontSize: 12 }}>
                  ⚠️ {t('traffic.need_live', 'Exact accident and jam locations need live traffic data. The server needs a TomTom key to turn it on.')}
                </div>
              )}

              <div style={{ fontWeight: 700, marginBottom: 2 }}>{t('traffic.stretches', 'Slow stretches and incidents')} ({data.stretches.length})</div>
              {data.stretches.length > 0 && (
                <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 4 }}>
                  {t('traffic.tap_hint', 'Tap an item to see it on the map')} · 💥 · 🚗 · ⛔ · 🚧
                </div>
              )}
              {data.stretches.length === 0 && (
                <div style={{ color: '#6b7280', marginBottom: 8 }}>{t('traffic.no_stretches', 'No major slowdowns on this route right now.')}</div>
              )}
              {data.stretches.map((s, i) => (
                <button
                  type="button"
                  key={i}
                  onClick={() => select(i)}
                  style={{
                    display: 'flex', gap: 8, padding: '7px 6px', width: '100%', textAlign: 'left', cursor: 'pointer',
                    border: 0, borderTop: '1px solid #e5e7eb', color: 'inherit', font: 'inherit',
                    background: i === selected ? '#dbeafe' : 'transparent', borderRadius: 6,
                  }}
                >
                  <span style={{ fontSize: 18, flex: 'none' }}>{KIND_ICON[s.kind] || '⚠️'}</span>
                  <div style={{ minWidth: 0 }}>
                    <b style={{ color: LEVEL_COLOR[s.level] }}>{s.label}</b>
                    {s.estimated ? ` · ${t('traffic.estimated', 'Estimated')}` : ''}
                    {s.road ? <span style={{ color: '#374151' }}> · {s.road}</span> : null}
                    <div style={{ color: '#4b5563' }}>
                      km {s.fromKm}{s.toKm > s.fromKm ? `–${s.toKm}` : ''}
                      {s.speedKmh ? ` · ${s.speedKmh} km/h` : ''}
                      {s.delayMin ? ` · +${s.delayMin} ${t('traffic.min', 'min')}` : ''}
                    </div>
                    {(s.detail || s.from || s.to) && (
                      <div style={{ color: '#6b7280', fontSize: 12 }}>
                        {s.detail}{s.detail && (s.from || s.to) ? ' · ' : ''}{s.from}{s.from && s.to ? ' → ' : ''}{s.to}
                      </div>
                    )}
                  </div>
                </button>
              ))}

              {data.hourlyDelayMin && (
                <div style={{ marginTop: 8 }}>
                  <div style={{ fontWeight: 700, marginBottom: 4 }}>🕗 {t('traffic.busy_times', 'Busiest times to leave on this route')}</div>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 44 }}>
                    {data.hourlyDelayMin.map((v, h) => {
                      const peak = Math.max(...data.hourlyDelayMin, 1);
                      const busy = data.busyWindows.some(([a, b]) => h >= a && h < b);
                      return (
                        <div
                          key={h}
                          title={`${hourLabel(h)} · +${v} ${t('traffic.min', 'min')}`}
                          style={{
                            flex: 1, height: `${Math.max(8, (v / peak) * 100)}%`, borderRadius: 2,
                            background: h === data.departureHour ? '#2563eb' : busy ? LEVEL_COLOR.heavy : LEVEL_COLOR.light,
                          }}
                        />
                      );
                    })}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#6b7280' }}>
                    <span>12 am</span><span>6 am</span><span>12 pm</span><span>6 pm</span><span>11 pm</span>
                  </div>
                  {data.busyWindows.length > 0 ? (
                    <div style={{ marginTop: 4, color: '#4b5563' }}>
                      {data.busyWindows.map(([a, b]) => `${hourLabel(a)}–${hourLabel(b)}`).join(', ')}
                    </div>
                  ) : (
                    <div style={{ marginTop: 4, color: '#4b5563' }}>{t('traffic.clear', 'Traffic on this route hardly changes through the day.')}</div>
                  )}
                  {data.bestSavingMin >= 3 && (
                    <div style={{ marginTop: 2, color: '#047857', fontWeight: 600 }}>
                      {t('traffic.best_time', 'Best time to leave')}: {hourLabel(data.bestHour)} · {t('traffic.saves', 'saves about')} {data.bestSavingMin} {t('traffic.min', 'min')}
                    </div>
                  )}
                </div>
              )}

              {data.tiles && (
                <div style={{ display: 'flex', gap: 10, marginTop: 8, fontSize: 11 }}>
                  <span style={{ color: LEVEL_COLOR.light }}>● {t('traffic.legend_free', 'Free flow')}</span>
                  <span style={{ color: LEVEL_COLOR.moderate }}>● {t('traffic.legend_slow', 'Slow')}</span>
                  <span style={{ color: LEVEL_COLOR.heavy }}>● {t('traffic.legend_jam', 'Jam')}</span>
                </div>
              )}

              {data.level !== 'light' && (
                <div style={{ marginTop: 8, padding: 8, borderRadius: 8, background: '#ecfdf5', color: '#065f46' }}>
                  {t('traffic.health_tip', 'Slow traffic means more exhaust fumes. Keep windows closed and use recirculated air.')}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
