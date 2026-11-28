"""Random-forest AQI forecaster with honest backtesting and empirical uncertainty bands.

The model predicts the next day's AQI from the previous 30 days (lags, rolling
statistics) plus calendar seasonality. Multi-day forecasts are produced
recursively. Prediction intervals come from the distribution of backtest errors
at each horizon, so they widen naturally as the horizon grows.
"""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from numpy.lib.stride_tricks import sliding_window_view
from sklearn.ensemble import RandomForestRegressor

from .data import daily_series, load_dataset

log = logging.getLogger(__name__)

WINDOW = 30
MAX_HORIZON = 14
HOLDOUT_DAYS = 180
INTERVAL = (0.1, 0.9)  # 80% prediction interval

FEATURE_NAMES = (
    [f"lag_{i}" for i in range(1, 8)]
    + ["mean_7", "mean_14", "mean_30", "std_7", "min_7", "max_7"]
    + ["season_sin", "season_cos", "weekday"]
)
FEATURE_GROUPS = {
    "Yesterday's AQI": ["lag_1"],
    "Previous 2–7 days": [f"lag_{i}" for i in range(2, 8)],
    "Rolling averages": ["mean_7", "mean_14", "mean_30"],
    "Recent volatility": ["std_7", "min_7", "max_7"],
    "Seasonality": ["season_sin", "season_cos"],
    "Day of week": ["weekday"],
}


def build_features(history: np.ndarray, target_dates: pd.DatetimeIndex) -> np.ndarray:
    """Feature matrix from `history` (n, WINDOW), oldest to newest, for each target date."""
    history = np.asarray(history, dtype=float)
    last7 = history[:, -7:]
    doy = target_dates.day_of_year.to_numpy()
    angle = 2 * np.pi * doy / 365.25
    return np.column_stack([
        history[:, ::-1][:, :7],          # lag_1 .. lag_7
        last7.mean(axis=1),
        history[:, -14:].mean(axis=1),
        history.mean(axis=1),
        last7.std(axis=1),
        last7.min(axis=1),
        last7.max(axis=1),
        np.sin(angle),
        np.cos(angle),
        target_dates.day_of_week.to_numpy(),
    ])


def training_matrix(series: pd.Series) -> tuple[np.ndarray, np.ndarray]:
    values = series.to_numpy(dtype=float)
    windows = sliding_window_view(values[:-1], WINDOW)
    X = build_features(windows, series.index[WINDOW:])
    y = values[WINDOW:]
    return X, y


def new_model() -> RandomForestRegressor:
    return RandomForestRegressor(
        n_estimators=120, min_samples_leaf=15, max_features=0.4, random_state=42, n_jobs=1
    )


def recursive_forecast(model, histories: np.ndarray, start_dates: pd.DatetimeIndex, horizon: int) -> np.ndarray:
    """Forecast `horizon` steps for every row in `histories`; `start_dates` are first target dates."""
    hist = np.array(histories, dtype=float, copy=True)
    out = np.empty((hist.shape[0], horizon))
    for h in range(horizon):
        dates = start_dates + pd.Timedelta(days=h)
        pred = model.predict(build_features(hist, dates))
        out[:, h] = pred
        hist = np.column_stack([hist[:, 1:], pred])
    return out


def _metrics(actual: np.ndarray, pred: np.ndarray) -> dict:
    err = actual - pred
    ss_res = float(np.sum(err ** 2))
    ss_tot = float(np.sum((actual - actual.mean()) ** 2))
    return {
        "mae": round(float(np.mean(np.abs(err))), 2),
        "rmse": round(float(np.sqrt(np.mean(err ** 2))), 2),
        "r2": round(1 - ss_res / ss_tot, 3) if ss_tot else None,
    }


@dataclass
class Forecaster:
    series: pd.Series
    model: RandomForestRegressor
    evaluation: dict
    residual_quantiles: np.ndarray  # shape (MAX_HORIZON, 2)
    feature_importance: list[dict]
    trained_at: float = field(default_factory=time.time)
    train_seconds: float = 0.0

    def forecast(self, days: int) -> list[dict]:
        days = max(1, min(int(days), MAX_HORIZON))
        last_date = self.series.index[-1]
        hist = self.series.to_numpy(dtype=float)[-WINDOW:][None, :]
        start = pd.DatetimeIndex([last_date + pd.Timedelta(days=1)])
        preds = recursive_forecast(self.model, hist, start, days)[0]
        out = []
        for h, value in enumerate(preds):
            lo_q, hi_q = self.residual_quantiles[h]
            out.append({
                "date": (last_date + pd.Timedelta(days=h + 1)).strftime("%Y-%m-%d"),
                "horizon": h + 1,
                "aqi": round(float(value), 1),
                "lower": round(max(0.0, float(value + lo_q)), 1),
                "upper": round(float(value + hi_q), 1),
            })
        return out


