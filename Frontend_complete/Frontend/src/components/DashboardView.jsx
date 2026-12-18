import React, { useState, useEffect, useMemo } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { RoutePlannerForm } from './RoutePlannerForm';
import { MapContainer } from './MapContainer';
import { RouteResults } from './RouteResults';
import { HospitalsView } from './HospitalsView';
import { FeedbackPage } from './FeedbackPage';
import { analyzeTimingAndExposure } from '../utils/timingExposure';
import '../user_portal.css';

const API_BASE_URL = import.meta.env.VITE_API_URL || (import.meta.env.DEV ? 'http://localhost:8000' : 'https://smart-route-aqi3.onrender.com');

/* ── 24-Hour Forecast Area Chart ─────────────────────────────────────────── */
function ForecastAreaChart({ data }) {
  const pointsData = data && data.length > 0 ? data : [
    { time: '12a', aqi: 42 },
    { time: '3a', aqi: 38 },
    { time: '6a', aqi: 52 },
    { time: '9a', aqi: 85 },
    { time: '12p', aqi: 110 },
    { time: '3p', aqi: 135 },
    { time: '6p', aqi: 95 },
    { time: '9p', aqi: 70 },
    { time: 'Now', aqi: 87 }
  ];

  const W = 620, H = 200, P = 36;
  const maxVal = Math.max(...pointsData.map(d => d.aqi), 160);

  const coords = pointsData.map((d, i) => {
    const x = P + (i / (pointsData.length - 1)) * (W - P * 2);
    const y = H - P - (d.aqi / maxVal) * (H - P * 2);
    return [x, y];
  });

  const linePath = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
  const areaPath = linePath + ` L ${coords[coords.length - 1][0]} ${H - P} L ${coords[0][0]} ${H - P} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', overflow: 'visible' }}>
      <defs>
        <linearGradient id="forecastFillGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#10b981" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
        </linearGradient>
      </defs>

      {[0, 40, 80, 120, 160].map((val, i) => {
        const y = H - P - (val / maxVal) * (H - P * 2);
        return (
          <g key={i}>
            <line x1={P} y1={y} x2={W - P} y2={y} stroke="var(--user-border)" strokeWidth="1" strokeDasharray="4 4" />
            <text x={P - 8} y={y + 4} fontSize="10" textAnchor="end" fill="var(--user-text-sub)">{val}</text>
          </g>
        );
      })}

      <path d={areaPath} fill="url(#forecastFillGrad)" />
      <path d={linePath} fill="none" stroke="#10b981" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />

      {coords.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="4" fill="#10b981" stroke="#ffffff" strokeWidth="2" />
      ))}

      {pointsData.map((d, i) => {
        const x = P + (i / (pointsData.length - 1)) * (W - P * 2);
        return (
          <text key={i} x={x} y={H - 8} fontSize="10" textAnchor="middle" fill="var(--user-text-sub)">{d.time}</text>
        );
      })}
    </svg>
  );
}

/* ── Radial AQI Arch Gauge ───────────────────────────────────────────────── */
function RadialAqiGauge({ aqi, status }) {
  const percentage = Math.min(100, Math.max(0, (aqi / 300) * 100));
  const strokeDashoffset = 251 - (251 * percentage) / 100;
  const color = aqi <= 50 ? '#10b981' : aqi <= 100 ? '#f59e0b' : '#ef4444';

  return (
    <div className="gauge-container">
      <svg className="gauge-svg" viewBox="0 0 200 120">
        <path
          d="M 20 100 A 80 80 0 0 1 180 100"
          fill="none"
          stroke="var(--user-border)"
          strokeWidth="16"
          strokeLinecap="round"
        />
        <path
          d="M 20 100 A 80 80 0 0 1 180 100"
          fill="none"
          stroke={color}
          strokeWidth="16"
          strokeDasharray="251"
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset 0.8s ease' }}
        />
      </svg>
      <div style={{ marginTop: '-45px', textAlign: 'center' }}>
        <div className="gauge-val-text" style={{ color: color }}>{aqi}</div>
        <div style={{ fontSize: '0.72rem', color: 'var(--user-text-sub)', fontWeight: '700', letterSpacing: '1px' }}>AQI SCORE</div>
        <span className={`gauge-badge ${aqi <= 50 ? 'badge-good' : aqi <= 100 ? 'badge-moderate' : 'badge-unhealthy'}`}>
          ● {status}
        </span>
      </div>
    </div>
  );
}

/* ── TAB 1: DASHBOARD ────────────────────────────────────────────────────── */
function DashboardTab({ summaryData, userName, onPlanRouteClick, onHealthAdviceClick, t }) {
  const name = userName || summaryData?.user?.username || 'Harshini';
  const locationName = summaryData?.location?.city || 'Koramangala, Bengaluru';
  const mini = summaryData?.mini_metrics || { temp: '28°C', humidity: '65%', wind: '12 km/h', visibility: '8.2 km', peak_time: '3 PM' };
  const gauge = summaryData?.gauge || { aqi: 87, status: 'Moderate' };
  const pollutants = summaryData?.pollutants || { pm25: '45 µg/m³', pm10: '82 µg/m³', no2: '38 ppb', o3: '62 ppb' };

  return (
    <div>
      <div className="dashboard-banner-card" style={{ background: 'linear-gradient(135deg, #023e2b 0%, #046c4e 50%, #065f46 100%)' }}>
        <div>
          <div className="banner-tag">
            <span style={{ color: '#4ade80' }}>●</span> Live • {locationName}
          </div>
          <h2 className="banner-headline">{t('dashboard.greeting', 'Good to see you')}, {name} 👋</h2>
          <p className="banner-subtext">
            {summaryData?.banner?.summary_text || `AQI is ${gauge.status} (${gauge.aqi}) — mask optional. Peak exposure expected 3–6 PM. Best travel window: before 8:30 AM.`}
          </p>
        </div>
        <div className="banner-actions">
          <button type="button" className="banner-btn banner-btn-primary" onClick={onPlanRouteClick} style={{ color: '#046c4e' }}>
            {t('dashboard.safe_route', '✈️ Safe Route')}
          </button>
          <button type="button" className="banner-btn banner-btn-glass" onClick={onHealthAdviceClick}>
            {t('dashboard.health_advice', '❤️ Health Advice')}
          </button>
        </div>
      </div>

      <div className="mini-metrics-row">
        <div className="mini-metric-card">
          <div className="mini-icon-circle" style={{ background: 'rgba(239, 68, 68, 0.12)', color: '#ef4444' }}>🌡️</div>
          <div className="mini-metric-info">
            <span className="mini-metric-label">{t('dashboard.temp', 'Temperature')}</span>
            <span className="mini-metric-val">{mini.temp}</span>
          </div>
        </div>

        <div className="mini-metric-card">
          <div className="mini-icon-circle" style={{ background: 'rgba(59, 130, 246, 0.12)', color: '#3b82f6' }}>💧</div>
          <div className="mini-metric-info">
            <span className="mini-metric-label">{t('dashboard.humidity', 'Humidity')}</span>
            <span className="mini-metric-val">{mini.humidity}</span>
          </div>
        </div>

        <div className="mini-metric-card">
          <div className="mini-icon-circle" style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#10b981' }}>💨</div>
          <div className="mini-metric-info">
            <span className="mini-metric-label">{t('dashboard.wind', 'Wind')}</span>
            <span className="mini-metric-val">{mini.wind}</span>
          </div>
        </div>

        <div className="mini-metric-card">
          <div className="mini-icon-circle" style={{ background: 'rgba(139, 92, 246, 0.12)', color: '#8b5cf6' }}>👁️</div>
          <div className="mini-metric-info">
            <span className="mini-metric-label">{t('dashboard.visibility', 'Visibility')}</span>
            <span className="mini-metric-val">{mini.visibility}</span>
          </div>
        </div>

        <div className="mini-metric-card">
          <div className="mini-icon-circle" style={{ background: 'rgba(245, 158, 11, 0.12)', color: '#f59e0b' }}>⏰</div>
          <div className="mini-metric-info">
            <span className="mini-metric-label">{t('dashboard.peak_time', 'Peak AQI Time')}</span>
            <span className="mini-metric-val">{mini.peak_time}</span>
          </div>
        </div>
      </div>

      <div className="dashboard-lower-grid">
        <div className="widget-card">
          <div className="widget-card-header">
            <div>
              <h3>{t('dashboard.forecast', '24-Hour AQI Forecast')}</h3>
              <div style={{ fontSize: '0.78rem', color: 'var(--user-text-sub)', marginTop: '0.2rem' }}>
                {t('dashboard.ai_confidence', '⚡ AI prediction • 94% confidence')}
              </div>
            </div>
            <span style={{ padding: '0.3rem 0.75rem', borderRadius: '20px', background: 'rgba(16, 185, 129, 0.12)', color: '#10b981', fontSize: '0.78rem', fontWeight: '700' }}>
              ↘ Improving tonight
            </span>
          </div>
          <ForecastAreaChart data={summaryData?.forecast} t={t} />
        </div>

        <div className="widget-card">
          <div className="widget-card-header">
            <div>
              <span style={{ fontSize: '0.78rem', fontWeight: '700', color: 'var(--user-text-sub)' }}>
                📍 {locationName} • Live
              </span>
            </div>
          </div>

          <RadialAqiGauge aqi={gauge.aqi} status={gauge.status} />

          <div className="pollutants-grid">
            <div className="pollutant-box">
              <span className="pollutant-label">PM2.5</span>
              <span className="pollutant-val">{pollutants.pm25}</span>
            </div>
            <div className="pollutant-box">
              <span className="pollutant-label">PM10</span>
              <span className="pollutant-val">{pollutants.pm10}</span>
            </div>
            <div className="pollutant-box">
              <span className="pollutant-label">NO₂</span>
              <span className="pollutant-val">{pollutants.no2}</span>
            </div>
            <div className="pollutant-box">
              <span className="pollutant-label">O₃</span>
              <span className="pollutant-val">{pollutants.o3}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Full-Width Timing & Exposure Breakdown Panel ────────────────────────── */
function TimingExposureBreakdownPanel({ routeData, selectedRouteIndex = 0, onSelectRoute }) {
  const routes = Array.isArray(routeData?.all_routes)
    ? routeData.all_routes
    : Array.isArray(routeData?.routes)
      ? routeData.routes
      : routeData?.recommended_route
        ? [routeData.recommended_route]
        : [];

  const activeIdx = routes[selectedRouteIndex] ? selectedRouteIndex : 0;
  const activeRoute = routes[activeIdx] || null;
  const departureTime = routeData?.start_time || routeData?.departure_time || null;

  const insight = useMemo(
    () => (activeRoute ? analyzeTimingAndExposure(activeRoute, departureTime, routeData?.departure_forecast) : null),
    [activeRoute, departureTime, routeData]
  );

  if (!insight || !activeRoute) return null;

  return (
    <div className="widget-card" style={{ padding: '1.15rem 1.35rem' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
          marginBottom: '0.9rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0, fontSize: '1rem' }}>
            🕒 Travel Timing &amp; Exposure Intelligence
          </h3>
          {routes.length > 1 && (
            <div style={{ display: 'flex', gap: '0.4rem' }}>
              {routes.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onSelectRoute?.(idx)}
                  style={{
                    padding: '0.25rem 0.65rem',
                    borderRadius: '999px',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    cursor: 'pointer',
                    border: `1px solid ${idx === activeIdx ? '#10b981' : 'var(--user-border)'}`,
                    background: idx === activeIdx ? 'rgba(16, 185, 129, 0.16)' : 'transparent',
                    color: idx === activeIdx ? '#10b981' : 'var(--user-text-sub)',
                  }}
                >
                  Route #{idx + 1}
                </button>
              ))}
            </div>
          )}
        </div>

        <span
          style={{
            padding: '0.25rem 0.7rem',
            borderRadius: '999px',
            fontSize: '0.78rem',
            fontWeight: 700,
            backgroundColor: `${insight.exposureBadgeColor}22`,
            color: insight.exposureBadgeColor,
            border: `1px solid ${insight.exposureBadgeColor}66`,
          }}
        >
          {insight.exposureLevel} Exposure ({insight.exposureScore})
        </span>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '0.85rem',
        }}
      >
        <div
          style={{
            padding: '0.8rem 0.95rem',
            borderRadius: '12px',
            border: '1px solid var(--user-border)',
            background: 'rgba(255, 255, 255, 0.02)',
          }}
        >
          <div style={{ fontSize: '0.75rem', color: 'var(--user-text-sub)' }}>Best Departure Window</div>
          <div style={{ fontSize: '0.98rem', fontWeight: 700, marginTop: '0.2rem' }}>
            {insight.bestDeparture?.label} (~AQI {insight.bestDeparture?.estimatedAqi})
          </div>
          <div style={{ fontSize: '0.76rem', color: 'var(--user-text-sub)', marginTop: '0.2rem' }}>
            {insight.savingsPct > 0
              ? `~${insight.savingsPct}% cleaner than ${insight.currentDeparture?.label}`
              : 'Selected departure is already near optimal'}
          </div>
        </div>

        <div
          style={{
            padding: '0.8rem 0.95rem',
            borderRadius: '12px',
            border: '1px solid var(--user-border)',
            background: 'rgba(255, 255, 255, 0.02)',
          }}
        >
          <div style={{ fontSize: '0.75rem', color: 'var(--user-text-sub)' }}>Peak Pollution Point</div>
          <div style={{ fontSize: '0.98rem', fontWeight: 700, marginTop: '0.2rem' }}>
            {insight.peakSegment?.label} (AQI {insight.peakSegment?.aqi})
          </div>
          <div style={{ fontSize: '0.76rem', color: 'var(--user-text-sub)', marginTop: '0.2rem' }}>
            Highest AQI checkpoint along Route #{activeIdx + 1}
          </div>
        </div>

        <div
          style={{
            padding: '0.8rem 0.95rem',
            borderRadius: '12px',
            border: '1px solid var(--user-border)',
            background: 'rgba(255, 255, 255, 0.02)',
          }}
        >
          <div style={{ fontSize: '0.75rem', color: 'var(--user-text-sub)' }}>Cumulative Exposure Note</div>
          <div style={{ fontSize: '0.84rem', fontWeight: 600, marginTop: '0.25rem', lineHeight: 1.4 }}>
            {insight.exposureNote}
          </div>
        </div>
      </div>

      {/* Estimated route AQI for different departure times */}
      {insight.options.length > 1 && (
        <div style={{ marginTop: '1rem' }}>
          <div style={{ fontSize: '0.78rem', color: 'var(--user-text-sub)', marginBottom: '0.5rem' }}>
            Estimated route AQI by departure time (model-predicted pattern, based on current conditions)
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: '0.5rem', height: '110px' }}>
            {(() => {
              const maxAqi = Math.max(...insight.options.map((o) => o.estimatedAqi), 1);
              return insight.options.map((o, i) => {
                const isBest = o.label === insight.bestDeparture?.label && o.estimatedAqi === insight.bestDeparture?.estimatedAqi;
                return (
                  <div key={i} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%' }}>
                    <div style={{ fontSize: '0.7rem', fontWeight: 700, marginBottom: '2px' }}>{o.estimatedAqi}</div>
                    <div
                      title={`${o.label}: AQI ~${o.estimatedAqi}`}
                      style={{
                        width: '100%',
                        height: `${Math.max(8, (o.estimatedAqi / maxAqi) * 70)}px`,
                        borderRadius: '6px 6px 0 0',
                        background: isBest ? '#10b981' : o.isCurrent ? '#6366f1' : 'rgba(148, 163, 184, 0.55)',
                      }}
                    />
                    <div style={{ fontSize: '0.66rem', color: 'var(--user-text-sub)', marginTop: '3px', whiteSpace: 'nowrap' }}>{o.label}</div>
                  </div>
                );
              });
            })()}
          </div>
          <div style={{ display: 'flex', gap: '1rem', fontSize: '0.7rem', color: 'var(--user-text-sub)', marginTop: '0.4rem' }}>
            <span><span style={{ color: '#6366f1' }}>■</span> Chosen departure</span>
            <span><span style={{ color: '#10b981' }}>■</span> Cleanest departure</span>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── TAB 2: SMART ROUTER ─────────────────────────────────────────────────── */
function SmartRouterTab({ routeData, selectedRouteIndex, onSelectRoute, onRouteSubmit, isLoading, errorMsg, locationText, userCoords, onOpenHospitals, t }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <div
        className="widget-card"
        style={{
          padding: '1rem 1.25rem',
          background: 'linear-gradient(135deg, #023e2b 0%, #046c4e 65%, #065f46 100%)',
          border: '1px solid rgba(16, 185, 129, 0.28)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '0.5rem',
            marginBottom: '0.75rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <span className="smart-router-live-dot" />
            <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: '#ffffff' }}>
              {t('router.subtitle', 'Find the healthiest route for you')}
            </h2>
          </div>
          <span style={{ fontSize: '0.78rem', color: 'rgba(255,255,255,0.82)' }}>
            {t('router.title', 'AI-Powered Smart Router')}
          </span>
        </div>

        <RoutePlannerForm
          onSubmit={onRouteSubmit}
          isLoading={isLoading}
          defaultSource={locationText?.split(',')[0] || 'Bengaluru'}
        />

        {errorMsg && (
          <div className="smart-router-error" style={{ marginTop: '0.65rem' }}>
            <span>⚠️</span> {errorMsg}
          </div>
        )}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
          gap: '1.15rem',
          alignItems: 'stretch',
        }}
      >
        <div
          className="widget-card"
          style={{
            padding: 0,
            overflow: 'hidden',
            position: 'relative',
            minHeight: '500px',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <div
            className="router-map-label"
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '0.75rem 1rem',
              borderBottom: '1px solid var(--user-border)',
            }}
          >
            <span style={{ fontWeight: 700, fontSize: '0.88rem' }}>
              <span style={{ color: '#10b981' }}>●</span>&nbsp;
              {t('router.map_label', 'Route Air Quality Map')}
            </span>
            <span style={{ display: 'flex', gap: '0.75rem', fontSize: '0.78rem', fontWeight: 600 }}>
              <span style={{ color: '#10b981' }}>● Good</span>
              <span style={{ color: '#f59e0b' }}>● Moderate</span>
              <span style={{ color: '#ef4444' }}>● Unhealthy</span>
            </span>
          </div>

          <div style={{ flex: 1, minHeight: '450px' }}>
            <MapContainer
              routeData={routeData}
              selectedRouteIndex={selectedRouteIndex}
              onSelectRoute={onSelectRoute}
              userCoords={userCoords}
            />
          </div>
        </div>

        <div
          className="widget-card"
          style={{
            padding: '1rem 1.15rem',
            maxHeight: '540px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <RouteResults
            routeData={routeData}
            selectedRouteIndex={selectedRouteIndex}
            onSelectRoute={onSelectRoute}
          />
        </div>
      </div>

      {routeData && onOpenHospitals && (
        <div className="widget-card hv-route-cta">
          <p>
            <strong>🏥 Hospitals along this route</strong>
            {' '}· see the nearest hospitals, their distance from your start and how far each is off the road.
          </p>
          <button type="button" className="hv-btn hv-btn-primary" onClick={onOpenHospitals}>
            View nearby hospitals →
          </button>
        </div>
      )}

      <TimingExposureBreakdownPanel
        routeData={routeData}
        selectedRouteIndex={selectedRouteIndex}
        onSelectRoute={onSelectRoute}
      />
    </div>
  );
}

/* ── TAB 4: ROUTE HISTORY (DYNAMIC DB FETCHING) ────────────────────────────── */
function HistoryTab({ history: initialHistory, t }) {
  const [dbHistory, setDbHistory] = useState(initialHistory || []);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');

  useEffect(() => {
    const token = localStorage.getItem('arogya_access_token');
    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    fetch(`${API_BASE_URL}/route/history`, { headers })
      .then(res => res.ok ? res.json() : [])
      .then(data => {
        if (Array.isArray(data)) {
          setDbHistory(data);
        } else if (Array.isArray(data?.history)) {
          setDbHistory(data.history);
        }
      })
      .catch(() => {});
  }, []);

  const getRouteSource = (r) => {
    if (!r || typeof r !== 'object') return {};
    if (r.recommended_route && typeof r.recommended_route === 'object') return r.recommended_route;
    if (Array.isArray(r.all_routes) && r.all_routes[0] && typeof r.all_routes[0] === 'object') {
      return r.all_routes[0];
    }
    return r;
  };

  const getDistanceText = (r) => {
    const src = getRouteSource(r);
    const meters = src.distance_meters ?? r.distance_meters;
    if (meters != null && !Number.isNaN(Number(meters))) {
      return `${(Number(meters) / 1000).toFixed(1)} km`;
    }
    if (r.distance != null) return r.distance;
    if (r.distance_km != null && !Number.isNaN(Number(r.distance_km))) {
      return `${Number(r.distance_km).toFixed(1)} km`;
    }
    return '—';
  };

  const getDurationText = (r) => {
    const src = getRouteSource(r);
    const seconds = src.duration_seconds ?? r.duration_seconds;
    if (seconds != null && !Number.isNaN(Number(seconds))) {
      return `${Math.round(Number(seconds) / 60)} min`;
    }
    if (r.duration != null) return r.duration;
    if (r.duration_min != null && !Number.isNaN(Number(r.duration_min))) {
      return `${Math.round(Number(r.duration_min))} min`;
    }
    return '—';
  };

  const getAqiNumber = (r) => {
    const src = getRouteSource(r);
    const raw =
      src.route_aqi_score ??
      r.route_aqi_score ??
      src.average_live_aqi ??
      src.average_model_predicted_aqi ??
      r.avg_aqi ??
      r.aqi;
    if (raw == null || Number.isNaN(Number(raw))) return null;
    return Math.round(Number(raw));
  };

  const getCategoryLabel = (r, aqiVal) => {
    const src = getRouteSource(r);
    const cat = src.aqi_category ?? r.aqi_category ?? r.status;
    if (cat && typeof cat === 'object' && cat.label) return cat.label;
    if (typeof cat === 'string' && cat.trim()) return cat;
    if (aqiVal == null) return '';
    if (aqiVal <= 50) return 'Good';
    if (aqiVal <= 100) return 'Moderate';
    return 'Unhealthy';
  };

  const getRiskScore = (r) => {
    const src = getRouteSource(r);
    const raw = src.health_risk_score ?? r.health_risk_score ?? r.health_score;
    if (raw == null || Number.isNaN(Number(raw))) return null;
    return Number(raw);
  };

  const count = dbHistory.length;
  const validAqis = dbHistory.map(r => getAqiNumber(r)).filter(v => v != null);
  const avgAqi = validAqis.length > 0
    ? Math.round(validAqis.reduce((acc, curr) => acc + curr, 0) / validAqis.length)
    : '—';

  const validRisk = dbHistory.map(r => getRiskScore(r)).filter(v => v != null);
  const avgHealth = validRisk.length > 0
    ? (validRisk.reduce((acc, curr) => acc + curr, 0) / validRisk.length).toFixed(1)
    : '—';

  const stats = {
    total_routes: count,
    avg_aqi_exposure: avgAqi,
    avg_health_score: avgHealth,
    days_tracked: count > 0 ? count : 0
  };

  const filteredRows = dbHistory.filter(r => {
    const q = search.toLowerCase();
    const source = (r.source || '').toLowerCase();
    const dest = (r.destination || '').toLowerCase();
    const matchSearch = source.includes(q) || dest.includes(q);
    const aqiVal = getAqiNumber(r);

    if (filter === 'All') return matchSearch;
    if (filter === 'Good') return matchSearch && aqiVal !== null && aqiVal <= 50;
    if (filter === 'Moderate') return matchSearch && aqiVal !== null && aqiVal > 50 && aqiVal <= 100;
    if (filter === 'Unhealthy') return matchSearch && aqiVal !== null && aqiVal > 100;
    return matchSearch;
  });

  const formatDateTime = (raw) => {
    if (!raw) return '—';
    const d = new Date(raw);
    return isNaN(d.getTime()) ? raw : d.toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
  };

  return (
    <div>
      <div style={{ marginBottom: '1.25rem' }}>
        <h2 style={{ fontSize: '1.75rem', fontWeight: '800', margin: 0 }}>{t('history.title', 'Route History')}</h2>
        <p style={{ color: 'var(--user-text-sub)', margin: '0.2rem 0 0 0' }}>{t('history.subtext', 'Review your past routes and pollution exposure')}</p>
      </div>

      <div className="history-kpi-row">
        <div className="history-kpi-card">
          <div className="history-kpi-icon" style={{ background: 'rgba(59, 130, 246, 0.12)', color: '#3b82f6' }}>✈️</div>
          <span className="history-kpi-val" style={{ color: '#3b82f6' }}>{stats.total_routes}</span>
          <span className="history-kpi-label">{t('history.total_routes', 'Total Routes')}</span>
        </div>

        <div className="history-kpi-card">
          <div className="history-kpi-icon" style={{ background: 'rgba(245, 158, 11, 0.12)', color: '#f59e0b' }}>📈</div>
          <span className="history-kpi-val" style={{ color: '#f59e0b' }}>{stats.avg_aqi_exposure}</span>
          <span className="history-kpi-label">{t('history.avg_aqi', 'Avg AQI Exposure')}</span>
        </div>

        <div className="history-kpi-card">
          <div className="history-kpi-icon" style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#10b981' }}>🌿</div>
          <span className="history-kpi-val" style={{ color: '#10b981' }}>{stats.avg_health_score}</span>
          <span className="history-kpi-label">{t('history.avg_health', 'Avg Health Score')}</span>
        </div>

        <div className="history-kpi-card">
          <div className="history-kpi-icon" style={{ background: 'rgba(139, 92, 246, 0.12)', color: '#8b5cf6' }}>📅</div>
          <span className="history-kpi-val" style={{ color: '#8b5cf6' }}>{stats.days_tracked}</span>
          <span className="history-kpi-label">{t('history.days_tracked', 'Days Tracked')}</span>
        </div>
      </div>

      <div className="history-filter-bar">
        <input
          type="text"
          className="history-search-input"
          placeholder={t('history.search_placeholder', '🔍 Search by source or destination...')}
          value={search}
          onChange={e => setSearch(e.target.value)}
        />

        <div className="history-filter-pills">
          {['All', 'Good', 'Moderate', 'Unhealthy'].map(f => (
            <button
              key={f}
              type="button"
              className={`filter-pill ${filter === f ? 'active' : ''}`}
              onClick={() => setFilter(f)}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      <div className="history-table-card">
        <table className="history-table">
          <thead>
            <tr>
              <th>#</th>
              <th>{t('history.col_route', 'SOURCE → DESTINATION')}</th>
              <th>{t('history.col_date', 'DATE & TIME')}</th>
              <th>{t('history.col_distance', 'DISTANCE')}</th>
              <th>{t('history.col_aqi', 'AQI')}</th>
              <th>{t('history.col_health', 'HEALTH SCORE')}</th>
              <th>{t('history.col_actions', 'ACTIONS')}</th>
            </tr>
          </thead>
          <tbody>
            {filteredRows.map((r, i) => {
              const aqiVal = getAqiNumber(r);
              const statusStr = getCategoryLabel(r, aqiVal);
              const distanceStr = getDistanceText(r);
              const durationStr = getDurationText(r);
              const riskScore = getRiskScore(r);
              const displayScore = riskScore != null ? Number(riskScore.toFixed(1)) : null;
              const barPct = displayScore != null ? Math.min(100, Math.max(0, (displayScore / 300) * 100)) : 0;
              const barColor = displayScore != null
                ? (displayScore <= 50 ? '#10b981' : displayScore <= 100 ? '#f59e0b' : '#ef4444')
                : '#10b981';

              return (
                <tr key={r.id || r._id || i}>
                  <td style={{ color: 'var(--user-text-sub)', fontWeight: '600' }}>{i + 1}</td>
                  <td>
                    <div style={{ fontWeight: '700' }}>● {r.source} ➔ {r.destination}</div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--user-text-sub)' }}>{durationStr}</div>
                  </td>
                  <td style={{ color: 'var(--user-text-sub)' }}>{formatDateTime(r.date_time || r.created_at)}</td>
                  <td style={{ fontWeight: '600' }}>{distanceStr}</td>
                  <td>
                    {aqiVal != null ? (
                      <span className={`gauge-badge ${aqiVal <= 50 ? 'badge-good' : aqiVal <= 100 ? 'badge-moderate' : 'badge-unhealthy'}`}>
                        {aqiVal} {statusStr}
                      </span>
                    ) : (
                      <span style={{ color: 'var(--user-text-sub)' }}>—</span>
                    )}
                  </td>
                  <td>
                    {displayScore != null ? (
                      <>
                        <div className="health-score-bar-bg">
                          <div className="health-score-bar-fill" style={{ width: `${barPct}%`, background: barColor }} />
                        </div>
                        <strong style={{ color: barColor }}>{displayScore}</strong>
                      </>
                    ) : (
                      <span style={{ color: 'var(--user-text-sub)' }}>—</span>
                    )}
                  </td>
                  <td>
                    <button type="button" style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem', marginRight: '0.5rem' }} title="View details">👁️</button>
                    <button type="button" style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1rem' }} title="Delete log">🗑️</button>
                  </td>
                </tr>
              );
            })}
            {filteredRows.length === 0 && (
              <tr>
                <td colSpan="7" style={{ textAlign: 'center', padding: '2rem', color: 'var(--user-text-sub)' }}>
                  No route history logs match your search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── TAB 5: SETTINGS ───────────────────────────────────────────────────────── */
function SettingsTab({ currentUser, setCurrentUser, t, languageCode, changeLanguage, supportedLanguages }) {
  const [username, setUsername] = useState(currentUser?.username || 'Harshini');
  const [conditions, setConditions] = useState(currentUser?.health_conditions || ['Asthma']);
  const [conditionOptions, setConditionOptions] = useState([]);
  const [isSaving, setIsSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    fetch(`${API_BASE_URL}/auth/health-conditions`)
      .then(res => res.ok ? res.json() : [])
      .then(setConditionOptions)
      .catch(() => setConditionOptions([]));
  }, []);

  const toggleCondition = (name) => {
    setConditions(prev => prev.includes(name) ? prev.filter(c => c !== name) : [...prev, name]);
  };

  const handleSave = async () => {
    setIsSaving(true);
    setMsg('');
    try {
      const token = localStorage.getItem('arogya_access_token');
      const langObj = supportedLanguages.find(l => l.code === languageCode);
      const res = await fetch(`${API_BASE_URL}/auth/me`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ username, language: langObj?.name || 'English', health_conditions: conditions }),
      });
      if (!res.ok) throw new Error('Save failed');
      const updated = await res.json();
      setCurrentUser(prev => ({ ...prev, username: updated.username || username, health_conditions: updated.health_conditions || conditions }));
      setMsg('✓ Profile & Health settings saved to database!');
    } catch (e) {
      setMsg('⚠️ ' + e.message);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="widget-card" style={{ maxWidth: '680px' }}>
      <h3>{t('settings.title', '⚙️ Profile & Personalisation Settings')}</h3>
      <p style={{ color: 'var(--user-text-sub)', marginBottom: '1.5rem' }}>
        {t('settings.subtext', 'Manage your display name, language localization, and health profile stored in PostgreSQL database.')}
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
        <div>
          <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '700', marginBottom: '0.35rem' }}>{t('settings.name', 'Display Name')}</label>
          <input
            type="text"
            className="topbar-search-input"
            value={username}
            onChange={e => setUsername(e.target.value)}
            style={{ width: '100%' }}
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '700', marginBottom: '0.35rem' }}>{t('settings.email', 'Email Address')}</label>
          <input
            type="email"
            value={currentUser?.email || 'harshini919@gmail.com'}
            disabled
            style={{ width: '100%', padding: '0.65rem 1.15rem', borderRadius: '12px', border: '1px solid var(--user-border)', opacity: 0.6 }}
          />
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '700', marginBottom: '0.35rem' }}>{t('settings.lang', 'App Language')}</label>
          <select
            className="lang-pill-select"
            value={languageCode}
            onChange={e => changeLanguage(e.target.value)}
            style={{ width: '100%' }}
          >
            {supportedLanguages.map(l => (
              <option key={l.code} value={l.code}>{l.nativeName} — {l.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '700', marginBottom: '0.35rem' }}>{t('settings.conditions', 'Health Profile Conditions')}</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.4rem' }}>
            {(conditionOptions.length > 0 ? conditionOptions : [
              { condition_id: 1, condition_name: 'Asthma' },
              { condition_id: 2, condition_name: 'COPD' },
              { condition_id: 3, condition_name: 'Heart Disease' },
              { condition_id: 4, condition_name: 'Pregnancy' },
              { condition_id: 5, condition_name: 'Senior Citizen' },
              { condition_id: 6, condition_name: 'Other Respiratory Issues' }
            ]).map(c => {
              const isSel = conditions.includes(c.condition_name);
              return (
                <button
                  type="button"
                  key={c.condition_id}
                  onClick={() => toggleCondition(c.condition_name)}
                  style={{
                    padding: '0.45rem 0.85rem',
                    borderRadius: '20px',
                    border: `1px solid ${isSel ? '#10b981' : 'var(--user-border)'}`,
                    background: isSel ? 'rgba(16, 185, 129, 0.15)' : 'var(--user-bg)',
                    color: isSel ? '#10b981' : 'var(--user-text-main)',
                    fontWeight: '700',
                    fontSize: '0.82rem',
                    cursor: 'pointer'
                  }}
                >
                  {c.condition_name}
                </button>
              );
            })}
          </div>
        </div>

        {msg && <div style={{ color: '#10b981', fontWeight: '700' }}>{msg}</div>}

        <button
          type="button"
          className="banner-btn banner-btn-primary"
          onClick={handleSave}
          disabled={isSaving}
          style={{ width: '100%', padding: '0.85rem', background: '#046c4e', color: '#ffffff', fontSize: '1rem', marginTop: '0.5rem' }}
        >
          {isSaving ? 'Saving...' : t('settings.save', '💾 Save Settings')}
        </button>
      </div>
    </div>
  );
}

/* ── MAIN WORKSPACE COMPONENT ──────────────────────────────────────────────── */
export const DashboardView = ({
  currentUser,
  setCurrentUser,
  routeData,
  selectedRouteIndex,
  onSelectRoute,
  onRouteSubmit,
  isLoading,
  errorMsg,
  history = [],
  activeNav = 'dashboard',
  setActiveNav,
  onLogout,
  userCity,
  userCountry,
  userCoords,
}) => {
  const { t, theme, toggleTheme, languageCode, changeLanguage, supportedLanguages } = useLanguage();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [summaryData, setSummaryData] = useState(null);

  useEffect(() => {
    const loadDashboard = (lat, lon) => {
      const token = localStorage.getItem('arogya_access_token');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const queryParams = new URLSearchParams({ lang: languageCode });
      if (lat && lon) {
        queryParams.append('latitude', lat);
        queryParams.append('longitude', lon);
      }

      fetch(`${API_BASE_URL}/route/dashboard-summary?${queryParams.toString()}`, { headers })
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data) setSummaryData(data);
        })
        .catch(() => {});
    };

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          loadDashboard(lat, lon);
          const token = localStorage.getItem('arogya_access_token');
          if (token) {
            fetch(`${API_BASE_URL}/auth/me/location`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
              body: JSON.stringify({ latitude: lat, longitude: lon }),
            }).catch(() => {});
          }
        },
        () => loadDashboard(),
        { maximumAge: 300000, timeout: 8000 }
      );
    } else {
      loadDashboard();
    }
  }, [languageCode]);

  const rawName = currentUser?.username || summaryData?.user?.username || 'Harshini';
  const name = rawName.split(' ')[0];
  const initials = name.substring(0, 1).toUpperCase();
  const primaryCondition = currentUser?.health_conditions?.[0] || summaryData?.user?.primary_condition || 'Asthma';

  const NAV = [
    { id: 'dashboard', icon: '📊', label: t('nav.dashboard', 'Dashboard') },
    { id: 'routes',    icon: '🧭', label: t('nav.router', 'Smart Router') },
    { id: 'hospitals', icon: '🏥', label: t('nav.hospitals', 'Nearby Hospitals') },
    { id: 'history',   icon: '🕒', label: t('nav.history', 'Route History') },
    { id: 'settings',  icon: '⚙️', label: t('nav.settings', 'Settings') },
    { id: 'feedback',  icon: '💬', label: t('nav.feedback', 'Feedback') },
  ];

  const locationText =
    userCity && userCountry
      ? `${userCity}, ${userCountry}`
      : summaryData?.location?.city || 'Bengaluru, India';

  return (
    <div className={`user-portal-shell ${theme === 'dark' ? 'dark-theme' : ''}`}>
      {mobileOpen && (
        <div
          className="mobile-sidebar-backdrop"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside className={`user-sidebar ${mobileOpen ? 'open' : ''}`}>
        <div className="sidebar-brand">
          <div className="sidebar-brand-title">ArogyaRoute</div>
          <div className="sidebar-brand-sub">Clean Air &amp; Safe Routes</div>
        </div>

        <nav className="sidebar-nav">
          {NAV.map(item => (
            <button
              key={item.id}
              type="button"
              className={`sidebar-nav-item ${activeNav === item.id ? 'active' : ''}`}
              onClick={() => {
                setActiveNav?.(item.id);
                setMobileOpen(false);
              }}
            >
              <span>{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user-chip">
            <div className="sidebar-avatar">{initials}</div>
            <div>
              <div className="sidebar-user-name">{name}</div>
              <div className="sidebar-user-cond">{primaryCondition}</div>
            </div>
          </div>

          <button
            type="button"
            className="sidebar-logout-btn"
            onClick={onLogout}
          >
            🚪 {t('nav.sign_out', 'Sign Out')}
          </button>
        </div>
      </aside>

      <div className="user-main-area">
        <header className="user-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <button
              type="button"
              className="mobile-menu-btn"
              onClick={() => setMobileOpen(prev => !prev)}
              aria-label="Toggle Menu"
            >
              ☰
            </button>
            <div className="topbar-location-pill">
              <span>📍 {locationText}</span>
            </div>
          </div>

          <div className="topbar-actions">
            <select
              className="lang-pill-select"
              value={languageCode}
              onChange={e => changeLanguage(e.target.value)}
              aria-label="Select Language"
            >
              {supportedLanguages.map(l => (
                <option key={l.code} value={l.code}>
                  {l.nativeName}
                </option>
              ))}
            </select>

            <button
              type="button"
              className="theme-toggle-btn"
              onClick={toggleTheme}
              title="Toggle Theme"
            >
              {theme === 'dark' ? '☀️' : '🌙'}
            </button>
          </div>
        </header>

        <main className="user-content-container">
          {activeNav === 'dashboard' && (
            <DashboardTab
              summaryData={summaryData}
              userName={name}
              onPlanRouteClick={() => setActiveNav?.('routes')}
              onHealthAdviceClick={() => setActiveNav?.('settings')}
              t={t}
            />
          )}

          {activeNav === 'routes' && (
            <SmartRouterTab
              routeData={routeData}
              selectedRouteIndex={selectedRouteIndex}
              onSelectRoute={onSelectRoute}
              onRouteSubmit={onRouteSubmit}
              isLoading={isLoading}
              errorMsg={errorMsg}
              locationText={locationText}
              userCoords={userCoords}
              onOpenHospitals={() => setActiveNav?.('hospitals')}
              t={t}
            />
          )}

          {activeNav === 'hospitals' && (
            <HospitalsView
              routeData={routeData}
              selectedRouteIndex={selectedRouteIndex}
              userCoords={userCoords}
              theme={theme}
              onPlanRoute={() => setActiveNav?.('routes')}
            />
          )}

          {activeNav === 'history' && (
            <HistoryTab
              history={history}
              t={t}
            />
          )}

          {activeNav === 'settings' && (
            <SettingsTab
              currentUser={currentUser}
              setCurrentUser={setCurrentUser}
              t={t}
              languageCode={languageCode}
              changeLanguage={changeLanguage}
              supportedLanguages={supportedLanguages}
            />
          )}

          {activeNav === 'feedback' && (
            <FeedbackPage currentUser={currentUser} routeData={routeData} />
          )}
        </main>
      </div>
    </div>
  );
};

export default DashboardView;

