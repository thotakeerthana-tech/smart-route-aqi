import math
from typing import Any, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, field_validator

from services.hospital_service import MAX_ROUTE_POINTS, find_hospitals

router = APIRouter(prefix="/route", tags=["Nearby Hospitals"])

MAX_INPUT_ROUTE_POINTS = 500


class HospitalSearchRequest(BaseModel):
    latitude: float = Field(
        ge=-90,
        le=90,
        description="Origin: the user's location or the route start",
    )
    longitude: float = Field(
        ge=-180,
        le=180,
        description="Origin longitude: the user's location or the route start",
    )
    radius_km: float = Field(
        default=5.0,
        ge=0.5,
        le=25.0,
        description="Search radius in km, or corridor width along the route",
    )
    limit: int = Field(
        default=15,
        ge=1,
        le=30,
        description="Maximum number of hospitals to return",
    )
    emergency_only: bool = Field(
        default=False,
        description="Filter only hospitals tagged with an emergency department",
    )
    route_points: Optional[list[list[float]]] = Field(
        default=None,
        description="Optional [[lat, lon], ...] polyline. When provided, searches along the route.",
    )

    @field_validator("route_points")
    @classmethod
    def check_route_points(cls, points: Optional[list[list[float]]]) -> Optional[list[list[float]]]:
        if points is None:
            return points
        if len(points) > MAX_INPUT_ROUTE_POINTS:
            raise ValueError(f"route_points can hold at most {MAX_INPUT_ROUTE_POINTS} points")
        for point in points:
            if len(point) != 2 or not all(math.isfinite(v) for v in point):
                raise ValueError("each route point must be [latitude, longitude]")
            if not (-90 <= point[0] <= 90 and -180 <= point[1] <= 180):
                raise ValueError("route point latitude/longitude out of valid range")
        return points


@router.post("/nearby-hospitals")
def nearby_hospitals(request: HospitalSearchRequest) -> dict[str, Any]:
    """Find hospitals around a single point or along a route polyline."""
    try:
        formatted_route = (
            [(float(p[0]), float(p[1])) for p in request.route_points]
            if request.route_points
            else None
        )
        return find_hospitals(
            latitude=request.latitude,
            longitude=request.longitude,
            radius_km=request.radius_km,
            limit=request.limit,
            route_points=formatted_route,
            emergency_only=request.emergency_only,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

