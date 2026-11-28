"""US EPA Air Quality Index categories and health guidance.

Breakpoints and wording follow the EPA AirNow AQI basics guide.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class Category:
    key: str
    label: str
    low: int
    high: int
    color: str
    general: str
    sensitive: str


CATEGORIES: tuple[Category, ...] = (
    Category(
        "good", "Good", 0, 50, "#2fb67c",
        "Air quality is satisfactory and poses little or no risk.",
        "Enjoy outdoor activities as usual.",
    ),
    Category(
        "moderate", "Moderate", 51, 100, "#e0b62b",
        "Air quality is acceptable for most people.",
        "Unusually sensitive people should consider limiting prolonged or heavy outdoor exertion.",
    ),
    Category(
        "usg", "Unhealthy for Sensitive Groups", 101, 150, "#f08a32",
        "The general public is less likely to be affected.",
        "People with heart or lung disease, older adults, children and teens should reduce prolonged or heavy exertion outdoors.",
    ),
    Category(
        "unhealthy", "Unhealthy", 151, 200, "#e5484d",
        "Everyone may begin to experience health effects; reduce prolonged outdoor exertion.",
        "Sensitive groups should avoid prolonged or heavy exertion and move activities indoors.",
    ),
    Category(
        "very_unhealthy", "Very Unhealthy", 201, 300, "#9b59b6",
        "Health alert: the risk of health effects is increased for everyone.",
        "Sensitive groups should avoid all physical activity outdoors.",
    ),
    Category(
        "hazardous", "Hazardous", 301, 500, "#8e2c48",
        "Health warning of emergency conditions: everyone is more likely to be affected.",
        "Everyone should avoid all outdoor exertion and remain indoors.",
    ),
)

CATEGORY_KEYS = tuple(c.key for c in CATEGORIES)
_BY_KEY = {c.key: c for c in CATEGORIES}


def classify(aqi: float | None) -> Category | None:
    """Return the EPA category for an AQI value (values are rounded first)."""
    if aqi is None or aqi != aqi:  # None or NaN
        return None
    value = round(float(aqi))
    for cat in CATEGORIES:
        if value <= cat.high:
            return cat
    return CATEGORIES[-1]


def classify_key(aqi: float | None) -> str | None:
    cat = classify(aqi)
    return cat.key if cat else None


def get(key: str) -> Category:
    return _BY_KEY[key]


def as_dicts() -> list[dict]:
    return [asdict(c) for c in CATEGORIES]
