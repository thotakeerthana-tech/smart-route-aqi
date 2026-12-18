"""Traffic details for a route.

* With TOMTOM_API_KEY set: live traffic (delays, jams, road works, closures) from TomTom.
* Without a key, or if TomTom fails: an estimate from typical traffic patterns by time of day.
"""
import hashlib
import logging
import math
import threading
import time
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

import httpx
import numpy as np
from concurrent.futures import ThreadPoolExecutor

from config import TOMTOM_API_KEY

logger = logging.getLogger(__name__)
Point = Tuple[float, float]

_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_CACHE_TTL = 180  # live traffic changes quickly
_LOCK = threading.Lock()

_CATEGORY = {
    "JAM": "Traffic jam",
    "ROAD_WORK": "Road works",
    "ROAD_CLOSURE": "Road closed",
    "LANE_CLOSURE": "Lane closed",
    "ACCIDENT": "Accident",
    "BROKEN_DOWN_VEHICLE": "Broken-down vehicle",
    "DANGEROUS_CONDITIONS": "Dangerous conditions",
    "WEATHER": "Bad weather",
    "OTHER": "Traffic slowdown",
}


def _km(a: Point, b: Point) -> float:
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(b[1] - a[1]) / 2) ** 2
    return 2 * 6371.0 * math.atan2(math.sqrt(h), math.sqrt(1 - h))


def _cumulative(points: List[Point]) -> List[float]:
    cum = [0.0]
    for i in range(1, len(points)):
        cum.append(cum[-1] + _km(points[i - 1], points[i]))
    return cum


def _even(items: list, n: int) -> list:
    if len(items) <= n:
        return list(items)
    step = (len(items) - 1) / (n - 1)
    return [items[round(i * step)] for i in range(n)]


def _level_from_ratio(ratio: float) -> str:
    return "light" if ratio < 0.08 else "moderate" if ratio < 0.2 else "heavy"


def _minutes(seconds: float) -> int:
    return int(round(seconds / 60))


def _summary(source: str, live: bool, total_km: float, free_s: float, traffic_s: float, stretches: list, **extra) -> dict:
    delay_s = max(traffic_s - free_s, 0.0)
    return {
        "source": source,
        "live": live,
        "level": _level_from_ratio(delay_s / max(free_s, 1.0)),
        "totalKm": round(total_km, 1),
        "freeFlowMin": _minutes(free_s),
        "withTrafficMin": _minutes(traffic_s),
        "delayMin": _minutes(delay_s),
        "avgSpeedKmh": round(total_km / max(traffic_s / 3600, 0.01)),
        "stretches": stretches,
        "tiles": bool(TOMTOM_API_KEY),
        **extra,
    }



# ── Exact incident locations (TomTom Traffic Incident Details) ───────────────

_ICON_KIND = {0: "other", 1: "accident", 2: "fog", 3: "dangerous", 4: "rain", 5: "ice", 6: "jam",
              7: "lane_closed", 8: "road_closed", 9: "road_works", 10: "wind", 11: "flooding",
              14: "broken_down"}
_KIND_LABEL = {"accident": "Accident", "jam": "Traffic jam", "road_closed": "Road closed",
               "lane_closed": "Lane closed", "road_works": "Road works", "broken_down": "Broken-down vehicle",
               "dangerous": "Dangerous conditions", "fog": "Fog", "rain": "Heavy rain", "ice": "Ice on road",
               "wind": "Strong wind", "flooding": "Flooding", "other": "Traffic incident"}
_INCIDENT_FIELDS = ("{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,"
                    "events{description,code,iconCategory},startTime,endTime,from,to,length,delay,roadNumbers}}}")
_MAX_CHUNK_KM = 80.0   # TomTom limits one request to a 10,000 km² box
_MAX_CHUNKS = 30
_MATCH_KM = 0.5        # an incident counts as "on the route" within this distance of the road


def _bboxes(path: List[Point], cum: List[float]) -> List[Tuple[float, float, float, float]]:
    chunks, cur, start = [], [path[0]], 0.0
    for p, c in zip(path[1:], cum[1:]):
        cur.append(p)
        if c - start >= _MAX_CHUNK_KM:
            chunks.append(cur)
            cur, start = [p], c
    if len(cur) > 1:
        chunks.append(cur)
    boxes = []
    for pts in chunks[:_MAX_CHUNKS]:
        lats, lons = [p[0] for p in pts], [p[1] for p in pts]
        boxes.append((min(lons) - 0.02, min(lats) - 0.02, max(lons) + 0.02, max(lats) + 0.02))
    return boxes


