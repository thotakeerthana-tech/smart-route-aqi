"""Real hospitals, tourist places and towns along a route (OpenStreetMap / Overpass).

The Trip Assistant uses this so it can answer "hospitals on the way?" and "tourist places
on the way?" from map data instead of guessing.  Results are cached per route.
"""
import hashlib
import logging
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

import httpx

logger = logging.getLogger(__name__)

OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]
_HEADERS = {"User-Agent": "ArogyaRoute/1.0 (contact@arogyaroute.local)"}
_CACHE: Dict[str, Tuple[float, Dict[str, Any]]] = {}
_CACHE_TTL = 6 * 3600
_CACHE_MAX = 100
_LOCK = threading.Lock()

Point = Tuple[float, float]


def _km(a_lat: float, a_lon: float, b_lat: float, b_lon: float) -> float:
    p1, p2 = math.radians(a_lat), math.radians(b_lat)
    d_phi = p2 - p1
    d_lam = math.radians(b_lon - a_lon)
    h = math.sin(d_phi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(d_lam / 2) ** 2
    return 2 * 6371.0 * math.atan2(math.sqrt(h), math.sqrt(1 - h))


def _overpass(query: str, timeout: float = 50.0) -> Optional[List[dict]]:
    with httpx.Client(timeout=timeout, headers=_HEADERS) as client:
        for url in OVERPASS_ENDPOINTS:
            try:
                response = client.post(url, data={"data": query})
                if response.status_code != 200:
                    continue
                data = response.json()
                if isinstance(data, dict) and isinstance(data.get("elements"), list):
                    return data["elements"]
            except (httpx.HTTPError, ValueError):
                continue
    return None


def _sample(points: List[Point], step_km: float) -> List[Point]:
    out = [points[0]]
    acc, last = 0.0, points[0]
    for p in points[1:]:
        acc += _km(last[0], last[1], p[0], p[1])
        last = p
        if acc >= step_km:
            out.append(p)
            acc = 0.0
    if out[-1] != points[-1]:
        out.append(points[-1])
    return out


class _Route:
    def __init__(self, points: List[Point]):
        self.points = points
        self.cum = [0.0]
        for i in range(1, len(points)):
            self.cum.append(self.cum[-1] + _km(*points[i - 1], *points[i]))
        self.total = self.cum[-1]

    def locate(self, lat: float, lon: float) -> Tuple[float, float]:
        """(distance from route in km, distance travelled along the route in km)."""
        best, at = float("inf"), 0.0
        for (plat, plon), c in zip(self.points, self.cum):
            d = _km(lat, lon, plat, plon)
            if d < best:
                best, at = d, c
        return best, at


def _coords(e: dict) -> Optional[Tuple[float, float]]:
    lat = e.get("lat", (e.get("center") or {}).get("lat"))
    lon = e.get("lon", (e.get("center") or {}).get("lon"))
    if lat is None or lon is None:
        return None
    return float(lat), float(lon)


def _name(tags: dict) -> str:
    return (tags.get("name:en") or tags.get("name") or "").strip()


def _around(samples: List[Point], radius_m: int, selector: str) -> str:
    return "".join(f"{selector}(around:{radius_m},{la:.4f},{lo:.4f});" for la, lo in samples)


def _hospitals(route: _Route, samples: List[Point]) -> Optional[List[dict]]:
    q = f'[out:json][timeout:45];({_around(samples, 7000, "nwr[\"amenity\"=\"hospital\"]")});out center tags 700;'
    elements = _overpass(q)
    if elements is None:
        return None
    found, seen = [], set()
    for e in elements:
        tags, pos = e.get("tags") or {}, _coords(e)
        name = _name(tags)
        if not name or not pos:
            continue
        off, at = route.locate(*pos)
        key = (name.lower(), round(pos[0], 3), round(pos[1], 3))
        if off > 8 or key in seen:
            continue
        seen.add(key)
        found.append({
            "name": name,
            "km": round(at),
            "off": round(off, 1),
            "emergency": tags.get("emergency") == "yes",
            "phone": tags.get("phone") or tags.get("contact:phone") or "",
            "place": tags.get("addr:city") or tags.get("addr:town") or tags.get("addr:district") or "",
            "_score": (2 if tags.get("emergency") == "yes" else 0) + (1 if tags.get("phone") or tags.get("contact:phone") else 0) + (1 if tags.get("wikidata") else 0),
        })
    found.sort(key=lambda h: (-h["_score"], h["off"]))
    top = sorted(found[:40], key=lambda h: h["km"])
    for h in top:
        h.pop("_score", None)
    return top


_ATTRACTION_FILTERS = [
    'nwr["tourism"~"^(attraction|museum|viewpoint|zoo|theme_park|gallery|aquarium)$"]["name"]',
    'nwr["historic"~"^(monument|castle|fort|palace|archaeological_site|ruins|memorial|temple)$"]["name"]',
    'nwr["natural"~"^(waterfall|beach|peak|hot_spring)$"]["name"]',
    'nwr["leisure"="nature_reserve"]["name"]["wikidata"]',
    'nwr["amenity"="place_of_worship"]["name"]["wikidata"]',
]


def _kind(tags: dict) -> str:
    for k in ("tourism", "historic", "natural"):
        if tags.get(k) and tags[k] != "yes":
            return tags[k].replace("_", " ")
    if tags.get("leisure") == "nature_reserve":
        return "nature reserve"
    if tags.get("amenity") == "place_of_worship":
        return f"{tags.get('religion', '')} place of worship".strip()
    return "attraction"


def _attractions(route: _Route, samples: List[Point]) -> Optional[List[dict]]:
    body = "".join(_around(samples, 12000, f) for f in _ATTRACTION_FILTERS)
    elements = _overpass(f"[out:json][timeout:55];({body});out center tags 900;", timeout=65.0)
    if elements is None:
        return None
    found, seen = [], set()
    for e in elements:
        tags, pos = e.get("tags") or {}, _coords(e)
        name = _name(tags)
        if not name or not pos:
            continue
        off, at = route.locate(*pos)
        if off > 14 or name.lower() in seen:
            continue
        seen.add(name.lower())
        score = (3 if tags.get("wikidata") else 0) + (2 if tags.get("wikipedia") else 0) \
            + (2 if tags.get("heritage") else 0) + (1 if tags.get("name:en") else 0) \
            + (1 if tags.get("tourism") in ("attraction", "museum", "zoo", "theme_park") else 0) \
            + (1 if tags.get("historic") in ("fort", "castle", "palace") else 0) \
            + (1 if tags.get("natural") == "waterfall" else 0)
        found.append({"name": name, "kind": _kind(tags), "km": round(at), "off": round(off, 1), "_score": score, "_bin": int(at / max(route.total / 10, 1))})
    # Spread the picks along the whole journey: best few from each tenth of the route.
    chosen: List[dict] = []
    for b in range(11):
        group = sorted((a for a in found if a["_bin"] == b), key=lambda a: (-a["_score"], a["off"]))
        chosen.extend(group[:4])
    chosen.sort(key=lambda a: a["km"])
    for a in chosen:
        a.pop("_score", None)
        a.pop("_bin", None)
    return chosen[:40]


def _towns(route: _Route, samples: List[Point]) -> Optional[List[dict]]:
    q = f'[out:json][timeout:40];({_around(samples, 5000, "node[\"place\"~\"^(city|town)$\"][\"name\"]")});out 600;'
    elements = _overpass(q)
    if elements is None:
        return None
    first, last = route.points[0], route.points[-1]
    found, seen = [], set()
    for e in elements:
        tags, pos = e.get("tags") or {}, _coords(e)
        name = _name(tags)
        if not name or not pos or name.lower() in seen:
            continue
        if _km(*pos, *first) < 8 or _km(*pos, *last) < 8:
            continue
        off, at = route.locate(*pos)
        if off > 6:
            continue
        seen.add(name.lower())
        found.append({"name": name, "km": round(at), "kind": tags.get("place", "town")})
    found.sort(key=lambda t: t["km"])
    return found[:45]


def get_route_context(points: List[Point]) -> Dict[str, Any]:
    key = hashlib.sha1(
        ";".join(f"{p[0]:.3f},{p[1]:.3f}" for p in points[:: max(1, len(points) // 40)]).encode()
    ).hexdigest()
    now = time.time()
    with _LOCK:
        hit = _CACHE.get(key)
        if hit and now - hit[0] < _CACHE_TTL:
            return hit[1]

    route = _Route(points)
    samples = _sample(points, max(10.0, route.total / 24))
    with ThreadPoolExecutor(max_workers=3) as pool:
        jobs = {
            "hospitals": pool.submit(_hospitals, route, samples),
            "attractions": pool.submit(_attractions, route, samples),
            "towns": pool.submit(_towns, route, samples),
        }
        results = {}
        for name, job in jobs.items():
            try:
                results[name] = job.result()
            except Exception:  # never let one lookup break the assistant
                logger.exception("Route context lookup failed: %s", name)
                results[name] = None

    data = {
        "totalKm": round(route.total, 1),
        "complete": all(v is not None for v in results.values()),
        **{k: (v or []) for k, v in results.items()},
    }
    if data["complete"]:
        with _LOCK:
            if len(_CACHE) >= _CACHE_MAX:
                _CACHE.pop(min(_CACHE, key=lambda k: _CACHE[k][0]), None)
            _CACHE[key] = (now, data)
    return data
