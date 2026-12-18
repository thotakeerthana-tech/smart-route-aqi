import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fetchNearbyHospitals, sampleRoutePoints, formatKm, formatMinutes } from '../utils/hospitals';
import { townsAlong, hospitalsNear, placesOnRoute } from '../utils/towns';

const when = (d) => (d && !isNaN(new Date(d)) ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '–');

const colorFor = (a) => (a <= 50 ? '#10b981' : a <= 100 ? '#f59e0b' : '#ef4444');
const gap = (a, b) => 111 * Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180));

function pathDetails(r) {
  const w = r.waypoints || [];
  if (w.length < 2) return { path: [], points: [] };
  let total = 0;
  const cum = w.map((p, i) => (total += i ? gap(w[i - 1], p) : 0));
  const scale = total ? r.distance_meters / 1000 / total : 0;
  const path = sampleRoutePoints(w, 50).map(([a, b]) => [+a.toFixed(3), +b.toFixed(3)]);
  const colors = path.map((_, i) => w[Math.round((i / (path.length - 1)) * (w.length - 1))].predicted_aqi);
  const points = [0, 1, 2, 3, 4, 5].map((n) => {
    const km = (total * n) / 5;
    const i = n === 5 ? w.length - 1 : Math.max(0, cum.findIndex((c) => c >= km));
    return { km: Math.round(cum[i] * scale), min: Math.round((r.duration_seconds / 60) * (n / 5)), aqi: w[i].predicted_aqi };
  });
  return { path: path.map((p, i) => [...p, colors[i]]), points };
}