def _fetch_incidents(box: Tuple[float, float, float, float]) -> Optional[list]:
    try:
        response = httpx.get(
            "https://api.tomtom.com/traffic/services/5/incidentDetails",
            params={"key": TOMTOM_API_KEY, "bbox": ",".join(f"{v:.5f}" for v in box), "fields": _INCIDENT_FIELDS,
                    "language": "en-GB", "timeValidityFilter": "present"},
            timeout=20,
        )
        response.raise_for_status()
        return response.json().get("incidents", [])
    except (httpx.HTTPError, ValueError, KeyError) as exc:
        logger.warning("TomTom incident lookup failed: %s", exc)
        return None


def _incidents(path: List[Point], cum: List[float]) -> Optional[List[dict]]:
    """Accidents, jams, closures and road works lying on the route, with exact positions."""
    boxes = _bboxes(path, cum)
    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(_fetch_incidents, boxes))
    if all(r is None for r in results):
        return None

    lat = np.array([p[0] for p in path])
    lon = np.array([p[1] for p in path])

    def nearest(la: float, lo: float) -> Tuple[float, int]:
        dy = (lat - la) * 111.32
        dx = (lon - lo) * 111.32 * math.cos(math.radians(la))
        d = np.hypot(dx, dy)
        i = int(np.argmin(d))
        return float(d[i]), i

    found, seen = [], set()
    for chunk in results:
        for inc in chunk or []:
            props, geom = inc.get("properties") or {}, inc.get("geometry") or {}
            coords = geom.get("coordinates") or []
            if geom.get("type") == "Point":
                coords = [coords]
            coords = [c for c in coords if isinstance(c, (list, tuple)) and len(c) >= 2]
            if not coords:
                continue
            ends = [coords[0], coords[len(coords) // 2], coords[-1]]
            best = min((nearest(c[1], c[0]) for c in ends), key=lambda x: x[0])
            if best[0] > _MATCH_KM:
                continue
            key = props.get("id") or (props.get("iconCategory"), round(coords[0][0], 4), round(coords[0][1], 4))
            if key in seen:
                continue
            seen.add(key)

            kind = _ICON_KIND.get(int(props.get("iconCategory", 0)), "other")
            magnitude = int(props.get("magnitudeOfDelay", 0))
            level = "heavy" if (magnitude >= 3 or kind == "road_closed") else \
                    "moderate" if (magnitude == 2 or kind in ("accident", "lane_closed", "flooding")) else "light"
            events = props.get("events") or []
            mid = coords[len(coords) // 2]
            at = cum[best[1]]
            length_km = float(props.get("length") or 0) / 1000
            found.append({
                "kind": kind,
                "label": _KIND_LABEL.get(kind, "Traffic incident"),
                "level": level,
                "accident": kind == "accident",
                "road": ", ".join(props.get("roadNumbers") or []),
                "detail": (events[0].get("description") if events else "") or "",
                "from": props.get("from") or "",
                "to": props.get("to") or "",
                "since": props.get("startTime") or "",
                "fromKm": round(at),
                "toKm": round(at + length_km),
                "lengthKm": round(length_km, 1),
                "speedKmh": None,
                "delayMin": _minutes(float(props.get("delay") or 0)),
                "lat": mid[1],
                "lon": mid[0],
                "path": [[c[1], c[0]] for c in _even(coords, 40)] if len(coords) > 1 else [],
            })
    return found


# ── Live traffic (TomTom) ────────────────────────────────────────────────────

_SECTION_KIND = {"JAM": "jam", "ROAD_WORK": "road_works", "ROAD_CLOSURE": "road_closed", "LANE_CLOSURE": "lane_closed",
                 "ACCIDENT": "accident", "BROKEN_DOWN_VEHICLE": "broken_down", "DANGEROUS_CONDITIONS": "dangerous",
                 "WEATHER": "rain", "OTHER": "other"}
_MAGNITUDE_LEVEL = {0: "light", 1: "light", 2: "moderate", 3: "heavy", 4: "heavy"}


def _tomtom(points: List[Point]) -> dict:
    waypoints = _even(points, 80)
    locations = ":".join(f"{la:.5f},{lo:.5f}" for la, lo in waypoints)
    response = httpx.get(
        f"https://api.tomtom.com/routing/1/calculateRoute/{locations}/json",
        params={
            "key": TOMTOM_API_KEY,
            "traffic": "true",
            "travelMode": "car",
            "routeType": "fastest",
            "sectionType": "traffic",
            "computeTravelTimeFor": "all",
        },
        timeout=30,
    )
    response.raise_for_status()
    route = response.json()["routes"][0]
    s = route["summary"]
    traffic_s = float(s["travelTimeInSeconds"])
    delay_s = float(s.get("trafficDelayInSeconds", 0))
    free_s = float(s.get("noTrafficTravelTimeInSeconds") or max(traffic_s - delay_s, 1.0))

    path = [(p["latitude"], p["longitude"]) for leg in route["legs"] for p in leg["points"]]
    cum = _cumulative(path)
    stretches = []
    for sec in route.get("sections", []):
        if sec.get("sectionType") != "TRAFFIC":
            continue
        a = max(0, min(int(sec["startPointIndex"]), len(path) - 1))
        b = max(a, min(int(sec["endPointIndex"]), len(path) - 1))
        kind = sec.get("simpleCategory", "OTHER")
        shown = [[la, lo] for la, lo in _even(path[a:b + 1], 40)]
        stretches.append({
            "kind": _SECTION_KIND.get(kind, "other"),
            "accident": kind == "ACCIDENT",
            "label": _CATEGORY.get(kind, "Traffic slowdown"),
            "level": _MAGNITUDE_LEVEL.get(int(sec.get("magnitudeOfDelay", 0)), "moderate"),
            "fromKm": round(cum[a]),
            "toKm": round(cum[b]),
            "lengthKm": round(cum[b] - cum[a], 1),
            "speedKmh": round(sec["effectiveSpeedInKmh"]) if sec.get("effectiveSpeedInKmh") is not None else None,
            "delayMin": _minutes(float(sec.get("delayInSeconds", 0))),
            "lat": path[a][0],
            "lon": path[a][1],
            "path": shown,
        })
    stretches.sort(key=lambda x: -x["delayMin"])
    incidents = _incidents(path, cum)
    if incidents:
        # Exact incident records win; keep route slow-downs that no incident explains.
        for sec in stretches:
            if not any(i["fromKm"] - 1 <= sec["fromKm"] <= i["toKm"] + 1 for i in incidents):
                incidents.append(sec)
        stretches = incidents
    order = {"heavy": 0, "moderate": 1, "light": 2}
    stretches = sorted(stretches, key=lambda x: (not x.get("accident"), order[x["level"]], -x["delayMin"]))[:60]
    historic = s.get("historicTrafficTravelTimeInSeconds")
    return _summary("tomtom", True, float(s["lengthInMeters"]) / 1000, free_s, traffic_s, stretches,
                    typicalMin=_minutes(float(historic)) if historic else None,
                    incidentsChecked=incidents is not None)


# ── Estimate from typical traffic patterns ───────────────────────────────────

_URBAN_BY_HOUR = [(0, 5, 0.03), (5, 7, 0.10), (7, 8, 0.25), (8, 11, 0.50), (11, 16, 0.28),
                  (16, 17, 0.40), (17, 21, 0.60), (21, 23, 0.15), (23, 24, 0.05)]


def _urban_factor(when: datetime) -> float:
    hour = when.hour + when.minute / 60
    factor = next(v for a, b, v in _URBAN_BY_HOUR if a <= hour < b)
    return factor * (1.0 if when.weekday() < 5 else 0.7)


def _parse_when(departure: Optional[str]) -> datetime:
    if departure:
        try:
            return datetime.fromisoformat(departure.replace("Z", "+00:00")).replace(tzinfo=None)
        except ValueError:
            pass
    return datetime.now()


def _delay_seconds(total: float, free_s: float, start: datetime, urban_km: float) -> float:
    """Extra seconds this route is expected to take when leaving at `start`."""
    f_start = _urban_factor(start)
    f_end = _urban_factor(start + timedelta(seconds=free_s))
    per_km_s = free_s / max(total, 0.1)
    highway_f = 0.01 + 0.05 * (f_start + f_end) / 2
    return (urban_km * per_km_s * f_start + urban_km * per_km_s * f_end
            + max(total - 2 * urban_km, 0) * per_km_s * highway_f)


def _estimate(points: List[Point], duration_s: Optional[float], departure: Optional[str], note: str = "") -> dict:
    cum = _cumulative(points)
    total = cum[-1]
    free_s = float(duration_s) if duration_s and duration_s > 0 else total / 55 * 3600
    start = _parse_when(departure)
    arrival = start + timedelta(seconds=free_s)
    f_start, f_end = _urban_factor(start), _urban_factor(arrival)
    urban_km = min(12.0, total / 3)
    per_km_s = free_s / max(total, 0.1)
    delay_s = _delay_seconds(total, free_s, start, urban_km)

    # Expected delay for this route at every departure hour of the day, so the busy and
    # best times shown are worked out for this route rather than fixed text.
    day = start.replace(minute=0, second=0, microsecond=0)
    hourly = [_minutes(_delay_seconds(total, free_s, day.replace(hour=h), urban_km)) for h in range(24)]
    peak = max(hourly)
    busy: List[List[int]] = []
    if peak >= 3:  # shorter routes barely change through the day
        cut = peak * 0.7
        h = 0
        while h < 24:
            if hourly[h] >= cut:
                first = h
                while h < 24 and hourly[h] >= cut:
                    h += 1
                busy.append([first, h])
            else:
                h += 1
    best = min(range(24), key=lambda h: (hourly[h], abs(h - start.hour)))

    def stretch(label: str, a_km: float, b_km: float, factor: float) -> Optional[dict]:
        if factor < 0.15:
            return None
        idx = [i for i, c in enumerate(cum) if a_km <= c <= b_km] or [0]
        seg = [list(points[i]) for i in idx]
        return {
            "kind": "estimate", "estimated": True, "label": label,
            "level": "light" if factor < 0.2 else "moderate" if factor < 0.4 else "heavy",
            "fromKm": round(a_km), "toKm": round(b_km), "lengthKm": round(b_km - a_km, 1),
            "speedKmh": round(40 / (1 + factor)),
            "delayMin": _minutes((b_km - a_km) * per_km_s * factor),
            "lat": seg[0][0], "lon": seg[0][1], "path": _even(seg, 40),
        }

    stretches = [x for x in (
        stretch("Busy city traffic near the start", 0, urban_km, f_start),
        stretch("Busy city traffic near the destination", total - urban_km, total, f_end),
    ) if x]
    return _summary(
        "estimate", False, total, free_s, free_s + delay_s, stretches,
        hourlyDelayMin=hourly, busyWindows=busy, bestHour=best,
        bestSavingMin=max(0, _minutes(delay_s) - hourly[best]), departureHour=start.hour, note=note,
    )


# ── Public entry point ───────────────────────────────────────────────────────

def get_traffic(points: List[Point], duration_s: Optional[float] = None, departure: Optional[str] = None) -> dict:
    if TOMTOM_API_KEY:
        key = hashlib.sha1(";".join(f"{p[0]:.3f},{p[1]:.3f}" for p in _even(points, 40)).encode()).hexdigest()
        now = time.time()
        with _LOCK:
            hit = _CACHE.get(key)
            if hit and now - hit[0] < _CACHE_TTL:
                return hit[1]
        try:
            data = _tomtom(points)
            with _LOCK:
                if len(_CACHE) > 100:
                    _CACHE.clear()
                _CACHE[key] = (now, data)
            return data
        except (httpx.HTTPError, KeyError, IndexError, ValueError) as exc:
            logger.warning("TomTom traffic lookup failed, using an estimate: %s", exc)
            return _estimate(points, duration_s, departure, note="Live traffic is unavailable right now.")
    return _estimate(points, duration_s, departure)


def traffic_tile(z: int, x: int, y: int) -> Optional[bytes]:
    """Traffic-flow map tile (proxied so the key never reaches the browser)."""
    if not TOMTOM_API_KEY:
        return None
    try:
        response = httpx.get(
            f"https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.png",
            params={"key": TOMTOM_API_KEY, "tileSize": 256}, timeout=10,
        )
        return response.content if response.status_code == 200 else None
    except httpx.HTTPError:
        return None
