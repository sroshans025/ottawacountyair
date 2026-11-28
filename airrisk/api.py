"""JSON + CSV API consumed by the dashboard."""

from __future__ import annotations

import csv
import io
import logging
import math
from datetime import date, datetime

import pandas as pd
from flask import Blueprint, Response, jsonify, request

from . import categories as cats
from .data import POLLUTANT_LABELS, load_dataset, row_to_dict
from .model import MAX_HORIZON, get_forecaster

log = logging.getLogger(__name__)
bp = Blueprint("api", __name__, url_prefix="/api")

LOCATION = {
    "city": "Miami",
    "region": "Ottawa County, Oklahoma",
    "monitors": [
        {"id": "40-115-9004", "name": "Quapaw Shelter"},
        {"id": "40-115-9007", "name": "Ottawa County monitor"},
    ],
    "source": "US EPA Air Quality System (AQS) daily AQI export",
}
SORT_FIELDS = {"date", "aqi", "ozone", "pm10", "pm25"}
MAX_PAGE_SIZE = 100


class ApiError(Exception):
    def __init__(self, message: str, status: int = 400, code: str = "bad_request"):
        super().__init__(message)
        self.message, self.status, self.code = message, status, code


@bp.errorhandler(ApiError)
def _api_error(err: ApiError):
    return jsonify({"error": {"code": err.code, "message": err.message}}), err.status


# --------------------------------------------------------------------------- params

def _int_param(name: str, default: int, lo: int, hi: int) -> int:
    raw = request.args.get(name)
    if raw is None or raw == "":
        return default
    try:
        value = int(raw)
    except ValueError:
        raise ApiError(f"'{name}' must be an integer") from None
    if not lo <= value <= hi:
        raise ApiError(f"'{name}' must be between {lo} and {hi}")
    return value


def _date_param(name: str) -> date | None:
    raw = request.args.get(name, "").strip()
    if not raw:
        return None
    try:
        return datetime.strptime(raw, "%Y-%m-%d").date()
    except ValueError:
        raise ApiError(f"'{name}' must be a date in YYYY-MM-DD format") from None


def _list_param(name: str, allowed) -> list[str]:
    raw = request.args.get(name, "").strip()
    if not raw:
        return []
    values = [v.strip() for v in raw.split(",") if v.strip()]
    bad = [v for v in values if v not in allowed]
    if bad:
        raise ApiError(f"Unknown {name} value(s): {', '.join(bad)}. Allowed: {', '.join(allowed)}")
    return values


def _filtered_history() -> pd.DataFrame:
    df = load_dataset()
    start, end = _date_param("start"), _date_param("end")
    if start and end and start > end:
        raise ApiError("'start' must be on or before 'end'")
    if start:
        df = df[df["date"] >= pd.Timestamp(start)]
    if end:
        df = df[df["date"] <= pd.Timestamp(end)]

    categories = _list_param("category", cats.CATEGORY_KEYS)
    if categories:
        df = df[df["category"].isin(categories)]
    pollutants = _list_param("pollutant", tuple(POLLUTANT_LABELS))
    if pollutants:
        df = df[df["pollutant"].isin(pollutants)]

    min_aqi = _int_param("min_aqi", 0, 0, 500)
    max_aqi = _int_param("max_aqi", 500, 0, 500)
    if min_aqi > max_aqi:
        raise ApiError("'min_aqi' must be less than or equal to 'max_aqi'")
    df = df[(df["aqi"] >= min_aqi) & (df["aqi"] <= max_aqi)]

    q = request.args.get("q", "").strip().lower()[:50]
    if q:
        # Every whitespace-separated term must match the date (e.g. "july 2024",
        # "2023-03", "saturday"), the site, the pollutant or the category.
        haystack = (
            df["date"].dt.strftime("%Y-%m-%d %B %b %A").str.lower() + " "
            + df["site_name"].fillna("").str.lower() + " " + df["site_id"].fillna("") + " "
            + df["pollutant"].fillna("").str.lower() + " " + df["category"].fillna("")
        )
        mask = pd.Series(True, index=df.index)
        for term in q.split()[:5]:
            mask &= haystack.str.contains(term, regex=False)
        df = df[mask]
    return df


def _sorted(df: pd.DataFrame) -> pd.DataFrame:
    sort = request.args.get("sort", "date")
    if sort not in SORT_FIELDS:
        raise ApiError(f"'sort' must be one of: {', '.join(sorted(SORT_FIELDS))}")
    order = request.args.get("order", "desc")
    if order not in ("asc", "desc"):
        raise ApiError("'order' must be 'asc' or 'desc'")
    return df.sort_values([sort, "date"], ascending=[order == "asc", False], na_position="last", kind="mergesort")