/* Main road names for the route, from OpenStreetMap via OSRM. */
export async function fetchRoads(waypoints, signal) {
  const coords = sampleRoutePoints(waypoints, 10).map(([a, b]) => `${b},${a}`).join(';');
  const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=false&steps=true`, { signal });
  const route = (await res.json()).routes?.[0];
  const roads = [];
  route.legs.forEach((leg) => leg.steps.forEach((st) => {
    const name = st.ref || st.name;
    if (!name) return;
    const last = roads[roads.length - 1];
    if (last?.name === name) last.m += st.distance;
    else roads.push({ name, m: st.distance });
  }));
  const min = Math.max(500, route.distance * 0.01);
  return roads.filter((x) => x.m >= min).sort((a, b) => b.m - a.m).slice(0, 15)
    .sort((a, b) => roads.indexOf(a) - roads.indexOf(b))
    .map((x) => ({ name: x.name, km: (x.m / 1000).toFixed(1) }));
}

/* Intermediate places only: the plain start-to-end line is intentionally not shown. */
const viaText = (t) => (t.stops || []).map((x) => x.name).join(' → ');

export function buildTrip(routeData, index) {
  const r = routeData.all_routes[index] || routeData.all_routes[0];
  const start = new Date(routeData.start_time);
  return {
    ...pathDetails(r),
    isBest: !!r.is_recommended,
    options: routeData.all_routes.map((o) => ({
      label: o.label, best: !!o.is_recommended, selected: o === r,
      km: (o.distance_meters / 1000).toFixed(1), min: Math.round(o.duration_seconds / 60),
      aqi: Math.round(o.route_aqi_score), risk: Math.round(o.health_risk_percent ?? 0),
    })),
    cleanest: [...(routeData.departure_forecast || [])].sort((a, b) => a.aqi - b.aqi)[0],
    source: routeData.source,
    destination: routeData.destination,
    departure: routeData.start_time,
    arrival: isNaN(start) ? null : new Date(start.getTime() + r.duration_seconds * 1000).toISOString(),
    option: r.label || (r.is_recommended ? 'Recommended Route' : 'Alternative Route'),
    km: (r.distance_meters / 1000).toFixed(1),
    min: Math.round(r.duration_seconds / 60),
    exposure: r.exposure_score,
    aqi: Math.round(r.route_aqi_score),
    category: r.aqi_category?.label ?? r.aqi_category,
    modelAqi: Math.round(r.average_model_predicted_aqi),
    liveAqi: Math.round(r.average_live_aqi),
    peak: r.peak_point && { aqi: r.peak_point.aqi, checkpoint: r.peak_point.checkpoint, lat: r.peak_point.latitude, lon: r.peak_point.longitude },
    risk: Math.round(r.health_risk_percent ?? 0),
    advice: routeData.localized_display?.health_advice || routeData.health_recommendation?.advice || '',
    precautions: r.precautions || [],
  };
}

/* Compressed trip data lives in the link itself, so no database is needed. */
async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
export async function makeLink(trip) {
  const z = await pipe(new TextEncoder().encode(JSON.stringify(trip)), new CompressionStream('deflate-raw'));
  const b64 = btoa(String.fromCharCode(...z)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${window.location.origin}/#trip=${b64}`;
}
export async function readLink(hash) {
  const bin = atob(hash.replace('#trip=', '').replace(/-/g, '+').replace(/_/g, '/'));
  const out = await pipe(Uint8Array.from(bin, (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw'));
  return JSON.parse(new TextDecoder().decode(out));
}

const Section = ({ title, children }) => (
  <div data-pdf style={{ padding: '10px 16px' }}>
    <h3 style={{ margin: '0 0 6px', fontSize: 15, color: '#065f46', borderBottom: '1px solid #a7f3d0' }}>{title}</h3>
    {children}
  </div>
);

const cell = { border: '1px solid #d1d5db', padding: '3px 6px' };
const Table = ({ head, rows }) => (
  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
    <tbody>
      {[head, ...rows].map((row, i) => (
        <tr key={i} style={{ fontWeight: i === 0 || row.bold ? 700 : 400, background: row.bold ? '#d1fae5' : 'transparent' }}>
          {(row.cells || row).map((c, j) => <td key={j} style={cell}>{c}</td>)}
        </tr>
      ))}
    </tbody>
  </table>
);

export function TripReport({ trip: t, innerRef }) {
  return (
    <div ref={innerRef} style={{ background: '#fff', color: '#111827', fontSize: 13, lineHeight: 1.6, textAlign: 'left' }}>
      <Section title="ArogyaRoute · Trip Overview">
        <div><b>{t.source}</b> → <b>{t.destination}</b></div>
        <div><b>Intermediate path ({t.option}):</b> {t.stops?.length ? viaText(t) : 'No major towns found on this route'}</div>
        <div>Departure: {when(t.departure)} · Arrival (est.): {when(t.arrival)}</div>
      </Section>
      <Section title={t.isBest ? '★ Best Selected Route' : 'Selected Route (not the recommended one)'}>
        <div style={{ background: t.isBest ? '#d1fae5' : '#fef3c7', padding: 8, fontWeight: 700 }}>
          {t.option}<br />{t.km} km · {formatMinutes(t.min)} · AQI {t.aqi}
        </div>
      </Section>
      {t.stops?.length > 0 && t.stops.map((x) => [x.name, `about ${x.km} km from start`])
        .reduce((all, row, n) => { if (n % 20 === 0) all.push([]); all[all.length - 1].push([n + 1, ...row]); return all; }, [])
        .map((rows, n) => (
          <Section key={n} title={n ? 'Intermediate Places (continued)' : 'Intermediate Places on the Selected Route, in Order'}>
            <Table head={['No.', 'Place', 'Distance']} rows={rows} />
          </Section>
        ))}
      {t.roads?.length > 0 && (
        <Section title="Main Roads, in Order (approximate)">
          {t.roads.map((x, i) => <div key={i}>{i + 1}. {x.name} · {x.km} km</div>)}
        </Section>
      )}
      {t.points?.length > 0 && (
        <Section title="Along the Way">
          <Table head={['Distance', 'Time from start', 'Predicted AQI']} rows={t.points.map((p) => [`${p.km} km`, formatMinutes(p.min || 0), p.aqi])} />
        </Section>
      )}
      {t.options?.length > 1 && (
        <Section title="Route Comparison (★ = best)">
          <Table
            head={['Route', 'km', 'Time', 'AQI', ...(t.risk != null ? ['Risk'] : [])]}
            rows={t.options.map((o) => ({ bold: o.best, cells: [`${o.best ? '★ ' : ''}${o.label}${o.selected ? ' (selected)' : ''}`, o.km, formatMinutes(o.min), o.aqi, ...(t.risk != null ? [`${o.risk}/100`] : [])] }))}
          />
        </Section>
      )}
      <Section title="Distance & Duration">
        <div>{t.km} km · {t.min} min · Exposure {t.exposure} AQI·hours</div>
      </Section>
      <Section title="Air Quality">
        <div>Route AQI {t.aqi} ({t.category})</div>
        <div>Average model AQI {t.modelAqi} · Average live estimate {t.liveAqi}</div>
        {t.cleanest && <div>Cleanest departure time (recommended route): {when(t.cleanest.departure_time)}, AQI about {t.cleanest.aqi}</div>}
        {t.peak && <div>Peak: AQI {t.peak.aqi} at checkpoint {t.peak.checkpoint} ({Number(t.peak.lat).toFixed(4)}, {Number(t.peak.lon).toFixed(4)})</div>}
      </Section>
      {t.risk != null && (
        <Section title="Health Risk & Precautions">
          <div>Health risk score: {t.risk}/100</div>
          {t.advice && <p style={{ margin: '4px 0', color: '#111827' }}>{t.advice}</p>}
          {t.precautions?.map((p, i) => <div key={i}>☐ {p}</div>)}
        </Section>
      )}
      <Section title="Nearby Hospitals Along the Route">
        {!t.hospitals && <div>Hospital list could not be loaded (no internet or the map service is busy). Please try Download again.</div>}
        {t.hospitals?.length === 0 && <div>No hospitals found along this route.</div>}
        {t.hospitals?.length > 0 && <div style={{ fontSize: 12, color: '#374151' }}>{t.hospitals.length} hospitals listed, in the order you will pass them.</div>}
      </Section>
      {t.hospitals?.map((h, i) => (
        <div data-pdf key={i} style={{ padding: '2px 16px' }}>
          {t.hospitals[i - 1]?.near !== h.near && <div style={{ fontWeight: 700, color: '#065f46', marginTop: 6 }}>Near {h.near}{h.placeKm != null ? ` (about ${h.placeKm} km from start)` : ''}</div>}
          <div>🏥 <b>{h.name}</b>{h.emergency ? ' · Emergency available' : ''}{h.away != null ? ` · ${formatKm(h.away)} from this point` : ''}</div>
          {h.phone && <div>Phone: {h.phone}</div>}
          {h.address && <div>{h.address}</div>}
        </div>
      ))}
      <div data-pdf style={{ padding: '10px 16px', fontSize: 11, color: '#6b7280' }}>
        AQI values are estimates. This is not medical advice. In an emergency call 108.
      </div>
    </div>
  );
}

/* Each block is rendered as an image (keeps Kannada, Hindi etc. intact) and never split across pages. */
async function makePdf(node) {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = 10;
  for (const el of node.querySelectorAll('[data-pdf]')) {
    const c = await html2canvas(el, { scale: 2, backgroundColor: '#ffffff' });
    const h = (c.height * 190) / c.width;
    if (y + h > 287) { pdf.addPage(); y = 10; }
    pdf.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 10, y, 190, h);
    y += h;
  }
  return pdf.output('blob');
}

const btn = { padding: '8px 12px', borderRadius: 8, border: '1px solid #10b981', background: '#10b981', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer' };

export function ShareActions({ trip, reportRef, ready }) {
  const [note, setNote] = useState('');
  const summary = `ArogyaRoute: ${trip.source} → ${trip.destination} (${trip.option}${trip.stops?.length ? `, via ${trip.stops.map((x) => x.name).join(', ')}` : ''}), ${trip.km} km, ${trip.min} min, AQI ${trip.aqi} (${trip.category}).`;
  const fileName = 'arogyaroute-trip.pdf';

  const run = async (fn) => {
    setNote('Working…');
    try { setNote((await fn()) || ''); }
    catch (e) { setNote(e.name === 'AbortError' ? '' : `Could not complete: ${e.message}`); }
  };
  const save = (blob) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  const download = () => run(async () => save(await makePdf(reportRef.current)));
  const sharePdf = () => run(async () => {
    const blob = await makePdf(reportRef.current);
    const file = new File([blob], fileName, { type: 'application/pdf' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], text: summary }); return ''; }
      catch (e) { if (e.name !== 'NotAllowedError') throw e; }
    }
    save(blob);
    return 'PDF downloaded. Attach it in WhatsApp or your email.';
  });
  const send = (kind) => run(async () => {
    const link = await makeLink(trip);
    const text = `${summary}\n${link}`;
    if (kind === 'copy') {
      try { await navigator.clipboard.writeText(link); return 'Link copied.'; }
      catch { window.prompt('Copy this link:', link); return ''; }
    }
    if (kind === 'wa') window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
    else {
      // Open the tab first so the browser does not block it while the PDF is built.
      const tab = window.open('', '_blank');
      const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
      const body = `${local ? summary : text}\n\nPlease find my trip report attached.`;
      const url = `https://mail.google.com/mail/?view=cm&fs=1&su=${encodeURIComponent('My ArogyaRoute trip details')}&body=${encodeURIComponent(body)}`;
      try { save(await makePdf(reportRef.current)); }
      catch (e) { tab?.close(); throw e; }
      if (tab) tab.location.href = url;
      else window.location.assign(url);
      return 'PDF downloaded. In Gmail, attach it using the paperclip icon.';
    }
  });

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: 12 }}>
      <button type="button" style={btn} disabled={!ready} onClick={download}>⬇ Download PDF</button>
      <button type="button" style={btn} disabled={!ready} onClick={sharePdf}>📎 Share PDF</button>
      <button type="button" style={btn} disabled={!ready} onClick={() => send('wa')}>WhatsApp</button>
      <button type="button" style={btn} disabled={!ready} onClick={() => send('mail')}>Email</button>
      <button type="button" style={btn} disabled={!ready} onClick={() => send('copy')}>🔗 Copy link</button>
      <span role="status" style={{ width: '100%', fontSize: 12 }}>{ready ? note : 'Finding roads and hospitals…'}</span>
    </div>
  );
}

