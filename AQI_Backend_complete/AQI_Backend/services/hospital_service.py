import json
import math
import time
from typing import Any, Dict, List, Optional, Tuple

import httpx

MAX_ROUTE_POINTS = 12
OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search"
OSRM_ROUTE_URL = "https://router.project-osrm.org/route/v1/driving"


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius_km = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lon2 - lon1)

    a = (
        math.sin(d_phi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    )
    return 2 * radius_km * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _sample_points(
    latitude: float,
    longitude: float,
    route_points: Optional[List[Tuple[float, float]]],
    max_points: int = MAX_ROUTE_POINTS,
) -> List[Tuple[float, float]]:
    if not route_points:
        return [(latitude, longitude)]

    combined = [(latitude, longitude)] + list(route_points)
    if len(combined) <= max_points:
        return combined

    step = (len(combined) - 1) / (max_points - 1)
    return [combined[round(i * step)] for i in range(max_points)]


def _bbox_from_points(
    points: List[Tuple[float, float]],
    radius_km: float,
) -> Tuple[float, float, float, float]:
    lats = [p[0] for p in points]
    lons = [p[1] for p in points]
    min_lat, max_lat = min(lats), max(lats)
    min_lon, max_lon = min(lons), max(lons)

    lat_pad = (radius_km / 111.0) * 1.15
    avg_lat_rad = math.radians((min_lat + max_lat) / 2.0)
    cos_lat = max(0.2, math.cos(avg_lat_rad))
    lon_pad = (radius_km / (111.0 * cos_lat)) * 1.15

    south = max(-90.0, min_lat - lat_pad)
    north = min(90.0, max_lat + lat_pad)
    west = max(-180.0, min_lon - lon_pad)
    east = min(180.0, max_lon + lon_pad)
    return south, west, north, east


def _build_overpass_bbox_query(
    bbox: Tuple[float, float, float, float],
    emergency_only: bool,
) -> str:
    south, west, north, east = bbox
    emergency_filter = '["emergency"~"^(yes|designated|permissive)$"]' if emergency_only else ""
    return f"""
[out:json][timeout:12];
(
  node["amenity"="hospital"]{emergency_filter}({south},{west},{north},{east});
  way["amenity"="hospital"]{emergency_filter}({south},{west},{north},{east});
);
out center tags;
""".strip()


def _fetch_overpass(query: str) -> Optional[Dict[str, Any]]:
    headers = {"User-Agent": "ArogyaRoute/1.0 (contact@arogyaroute.local)"}

    with httpx.Client(timeout=12.0, headers=headers) as client:
        for attempt in range(2):
            for url in OVERPASS_ENDPOINTS:
                try:
                    response = client.post(url, data={"data": query})
                    response.raise_for_status()
                    if not response.text or not response.text.strip():
                        continue
                    parsed = response.json()
                    if isinstance(parsed, dict) and "elements" in parsed:
                        return parsed
                except (httpx.HTTPError, json.JSONDecodeError, ValueError):
                    continue
            if attempt == 0:
                time.sleep(0.5)

    return None


def _fetch_nominatim_hospitals(
    bbox: Tuple[float, float, float, float],
    limit: int,
) -> List[Dict[str, Any]]:
    south, west, north, east = bbox
    headers = {"User-Agent": "ArogyaRoute/1.0 (contact@arogyaroute.local)"}
    params = {
        "q": "hospital",
        "format": "jsonv2",
        "bounded": 1,
        "viewbox": f"{west},{north},{east},{south}",
        "limit": min(max(limit, 5), 30),
        "addressdetails": 1,
    }

    try:
        with httpx.Client(timeout=10.0, headers=headers) as client:
            resp = client.get(NOMINATIM_SEARCH_URL, params=params)
            resp.raise_for_status()
            data = resp.json()
            if not isinstance(data, list):
                return []

            elements: List[Dict[str, Any]] = []
            for idx, entry in enumerate(data):
                try:
                    lat = float(entry["lat"])
                    lon = float(entry["lon"])
                except (KeyError, TypeError, ValueError):
                    continue

                display_name = str(entry.get("display_name") or "Hospital")
                short_name = str(entry.get("name") or display_name.split(",")[0].strip() or "Hospital")
                elements.append(
                    {
                        "type": "nominatim",
                        "id": entry.get("place_id", idx),
                        "lat": lat,
                        "lon": lon,
                        "tags": {
                            "name": short_name,
                            "addr:street": display_name,
                        },
                    }
                )
            return elements
    except (httpx.HTTPError, json.JSONDecodeError, ValueError):
        return []


def _road_metrics(
    client: httpx.Client,
    origin_lat: float,
    origin_lon: float,
    dest_lat: float,
    dest_lon: float,
) -> Tuple[float, float]:
    url = f"{OSRM_ROUTE_URL}/{origin_lon},{origin_lat};{dest_lon},{dest_lat}"
    try:
        resp = client.get(url, params={"overview": "false"}, timeout=3.5)
        resp.raise_for_status()
        payload = resp.json()
        routes = payload.get("routes") or []
        if routes:
            dist_km = round(float(routes[0]["distance"]) / 1000.0, 2)
            duration_min = round(float(routes[0]["duration"]) / 60.0, 1)
            return dist_km, duration_min
    except (httpx.HTTPError, json.JSONDecodeError, ValueError):
        pass

    straight_km = _haversine_km(origin_lat, origin_lon, dest_lat, dest_lon)
    road_km = round(straight_km * 1.25, 2)
    duration_min = round((road_km / 35.0) * 60.0, 1)
    return road_km, duration_min


def _min_distance_to_targets_km(
    lat: float,
    lon: float,
    targets: List[Tuple[float, float]],
) -> float:
    return min((_haversine_km(lat, lon, t_lat, t_lon) for t_lat, t_lon in targets), default=0.0)


def find_hospitals(
    latitude: float,
    longitude: float,
    radius_km: float = 5.0,
    limit: int = 15,
    route_points: Optional[List[Tuple[float, float]]] = None,
    emergency_only: bool = False,
) -> Dict[str, Any]:
    anchors = _sample_points(latitude, longitude, route_points, max_points=MAX_ROUTE_POINTS)
    targets = [(latitude, longitude)] + (list(route_points) if route_points else [])
    bbox = _bbox_from_points(anchors, radius_km=radius_km)

    query = _build_overpass_bbox_query(bbox, emergency_only=emergency_only)
    raw = _fetch_overpass(query)

    if raw and isinstance(raw.get("elements"), list):
        elements = raw["elements"]
    else:
        elements = _fetch_nominatim_hospitals(bbox, limit=limit)

    candidates: Dict[str, Dict[str, Any]] = {}
    for element in elements:
        elem_type = element.get("type", "node")
        elem_id = element.get("id")
        if elem_id is None:
            continue

        tags = element.get("tags", {})
        emergency_tag = str(tags.get("emergency", "")).lower()
        has_emergency = emergency_tag in {"yes", "designated", "permissive"}
        if emergency_only and not has_emergency:
            continue

        if "lat" in element and "lon" in element:
            h_lat, h_lon = float(element["lat"]), float(element["lon"])
        elif "center" in element:
            h_lat, h_lon = float(element["center"]["lat"]), float(element["center"]["lon"])
        else:
            continue

        dist_to_target_km = _min_distance_to_targets_km(h_lat, h_lon, targets)
        if dist_to_target_km > radius_km * 1.25:
            continue

        dist_from_source_km = round(_haversine_km(latitude, longitude, h_lat, h_lon), 2)
        name = tags.get("name") or tags.get("name:en") or "Unnamed Hospital"
        address_parts = [
            tags.get("addr:housenumber"),
            tags.get("addr:street"),
            tags.get("addr:city"),
            tags.get("addr:postcode"),
        ]
        address = ", ".join(part for part in address_parts if part) or None

        key = f"{elem_type}:{elem_id}"
        item = {
            "id": key,
            "name": name,
            "latitude": h_lat,
            "longitude": h_lon,
            "emergency": has_emergency,
            "phone": tags.get("phone") or tags.get("contact:phone"),
            "address": address,
            "distance_from_source_km": dist_from_source_km,
            "distance_from_origin_km": dist_from_source_km,
            "distance_from_route_km": round(dist_to_target_km, 2),
        }

        if key not in candidates or item["distance_from_route_km"] < candidates[key]["distance_from_route_km"]:
            candidates[key] = item

    sorted_hospitals = sorted(
        candidates.values(),
        key=lambda h: h["distance_from_route_km"] if route_points else h["distance_from_source_km"],
    )[:limit]

    with httpx.Client() as client:
        for hospital in sorted_hospitals:
            road_km, travel_min = _road_metrics(
                client,
                latitude,
                longitude,
                hospital["latitude"],
                hospital["longitude"],
            )
            hospital["road_distance_km"] = road_km
            hospital["time_from_source_minutes"] = travel_min
            hospital["travel_time_minutes"] = travel_min

    return {
        "count": len(sorted_hospitals),
        "mode": "route" if route_points else "radius",
        "hospitals": sorted_hospitals,
    }

