// name,lat,lon (approximate town centres)
const DATA = `Delhi,28.64,77.22;Faridabad,28.41,77.31;Palwal,28.14,77.33;Kosi Kalan,27.79,77.44;Mathura,27.49,77.67;Agra,27.18,78.01;Dholpur,26.70,77.89;Morena,26.50,78.00;Gwalior,26.22,78.18;Datia,25.67,78.46;Jhansi,25.45,78.57;Lalitpur,24.69,78.42;Sagar,23.84,78.74;Narsinghpur,22.95,79.19;Lakhnadon,22.60,79.60;Seoni,22.09,79.55;Nagpur,21.15,79.09;Hinganghat,20.55,78.84;Pandharkawada,20.02,78.54;Adilabad,19.66,78.53;Nirmal,19.10,78.34;Armoor,18.79,78.29;Nizamabad,18.67,78.09;Metpalli,18.85,78.63;Korutla,18.82,78.71;Jagtial,18.79,78.91;Karimnagar,18.44,79.13;Peddapalli,18.61,79.38;Ramagundam,18.76,79.48;Mancherial,18.87,79.44;Huzurabad,18.20,79.40;Hanamkonda,18.01,79.56;Warangal,17.97,79.59;Jangaon,17.73,79.15;Bhongir,17.51,78.89;Kamareddy,18.32,78.34;Siddipet,18.10,78.85;Hyderabad,17.39,78.49;Shadnagar,17.07,78.20;Jadcherla,16.77,78.14;Mahabubnagar,16.74,77.99;Wanaparthy,16.36,78.06;Kurnool,15.83,78.04;Dhone,15.40,77.87;Gooty,15.12,77.63;Anantapur,14.68,77.60;Penukonda,14.08,77.60;Hindupur,13.83,77.49;Chikkaballapur,13.43,77.73;Devanahalli,13.25,77.71;Bengaluru,12.97,77.59;
Jaipur,26.91,75.79;Ajmer,26.45,74.64;Kota,25.18,75.84;Jhalawar,24.60,76.16;Guna,24.65,77.31;Shivpuri,25.42,77.66;Vidisha,23.53,77.81;Bhopal,23.26,77.41;Hoshangabad,22.75,77.72;Itarsi,22.61,77.76;Betul,21.91,77.90;Pandhurna,21.59,78.52;Indore,22.72,75.86;Ujjain,23.18,75.78;Khandwa,21.83,76.35;Burhanpur,21.31,76.23;Akola,20.71,77.00;Amravati,20.93,77.75;Wardha,20.75,78.60;Chandrapur,19.95,79.30;Yavatmal,20.39,78.12;Nanded,19.15,77.31;Parbhani,19.27,76.77;Latur,18.40,76.56;Solapur,17.66,75.91;Vijayapura,16.83,75.71;Hospet,15.27,76.39;Chitradurga,14.23,76.40;Tumakuru,13.34,77.10;Hubballi,15.36,75.12;Davanagere,14.46,75.92;Belagavi,15.85,74.50;Kolhapur,16.70,74.24;Satara,17.68,74.00;Pune,18.52,73.86;Mumbai,19.08,72.88;Nashik,20.00,73.79;Dhule,20.90,74.78;Surat,21.17,72.83;Vadodara,22.31,73.18;Ahmedabad,23.02,72.57;Udaipur,24.59,73.71;Chhatrapati Sambhajinagar,19.88,75.34;Ahmednagar,19.09,74.74;
Suryapet,17.14,79.62;Khammam,17.25,80.15;Kodad,16.99,79.97;Vijayawada,16.51,80.65;Guntur,16.31,80.44;Ongole,15.51,80.05;Nellore,14.44,79.99;Tirupati,13.63,79.42;Chittoor,13.22,79.10;Kolar,13.14,78.13;Hosur,12.74,77.83;Krishnagiri,12.52,78.21;Dharmapuri,12.13,78.16;Salem,11.66,78.15;Vellore,12.92,79.13;Chennai,13.08,80.27;Kadapa,14.47,78.82;Nandyal,15.48,78.48;Rajahmundry,17.00,81.80;Visakhapatnam,17.69,83.22;Mysuru,12.30,76.64;
Kanpur,26.45,80.33;Lucknow,26.85,80.95;Prayagraj,25.44,81.85;Varanasi,25.32,82.97;Jabalpur,23.18,79.99;Rewa,24.53,81.30;Katni,23.83,80.39;Raipur,21.25,81.63;Alwar,27.55,76.63;Gurugram,28.46,77.03;Meerut,28.98,77.71;Ambala,30.38,76.78;Panipat,29.39,76.97;Chandigarh,30.73,76.78`;

const TOWNS = DATA.split(/;\s*/).map((row) => {
  const [name, lat, lon] = row.trim().split(',');
  return { name, lat: +lat, lon: +lon };
});

const km = (a, b) => 111 * Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180));

