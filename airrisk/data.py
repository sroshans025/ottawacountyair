"""Loading and cleaning of the daily AQI dataset (EPA AirData export)."""

from __future__ import annotations

import logging
import os
import threading

import numpy as np
import pandas as pd

from .categories import classify_key

log = logging.getLogger(__name__)

DATA_FILE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "miami5yrs.csv")

# The EPA export stores dates as MM/DD/YYYY. (An earlier version of the app parsed
# them as DD/MM/YYYY, which silently dropped ~60% of rows and mis-dated the rest.)
DATE_FORMAT = "%m/%d/%Y"

COLUMN_MAP = {
    "Date": "date",
    "Overall AQI Value": "aqi",
    "Main Pollutant": "pollutant",
    "Site Name (of Overall AQI)": "site_name",
    "Site ID (of Overall AQI)": "site_id",
    "Source (of Overall AQI)": "source",
    "Ozone": "ozone",
    "PM10": "pm10",
    "PM25": "pm25",
}
POLLUTANT_COLUMNS = ("ozone", "pm10", "pm25")
POLLUTANT_LABELS = {"Ozone": "Ozone", "PM2.5": "PM2.5", "PM10": "PM10"}

_lock = threading.Lock()
_cache: dict[str, pd.DataFrame] = {}


def _clean(raw: pd.DataFrame) -> pd.DataFrame:
    missing = [c for c in COLUMN_MAP if c not in raw.columns]
    if missing:
        raise ValueError(f"Dataset is missing required columns: {', '.join(missing)}")

    df = raw.rename(columns=COLUMN_MAP)[list(COLUMN_MAP.values())].copy()
    df["date"] = pd.to_datetime(df["date"].astype(str).str.strip(), format=DATE_FORMAT, errors="coerce")
    bad_dates = int(df["date"].isna().sum())
    if bad_dates:
        log.warning("Dropping %d rows with unparseable dates", bad_dates)

    df["aqi"] = pd.to_numeric(df["aqi"], errors="coerce")
    for col in POLLUTANT_COLUMNS:
        # The export uses "." for "no reading"; coerce to NaN.
        df[col] = pd.to_numeric(df[col], errors="coerce")

    df = df.dropna(subset=["date", "aqi"])
    df = df[(df["aqi"] >= 0) & (df["aqi"] <= 500)]

    before = len(df)
    df = df.sort_values("date").drop_duplicates(subset="date", keep="first")
    if len(df) != before:
        log.warning("Dropped %d duplicate dates", before - len(df))

    for col in ("pollutant", "site_name", "site_id", "source"):
        df[col] = df[col].astype("object").where(df[col].notna(), None)
        df[col] = df[col].map(lambda v: v.strip() if isinstance(v, str) else v)
        df[col] = df[col].map(lambda v: v or None)

    df["aqi"] = df["aqi"].astype(int)
    df["category"] = df["aqi"].map(classify_key)
    return df.reset_index(drop=True)


def load_dataset(path: str = DATA_FILE) -> pd.DataFrame:
    """Return the cleaned dataset, cached per path for the lifetime of the process."""
    cached = _cache.get(path)
    if cached is not None:
        return cached
    with _lock:
        if path not in _cache:
            raw = pd.read_csv(path, dtype=str, keep_default_na=True)
            df = _clean(raw)
            if df.empty:
                raise ValueError("Dataset contains no valid rows")
            log.info("Loaded %d daily readings (%s to %s)", len(df), df["date"].min().date(), df["date"].max().date())
            _cache[path] = df
    return _cache[path]


def daily_series(df: pd.DataFrame) -> pd.Series:
    """Continuous daily AQI series with any gaps filled by linear interpolation."""
    s = df.set_index("date")["aqi"].astype(float)
    s = s.asfreq("D").interpolate(limit_direction="both")
    return s


def row_to_dict(row) -> dict:
    def num(v):
        return None if v is None or (isinstance(v, float) and np.isnan(v)) else int(v)

    return {
        "date": row.date.strftime("%Y-%m-%d"),
        "aqi": int(row.aqi),
        "category": row.category,
        "pollutant": row.pollutant,
        "ozone": num(row.ozone),
        "pm10": num(row.pm10),
        "pm25": num(row.pm25),
        "site_id": row.site_id,
        "site_name": row.site_name,
        "source": row.source,
    }
