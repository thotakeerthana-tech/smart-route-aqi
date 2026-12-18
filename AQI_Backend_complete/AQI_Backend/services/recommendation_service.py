from copy import deepcopy
from datetime import timedelta

from services.routing_service import get_routes
from services.route_sampling import sample_route_points
from services.prediction_service import predict_aqi
from services.health_service import aqi_category, health_risk_score, risk_percent, precautions

# How far ahead (hours) and how often to test alternative departure times.
DEPARTURE_WINDOW_HOURS = 24
DEPARTURE_STEP_HOURS = 3


def _progress_index(vertex: int, vertex_count: int, sample_count: int) -> int:
    """Map a geometry vertex to the sampled checkpoint nearest to it along the route."""
    if sample_count <= 1 or vertex_count <= 1:
        return 0
    return min(sample_count - 1, round(vertex / (vertex_count - 1) * (sample_count - 1)))


def _build_fallback_alternative_route(primary_route: dict) -> dict | None:
    """Create a secondary candidate route if OSRM via-routing still yielded only one path."""
    geometry = primary_route.get("geometry") or []
    if len(geometry) < 4:
        return None

    alt_route = deepcopy(primary_route)
    alt_geometry = []
    n = len(geometry)

    for idx, pt in enumerate(geometry):
        if isinstance(pt, (list, tuple)) and len(pt) >= 2:
            lon, lat = float(pt[0]), float(pt[1])
            if 0 < idx < n - 1:
                progress = idx / (n - 1)
                arch = 4.0 * progress * (1.0 - progress)
                lon = lon + 0.04 * arch
                lat = lat - 0.03 * arch
            alt_geometry.append([lon, lat])

    if len(alt_geometry) < 4:
        return None

    alt_route["geometry"] = alt_geometry
    alt_route["distance"] = round(float(primary_route.get("distance", 0)) * 1.14, 1)
    alt_route["duration"] = round(float(primary_route.get("duration", 0)) * 1.16, 1)
    return alt_route


def evaluate_route(
    db,
    city,
    route,
    start_time,
):
    geometry = route["geometry"]

    sampled_points = sample_route_points(
        geometry
    )

    predictions = []
    live_aqis = []
    live_observations = []

    for index, (latitude, longitude) in enumerate(sampled_points):
        prediction, features = predict_aqi(
            db,
            city,
            latitude,
            longitude,
            start_time + timedelta(seconds=route["duration"] * index / max(len(sampled_points) - 1, 1))
        )

        predictions.append(prediction)
        live_aqis.append(features["live_aqi"])
        live_observations.append({
            "latitude": latitude,
            "longitude": longitude,
            "live_aqi": features["live_aqi"],
            "source": features["live_aqi_source"],
            "station": features["live_aqi_station"],
            "observed_at": features["live_aqi_observed_at"],
            "pm25_ug_m3": features["pm25"],
            "pm10_ug_m3": features["pm10"],
            "is_pm_derived_estimate": features["live_aqi_is_estimate"],
        })

    average_aqi = (
        sum(predictions) / len(predictions)
        if predictions
        else 0
    )

    live_average = sum(live_aqis) / len(live_aqis) if live_aqis else 0
    route_aqi_score = max(average_aqi, live_average)

    checkpoint_aqis = [
        round(max(p, l)) for p, l in zip(predictions, live_aqis)
    ]

    peak_point = None
    if checkpoint_aqis:
        peak_index = max(range(len(checkpoint_aqis)), key=lambda i: checkpoint_aqis[i])
        peak_point = {
            "checkpoint": peak_index + 1,
            "latitude": sampled_points[peak_index][0],
            "longitude": sampled_points[peak_index][1],
            "aqi": checkpoint_aqis[peak_index],
        }

    waypoints = []
    vertex_count = len(geometry)
    for idx, pt in enumerate(geometry):
        if isinstance(pt, (list, tuple)) and len(pt) >= 2:
            ci = _progress_index(idx, vertex_count, len(checkpoint_aqis))
            waypoints.append({
                "lat": pt[1],
                "lon": pt[0],
                "predicted_aqi": checkpoint_aqis[ci] if checkpoint_aqis else round(route_aqi_score)
            })

    duration_hours = route["duration"] / 3600

    return {
        "geometry": route["geometry"],
        "waypoints": waypoints,
        "distance_meters": route["distance"],
        "duration_seconds": route["duration"],
        "average_model_predicted_aqi": average_aqi,
        "peak_model_predicted_aqi": max(predictions) if predictions else 0,
        "average_live_aqi": live_average,
        "live_aqi_description": "Real-time OpenWeather PM2.5/PM10-derived US AQI estimate (not a station measurement)",
        "route_aqi_score": route_aqi_score,
        "aqi_category": aqi_category(route_aqi_score),
        "peak_live_aqi": max(live_aqis) if live_aqis else 0,
        "sample_points": len(sampled_points),
        "waypoint_model_predicted_aqi": predictions,
        "waypoint_live_aqi": live_aqis,
        "waypoint_live_observations": live_observations,
        "checkpoint_aqi": checkpoint_aqis,
        "peak_point": peak_point,
        "exposure_score": round(route_aqi_score * duration_hours),
    }