def _backtest(series: pd.Series) -> tuple[dict, np.ndarray]:
    split = len(series) - HOLDOUT_DAYS
    train, full = series.iloc[:split], series
    model = new_model()
    X_train, y_train = training_matrix(train)
    model.fit(X_train, y_train)

    values = full.to_numpy(dtype=float)
    idx = full.index

    # One-step-ahead accuracy on the holdout, against two naive baselines.
    targets = np.arange(split, len(values))
    hist = np.stack([values[t - WINDOW:t] for t in targets])
    actual = values[targets]
    pred = model.predict(build_features(hist, idx[targets]))
    persistence = hist[:, -1]
    weekly_mean = hist[:, -7:].mean(axis=1)

    # Multi-step accuracy from rolling origins inside the holdout.
    origins = np.arange(split, len(values) - MAX_HORIZON + 1, 2)
    o_hist = np.stack([values[o - WINDOW:o] for o in origins])
    o_pred = recursive_forecast(model, o_hist, idx[origins], MAX_HORIZON)
    o_actual = np.stack([values[o:o + MAX_HORIZON] for o in origins])
    resid = o_actual - o_pred
    quantiles = np.quantile(resid, INTERVAL, axis=0).T  # (horizon, 2)
    # Out-of-sample coverage: calibrate on the earlier origins, score on the later ones.
    half = len(origins) // 2
    calib = np.quantile(resid[:half], INTERVAL, axis=0).T
    later = resid[half:]
    coverage = float(np.mean((later >= calib[:, 0]) & (later <= calib[:, 1])))

    model_m = _metrics(actual, pred)
    persist_m = _metrics(actual, persistence)
    evaluation = {
        "holdout_start": idx[split].strftime("%Y-%m-%d"),
        "holdout_end": idx[-1].strftime("%Y-%m-%d"),
        "holdout_days": int(len(targets)),
        "train_rows": int(len(y_train)),
        "model": model_m,
        "baselines": {
            "persistence": persist_m,
            "weekly_mean": _metrics(actual, weekly_mean),
        },
        "improvement_vs_persistence_pct": round(100 * (1 - model_m["mae"] / persist_m["mae"]), 1)
        if persist_m["mae"] else None,
        "horizon_mae": [round(float(v), 2) for v in np.mean(np.abs(resid), axis=0)],
        "interval_level": round(INTERVAL[1] - INTERVAL[0], 2),
        "interval_coverage": round(coverage, 3),
        "backtest_origins": int(len(origins)),
    }
    return evaluation, quantiles


def train(df: pd.DataFrame | None = None) -> Forecaster:
    started = time.perf_counter()
    df = load_dataset() if df is None else df
    series = daily_series(df)
    if len(series) < WINDOW + HOLDOUT_DAYS + MAX_HORIZON + 30:
        raise ValueError("Not enough history to train and evaluate the forecaster")

    evaluation, quantiles = _backtest(series)

    model = new_model()
    X, y = training_matrix(series)
    model.fit(X, y)

    imp = dict(zip(FEATURE_NAMES, model.feature_importances_))
    groups = [
        {"feature": name, "importance": round(float(sum(imp[f] for f in feats)), 4)}
        for name, feats in FEATURE_GROUPS.items()
    ]
    groups.sort(key=lambda g: g["importance"], reverse=True)

    elapsed = time.perf_counter() - started
    log.info("Trained forecaster on %d rows in %.2fs (holdout MAE %.2f)", len(y), elapsed, evaluation["model"]["mae"])
    return Forecaster(
        series=series, model=model, evaluation=evaluation, residual_quantiles=quantiles,
        feature_importance=groups, train_seconds=round(elapsed, 2),
    )


_lock = threading.Lock()
_forecaster: Forecaster | None = None


def get_forecaster() -> Forecaster:
    """Train once per process (i.e. once per serverless cold start) and reuse."""
    global _forecaster
    if _forecaster is None:
        with _lock:
            if _forecaster is None:
                _forecaster = train()
    return _forecaster
