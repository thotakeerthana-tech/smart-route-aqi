AQI_THRESHOLDS = (
    (50, "Good", "green"),
    (100, "Moderate", "orange"),
    (150, "Unhealthy for Sensitive Groups", "orange"),
    (200, "Unhealthy", "red"),
    (300, "Very Unhealthy", "red"),
    (float("inf"), "Hazardous", "red"),
)


def aqi_category(aqi: float) -> dict:
    for upper_bound, label, color in AQI_THRESHOLDS:
        if aqi <= upper_bound:
            return {"label": label, "color": color}
    raise AssertionError("unreachable")


def is_age_sensitive(age: int) -> bool:
    """Children and older adults are more sensitive to air pollution exposure."""
    return age <= 12 or age >= 60


def health_risk_score(route_aqi_score: float, peak_predicted_aqi: float, age: int, conditions: list[str]) -> float:
    """Prioritize high AQI peaks for people with higher exposure sensitivity."""
    if is_age_sensitive(age) or conditions:
        # A short high-pollution segment matters more for vulnerable profiles.
        return round(0.7 * route_aqi_score + 0.3 * peak_predicted_aqi, 2)
    return round(route_aqi_score, 2)


def health_advice(aqi: float, conditions: list[str], age: int) -> str:
    category = aqi_category(aqi)["label"]
    sensitive = bool(conditions)
    if category == "Good":
        advice = "Air quality is good; normal outdoor travel is suitable."
    elif category == "Moderate":
        advice = "Air quality is acceptable; unusually sensitive people should reduce prolonged outdoor exertion."
    elif category == "Unhealthy for Sensitive Groups":
        advice = "Sensitive groups should reduce outdoor exertion and keep vehicle windows closed where practical."
    else:
        advice = "Reduce outdoor exposure, keep windows closed where practical, and consider a well-fitting mask during unavoidable outdoor travel."
    if sensitive:
        advice += " Because the profile lists " + ", ".join(conditions) + ", this route is assessed more cautiously."
    if is_age_sensitive(age):
        advice += " Age is also treated as an air-pollution sensitivity factor for this recommendation."
    return advice + " This is general air-quality guidance, not medical advice."


def risk_percent(score: float) -> float:
    """Convert the AQI-scale risk score (0-500) to a 0-100 percentage.

    An AQI-scale risk of 300 or more (Very Unhealthy and above) counts as 100%.
    """
    return round(min(max(float(score), 0.0), 300.0) / 300.0 * 100.0, 1)


def precautions(aqi: float, conditions: list[str], age: int) -> list[str]:
    """Short, actionable travel precautions for the route's AQI and the user's profile."""
    tips: list[str] = []
    names = {c.lower() for c in conditions}

    if aqi <= 50:
        tips.append("Air quality is good. No special precautions are needed for this trip.")
    if aqi > 100:
        tips.append("Keep vehicle windows closed and use recirculated air (AC) where practical.")
    if aqi > 150:
        tips.append("Wear a well-fitting N95/FFP2 mask if you must step outside during the trip.")
    if aqi > 200:
        tips.append("Avoid this trip if possible, or travel at the cleanest departure time shown.")
    if aqi > 100 and "asthma" in names:
        tips.append("Carry your reliever inhaler and keep it within reach.")
    if aqi > 100 and "copd" in names:
        tips.append("Keep your prescribed medication handy and limit time outside the vehicle.")
    if aqi > 100 and "heart disease" in names:
        tips.append("Avoid exertion at stops and rest if you feel chest discomfort or breathlessness.")
    if aqi > 100 and is_age_sensitive(age):
        tips.append("Children and older adults should limit time outdoors on this route.")
    tips.append("Take breaks in cleaner areas on long trips. This is general guidance, not medical advice.")
    return tips