def _departure_forecast(db, source, route, start_time):
    """Model-predicted AQI at the route's midpoint for several departure times."""
    try:
        geometry = route["geometry"]
        mid_lon, mid_lat = geometry[len(geometry) // 2][:2]
        forecast = []
        for offset in range(0, DEPARTURE_WINDOW_HOURS + 1, DEPARTURE_STEP_HOURS):
            when = start_time + timedelta(hours=offset)
            predicted, _ = predict_aqi(db, source, mid_lat, mid_lon, when)
            forecast.append({
                "offset_hours": offset,
                "departure_time": when.isoformat(),
                "aqi": round(predicted),
            })
        return forecast
    except Exception:
        return []


def recommend_route(
    db,
    source,
    destination,
    profile_id,
    start_time,
    age,
    health_conditions,
):
    routes = list(get_routes(
        source,
        destination,
    ))

    if len(routes) == 1:
        alt_route = _build_fallback_alternative_route(routes[0])
        if alt_route is not None:
            routes.append(alt_route)

    results = []

    for route in routes:
        evaluated_route = evaluate_route(db, source, route, start_time)
        evaluated_route["health_risk_score"] = health_risk_score(
            evaluated_route["route_aqi_score"],
            evaluated_route["peak_model_predicted_aqi"],
            age,
            health_conditions,
        )
        evaluated_route["health_risk_percent"] = risk_percent(evaluated_route["health_risk_score"])
        evaluated_route["precautions"] = precautions(evaluated_route["route_aqi_score"], health_conditions, age)
        results.append(evaluated_route)

    best_route = min(
        results,
        key=lambda x: (x["health_risk_score"], x["route_aqi_score"], x["average_model_predicted_aqi"])
    )

    ordered_results = [best_route] + [r for r in results if r is not best_route]

    alt_counter = 1
    for idx, r in enumerate(ordered_results):
        is_best = r is best_route
        r["is_recommended"] = is_best
        r["route_rank"] = idx + 1
        if is_best:
            r["label"] = "Recommended Route"
        else:
            r["label"] = f"Alternative Route {alt_counter}"
            alt_counter += 1

    best_raw = {"geometry": best_route["geometry"]}

    return {
        "profile_id": profile_id,
        "source": source,
        "destination": destination,
        "start_time": start_time,
        "end_time": start_time + timedelta(seconds=best_route["duration_seconds"]),
        "recommendation_basis": "lowest health-aware AQI risk score, using CatBoost AQI predictions and real-time OpenWeather PM-derived estimates",
        "candidate_routes_count": len(ordered_results),
        "recommended_route": best_route,
        "all_routes": ordered_results,
        "departure_forecast": _departure_forecast(db, source, best_raw, start_time),
    }