def _stats(df: pd.DataFrame) -> dict:
    if df.empty:
        return {"count": 0, "mean": None, "min": None, "max": None, "unhealthy_sensitive_days": 0}
    return {
        "count": int(len(df)),
        "mean": round(float(df["aqi"].mean()), 1),
        "min": int(df["aqi"].min()),
        "max": int(df["aqi"].max()),
        "unhealthy_sensitive_days": int((df["aqi"] > 100).sum()),
    }


def _csv_safe(value):
    """Neutralise spreadsheet formula injection in exported text cells."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return "" if value is None else value


def _csv_response(rows: list[dict], columns: list[str], filename: str) -> Response:
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=columns, extrasaction="ignore", lineterminator="\n")
    writer.writeheader()
    for row in rows:
        writer.writerow({k: _csv_safe(row.get(k)) for k in columns})
    return Response(
        buf.getvalue(),
        mimetype="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _forecast_items(days: int) -> list[dict]:
    items = get_forecaster().forecast(days)
    for item in items:
        cat = cats.classify(item["aqi"])
        item["category"] = cat.key
        item["category_label"] = cat.label
    return items


# --------------------------------------------------------------------------- routes

@bp.get("/health")
def health():
    df = load_dataset()
    return jsonify({
        "status": "ok",
        "rows": int(len(df)),
        "data_end": df["date"].max().strftime("%Y-%m-%d"),
    })


@bp.get("/meta")
def meta():
    df = load_dataset()
    start, end = df["date"].min(), df["date"].max()
    expected = (end - start).days + 1
    return jsonify({
        "location": LOCATION,
        "categories": cats.as_dicts(),
        "pollutants": list(POLLUTANT_LABELS),
        "data_range": {
            "start": start.strftime("%Y-%m-%d"),
            "end": end.strftime("%Y-%m-%d"),
            "days": int(len(df)),
            "missing_days": int(expected - len(df)),
        },
        "years": sorted(int(y) for y in df["date"].dt.year.unique()),
        "max_horizon": MAX_HORIZON,
    })


@bp.get("/summary")
def summary():
    df = load_dataset()
    end = df["date"].max()
    last30 = df[df["date"] > end - pd.Timedelta(days=30)]
    prev30 = df[(df["date"] <= end - pd.Timedelta(days=30)) & (df["date"] > end - pd.Timedelta(days=60))]
    last365 = df[df["date"] > end - pd.Timedelta(days=365)]

    avg30 = float(last30["aqi"].mean())
    avg_prev = float(prev30["aqi"].mean()) if not prev30.empty else None
    change = round(100 * (avg30 - avg_prev) / avg_prev, 1) if avg_prev else None

    worst = df.loc[df["aqi"].idxmax()]
    mix = last365["pollutant"].value_counts()
    dominant = mix.index[0] if not mix.empty else None

    def counts(frame):
        vc = frame["category"].value_counts()
        return {key: int(vc.get(key, 0)) for key in cats.CATEGORY_KEYS}

    return jsonify({
        "latest": row_to_dict(df.iloc[-1]),
        "recent": [{"date": r.date.strftime("%Y-%m-%d"), "aqi": int(r.aqi)} for r in df.tail(30).itertuples()],
        "avg_30": round(avg30, 1),
        "avg_prev_30": round(avg_prev, 1) if avg_prev else None,
        "change_30_pct": change,
        "avg_365": round(float(last365["aqi"].mean()), 1),
        "unhealthy_sensitive_days_365": int((last365["aqi"] > 100).sum()),
        "good_days_pct_365": round(100 * float((last365["aqi"] <= 50).mean()), 1),
        "dominant_pollutant_365": dominant,
        "dominant_pollutant_share_365": round(100 * float(mix.iloc[0] / mix.sum()), 1) if dominant else None,
        "record": {"date": worst["date"].strftime("%Y-%m-%d"), "aqi": int(worst["aqi"]), "pollutant": worst["pollutant"]},
        "category_counts": counts(df),
        "category_counts_365": counts(last365),
    })


@bp.get("/forecast")
def forecast():
    days = _int_param("days", 7, 1, MAX_HORIZON)
    history_days = _int_param("history", 30, 7, 365)
    f = get_forecaster()
    hist = load_dataset().tail(history_days)
    items = _forecast_items(days)
    return jsonify({
        "historical": {
            "dates": hist["date"].dt.strftime("%Y-%m-%d").tolist(),
            "aqi": hist["aqi"].astype(int).tolist(),
        },
        "forecast": {
            "dates": [i["date"] for i in items],
            "aqi": [i["aqi"] for i in items],
            "items": items,
        },
        "issued_from": f.series.index[-1].strftime("%Y-%m-%d"),
        "interval_level": f.evaluation["interval_level"],
    })


@bp.get("/model")
def model_info():
    f = get_forecaster()
    return jsonify({
        "algorithm": "Random forest regressor (120 trees), recursive multi-day forecasting",
        "window_days": 30,
        "max_horizon": MAX_HORIZON,
        "evaluation": f.evaluation,
        "feature_importance": f.feature_importance,
        "train_seconds": f.train_seconds,
    })


@bp.get("/history")
def history():
    df = _sorted(_filtered_history())
    page_size = _int_param("page_size", 25, 1, MAX_PAGE_SIZE)
    total = int(len(df))
    total_pages = max(1, math.ceil(total / page_size))
    page = _int_param("page", 1, 1, 100000)
    page = min(page, total_pages)
    chunk = df.iloc[(page - 1) * page_size: page * page_size]
    return jsonify({
        "items": [row_to_dict(r) for r in chunk.itertuples()],
        "page": page,
        "page_size": page_size,
        "total": total,
        "total_pages": total_pages,
        "stats": _stats(df),
    })


@bp.get("/series")
def series():
    df = _filtered_history().sort_values("date")

    def nums(col):
        return [None if pd.isna(v) else int(v) for v in df[col]]

    return jsonify({
        "dates": df["date"].dt.strftime("%Y-%m-%d").tolist(),
        "aqi": df["aqi"].astype(int).tolist(),
        "ozone": nums("ozone"),
        "pm10": nums("pm10"),
        "pm25": nums("pm25"),
        "stats": _stats(df),
    })


@bp.get("/insights")
def insights():
    df = load_dataset()
    years = sorted(int(y) for y in df["date"].dt.year.unique())
    year = _int_param("year", years[-1], years[0], years[-1])

    monthly = df.groupby(df["date"].dt.month)["aqi"]
    month_rows = []
    for m in range(1, 13):
        if m in monthly.groups:
            s = monthly.get_group(m)
            month_rows.append({"month": m, "mean": round(float(s.mean()), 1), "max": int(s.max()),
                               "unhealthy_sensitive_days": int((s > 100).sum())})
    weekday = df.groupby(df["date"].dt.day_of_week)["aqi"].mean()

    yearly = []
    for y in years:
        frame = df[df["date"].dt.year == y]
        vc = frame["category"].value_counts()
        pv = frame["pollutant"].value_counts()
        yearly.append({
            "year": y,
            "days": int(len(frame)),
            "mean": round(float(frame["aqi"].mean()), 1),
            "max": int(frame["aqi"].max()),
            "categories": {k: int(vc.get(k, 0)) for k in cats.CATEGORY_KEYS},
            "pollutants": {p: int(pv.get(p, 0)) for p in POLLUTANT_LABELS},
        })

    cal = df[df["date"].dt.year == year]
    return jsonify({
        "monthly": month_rows,
        "weekday": [round(float(weekday.get(i, float("nan"))), 1) for i in range(7)],
        "yearly": yearly,
        "years": years,
        "calendar": {
            "year": year,
            "days": [{"date": r.date.strftime("%Y-%m-%d"), "aqi": int(r.aqi), "category": r.category}
                     for r in cal.itertuples()],
        },
    })


@bp.get("/export/history.csv")
def export_history():
    df = _sorted(_filtered_history())
    rows = [row_to_dict(r) for r in df.itertuples()]
    for row in rows:
        row["category"] = cats.get(row["category"]).label
    cols = ["date", "aqi", "category", "pollutant", "ozone", "pm10", "pm25", "site_id", "site_name", "source"]
    return _csv_response(rows, cols, "ottawa-county-aqi-history.csv")


@bp.get("/export/forecast.csv")
def export_forecast():
    days = _int_param("days", 7, 1, MAX_HORIZON)
    items = _forecast_items(days)
    for item in items:
        item["category"] = item.pop("category_label")
    return _csv_response(items, ["date", "horizon", "aqi", "lower", "upper", "category"], "ottawa-county-aqi-forecast.csv")
