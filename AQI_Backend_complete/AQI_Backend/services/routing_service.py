"""No-key routing for a Leaflet + OpenStreetMap classroom/demo deployment."""

from functools import lru_cache
from threading import Lock
from time import monotonic, sleep
from typing import Optional

import requests

from config import NOMINATIM_USER_AGENT

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
# Free fallback for classroom demos when the shared Nominatim service blocks
# an IP address. It is only used for named places, not reverse geocoding.
OPEN_METEO_GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search"
OSRM_URL = "https://router.project-osrm.org/route/v1/driving"
INDIA_BOUNDS = (6.0, 37.8, 68.0, 98.5)  # south, north, west, east
NOMINATIM_MINIMUM_INTERVAL_SECONDS = 1.0
_nominatim_lock = Lock()
_last_nominatim_request = 0.0

PLACE_ALIASES = {
    "banglore": "Bangalore",
    "bengalore": "Bangalore",
    "bombay": "Mumbai",
    "calcutta": "Kolkata",
    "madras": "Chennai",
}

LOCAL_FALLBACK_COORDS = {
    "basar": (18.8794, 77.9516),
    "nizamabad": (18.6725, 78.0941),
    "nirmal": (19.0965, 78.3426),
    "hyderabad": (17.3850, 78.4867),
    "warangal": (17.9689, 79.5941),
    "karimnagar": (18.4386, 79.1288),
}

DETOUR_OFFSETS = [
    (-0.035, 0.045),
    (0.045, -0.040),
    (-0.065, -0.030),
    (0.070, 0.050),
]


def normalize_place_name(place: str) -> str:
    """Correct common Indian city misspellings before geocoding."""
    parts = [part.strip() for part in place.split(",")]
    if parts:
        parts[0] = PLACE_ALIASES.get(parts[0].lower(), parts[0])
    return ", ".join(part for part in parts if part)


def _throttle_nominatim() -> None:
    """Comply with Nominatim's public-service limit of at most one request/sec."""
    global _last_nominatim_request
    with _nominatim_lock:
        wait_time = NOMINATIM_MINIMUM_INTERVAL_SECONDS - (monotonic() - _last_nominatim_request)
        if wait_time > 0:
            sleep(wait_time)
        _last_nominatim_request = monotonic()


def _validate_india_coordinates(latitude: float, longitude: float, place: str) -> tuple[float, float]:
    south, north, west, east = INDIA_BOUNDS
    if not (south <= latitude <= north and west <= longitude <= east):
        raise ValueError(f"{place!r} resolved outside India. Please enter a city or locality in India.")
    return latitude, longitude


def _lookup_local_fallback(place: str) -> Optional[tuple[float, float]]:
    first_token = place.split(",")[0].strip().lower()
    if first_token in LOCAL_FALLBACK_COORDS:
        lat, lon = LOCAL_FALLBACK_COORDS[first_token]
        return _validate_india_coordinates(lat, lon, place)
    return None


def _get_open_meteo_coordinates(place: str) -> tuple[float, float]:
    """Fallback geocoder for city/locality input when Nominatim is unavailable."""
    query_name = place.split(",")[0].strip()
    try:
        response = requests.get(
            OPEN_METEO_GEOCODING_URL,
            params={
                "name": query_name,
                "count": 1,
                "language": "en",
                "format": "json",
                "country_code": "IN",
            },
            timeout=20,
        )
        response.raise_for_status()
        results = response.json().get("results") or []
        if results:
            return _validate_india_coordinates(
                float(results[0]["latitude"]),
                float(results[0]["longitude"]),
                place,
            )
    except requests.RequestException:
        pass

    local = _lookup_local_fallback(place)
    if local is not None:
        return local

    raise ValueError(f"Location not found: {place}")


@lru_cache(maxsize=256)
def get_coordinates(place: str) -> tuple[float, float]:
    """Resolve one place through OSM Nominatim, caching repeat searches."""
    place = normalize_place_name(place)
    search_query = place if "india" in place.lower() else f"{place}, India"
    _throttle_nominatim()

    try:
        response = requests.get(
            NOMINATIM_URL,
            params={
                "q": search_query,
                "format": "jsonv2",
                "limit": 1,
                "countrycodes": "in",
            },
            headers={"User-Agent": NOMINATIM_USER_AGENT},
            timeout=20,
        )
        if response.status_code == 403:
            return _get_open_meteo_coordinates(place)
        response.raise_for_status()
        results = response.json()
        if not results:
            return _get_open_meteo_coordinates(place)
        return _validate_india_coordinates(float(results[0]["lat"]), float(results[0]["lon"]), place)
    except requests.RequestException:
        return _get_open_meteo_coordinates(place)


def _fetch_osrm_route(coords_param: str, alternatives: str = "true") -> list[dict]:
    response = requests.get(
        f"{OSRM_URL}/{coords_param}",
        params={
            "alternatives": alternatives,
            "overview": "full",
            "geometries": "geojson",
        },
        timeout=30,
    )
    response.raise_for_status()
    payload = response.json()
    if payload.get("code") != "Ok" or not payload.get("routes"):
        return []
    return [
        {
            "distance": route["distance"],
            "duration": route["duration"],
            "geometry": route["geometry"]["coordinates"],
        }
        for route in payload["routes"]
    ]


def _is_too_similar(geom_a: list, geom_b: list) -> bool:
    """Return True if two geometries have nearly identical length and midpoint."""
    if not geom_a or not geom_b:
        return True
    if geom_a == geom_b:
        return True
    mid_a = geom_a[len(geom_a) // 2]
    mid_b = geom_b[len(geom_b) // 2]
    same_midpoint = (
        abs(float(mid_a[0]) - float(mid_b[0])) < 0.005
        and abs(float(mid_a[1]) - float(mid_b[1])) < 0.005
    )
    similar_length = abs(len(geom_a) - len(geom_b)) <= 2
    return same_midpoint and similar_length


def get_routes(source: str, destination: str) -> list[dict]:
    """Fetch all available driving routes from OSRM in GeoJSON [longitude, latitude] form."""
    source_lat, source_lon = get_coordinates(source)
    destination_lat, destination_lon = get_coordinates(destination)

    routes = _fetch_osrm_route(
        f"{source_lon},{source_lat};{destination_lon},{destination_lat}",
        alternatives="true",
    )
    if not routes:
        raise RuntimeError("OSRM could not calculate a driving route: no routes returned")

    unique_routes: list[dict] = []
    for route in routes:
        geom = route.get("geometry") or []
        if geom and not any(_is_too_similar(geom, existing.get("geometry") or []) for existing in unique_routes):
            unique_routes.append(route)

    for d_lat, d_lon in DETOUR_OFFSETS:
        mid_lat = (source_lat + destination_lat) / 2.0 + d_lat
        mid_lon = (source_lon + destination_lon) / 2.0 + d_lon
        try:
            via_routes = _fetch_osrm_route(
                f"{source_lon},{source_lat};{mid_lon},{mid_lat};{destination_lon},{destination_lat}",
                alternatives="false",
            )
            for candidate in via_routes:
                geom = candidate.get("geometry") or []
                if geom and not any(_is_too_similar(geom, existing.get("geometry") or []) for existing in unique_routes):
                    unique_routes.append(candidate)
        except requests.RequestException:
            continue

    return unique_routes