export function TripShare({ routeData, index }) {
  const [open, setOpen] = useState(false);
  const [health, setHealth] = useState(true);
  const [hosp, setHosp] = useState({ ready: false, list: null });
  const [roads, setRoads] = useState({ ready: false, list: [] });
  const [stops, setStops] = useState({ ready: false, list: [] });
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const r = routeData.all_routes[index] || routeData.all_routes[0];
    const totalKm = r.distance_meters / 1000;
    const offline = townsAlong(r.waypoints, totalKm);
    setStops({ ready: false, list: offline });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 25000);
    let live = true;
    placesOnRoute(sampleRoutePoints(r.waypoints, 40), totalKm, ctl.signal)
      .then((list) => live && setStops({ ready: true, list: list.length ? list : offline }))
      .catch(() => live && setStops({ ready: true, list: offline }));
    return () => { live = false; clearTimeout(timer); ctl.abort(); };
  }, [open, routeData, index]);

  useEffect(() => {
    if (!open) return undefined;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 8000);
    let live = true;
    setRoads({ ready: false, list: [] });
    fetchRoads((routeData.all_routes[index] || routeData.all_routes[0]).waypoints, ctl.signal)
      .then((list) => live && setRoads({ ready: true, list }))
      .catch(() => live && setRoads({ ready: true, list: [] }));
    return () => { live = false; clearTimeout(timer); ctl.abort(); };
  }, [open, routeData, index]);

  useEffect(() => {
    if (!open || !stops.ready) return undefined;
    const ctl = new AbortController();
    const r = routeData.all_routes[index] || routeData.all_routes[0];
    const w = r.waypoints || [];
    setHosp({ ready: false, list: null });
    if (!w.length) { setHosp({ ready: true, list: null }); return undefined; }
    const last = w[w.length - 1];
    const step = Math.max(1, Math.ceil(stops.list.length / 6));
    const places = [
      { name: routeData.source, lat: w[0].lat, lon: w[0].lon, km: 0 },
      ...stops.list.filter((_, i) => i % step === 0),
      { name: routeData.destination, lat: last.lat, lon: last.lon, km: Math.round(r.distance_meters / 1000) },
    ];
    const timer = setTimeout(() => ctl.abort(), 90000);
    let live = true;
    const viaBackend = async () => {
      const d = await fetchNearbyHospitals({ latitude: w[0].lat, longitude: w[0].lon, radius_km: 10, limit: 30, route_points: sampleRoutePoints(w, 60) }, ctl.signal);
      return (d.hospitals || []).map((h) => ({
        name: h.name, emergency: h.emergency, phone: h.phone || '', address: h.address || '',
        near: h.nearest_place || 'the route', placeKm: Math.round(h.distance_from_source_km ?? 0), away: h.distance_from_route_km ?? h.distance_km,
      })).sort((a, b) => a.placeKm - b.placeKm);
    };
    (async () => {
      let list = [];
      try { list = await hospitalsNear(places, ctl.signal); } catch (e) { if (e.name === 'AbortError') throw e; }
      if (!list.length) { try { list = await viaBackend(); } catch (e) { if (e.name === 'AbortError') throw e; } }
      if (!list.length) { try { list = await hospitalsNear(places, ctl.signal, 20000); } catch (e) { if (e.name === 'AbortError') throw e; } }
      return list;
    })()
      .then((list) => live && setHosp({ ready: true, list }))
      .catch(() => live && setHosp({ ready: true, list: null }));
    return () => { live = false; clearTimeout(timer); ctl.abort(); };
  }, [open, routeData, index, stops]);

  const trip = { ...buildTrip(routeData, index), hospitals: hosp.list, roads: roads.list, stops: stops.list };
  if (!health) Object.assign(trip, { risk: null, advice: '', precautions: [] });

  return (
    <>
      <button type="button" style={{ ...btn, width: '100%', margin: '6px 0' }} onClick={() => setOpen(true)}>📤 Share / Export PDF</button>
      {open && createPortal(
        <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 5000, background: 'rgba(0,0,0,.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ background: '#fff', color: '#111827', borderRadius: 12, width: 'min(640px, 100%)', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 16px', fontSize: 13 }}>
              <label><input type="checkbox" checked={health} onChange={(e) => setHealth(e.target.checked)} /> Include my health details</label>
              <button type="button" onClick={() => setOpen(false)}>✕ Close</button>
            </div>
            <ShareActions trip={trip} reportRef={ref} ready={hosp.ready && roads.ready && stops.ready} />
            <TripReport trip={trip} innerRef={ref} />
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

export function SharedTripPage() {
  const [trip, setTrip] = useState(null);
  const [bad, setBad] = useState(false);
  const ref = useRef(null);
  useEffect(() => { readLink(window.location.hash).then(setTrip).catch(() => setBad(true)); }, []);
  if (bad) return <p style={{ padding: 24 }}>This trip link is broken or incomplete.</p>;
  if (!trip) return <p style={{ padding: 24 }}>Loading trip…</p>;
  return (
    <main style={{ maxWidth: 640, margin: '0 auto', background: '#fff', color: '#111827' }}>
      <TripReport trip={trip} innerRef={ref} />
      <ShareActions trip={trip} reportRef={ref} ready />
    </main>
  );
}
