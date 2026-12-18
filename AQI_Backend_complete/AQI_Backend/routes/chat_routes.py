import json
import logging
import re

import requests
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from config import SARVAM_API_KEY
from services.route_context_service import get_route_context
from services.sarvam_service import normalize_language_code, normalize_language_name

logger = logging.getLogger(__name__)
router = APIRouter(tags=["chat"])


class Turn(BaseModel):
    role: str = Field(pattern="^(user|assistant)$")
    content: str = Field(max_length=4000)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=500)
    language_code: str = "en-IN"
    trip: dict = Field(default_factory=dict)
    history: list[Turn] = Field(default_factory=list, max_length=20)


class ContextRequest(BaseModel):
    points: list[list[float]] = Field(min_length=2, max_length=600)


@router.post("/chat/context")
def chat_context(req: ContextRequest):
    """Hospitals, tourist places and towns along a route, from OpenStreetMap."""
    points = [(p[0], p[1]) for p in req.points if len(p) >= 2 and -90 <= p[0] <= 90 and -180 <= p[1] <= 180]
    if len(points) < 2:
        raise HTTPException(422, "At least two valid route points are required")
    return get_route_context(points)


@router.post("/chat")
def chat(req: ChatRequest):
    if not SARVAM_API_KEY:
        raise HTTPException(503, "SARVAM_API_KEY is not configured")

    trip = json.dumps(req.trip, ensure_ascii=False, separators=(",", ":"))
    if len(trip) > 60000:
        raise HTTPException(413, "Trip details are too large")

    language = normalize_language_name(normalize_language_code(req.language_code))
    system = (
        "You are the ArogyaRoute Trip Assistant: a friendly, knowledgeable travel companion for a road "
        f"journey. Reply only in {language}, in short plain text (no markdown symbols; simple lines "
        "starting with '- ' are fine for lists). Be helpful and answer whatever the traveller asks: "
        "the route, air quality and health, hospitals, tourist places and sightseeing, food, culture, "
        "history, festivals, best season, packing, safety, driving tips or general knowledge.\n"
        "How to use the data below:\n"
        "1. Route facts (distance, time, AQI, towns, checkpoints) come from TRIP DATA. Quote them exactly.\n"
        "2. hospitals and touristPlaces in TRIP DATA are real map data (OpenStreetMap) listed with kmFromStart "
        "(distance from the start along the route) and offRouteKm (detour distance). For questions about "
        "hospitals or tourist places, list the most useful ones in travel order with their km, and say "
        "they may be incomplete.\n"
        "3. If those lists are empty or too short (mapDataStatus is 'partial' or 'unavailable', or the "
        "traveller asks about a place not listed), use your own general knowledge of well-known hospitals, "
        "attractions and food in the towns and cities along the route (placesOnTheWay, source, destination). "
        "Say briefly that this is general knowledge and should be confirmed on a maps app. Only name "
        "places you are confident really exist.\n"
        "4. Never invent phone numbers, addresses, opening hours or prices. For live information (current "
        "weather, traffic, road closures, fuel prices, train or bus timings) say you do not have live data "
        "and give typical guidance.\n"
        "5. AQI values are estimates. You are not a doctor: for breathing trouble, chest pain or any "
        "emergency, tell the traveller to call 108 (ambulance) or 112 at once. When the traveller has a "
        "health condition in TRIP DATA, mention relevant precautions.\n"
        "TRIP DATA: __TRIP__"
    )
    system_template = system

    # Keep the last few turns, starting with a user turn.
    history = [t.model_dump() for t in req.history[-6:]]
    while history and history[0]["role"] != "user":
        history.pop(0)

    def build_system(trip_json: str) -> str:
        return system_template.replace("__TRIP__", trip_json)

    def ask(system_text: str, max_tokens: int):
        response = requests.post(
            "https://api.sarvam.ai/v1/chat/completions",
            headers={"api-subscription-key": SARVAM_API_KEY, "Content-Type": "application/json"},
            json={
                "model": "sarvam-105b",
                "messages": [{"role": "system", "content": system_text}, *history,
                             {"role": "user", "content": req.message}],
                "temperature": 0.3,
                "reasoning_effort": "low",
                "max_tokens": max_tokens,
            },
            timeout=90,
        )
        response.raise_for_status()
        choice = response.json()["choices"][0]
        content = choice["message"].get("content") or ""
        content = re.sub(r"<think>.*?</think>", "", content, flags=re.S)
        content = re.sub(r"<think>.*", "", content, flags=re.S).strip()  # unfinished reasoning
        return content, choice.get("finish_reason")

    reply = ""
    try:
        # The model spends part of its token budget on reasoning, so give it plenty of room.
        reply, finish = ask(build_system(trip), 6000)
        if not reply:
            logger.warning("Sarvam chat returned no text (finish_reason=%s); retrying with smaller trip data", finish)
            slim = {k: v for k, v in req.trip.items() if k not in ("airAlongRoute", "options", "path", "points")}
            for key in ("hospitals", "touristPlaces", "placesOnTheWay"):
                if isinstance(slim.get(key), list):
                    slim[key] = slim[key][:25]
            reply, finish = ask(build_system(json.dumps(slim, ensure_ascii=False, separators=(",", ":"))), 8000)
            if not reply:
                logger.warning("Sarvam chat still empty (finish_reason=%s)", finish)
    except (requests.RequestException, KeyError, IndexError, ValueError) as exc:
        detail = getattr(getattr(exc, "response", None), "text", "")
        logger.warning("Sarvam chat failed: %s %s", exc, detail[:300])
        reply = ""
        error = True
    else:
        error = False

    if not reply:
        reply = _answer_from_data(req.trip, req.message)
        if not reply:
            if error:
                raise HTTPException(502, "The assistant could not answer right now. Please try again.")
            raise HTTPException(502, "The assistant returned an empty answer. Please ask again.")
    return {"reply": reply}


_HOSPITAL_WORDS = ("hospital", "doctor", "clinic", "ambulance", "अस्पताल", "ఆసుపత్ర", "ఆస్పత్ర", "ಆಸ್ಪತ್ರೆ", "மருத்துவமனை", "ആശുപത്രി")
_PLACE_WORDS = ("tourist", "visit", "sightsee", "attraction", "places to", "see ", "घूमने", "చూడ", "ಸ್ಥಳ", "சுற்றுலா", "കാണാൻ")


def _answer_from_data(trip: dict, message: str) -> str:
    """Plain list built from the route's map data, used only when the AI gives no text."""
    text = message.lower()
    hospitals, places = trip.get("hospitals") or [], trip.get("touristPlaces") or []
    if hospitals and any(w in text for w in _HOSPITAL_WORDS):
        lines = [f"- {h['name']} (about {h.get('kmFromStart', '?')} km from the start)"
                 + (f", phone {h['phone']}" if h.get("phone") else "") for h in hospitals[:12]]
        return "Hospitals along your route (from map data, may be incomplete):\n" + "\n".join(lines) + "\nIn an emergency call 108."
    if places and any(w in text for w in _PLACE_WORDS):
        lines = [f"- {p['name']} ({p.get('type', 'place')}, about {p.get('kmFromStart', '?')} km from the start)" for p in places[:12]]
        return "Places worth a stop along your route (from map data, may be incomplete):\n" + "\n".join(lines)
    return ""
