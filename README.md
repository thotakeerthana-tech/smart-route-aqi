# ArogyaRoute – Clean Air & Safe Routes

    AQI_Backend_complete/AQI_Backend   FastAPI backend (Python)
    Frontend_complete/Frontend         React + Vite frontend

## 1. Backend
    cd AQI_Backend_complete/AQI_Backend
    python -m venv venv && source venv/bin/activate      # Windows: venv\Scripts\activate
    pip install -r requirements.txt
    # edit .env  (SARVAM_API_KEY, OPENWEATHER_API_KEY, GOOGLE_CLIENT_ID, SECRET_KEY)
    uvicorn main:app --reload --port 8000

Restart the backend after changing `.env` (it is read only at startup).
`.env` is git-ignored; never commit real keys.

## 2. Frontend
    cd Frontend_complete/Frontend
    npm install
    npm run dev          # http://localhost:5174 (see vite.config.js)

`Frontend/.env` holds `VITE_API_URL` (default http://localhost:8000).

## Notes
* Page translations and the Trip Assistant use the Sarvam API (SARVAM_API_KEY).
  A newly selected language is translated in the background the first time (1–2 minutes).
* Traffic (🚦 button on the map): live data and flow colours need a free TomTom key in `TOMTOM_API_KEY`
  (developer.tomtom.com). Without it the app shows an estimate from typical traffic patterns.
* Hospitals / tourist places for the Trip Assistant come from OpenStreetMap (no key needed).