/** Towns within 12 km of the route, in travel order. */
export function townsAlong(waypoints, totalKm) {
  if (!waypoints?.length) return [];
  let total = 0;
  const cum = waypoints.map((p, i) => (total += i ? km(waypoints[i - 1], p) : 0));
  const first = waypoints[0];
  const last = waypoints[waypoints.length - 1];
  return TOWNS.map((t) => {
    let best = Infinity;
    let at = 0;
    waypoints.forEach((p, i) => { const d = km(t, p); if (d < best) { best = d; at = cum[i]; } });
    return { ...t, off: best, at };
  })
    .filter((t) => t.off <= 12 && km(t, first) > 15 && km(t, last) > 15)
    .sort((a, b) => a.at - b.at)
    .map(({ name, lat, lon, at }) => ({ name, lat, lon, km: Math.round((at / (total || 1)) * totalKm) }));
}

const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

async function overpass(query, signal) {
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }), signal });
      if (!res.ok) continue;
      const json = await res.json();
      if (Array.isArray(json.elements)) return json.elements;
    } catch (e) {
      if (e.name === 'AbortError') throw e;
    }
  }
  throw new Error('Overpass lookup failed');
}

const addressOf = (t) => [t['addr:housename'], t['addr:street'], t['addr:suburb'] || t['addr:neighbourhood'], t['addr:city'] || t['addr:town'] || t['addr:village'] || t['addr:district'], t['addr:state'], t['addr:postcode']]
  .filter(Boolean).join(', ') || t['addr:full'] || '';

/**
 * Named hospitals near each place (one OpenStreetMap request, up to 3 per place).
 * Unnamed hospitals are shown as "Hospital (name not mapped)" rather than dropped.
 */
export async function hospitalsNear(places, signal, radiusM = 9000) {
  const query = `[out:json][timeout:60];(${places.map((p) => `nwr[amenity~"^(hospital|clinic)$"][healthcare!="dentist"](around:${radiusM},${p.lat},${p.lon});`).join('')});out center tags 800;`;
  const elements = await overpass(query, signal);
  const all = elements
    .map((e) => ({ ...e.tags, lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon, id: `${e.type}${e.id}` }))
    .filter((h) => Number.isFinite(h.lat) && Number.isFinite(h.lon));
  const seen = new Set();
  const out = [];
  places.forEach((p) => {
    all
      .map((h) => ({ h, away: km(p, h) }))
      .filter((x) => x.away <= radiusM / 1000 + 0.5)
      // real hospitals first, then named clinics
      .sort((a, b) => ((a.h.amenity === 'hospital' ? 0 : 6) + a.away) - ((b.h.amenity === 'hospital' ? 0 : 6) + b.away))
      .filter((x) => x.h.name || x.h['name:en'] || x.h.amenity === 'hospital')
      .filter((x) => !seen.has(`${p.name}|${x.h.id}`))
      .slice(0, 3)
      .forEach(({ h, away }) => {
        seen.add(`${p.name}|${h.id}`);
        out.push({
          name: h['name:en'] || h.name || 'Hospital (name not mapped)',
          emergency: h.emergency === 'yes',
          phone: h.phone || h['contact:phone'] || '',
          address: addressOf(h),
          near: p.name, placeKm: p.km, away,
        });
      });
  });
  return out;
}

/**
 * Real towns/cities/villages lying on the selected route, in travel order.
 * Uses OpenStreetMap place nodes within ~4 km of the sampled route line.
 * `sampled` is [[lat, lon], ...]; returns [{ name, lat, lon, km }].
 */
export async function placesOnRoute(sampled, totalKm, signal) {
  if (!sampled || sampled.length < 2) return [];
  const pts = sampled.map(([lat, lon]) => ({ lat, lon }));
  let total = 0;
  const cum = pts.map((p, i) => (total += i ? km(pts[i - 1], p) : 0));
  const around = pts.map((p) => `node[place~"^(city|town)$"][name](around:4000,${p.lat},${p.lon});`).join('');
  const minor = pts.map((p) => `node[place="village"][name](around:2000,${p.lat},${p.lon});`).join('');
  let els;
  try {
    els = await overpass(`[out:json][timeout:40];(${around}${total < 150 ? minor : ''});out 400;`, signal);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    return [];
  }
  const first = pts[0];
  const last = pts[pts.length - 1];
  const found = new Map();
  els.forEach((e) => {
    const name = e.tags?.['name:en'] || e.tags?.name;
    if (!name || !Number.isFinite(e.lat)) return;
    const t = { lat: e.lat, lon: e.lon };
    if (km(t, first) < 8 || km(t, last) < 8) return;
    let best = Infinity;
    let at = 0;
    pts.forEach((p, i) => { const d = km(t, p); if (d < best) { best = d; at = cum[i]; } });
    const rank = { city: 0, town: 1, village: 2 }[e.tags.place] ?? 3;
    const prev = found.get(name);
    if (!prev || best < prev.off) found.set(name, { name, lat: e.lat, lon: e.lon, off: best, at, rank });
  });
  let list = [...found.values()].sort((a, b) => a.at - b.at);
  // keep the list readable: at most 14 places, preferring bigger ones
  if (list.length > 14) {
    const keep = new Set([...list].sort((a, b) => a.rank - b.rank || a.off - b.off).slice(0, 14).map((x) => x.name));
    list = list.filter((x) => keep.has(x.name));
  }
  return list.map(({ name, lat, lon, at }) => ({ name, lat, lon, km: Math.round((at / (total || 1)) * totalKm) }));
}
