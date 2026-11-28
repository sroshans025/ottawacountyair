# Ottawa County Air

Daily air quality readings and forecasts for **Miami, Quapaw and Ottawa County, Oklahoma**. It turns every daily US EPA monitor reading since 2021 into a 14-day outlook with uncertainty ranges, a searchable history, seasonal insights and plain-language health guidance.

**Live:** https://airriskprediction.vercel.app

![Ottawa County Air](static/img/og-image.png)

---

## Features

- **Next-day and 14-day forecast**: a random-forest model predicts each day's AQI. Every forecast day shows an 80% likely range taken from real backtest errors at that horizon.
- **Model accuracy**: the model is scored on the most recent 180 days it never saw and compared against simple baselines ("same as yesterday", "last-7-day average"). The dashboard also reports how often the ranges actually held.
- **History explorer**: all 2,006 daily readings, with
  - free-text search (e.g. `july 2024`, `saturday`, `ozone`)
  - period presets, a custom date range, and category and pollutant filters
  - sortable columns and pagination
  - shareable URLs that keep the current filters
  - a trend chart with optional PM2.5, Ozone and PM10 lines
- **Patterns**: a daily calendar heatmap, monthly seasonality, days in each category per year, the main pollutant mix, and weekday patterns. Key takeaways are computed from the data.
- **Day details**: click any table row, calendar square or chart point to see sub-indices, a comparison with that month's average, and health guidance.
- **Preferences**: saved in the browser.
  - light, dark or system theme
  - sensitive-group guidance
  - a personal AQI alert level, which drives the alert banner and chart marker
  - default forecast length
- **CSV export** of the filtered history or the forecast.
- **EPA AQI categories**: Good, Moderate, Unhealthy for Sensitive Groups, Unhealthy, Very Unhealthy and Hazardous, with official health messaging.

## About the data

`miami5yrs.csv` is a daily AQI export from the US EPA Air Quality System for monitors in Ottawa County, Oklahoma: site `40-115-9004` (Quapaw Shelter) and site `40-115-9007`. It covers **1 Jan 2021 – 30 Jun 2026**, one row per day (one day missing). Dates are stored as `MM/DD/YYYY`.

The forecast starts the day after the last observation (1 Jul 2026), not from today's date. To extend it, download the CSV from EPA's [Air Quality Index Daily Values Report](https://www.epa.gov/outdoor-air-quality-data/air-quality-index-daily-values-report) (Ottawa County, OK), append rows newer than the last date to `miami5yrs.csv` and push.

## Tech stack

| Layer | Tools |
| --- | --- |
| Backend | Python 3.12, Flask 3.1 |
| Data & ML | pandas, NumPy, scikit-learn (`RandomForestRegressor`) |
| Frontend | Vanilla JS (ES modules), hand-written CSS, Chart.js 4, Source Serif 4 and Public Sans (all self-hosted) |
| Hosting | Vercel (`@vercel/python`) |

```
app.py                 Flask entry point (Vercel imports `app`), security headers, error pages
airrisk/
  data.py              CSV loading & cleaning (cached per process)
  model.py             features, training, backtesting, recursive forecast + intervals
  categories.py        EPA AQI breakpoints and health guidance
  api.py               JSON + CSV API with validated query parameters
templates/             index.html (single-page dashboard), 404.html
static/js/             main.js (router), views/*, api, charts, ui helpers
static/style.css       design tokens, light/dark themes, components, responsive rules
tests/                 pytest suite
airquality.ipynb       original research notebook
```

## API

All endpoints are `GET`. Errors use the shape `{"error": {"code", "message"}}` and return HTTP 400 for invalid parameters.

| Endpoint | Purpose |
| --- | --- |
| `/api/health` | Liveness check, row count, last data date |
| `/api/meta` | Location, categories, pollutants, data range, years |
| `/api/summary` | Latest reading, 30/365-day stats, record day, category counts |
| `/api/forecast?days=1..14&history=7..365` | Observed history and forecast items (`aqi`, `lower`, `upper`, `category`) |
| `/api/model` | Backtest metrics, error by horizon, feature importance |
| `/api/history` | Paginated readings. Filters: `start`, `end`, `category`, `pollutant`, `min_aqi`, `max_aqi`, `q`. Paging and order: `sort`, `order`, `page`, `page_size` (max 100) |
| `/api/series` | Same filters as `/api/history`, returned as chart-ready arrays |
| `/api/insights?year=` | Monthly, weekday and yearly aggregates plus calendar data |
| `/api/export/history.csv` | CSV of the filtered history |
| `/api/export/forecast.csv?days=` | CSV of the forecast |

## Run locally

```bash
git clone https://github.com/sroshans025/airriskprediction.git
cd airriskprediction
python -m venv .venv
# Windows: .venv\Scripts\activate    macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
python app.py              # http://localhost:5000  (set FLASK_DEBUG=1 for the debugger)
pytest                     # run the test suite
```

## Deploy

The project deploys to Vercel through the GitHub integration:
- every push to `main` creates a production deployment
- other branches get preview URLs

`vercel.json` routes all requests to the Flask app, and `.vercelignore` keeps research files and tests out of the serverless bundle. No environment variables are needed. `LOG_LEVEL` is optional.

## Limitations

- The model uses AQI history only: no weather, wind or wildfire data. Sudden smoke or dust events can't be anticipated.
- It's a planning aid, not an official alert. For current conditions, see [AirNow.gov](https://www.airnow.gov/).
