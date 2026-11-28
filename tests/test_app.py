import csv
import io

import pandas as pd
import pytest

from airrisk import categories
from airrisk.data import _clean, load_dataset
from airrisk.model import MAX_HORIZON, get_forecaster
from app import app as flask_app

# Expected values come straight from the CSV so the tests survive data refreshes.
RAW = pd.read_csv("miami5yrs.csv", dtype=str)
RAW_DATES = pd.to_datetime(RAW["Date"], format="%m/%d/%Y")
N_ROWS = len(RAW)
FIRST, LAST = RAW_DATES.min(), RAW_DATES.max()
MAX_AQI = int(RAW["Overall AQI Value"].astype(int).max())


@pytest.fixture(scope="session")
def client():
    flask_app.config["TESTING"] = True
    return flask_app.test_client()


# ----------------------------------------------------------------- data

def test_dates_are_parsed_month_first_without_dropping_rows():
    df = load_dataset()
    assert len(df) == N_ROWS  # every row in the CSV survives cleaning
    assert RAW_DATES.notna().all()
    assert df["date"].min() == FIRST == pd.Timestamp("2021-01-01")
    assert df["date"].max() == LAST
    assert df["date"].is_monotonic_increasing
    assert not df["date"].duplicated().any()


def test_clean_handles_placeholders_duplicates_and_bad_rows():
    raw = pd.DataFrame({
        "Date": ["01/02/2024", "01/02/2024", "13/01/2024", "01/03/2024", "01/04/2024"],
        "Overall AQI Value": ["40", "41", "50", "abc", "600"],
        "Main Pollutant": ["PM2.5"] * 5,
        "Site Name (of Overall AQI)": [None, " QUAPAW ", None, None, None],
        "Site ID (of Overall AQI)": ["x"] * 5,
        "Source (of Overall AQI)": ["AQS"] * 5,
        "Ozone": [".", "30", "1", "1", "1"],
        "PM10": ["5", "5", "5", "5", "5"],
        "PM25": ["40", "41", "50", "1", "1"],
    })
    df = _clean(raw)
    # invalid date (13th month), non-numeric AQI and out-of-range AQI are dropped; duplicate date keeps first
    assert df["date"].tolist() == [pd.Timestamp("2024-01-02")]
    assert df.iloc[0]["aqi"] == 40
    assert pd.isna(df.iloc[0]["ozone"])


def test_clean_rejects_missing_columns():
    with pytest.raises(ValueError, match="missing required columns"):
        _clean(pd.DataFrame({"Date": ["01/01/2024"]}))


@pytest.mark.parametrize("aqi,key", [
    (0, "good"), (50, "good"), (50.4, "good"), (51, "moderate"), (100, "moderate"),
    (101, "usg"), (150, "usg"), (151, "unhealthy"), (201, "very_unhealthy"), (301, "hazardous"), (999, "hazardous"),
])
def test_epa_categories(aqi, key):
    assert categories.classify_key(aqi) == key


def test_category_of_missing_value():
    assert categories.classify(None) is None
    assert categories.classify(float("nan")) is None


# ----------------------------------------------------------------- model

def test_forecaster_beats_persistence_and_intervals_are_ordered():
    f = get_forecaster()
    ev = f.evaluation
    assert ev["model"]["mae"] < ev["baselines"]["persistence"]["mae"]
    assert 0.5 < ev["interval_coverage"] <= 1
    items = f.forecast(MAX_HORIZON)
    assert len(items) == MAX_HORIZON
    assert items[0]["date"] == (LAST + pd.Timedelta(days=1)).strftime("%Y-%m-%d")
    for it in items:
        assert 0 <= it["lower"] <= it["aqi"] <= it["upper"]


def test_forecast_is_deterministic():
    f = get_forecaster()
    assert f.forecast(7) == f.forecast(7)


# ----------------------------------------------------------------- API

def test_home_and_security_headers(client):
    r = client.get("/")
    assert r.status_code == 200
    assert b"Ottawa County Air" in r.data
    assert "default-src 'self'" in r.headers["Content-Security-Policy"]
    assert r.headers["X-Content-Type-Options"] == "nosniff"
    assert r.headers["X-Frame-Options"] == "DENY"


def test_static_assets_resolve(client):
    html = client.get("/").get_data(as_text=True)
    for path in ("/static/style.css", "/static/js/main.js", "/static/vendor/chart.umd.min.js", "/static/img/locator.svg"):
        assert path in html or path.endswith(".svg")
        assert client.get(path).status_code == 200


def test_forecast_endpoint_keeps_legacy_shape(client):
    r = client.get("/api/forecast")
    body = r.get_json()
    assert r.status_code == 200
    assert set(body["historical"]) >= {"dates", "aqi"}
    assert len(body["forecast"]["aqi"]) == 7 == len(body["forecast"]["dates"])
    assert body["forecast"]["items"][0]["category"] in categories.CATEGORY_KEYS
    assert r.headers["Cache-Control"].startswith("public")


