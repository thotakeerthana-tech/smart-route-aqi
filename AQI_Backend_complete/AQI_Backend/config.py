import os
from pathlib import Path
from dotenv import load_dotenv

# Load .env from AQI_Backend directory (or current working directory)
BASE_DIR = Path(__file__).resolve().parent
env_path = BASE_DIR / ".env"
if env_path.exists():
    load_dotenv(dotenv_path=env_path)
else:
    load_dotenv()


def _get_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or str(raw).strip() == "":
        return default
    try:
        return int(str(raw).strip())
    except ValueError:
        return default


def _get_list(name: str, default: list[str]) -> list[str]:
    raw = os.getenv(name)
    if not raw or not str(raw).strip():
        return default
    return [item.strip() for item in str(raw).split(",") if item.strip()]


# ── App & Environment ──────────────────────────────────────────────────────
APP_NAME = os.getenv("APP_NAME", "ArogyaRoute API")
APP_ENV = os.getenv("APP_ENV", "development")
DEBUG = os.getenv("DEBUG", "true").lower() in ("1", "true", "yes", "on")
API_HOST = os.getenv("API_HOST", "127.0.0.1")
API_PORT = _get_int("API_PORT", 8000)

# ── Security & JWT Auth ────────────────────────────────────────────────────
SECRET_KEY = os.getenv("SECRET_KEY", "change-this-secret-key-in-production")
ALGORITHM = os.getenv("JWT_ALGORITHM", os.getenv("ALGORITHM", "HS256"))
ACCESS_TOKEN_EXPIRE_MINUTES = _get_int("ACCESS_TOKEN_EXPIRE_MINUTES", 60)
REFRESH_TOKEN_EXPIRE_DAYS = _get_int("REFRESH_TOKEN_EXPIRE_DAYS", 7)
ADMIN_API_KEY = os.getenv("ADMIN_API_KEY", "admin-dev-key")

# ── CORS ───────────────────────────────────────────────────────────────────
CORS_ORIGINS = _get_list(
    "CORS_ORIGINS",
    [
        "http://localhost:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5174",
         "https://smart-route-aqi1.onrender.com",
    ],
)

# ── PostgreSQL & MongoDB ───────────────────────────────────────────────────
POSTGRES_USER = os.getenv("POSTGRES_USER", "postgres")
POSTGRES_PASSWORD = os.getenv("POSTGRES_PASSWORD", "postgres")
POSTGRES_HOST = os.getenv("POSTGRES_HOST", "localhost")
POSTGRES_PORT = _get_int("POSTGRES_PORT", 5432)
POSTGRES_DB = os.getenv("POSTGRES_DB", "arogyaroute")

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    f"postgresql+psycopg2://{POSTGRES_USER}:{POSTGRES_PASSWORD}@{POSTGRES_HOST}:{POSTGRES_PORT}/{POSTGRES_DB}",
)

MONGODB_URL = os.getenv("MONGODB_URL", "mongodb://localhost:27017")
MONGODB_DB = os.getenv("MONGODB_DB", "arogyaroute")

# ── External APIs & ML Models ──────────────────────────────────────────────
OPENWEATHER_API_KEY = os.getenv("OPENWEATHER_API_KEY", "")
OSRM_BASE_URL = os.getenv("OSRM_BASE_URL", "https://router.project-osrm.org")
NOMINATIM_BASE_URL = os.getenv("NOMINATIM_BASE_URL", "https://nominatim.openstreetmap.org")
SARVAM_API_KEY = os.getenv("SARVAM_API_KEY", "")
TOMTOM_API_KEY = os.getenv("TOMTOM_API_KEY", "").strip()  # optional: live traffic
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
CATBOOST_MODEL_PATH = os.getenv("CATBOOST_MODEL_PATH", str(BASE_DIR / "models" / "catboost_aqi.cbm"))

# ── Names imported elsewhere (main.py, routing_service.py) ─────────────────
# Defaults only; values from .env take precedence.
FRONTEND_ORIGINS = _get_list("FRONTEND_ORIGINS", CORS_ORIGINS)
NOMINATIM_USER_AGENT = os.getenv("NOMINATIM_USER_AGENT", "ArogyaRoute/2.0 (student project)")
