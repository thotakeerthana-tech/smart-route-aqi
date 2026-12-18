from typing import Optional

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from services.traffic_service import get_traffic, traffic_tile

router = APIRouter(tags=["traffic"])


class TrafficRequest(BaseModel):
    points: list[list[float]] = Field(min_length=2, max_length=600)
    duration_seconds: Optional[float] = None
    departure: Optional[str] = None


@router.post("/route/traffic")
def route_traffic(req: TrafficRequest):
    points = [(p[0], p[1]) for p in req.points if len(p) >= 2 and -90 <= p[0] <= 90 and -180 <= p[1] <= 180]
    if len(points) < 2:
        raise HTTPException(422, "At least two valid route points are required")
    return get_traffic(points, req.duration_seconds, req.departure)


@router.get("/route/traffic/tiles/{z}/{x}/{y}.png")
def route_traffic_tile(z: int, x: int, y: int):
    if not (0 <= z <= 22 and 0 <= x < 2 ** z and 0 <= y < 2 ** z):
        raise HTTPException(404)
    tile = traffic_tile(z, x, y)
    if tile is None:
        raise HTTPException(404)
    return Response(tile, media_type="image/png", headers={"Cache-Control": "public, max-age=60"})
