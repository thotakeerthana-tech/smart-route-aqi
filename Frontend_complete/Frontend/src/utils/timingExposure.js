import { checkpointAqis, findPeakPoint } from './aqiSegments';

function formatTime(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '--';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function exposureLevel(avgAqi) {
  if (avgAqi <= 50) return { level: 'Low', color: '#10b981' };
  if (avgAqi <= 100) return { level: 'Moderate', color: '#f59e0b' };
  if (avgAqi <= 200) return { level: 'High', color: '#ef4444' };
  return { level: 'Severe', color: '#b91c1c' };
}

/**
 * Timing and exposure insight for one route.
 *
 * @param route              a route object from the API (all_routes[i])
 * @param departureTime      the chosen departure time (routeData.start_time)
 * @param departureForecast  routeData.departure_forecast: model-predicted AQI at the route
 *                           midpoint for departures every few hours after the chosen time
 *
 * Departure AQIs are the route's own average AQI scaled by the forecast's change relative
 * to the chosen departure, so the numbers stay comparable with the route card.
 */
export function analyzeTimingAndExposure(route, departureTime, departureForecast = []) {
  const avgAqi = Number(route?.route_aqi_score ?? route?.average_live_aqi ?? 0);
  const hours = Number(route?.duration_seconds ?? 0) / 3600;
  const exposureScore = Number.isFinite(Number(route?.exposure_score))
    ? Math.round(route.exposure_score)
    : Math.round(avgAqi * hours);
  const { level, color } = exposureLevel(avgAqi);

  // --- Departure options ---------------------------------------------------
  const forecast = Array.isArray(departureForecast) ? departureForecast.filter((f) => Number(f?.aqi) > 0) : [];
  const baseline = forecast.length ? Number(forecast[0].aqi) : 0;
  const options = forecast.map((f, i) => ({
    label: formatTime(f.departure_time),
    estimatedAqi: Math.round(avgAqi * (Number(f.aqi) / baseline)),
    isCurrent: i === 0,
  }));

  const currentDeparture = options[0] || { label: formatTime(departureTime), estimatedAqi: Math.round(avgAqi), isCurrent: true };
  let bestDeparture = currentDeparture;
  options.forEach((o) => { if (o.estimatedAqi < bestDeparture.estimatedAqi) bestDeparture = o; });
  bestDeparture = { ...bestDeparture, isBest: true };

  const savingsPct = currentDeparture.estimatedAqi > 0 && bestDeparture.estimatedAqi < currentDeparture.estimatedAqi
    ? Math.round(((currentDeparture.estimatedAqi - bestDeparture.estimatedAqi) / currentDeparture.estimatedAqi) * 100)
    : 0;

  // --- Peak pollution point ----------------------------------------------
  const peak = findPeakPoint(route);
  const total = checkpointAqis(route).length;
  const peakSegment = peak
    ? { label: total > 1 ? `Checkpoint ${peak.checkpoint} of ${total}` : 'Route checkpoint', aqi: Math.round(peak.aqi) }
    : { label: '--', aqi: '--' };

  // --- Note -----------------------------------------------------------------
  const mins = Math.round(hours * 60);
  const durationText = mins >= 60 ? `${Math.floor(mins / 60)} h ${mins % 60} min` : `${mins} min`;
  let exposureNote;
  if (avgAqi <= 50) {
    exposureNote = `Air quality stays good for the ${durationText} trip, so cumulative exposure is low.`;
  } else if (avgAqi <= 100) {
    exposureNote = `Moderate air quality over ${durationText}; sensitive people should keep windows closed.`;
  } else {
    exposureNote = `Longer travel time (${durationText}) combined with elevated AQI increases cumulative exposure.`;
  }

  return {
    exposureLevel: level,
    exposureBadgeColor: color,
    exposureScore,
    bestDeparture,
    currentDeparture,
    savingsPct,
    peakSegment,
    exposureNote,
    options, // for the departure bar chart
  };
}
