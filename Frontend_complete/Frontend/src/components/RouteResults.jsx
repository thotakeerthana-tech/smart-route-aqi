import React, { useMemo, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { TripShare } from './TripShare';
import { TripChat } from './TripChat';

function aqiBand(aqi) {
  if (!aqi || aqi <= 50)  return { label: 'Good',           full: 'Good',                           color: '#10B981', bg: 'rgba(16,185,129,0.1)',  border: 'rgba(16,185,129,0.3)'  };
  if (aqi <= 100)          return { label: 'Moderate',       full: 'Moderate',                       color: '#F59E0B', bg: 'rgba(245,158,11,0.1)',  border: 'rgba(245,158,11,0.3)'  };
  if (aqi <= 150)          return { label: 'Unhealthy (SG)', full: 'Unhealthy for Sensitive Groups', color: '#8B5CF6', bg: 'rgba(139,92,246,0.1)',  border: 'rgba(139,92,246,0.3)'  };
  if (aqi <= 200)          return { label: 'Unhealthy',      full: 'Unhealthy',                      color: '#EF4444', bg: 'rgba(239,68,68,0.1)',   border: 'rgba(239,68,68,0.3)'   };
  if (aqi <= 300)          return { label: 'Very Unhealthy', full: 'Very Unhealthy',                 color: '#B91C1C', bg: 'rgba(185,28,28,0.12)',  border: 'rgba(185,28,28,0.35)'  };
  return                          { label: 'Hazardous',      full: 'Hazardous',                      color: '#7F1D1D', bg: 'rgba(127,29,29,0.15)',  border: 'rgba(127,29,29,0.4)'   };
}

/* Which route is "best" depends on what the traveller cares about.
   health   = the backend's health-aware recommendation (default)
   fastest  = shortest travel time
   cleanest = lowest route AQI */
const MODES = [
  { key: 'health',   label: 'Health-aware', badge: 'Best' },
  { key: 'fastest',  label: 'Fastest',      badge: 'Fastest' },
  { key: 'cleanest', label: 'Cleanest',     badge: 'Cleanest' },
];

function pickBestIndex(routes, mode) {
  if (!routes.length) return -1;
  const argmin = (fn) => routes.reduce((best, r, i) => (fn(r) < fn(routes[best]) ? i : best), 0);
  if (mode === 'fastest')  return argmin((r) => r.duration_seconds ?? Infinity);
  if (mode === 'cleanest') return argmin((r) => r.route_aqi_score ?? Infinity);
  const flagged = routes.findIndex((r) => r.is_recommended);
  return flagged >= 0 ? flagged : 0;
}

/* ── Empty state ── */
function EmptyState({ t }) {
  return (
    <div className="rr-empty">
      <div className="rr-empty-orb">🌿</div>
      <div className="rr-empty-title">{t('planner.eyebrow', 'Smart Route Comparison')}</div>
      <p className="rr-empty-sub">
        {t('route.no_result', 'Enter a starting point and destination to see AI-powered clean-air routes.')}
      </p>
    </div>
  );
}

/* ── Personal Guidance Card ── */
function GuidanceCard({ advice, langName }) {
  return (
    <div className="rr-guidance-card">
      <div className="rr-guidance-header">
        <div className="rr-guidance-icon">🩺</div>
        <div>
          <div className="rr-guidance-eyebrow">Personalised Health Guidance</div>
          <div className="rr-guidance-lang">· {langName}</div>
        </div>
      </div>
      <p className="rr-guidance-text">{advice}</p>
    </div>
  );
}

/* ── Precautions checklist ── */
function PrecautionsCard({ tips }) {
  if (!Array.isArray(tips) || tips.length === 0) return null;
  return (
    <div className="rr-guidance-card">
      <div className="rr-guidance-header">
        <div className="rr-guidance-icon">✅</div>
        <div>
          <div className="rr-guidance-eyebrow">Trip Precautions</div>
        </div>
      </div>
      <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.1rem', fontSize: '0.85rem', lineHeight: 1.5 }}>
        {tips.map((tip, i) => <li key={i}>{tip}</li>)}
      </ul>
    </div>
  );
}

/* ── Single Route Card ── */
function RouteCard({ route, idx, isSelected, isRecommended, badgeLabel, onSelect, localized }) {
  const aqiVal    = Math.round(route.route_aqi_score ?? 0);
  const distKm    = ((route.distance_meters ?? 0) / 1000).toFixed(1);
  const travelMin = Math.round((route.duration_seconds ?? 0) / 60);
  // health_risk_percent is the 0-100 score; health_risk_score is on the AQI scale
  const riskScore = Math.round(route.health_risk_percent ?? Math.min((route.health_risk_score ?? 0) / 3, 100));
  const band      = aqiBand(aqiVal);
  const summary   = localized?.summary || '';
  const riskColor = riskScore < 40 ? '#10B981' : riskScore < 70 ? '#F59E0B' : '#EF4444';

  return (
    <div
      className={`rr-route-card ${isSelected ? 'rr-selected' : ''}`}
      onClick={() => onSelect?.(idx)}
      role="button"
      tabIndex={0}
      onKeyDown={e => e.key === 'Enter' && onSelect?.(idx)}
    >
      {/* Card Header */}
      <div className="rr-card-header">
        <div className="rr-card-header-left">
          <div className="rr-route-num-badge" style={{ background: isRecommended ? '#10b981' : '#6366f1' }}>
            {isRecommended ? '★' : `#${idx + 1}`}
          </div>
          <div>
            <div className="rr-card-title">
              Route #{idx + 1}
              {isRecommended && <span className="rr-best-tag">{badgeLabel}</span>}
              {isSelected && <span className="rr-viewing-tag">Viewing</span>}
            </div>
            {summary && <div className="rr-card-summary">{summary}</div>}
          </div>
        </div>
        <div className="rr-aqi-pill" title={band.full} style={{ background: band.bg, color: band.color, border: `1px solid ${band.border}` }}>
          AQI {aqiVal} · {band.label}
        </div>
      </div>

      {/* Metric Row */}
      <div className="rr-metrics-row">
        <div className="rr-metric">
          <span className="rr-metric-icon">📏</span>
          <div>
            <div className="rr-metric-label">Distance</div>
            <div className="rr-metric-val">{distKm} km</div>
          </div>
        </div>
        <div className="rr-metric-divider" />
        <div className="rr-metric">
          <span className="rr-metric-icon">⏱</span>
          <div>
            <div className="rr-metric-label">Duration</div>
            <div className="rr-metric-val">{travelMin} min</div>
          </div>
        </div>
        <div className="rr-metric-divider" />
        <div className="rr-metric">
          <span className="rr-metric-icon">💨</span>
          <div>
            <div className="rr-metric-label">Avg AQI</div>
            <div className="rr-metric-val" style={{ color: band.color }}>{aqiVal}</div>
          </div>
        </div>
        <div className="rr-metric-divider" />
        <div className="rr-metric">
          <span className="rr-metric-icon">🛡</span>
          <div>
            <div className="rr-metric-label">Health Risk</div>
            <div className="rr-metric-val" style={{ color: riskColor }}>{riskScore}/100</div>
          </div>
        </div>
      </div>

      {/* Risk Progress Bar */}
      <div className="rr-risk-bar-wrap">
        <div className="rr-risk-bar-row">
          <span className="rr-risk-label">Health Risk Score</span>
          <span className="rr-risk-val" style={{ color: riskColor }}>{riskScore}/100</span>
        </div>
        <div className="rr-risk-track">
          <div
            className="rr-risk-fill"
            style={{ width: `${Math.min(riskScore, 100)}%`, background: riskColor }}
          />
        </div>
      </div>

      {/* Exposure + peak checkpoint */}
      {(route.exposure_score != null || route.peak_point) && (
        <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.4rem', fontSize: '0.76rem', opacity: 0.85, marginTop: '0.55rem' }}>
          {route.exposure_score != null && <span>Exposure: <strong>{route.exposure_score}</strong> AQI·hours</span>}
          {route.peak_point && <span>Peak: <strong>AQI {route.peak_point.aqi}</strong> (checkpoint {route.peak_point.checkpoint})</span>}
        </div>
      )}

      {/* Select CTA */}
      {!isSelected && (
        <div className="rr-card-cta">
          <span>Click to view on map →</span>
        </div>
      )}
    </div>
  );
}

/* ── Main Export ── */
export const RouteResults = ({ routeData, selectedRouteIndex, onSelectRoute }) => {
  const { t, languageCode, supportedLanguages } = useLanguage();
  const [mode, setMode] = useState('health');

  // Hooks must run before the early return below
  const bestIdx = useMemo(() => pickBestIndex(routeData?.all_routes ?? [], mode), [routeData, mode]);

  if (!routeData) return <EmptyState t={t} />;

  const { all_routes, localized_display, health_recommendation } = routeData;
  const activeLang = supportedLanguages.find(l => l.code === languageCode) || supportedLanguages[0];
  const advice     = localized_display?.health_advice || health_recommendation?.advice || '';
  const badgeLabel = (MODES.find(m => m.key === mode) || MODES[0]).badge;

  return (
    <div className="rr-container">
      {/* Route Count Header */}
      <div className="rr-header">
        <span className="rr-header-count">✨ {all_routes?.length || 0} Route Options Found</span>
        <span className="rr-header-hint">Click a card to view on map</span>
      </div>

      <TripShare routeData={routeData} index={selectedRouteIndex ?? 0} />
      <TripChat routeData={routeData} index={selectedRouteIndex ?? 0} />

      {/* Route priority: health-aware / fastest / cleanest */}
      {all_routes?.length > 1 && (
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', margin: '0.5rem 0' }}>
          {MODES.map((m) => (
            <button
              key={m.key}
              type="button"
              onClick={() => setMode(m.key)}
              style={{
                padding: '0.25rem 0.8rem',
                borderRadius: '999px',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer',
                border: '1px solid #10b981',
                background: mode === m.key ? '#10b981' : 'transparent',
                color: mode === m.key ? '#ffffff' : '#10b981',
              }}
            >
              {m.label}
            </button>
          ))}
        </div>
      )}

      {/* 1. Personal Guidance Card */}
      {advice && (
        <GuidanceCard advice={advice} langName={activeLang?.nativeName} />
      )}

      {/* 2. Trip precautions for the recommended route */}
      <PrecautionsCard tips={health_recommendation?.precautions} />

      {/* 3. Individual Route Cards */}
      <div className="rr-routes-list">
        {all_routes?.map((route, idx) => (
          <RouteCard
            key={idx}
            route={route}
            idx={idx}
            isSelected={idx === selectedRouteIndex}
            isRecommended={idx === bestIdx}
            badgeLabel={badgeLabel}
            onSelect={onSelectRoute}
            localized={localized_display?.all_routes?.[idx]}
          />
        ))}
      </div>
    </div>
  );
};