@pytest.mark.parametrize("qs", ["days=0", "days=15", "days=abc", "history=3"])
def test_forecast_validation(client, qs):
    r = client.get(f"/api/forecast?{qs}")
    assert r.status_code == 400
    assert "message" in r.get_json()["error"]


def test_summary(client):
    body = client.get("/api/summary").get_json()
    assert body["latest"]["date"] == LAST.strftime("%Y-%m-%d")
    assert sum(body["category_counts"].values()) == N_ROWS
    assert body["record"]["aqi"] == MAX_AQI


def test_meta(client):
    body = client.get("/api/meta").get_json()
    expected_days = (LAST - FIRST).days + 1
    assert body["data_range"] == {
        "start": FIRST.strftime("%Y-%m-%d"), "end": LAST.strftime("%Y-%m-%d"),
        "days": N_ROWS, "missing_days": expected_days - N_ROWS,
    }
    assert body["years"] == list(range(FIRST.year, LAST.year + 1))


def test_history_pagination_and_sorting(client):
    body = client.get("/api/history?page=2&page_size=10&sort=aqi&order=desc").get_json()
    assert body["total"] == N_ROWS and body["total_pages"] == -(-N_ROWS // 10) and body["page"] == 2
    values = [r["aqi"] for r in body["items"]]
    assert values == sorted(values, reverse=True)
    first_page = client.get("/api/history?page_size=10&sort=aqi&order=desc").get_json()
    assert first_page["items"][0]["aqi"] == MAX_AQI


def test_history_page_beyond_end_is_clamped(client):
    body = client.get("/api/history?page=99999&page_size=100").get_json()
    assert body["page"] == body["total_pages"] == -(-N_ROWS // 100)
    assert len(body["items"]) == N_ROWS - 100 * (body["page"] - 1)


def test_history_filters(client):
    body = client.get("/api/history?start=2024-07-01&end=2024-07-31").get_json()
    assert body["total"] == 31
    body = client.get("/api/history?category=usg,unhealthy").get_json()
    aqi = RAW["Overall AQI Value"].astype(int)
    assert body["total"] == int(aqi.between(101, 200).sum())
    assert all(r["category"] in ("usg", "unhealthy") for r in body["items"])
    body = client.get("/api/history?pollutant=PM10&min_aqi=100").get_json()
    assert all(r["pollutant"] == "PM10" and r["aqi"] >= 100 for r in body["items"])


def test_history_search_matches_every_term(client):
    assert client.get("/api/history?q=july 2024").get_json()["total"] == 31
    assert client.get("/api/history?q=2023-03").get_json()["total"] == 31
    assert client.get("/api/history?q=nothing-matches-this").get_json()["total"] == 0


@pytest.mark.parametrize("qs", [
    "start=2024-13-01", "start=2025-01-01&end=2024-01-01", "category=bad", "pollutant=CO",
    "sort=site", "order=up", "page=0", "page_size=500", "min_aqi=90&max_aqi=10",
])
def test_history_validation(client, qs):
    r = client.get(f"/api/history?{qs}")
    assert r.status_code == 400
    assert r.get_json()["error"]["code"] == "bad_request"


def test_series_and_insights(client):
    s = client.get("/api/series?start=2025-09-01&end=2025-09-30").get_json()
    assert len(s["dates"]) == len(s["aqi"]) == len(s["pm25"]) == 30
    ins = client.get("/api/insights?year=2024").get_json()
    assert len(ins["monthly"]) == 12 and len(ins["weekday"]) == 7
    assert ins["calendar"]["year"] == 2024 and len(ins["calendar"]["days"]) == 366
    assert client.get("/api/insights?year=1999").status_code == 400


def test_model_endpoint(client):
    body = client.get("/api/model").get_json()
    assert body["evaluation"]["holdout_days"] == 180
    assert abs(sum(f["importance"] for f in body["feature_importance"]) - 1) < 0.01


def test_csv_exports(client):
    r = client.get("/api/export/history.csv?start=2024-07-01&end=2024-07-31")
    assert r.mimetype == "text/csv" and "attachment" in r.headers["Content-Disposition"]
    rows = list(csv.DictReader(io.StringIO(r.get_data(as_text=True))))
    assert len(rows) == 31 and rows[0]["category"] in {c.label for c in categories.CATEGORIES}
    r = client.get("/api/export/forecast.csv?days=10")
    assert len(list(csv.DictReader(io.StringIO(r.get_data(as_text=True))))) == 10


def test_csv_formula_injection_is_neutralised():
    from airrisk.api import _csv_safe
    assert _csv_safe("=HYPERLINK(1)") == "'=HYPERLINK(1)"
    assert _csv_safe("@cmd") == "'@cmd"
    assert _csv_safe("PM2.5") == "PM2.5"
    assert _csv_safe(None) == ""


def test_unknown_routes(client):
    r = client.get("/api/does-not-exist")
    assert r.status_code == 404 and r.get_json()["error"]["code"] == "not_found"
    r = client.get("/nope")
    assert r.status_code == 404 and b"no page at this address" in r.data
