import calendar
import json
import os
import re
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional

import sys

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import numpy as np
import pandas as pd
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from openai import OpenAI
from pydantic import BaseModel
from sklearn.linear_model import RidgeCV
from sklearn.metrics import mean_absolute_error
from supabase import Client, create_client

_BASE_DIR = Path(__file__).resolve().parent


def _load_env() -> None:
    load_dotenv(_BASE_DIR / ".env", override=True)
    load_dotenv(_BASE_DIR.parent / ".env", override=True)


_load_env()

app = FastAPI(title="StashCast ML Engine")

# Allow local dev ports plus any configured production origins (e.g. Vercel URL)
raw_origins = os.environ.get("ALLOWED_ORIGINS", "")
allowed_origins = [o.strip().rstrip("/") for o in raw_origins.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)

# Thread-safe lazy Supabase client & auto-reconnect
db_lock = threading.Lock()
supabase: Optional[Client] = None
_supabase_creds: tuple[Optional[str], Optional[str]] = (None, None)

# 3-minute in-memory TTL cache for storewide forecast summaries
SUMMARY_CACHE_TTL_SECONDS = 180
_summary_cache: dict[int, tuple[float, list[dict]]] = {}
_cache_lock = threading.Lock()


def _create_supabase_client() -> Client:
    url = (os.environ.get("SUPABASE_URL") or "").strip()
    key = (os.environ.get("SUPABASE_KEY") or "").strip()
    if not url or not key:
        raise HTTPException(
            status_code=500,
            detail="SUPABASE_URL and SUPABASE_KEY must be set in .env",
        )
    return create_client(url, key)


def get_supabase_client() -> Client:
    global supabase, _supabase_creds
    url = (os.environ.get("SUPABASE_URL") or "").strip()
    key = (os.environ.get("SUPABASE_KEY") or "").strip()
    if supabase is None or _supabase_creds != (url, key):
        supabase = _create_supabase_client()
        _supabase_creds = (url, key)
    return supabase


def execute_db(query_fn):
    """Runs Supabase queries one at a time and resets the client if Windows drops the HTTP/2 socket."""
    global supabase, _supabase_creds
    with db_lock:
        client = get_supabase_client()
        try:
            return query_fn(client)
        except HTTPException:
            raise
        except Exception as e:
            print(f"--- DB CONNECTION RESET & RETRY: {e} ---")
            supabase = _create_supabase_client()
            _supabase_creds = (
                (os.environ.get("SUPABASE_URL") or "").strip(),
                (os.environ.get("SUPABASE_KEY") or "").strip(),
            )
            return query_fn(supabase)


def get_llm_client() -> Optional[OpenAI]:
    _load_env()
    api_key = (
        os.environ.get("LLM_API_KEY") or os.environ.get("OPENAI_API_KEY") or ""
    ).strip()
    base_url = (os.environ.get("LLM_BASE_URL") or "").strip() or None
    if not api_key:
        return None
    if not base_url and api_key.startswith("sk-or-"):
        base_url = "https://openrouter.ai/api/v1"
    return OpenAI(api_key=api_key, base_url=base_url)


bearer_scheme = HTTPBearer(auto_error=False)


def require_auth(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
):
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=401, detail="Missing authentication token")
    try:
        user_res = execute_db(lambda sb: sb.auth.get_user(credentials.credentials))
        if not user_res or not getattr(user_res, "user", None):
            raise HTTPException(status_code=401, detail="Invalid or expired session")
        return user_res.user
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=401, detail="Invalid or expired session")


def require_manager(user=Depends(require_auth)):
    user_email = (getattr(user, "email", None) or "").strip().lower()
    if not user_email:
        raise HTTPException(status_code=403, detail="Manager role required.")

    res = execute_db(
        lambda sb: sb.table("Salesman")
        .select("role")
        .ilike("email", user_email)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    if not rows or rows[0].get("role") != "Manager":
        raise HTTPException(
            status_code=403, detail="Manager role required."
        )
    return user


class ChatTurn(BaseModel):
    role: str
    content: str


class AIQuestion(BaseModel):
    question: str
    history: list[ChatTurn] = []


@app.get("/health")
def health_check():
    return {"status": "ok"}


# --- PAGINATED SUPABASE FETCH HELPERS (avoids 1,000-row PostgREST cap) ---
def _chunk_list(items: list, size: int):
    for i in range(0, len(items), size):
        yield items[i : i + size]


def fetch_latest_daily_sale_date() -> Optional[pd.Timestamp]:
    """Finds the store's latest daily sale date so slow-moving items include trailing zero-sale days."""
    res = execute_db(
        lambda sb: sb.table("Sales")
        .select("sale_date, period_type")
        .order("sale_date", desc=True)
        .limit(50)
        .execute()
    )
    for row in res.data or []:
        ptype = (row.get("period_type") or "daily").lower()
        if ptype == "daily" and row.get("sale_date"):
            dt = pd.to_datetime(row["sale_date"], errors="coerce")
            if pd.notna(dt):
                return dt.normalize()
    return None


def fetch_all_sales_meta() -> dict[int, dict]:
    """Paginates all rows from Sales so >1,000 rows are never truncated."""
    sales_meta: dict[int, dict] = {}
    page_size = 1000
    offset = 0

    while True:
        res = execute_db(
            lambda sb, start=offset: sb.table("Sales")
            .select("sales_id, sale_date, period_type")
            .order("sale_date", desc=False)
            .order("sales_id", desc=False)
            .range(start, start + page_size - 1)
            .execute()
        )
        rows = res.data or []
        if not rows:
            break

        for row in rows:
            sid = row.get("sales_id")
            if sid is None:
                continue
            sales_meta[int(sid)] = {
                "sale_date": row.get("sale_date"),
                "period_type": (row.get("period_type") or "daily").lower(),
            }

        if len(rows) < page_size:
            break
        offset += page_size

    return sales_meta


def fetch_product_sales_records(product_id: int) -> list[dict]:
    """Paginates all Sales_List + Sales metadata rows for one product."""
    records: list[dict] = []
    page_size = 1000
    offset = 0

    while True:
        res = execute_db(
            lambda sb, start=offset: sb.table("Sales_List")
            .select("quantity_sold, Sales(sale_date, period_type)")
            .eq("product_id", product_id)
            .range(start, start + page_size - 1)
            .execute()
        )
        rows = res.data or []
        if not rows:
            break

        for row in rows:
            sale = row.get("Sales")
            if sale and sale.get("sale_date"):
                records.append(
                    {
                        "sale_date": sale["sale_date"],
                        "quantity_sold": int(row.get("quantity_sold") or 0),
                        "period_type": (sale.get("period_type") or "daily").lower(),
                    }
                )

        if len(rows) < page_size:
            break
        offset += page_size

    return records


def fetch_storewide_sales_records(
    max_daily_days: int = 365,
) -> tuple[dict[int, list[dict]], Optional[pd.Timestamp]]:
    """Loads monthly/yearly sales plus the last `max_daily_days` calendar days of daily sales."""
    sales_meta = fetch_all_sales_meta()

    non_daily_ids: list[int] = []
    daily_dated: list[tuple[pd.Timestamp, int]] = []
    for sid, meta in sales_meta.items():
        ptype = meta["period_type"]
        if ptype in ("monthly", "yearly"):
            non_daily_ids.append(sid)
        else:
            dt = pd.to_datetime(meta.get("sale_date"), errors="coerce")
            if pd.notna(dt):
                daily_dated.append((dt.normalize(), sid))

    latest_daily_date: Optional[pd.Timestamp] = None
    recent_daily_ids: list[int] = []
    if daily_dated:
        latest_daily_date = max(dt for dt, _ in daily_dated)
        cutoff_date = latest_daily_date - pd.Timedelta(days=max_daily_days - 1)
        recent_daily_ids = [sid for dt, sid in daily_dated if dt >= cutoff_date]

    target_sales_ids = non_daily_ids + recent_daily_ids

    records_by_product: dict[int, list[dict]] = {}
    page_size = 1000

    for id_chunk in _chunk_list(target_sales_ids, 50):
        offset = 0
        while True:
            res = execute_db(
                lambda sb, ids=id_chunk, start=offset: sb.table("Sales_List")
                .select("sales_id, product_id, quantity_sold")
                .in_("sales_id", ids)
                .range(start, start + page_size - 1)
                .execute()
            )
            rows = res.data or []
            if not rows:
                break

            for row in rows:
                pid = row.get("product_id")
                sid = row.get("sales_id")
                if pid is None or sid is None:
                    continue
                meta = sales_meta.get(int(sid))
                if not meta or not meta.get("sale_date"):
                    continue
                records_by_product.setdefault(int(pid), []).append(
                    {
                        "sale_date": meta["sale_date"],
                        "quantity_sold": int(row.get("quantity_sold") or 0),
                        "period_type": meta["period_type"],
                    }
                )

            if len(rows) < page_size:
                break
            offset += page_size

    return records_by_product, latest_daily_date


# --- UPGRADED FORECASTING ENGINE (Hybrid Seasonal Ridge + Damped Holt ETS / Croston's SBA) ---
def _distribute_total(total: int, count: int) -> list[int]:
    if count <= 0:
        return []
    total = max(0, int(total))
    base = total // count
    rem = total % count
    return [base + (1 if i < rem else 0) for i in range(count)]


def _build_daily_seasonal_features(
    dates: pd.DatetimeIndex, span_days: int
) -> np.ndarray:
    """Weekly + payday + optional annual Fourier features (calendar seasonality)."""
    dow = dates.dayofweek.to_numpy()
    dom = dates.day.to_numpy()
    cols = [
        ((dom >= 25) | (dom <= 5)).astype(float),
        np.sin(2 * np.pi * dom / 30.44),
        np.cos(2 * np.pi * dom / 30.44),
    ]
    for k in range(7):
        cols.append((dow == k).astype(float))
    if span_days >= 400:
        doy = dates.dayofyear.to_numpy()
        cols.extend(
            [
                np.sin(2 * np.pi * doy / 365.25),
                np.cos(2 * np.pi * doy / 365.25),
            ]
        )
    return np.column_stack(cols)


def _damped_holt_run(
    y: np.ndarray, alpha: float, beta: float, phi: float, init_window: int
) -> tuple[float, float, float]:
    n = len(y)
    w = min(init_window, n)
    level = float(np.mean(y[:w]))
    trend = (
        float((np.mean(y[w : min(2 * w, n)]) - level) / max(w, 1))
        if n >= 2 * w
        else 0.0
    )
    sse = 0.0
    for i in range(n):
        pred = level + phi * trend
        err = float(y[i]) - pred
        if i >= w:
            sse += err * err
        prev_level = level
        level = alpha * float(y[i]) + (1.0 - alpha) * pred
        trend = beta * (level - prev_level) + (1.0 - beta) * phi * trend
    return level, trend, sse


def _damped_holt_forecast(
    y: np.ndarray, horizon: int, init_window: int = 7
) -> np.ndarray:
    """Auto-tuned Damped Holt Exponential Smoothing (level + damped trend)."""
    n = len(y)
    if n == 0 or horizon <= 0:
        return np.zeros(max(horizon, 0), dtype=float)
    if n == 1 or np.allclose(y, y[0]):
        return np.full(horizon, float(y[-1]), dtype=float)

    best = None
    for a, b, phi in (
        (0.05, 0.00, 0.90),
        (0.10, 0.02, 0.94),
        (0.20, 0.05, 0.94),
        (0.35, 0.08, 0.90),
    ):
        lvl, trd, sse = _damped_holt_run(y, a, b, phi, init_window)
        if best is None or sse < best[0]:
            best = (sse, lvl, trd, phi)

    _, level, trend, phi = best
    preds = np.empty(horizon, dtype=float)
    phi_sum = 0.0
    phi_pow = 1.0
    for h in range(horizon):
        phi_pow *= phi
        phi_sum += phi_pow
        preds[h] = level + trend * phi_sum
    return preds


def _fit_predict_daily_hybrid(
    train_dates: pd.DatetimeIndex,
    train_y: np.ndarray,
    future_dates: pd.DatetimeIndex,
) -> np.ndarray:
    """Extracts calendar seasonality (RidgeCV) and forecasts level + damped trend (Holt ETS)."""
    if len(train_y) == 0:
        return np.zeros(len(future_dates), dtype=float)
    if np.allclose(train_y, train_y[0]):
        return np.full(len(future_dates), max(0.0, float(train_y[0])), dtype=float)
    if len(train_y) < 14:
        return np.clip(
            _damped_holt_forecast(train_y, len(future_dates), init_window=3), 0.0, None
        )

    span_days = max((train_dates[-1] - train_dates[0]).days, 1)
    X_tr = _build_daily_seasonal_features(train_dates, span_days)
    X_fu = _build_daily_seasonal_features(future_dates, span_days)

    age = (train_dates[-1] - train_dates).days.to_numpy(dtype=float)
    w = np.power(0.5, age / 120.0)
    w = w / np.mean(w)

    reg = RidgeCV(alphas=(2.0, 8.0, 25.0, 60.0))
    reg.fit(X_tr, train_y, sample_weight=w)

    seasonal_tr = reg.predict(X_tr) - float(reg.intercept_)
    seasonal_fu = reg.predict(X_fu) - float(reg.intercept_)
    level_trend_fu = _damped_holt_forecast(
        train_y - seasonal_tr, len(future_dates), init_window=7
    )
    return np.clip(level_trend_fu + seasonal_fu, 0.0, None)


def _croston_sba_rate(series: np.ndarray, alpha: float = 0.15) -> float:
    """Syntetos-Boylan Approximation (Croston's SBA) for intermittent/slow-moving SKUs."""
    y = np.asarray(series, dtype=float)
    if len(y) == 0:
        return 0.0
    nonzero_idx = np.flatnonzero(y > 0)
    if len(nonzero_idx) == 0:
        return 0.0
    if len(nonzero_idx) == 1:
        return float(y.sum() / len(y))

    q_hat = float(y[nonzero_idx[0]])
    p_hat = float(nonzero_idx[1] - nonzero_idx[0])
    for k in range(1, len(nonzero_idx)):
        q_hat = alpha * float(y[nonzero_idx[k]]) + (1.0 - alpha) * q_hat
        gap = float(nonzero_idx[k] - nonzero_idx[k - 1])
        p_hat = alpha * gap + (1.0 - alpha) * p_hat

    trailing_gap = float(len(y) - 1 - nonzero_idx[-1])
    if trailing_gap > p_hat:
        p_hat = alpha * trailing_gap + (1.0 - alpha) * p_hat
    if p_hat <= 0:
        return 0.0
    return max(0.0, (1.0 - alpha / 2.0) * (q_hat / p_hat))


def _fit_predict_monthly_hybrid(
    train_months: pd.DatetimeIndex,
    train_y: np.ndarray,
    future_months: pd.DatetimeIndex,
) -> np.ndarray:
    """Monthly Damped Holt ETS, plus annual Fourier seasonality when >= 18 months exist."""
    if len(train_y) == 0:
        return np.zeros(len(future_months), dtype=float)
    if np.allclose(train_y, train_y[0]):
        return np.full(len(future_months), max(0.0, float(train_y[0])), dtype=float)

    if len(train_y) >= 18:
        tr_m = train_months.month.to_numpy()
        fu_m = future_months.month.to_numpy()
        X_tr = np.column_stack(
            [np.sin(2 * np.pi * tr_m / 12.0), np.cos(2 * np.pi * tr_m / 12.0)]
        )
        X_fu = np.column_stack(
            [np.sin(2 * np.pi * fu_m / 12.0), np.cos(2 * np.pi * fu_m / 12.0)]
        )
        reg = RidgeCV(alphas=(1.0, 5.0, 20.0))
        reg.fit(X_tr, train_y)
        seasonal_tr = reg.predict(X_tr) - float(reg.intercept_)
        seasonal_fu = reg.predict(X_fu) - float(reg.intercept_)
        level_trend_fu = _damped_holt_forecast(
            train_y - seasonal_tr, len(future_months), init_window=3
        )
        return np.clip(level_trend_fu + seasonal_fu, 0.0, None)

    return np.clip(
        _damped_holt_forecast(train_y, len(future_months), init_window=3), 0.0, None
    )


def forecast_product_series(
    records: list[dict],
    days: int = 7,
    store_end_date: Optional[pd.Timestamp] = None,
    compute_mae: bool = True,
) -> Optional[dict]:
    """Routes a product's sales history to Daily Hybrid ETS+Ridge, Croston's SBA, Monthly ETS, or Yearly Baseline."""
    if not records:
        return None

    daily_recs: list[dict] = []
    monthly_recs: list[dict] = []
    yearly_recs: list[dict] = []

    for rec in records:
        sale_date = rec.get("sale_date")
        if not sale_date:
            continue
        ptype = (rec.get("period_type") or "daily").lower()
        entry = {
            "sale_date": sale_date,
            "quantity_sold": int(rec.get("quantity_sold") or 0),
        }
        if ptype == "monthly":
            monthly_recs.append(entry)
        elif ptype == "yearly":
            yearly_recs.append(entry)
        else:
            daily_recs.append(entry)

    future_dates = pd.DatetimeIndex(
        [
            (datetime.now() + timedelta(days=i)).replace(
                hour=0, minute=0, second=0, microsecond=0
            )
            for i in range(1, days + 1)
        ]
    )
    mae: Optional[float] = None

    # Tier 1: Daily series (zero-filled across missing days)
    if daily_recs:
        df = pd.DataFrame(daily_recs)
        df["transaction_date"] = pd.to_datetime(
            df["sale_date"], errors="coerce"
        ).dt.normalize()
        df = df.dropna(subset=["transaction_date"])
        if df.empty:
            return None

        series = df.groupby("transaction_date")["quantity_sold"].sum().sort_index()
        start_dt = series.index[0]
        end_dt = series.index[-1]
        if store_end_date is not None:
            end_dt = max(end_dt, pd.Timestamp(store_end_date).normalize())

        full_idx = pd.date_range(start_dt, end_dt, freq="D")
        s = series.reindex(full_idx, fill_value=0).astype(float)

        zero_ratio = float((s.values == 0).mean()) if len(s) > 0 else 1.0
        nonzero_days = int((s.values > 0).sum())

        # Tier 1a: Slow-moving / intermittent SKU -> Croston's SBA
        if len(s) >= 14 and zero_ratio >= 0.50:
            daily_rate = _croston_sba_rate(s.values)
            total_predicted = max(0, int(round(daily_rate * days)))
            daily_preds = _distribute_total(total_predicted, days)

            if compute_mae:
                split = int(len(s) * 0.8)
                if split >= 5 and len(s) - split >= 1:
                    eval_rate = _croston_sba_rate(s.values[:split])
                    mae = round(
                        float(
                            mean_absolute_error(
                                s.values[split:],
                                np.full(len(s) - split, eval_rate),
                            )
                        ),
                        1,
                    )

            model_type = "intermittent_croston"
            data_period_type = "daily"
            model_note = (
                "Croston's SBA intermittent-demand forecast for slow-moving items "
                "(accounts for zero-sales days to prevent over-ordering)."
            )

        # Tier 1b: Active daily SKU -> Hybrid Seasonal Ridge + Damped Holt ETS
        elif len(s) >= 7 and nonzero_days >= 3:
            raw_preds = _fit_predict_daily_hybrid(s.index, s.values, future_dates)
            daily_preds = [max(0, int(round(v))) for v in raw_preds]
            total_check = max(0, int(round(float(np.sum(raw_preds)))))
            if sum(daily_preds) == 0 and total_check > 0:
                daily_preds = _distribute_total(total_check, days)

            if compute_mae:
                split = int(len(s) * 0.8)
                if split >= 7 and len(s) - split >= 1:
                    eval_preds = _fit_predict_daily_hybrid(
                        s.index[:split], s.values[:split], s.index[split:]
                    )
                    mae = round(
                        float(mean_absolute_error(s.values[split:], eval_preds)), 1
                    )

            model_type = "daily_ets_ridge"
            data_period_type = "daily"
            model_note = (
                "Hybrid Seasonal Ridge + Damped Holt Exponential Smoothing forecast "
                "(captures weekly/payday patterns, recent momentum, and zero-sales days)."
            )

        # Tier 1c: Brand-new SKU with <7 days of daily history
        else:
            daily_rate = float(s.values.mean()) if len(s) > 0 else 0.0
            total_predicted = max(0, int(round(daily_rate * days)))
            daily_preds = _distribute_total(total_predicted, days)
            model_type = "daily_baseline"
            data_period_type = "daily"
            model_note = (
                "Short-history daily average "
                "(collect at least 7 days of sales for full time-series ML)."
            )

    # Tier 2: Monthly ETS
    elif monthly_recs:
        df = pd.DataFrame(monthly_recs)
        df["month_start"] = (
            pd.to_datetime(df["sale_date"], errors="coerce")
            .dt.to_period("M")
            .dt.to_timestamp()
        )
        df = df.dropna(subset=["month_start"])
        if df.empty:
            return None

        series = df.groupby("month_start")["quantity_sold"].sum().sort_index()
        full_idx = pd.date_range(series.index[0], series.index[-1], freq="MS")
        s = series.reindex(full_idx, fill_value=0).astype(float)

        unique_ym = sorted({(d.year, d.month) for d in future_dates})
        future_month_idx = pd.DatetimeIndex(
            [pd.Timestamp(yr, m, 1) for yr, m in unique_ym]
        )

        if len(s) >= 3:
            month_preds = _fit_predict_monthly_hybrid(
                s.index, s.values, future_month_idx
            )
            month_pred_map = {
                (yr, m): max(0.0, float(val))
                for (yr, m), val in zip(unique_ym, month_preds)
            }

            if compute_mae and len(s) >= 5:
                split = int(len(s) * 0.8)
                eval_preds = _fit_predict_monthly_hybrid(
                    s.index[:split], s.values[:split], s.index[split:]
                )
                monthly_mae = float(mean_absolute_error(s.values[split:], eval_preds))
                mae = round(monthly_mae / 30.0, 1)

            raw_daily = [
                month_pred_map[(d.year, d.month)]
                / calendar.monthrange(d.year, d.month)[1]
                for d in future_dates
            ]
        else:
            avg_month = float(s.values.mean())
            raw_daily = [
                avg_month / calendar.monthrange(d.year, d.month)[1]
                for d in future_dates
            ]

        total_predicted = max(0, int(round(sum(raw_daily))))
        daily_preds = [max(0, int(round(v))) for v in raw_daily]
        if sum(daily_preds) == 0 and total_predicted > 0:
            daily_preds = _distribute_total(total_predicted, days)

        model_type = "monthly_ml"
        data_period_type = "monthly"
        model_note = (
            "Monthly Damped Holt ETS forecast scaled to daily demand "
            "(upload daily records for weekday and payday patterns)."
        )

    # Tier 3: Yearly Baseline
    elif yearly_recs:
        df = pd.DataFrame(yearly_recs)
        df["year"] = pd.to_datetime(df["sale_date"], errors="coerce").dt.year
        df = df.dropna(subset=["year"])
        if df.empty:
            return None

        series = df.groupby("year")["quantity_sold"].sum().sort_index()
        avg_yearly = float(series.values.mean())
        daily_rate = avg_yearly / 365.0
        total_predicted = max(0, int(round(daily_rate * days)))
        daily_preds = _distribute_total(total_predicted, days)

        model_type = "yearly_baseline"
        data_period_type = "yearly"
        model_note = (
            "Estimated from yearly average "
            "(upload daily or monthly records for time-series ML forecasting)."
        )
    else:
        return None

    if days >= 84:
        results = []
        for week_idx in range(0, len(daily_preds), 7):
            chunk = daily_preds[week_idx : week_idx + 7]
            week_start = future_dates[week_idx].strftime("%d %b")
            results.append(
                {
                    "date": f"W{week_idx // 7 + 1} ({week_start})",
                    "predicted_demand": int(sum(chunk)),
                }
            )
        granularity = "weekly"
    else:
        results = [
            {
                "date": future_dates[i].strftime("%d %b"),
                "predicted_demand": daily_preds[i],
            }
            for i in range(len(daily_preds))
        ]
        granularity = "daily"

    return {
        "days": days,
        "granularity": granularity,
        "mae": mae,
        "total_predicted": int(sum(daily_preds)),
        "forecast": results,
        "model_type": model_type,
        "data_period_type": data_period_type,
        "model_note": model_note,
    }


# --- 1. SINGLE-PRODUCT ML FORECAST (FOR CHART: 7D / 28D / 12W) ---
@app.get("/forecast/{product_name:path}")
def get_forecast(product_name: str, days: int = 7, _user=Depends(require_auth)):
    days = max(1, min(days, 365))
    print(f"--- DEBUG: Searching Supabase for '{product_name}' ({days} days) ---")

    product_res = execute_db(
        lambda sb: sb.table("Product")
        .select("product_id")
        .eq("product_name", product_name)
        .execute()
    )
    if not product_res.data:
        print(f"--- DEBUG: '{product_name}' not found in Product table! ---")
        raise HTTPException(status_code=404, detail="Product not found in database")

    product_id = product_res.data[0]["product_id"]
    records = fetch_product_sales_records(product_id)

    if not records:
        raise HTTPException(
            status_code=404, detail="No historical sales data found for this product"
        )

    store_end_date = fetch_latest_daily_sale_date()
    result = forecast_product_series(
        records, days=days, store_end_date=store_end_date, compute_mae=True
    )
    if not result:
        raise HTTPException(
            status_code=404,
            detail="No valid historical sales dates found for this product",
        )

    return {
        "product": product_name,
        **result,
    }


# --- 2. STORE-WIDE ML FORECAST HELPER ---
def build_storewide_summary(days: int = 7, force_refresh: bool = False):
    """Runs the forecasting engine for every product and compares it against live stock."""
    now = time.time()
    if not force_refresh:
        with _cache_lock:
            cached = _summary_cache.get(days)
            if cached and cached[0] > now:
                return cached[1]

    prod_res = execute_db(
        lambda sb: sb.table("Product")
        .select(
            "product_id, product_name, current_stock, reorder_level, cost_price, product_price"
        )
        .execute()
    )
    products = prod_res.data or []
    records_by_product, latest_daily_date = fetch_storewide_sales_records(
        max_daily_days=365
    )

    summary = []
    for p in products:
        pid = int(p["product_id"])
        name = p["product_name"]
        current_stock = int(p.get("current_stock") or 0)
        reorder_level = int(p.get("reorder_level") or 0)

        recs = records_by_product.get(pid, [])
        forecast_res = forecast_product_series(
            recs, days=days, store_end_date=latest_daily_date, compute_mae=False
        )
        if forecast_res:
            predicted_7d = forecast_res["total_predicted"]
            model_type = forecast_res["model_type"]
        else:
            predicted_7d = 0
            model_type = "no_sales"

        shortfall = max(0, predicted_7d - current_stock)
        status = (
            "CRITICAL"
            if shortfall > 0
            else ("LOW_STOCK" if current_stock < reorder_level else "OK")
        )
        cost_rm = float(p.get("cost_price") or 0)

        summary.append(
            {
                "product": name,
                "stock": current_stock,
                "reorder_level": reorder_level,
                "predicted_7d_demand": predicted_7d,
                "suggested_restock_qty": shortfall,
                "cost_rm": cost_rm,
                "est_restock_cost_rm": round(shortfall * cost_rm, 2),
                "status": status,
                "model_type": model_type,
            }
        )

    # Put the most urgent restocks at the top
    summary.sort(key=lambda x: (-x["suggested_restock_qty"], x["stock"]))

    with _cache_lock:
        _summary_cache[days] = (time.time() + SUMMARY_CACHE_TTL_SECONDS, summary)

    return summary


@app.get("/forecast-all")
def get_storewide_forecast(refresh: bool = False, _user=Depends(require_auth)):
    return {"summary": build_storewide_summary(force_refresh=refresh)}


# --- 3. AI ASSISTANT ENDPOINT ---
def _scrub_pii(text: str) -> str:
    text = re.sub(r"[\w.+-]+@[\w-]+\.[\w.-]+", "[redacted-email]", text)
    text = re.sub(r"\b\d{6}-?\d{2}-?\d{4}\b", "[redacted-id]", text)
    return text


@app.post("/ask-ai")
def ask_ai(payload: AIQuestion, _manager=Depends(require_manager)):
    llm_client = get_llm_client()
    if not llm_client:
        raise HTTPException(
            status_code=500,
            detail="AI assistant is not configured on the server.",
        )

    llm_model = (os.environ.get("LLM_MODEL") or "openai/gpt-oss-120b").strip()
    base_url = (os.environ.get("LLM_BASE_URL") or str(llm_client.base_url or "")).strip().lower()
    store_summary = build_storewide_summary()

    # Omit unit supplier cost_rm before sending summary to external LLM
    safe_summary = [
        {k: v for k, v in item.items() if k != "cost_rm"}
        for item in store_summary
    ]

    system_message = (
        "You are StashCast AI, a practical inventory advisor for an SME retail manager in Malaysia (currency: RM). "
        "You are given live inventory and 7-day Machine Learning demand forecasts for the whole store. "
        "Rules:\n"
        "1. Rely strictly on the provided JSON numbers—never invent products or quantities.\n"
        "2. Prioritize items with status CRITICAL or LOW_STOCK (focus on the top 10 most urgent if there are many).\n"
        "3. When recommending restocks, state the product name, current stock, 7-day predicted demand, "
        "suggested restock quantity, and est_restock_cost_rm.\n"
        "4. Note when an item uses intermittent_croston (slow-moving), monthly_ml, or yearly_baseline so the manager knows its confidence level.\n"
        "5. Keep answers short, scannable, and formatted with Markdown bullet points.\n\n"
        f"STORE INVENTORY & 7-DAY ML FORECAST:\n{json.dumps(safe_summary)}"
    )

    messages = [{"role": "system", "content": system_message}]
    for turn in payload.history[-6:]:
        if turn.role in ("user", "assistant") and turn.content.strip():
            messages.append(
                {"role": turn.role, "content": _scrub_pii(turn.content.strip())[:1500]}
            )
    messages.append({"role": "user", "content": _scrub_pii(payload.question.strip())})

    request_kwargs = {
        "model": llm_model,
        "messages": messages,
        "temperature": 0.2,
        "max_completion_tokens": 8000,
    }

    if "openrouter.ai" in base_url:
        request_kwargs["extra_body"] = {"reasoning": {"effort": "low"}}
    elif any(k in llm_model.lower() for k in ("gpt-oss", "o1", "o3", "o4", "qwen", "r1")):
        request_kwargs["reasoning_effort"] = "low"

    try:
        try:
            completion = llm_client.chat.completions.create(**request_kwargs)
        except Exception as first_err:
            err_lower = str(first_err).lower()
            if "reasoning" in err_lower or "max_completion_tokens" in err_lower:
                fallback_kwargs = {
                    "model": llm_model,
                    "messages": messages,
                    "temperature": 0.2,
                    "max_tokens": 8000,
                }
                completion = llm_client.chat.completions.create(**fallback_kwargs)
            else:
                raise

        choice = completion.choices[0] if completion.choices else None
        msg = choice.message if choice else None
        answer = (getattr(msg, "content", None) or "").strip()

        if not answer:
            finish_reason = getattr(choice, "finish_reason", None)
            usage = getattr(completion, "usage", None)
            print(
                f"--- LLM EMPTY CONTENT: model={llm_model}, "
                f"finish_reason={finish_reason}, usage={usage} ---"
            )
            return {
                "answer": "The AI ran out of response budget while analyzing your inventory. Try asking a more specific question or retry."
            }

        return {"answer": answer}
    except Exception as e:
        print(f"--- LLM ERROR: {e} ---")
        raise HTTPException(
            status_code=500, detail="AI assistant encountered an error. Please try again."
        )


# --- 4. MANAGER-ONLY STAFF PROVISIONING ---
class CreateStaffRequest(BaseModel):
    full_name: str
    email: str
    role: str = "Salesman"
    password: str



@app.post("/admin/staff")
def create_staff_account(
    payload: CreateStaffRequest, _manager=Depends(require_manager)
):
    full_name = payload.full_name.strip()
    email = payload.email.strip().lower()
    role = payload.role.strip()
    password = payload.password

    if not full_name:
        raise HTTPException(status_code=400, detail="Full name is required.")
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if role not in ("Salesman", "Manager"):
        raise HTTPException(status_code=400, detail="Role must be Salesman or Manager.")
    if len(password) < 6:
        raise HTTPException(
            status_code=400, detail="Temporary password must be at least 6 characters."
        )

    existing = execute_db(
        lambda sb: sb.table("Salesman")
        .select("salesman_id")
        .ilike("email", email)
        .limit(1)
        .execute()
    )
    if existing.data:
        raise HTTPException(
            status_code=409, detail="A staff account with this email already exists."
        )

    def _create_auth_user(sb: Client):
        try:
            return sb.auth.admin.create_user(
                {
                    "email": email,
                    "password": password,
                    "email_confirm": True,
                }
            )
        except Exception as e:
            msg = str(e)
            lower_msg = msg.lower()
            if (
                "not_admin" in lower_msg
                or "not allowed" in lower_msg
                or "invalid api key" in lower_msg
            ):
                raise HTTPException(
                    status_code=500,
                    detail="Backend needs the Supabase secret key (sb_secret_...) in SUPABASE_KEY to create staff accounts.",
                )
            if (
                "already" in lower_msg
                or "registered" in lower_msg
                or "exists" in lower_msg
            ):
                raise HTTPException(
                    status_code=409,
                    detail="An account with this email already exists in authentication.",
                )
            raise HTTPException(
                status_code=400, detail=f"Could not create auth account: {msg}"
            )

    auth_res = execute_db(_create_auth_user)
    created_user = getattr(auth_res, "user", None)
    created_uid = getattr(created_user, "id", None)

    def _insert_salesman(sb: Client):
        row = {"full_name": full_name, "email": email, "role": role}
        try:
            return sb.table("Salesman").insert([row]).execute()
        except Exception:
            max_res = (
                sb.table("Salesman")
                .select("salesman_id")
                .order("salesman_id", desc=True)
                .limit(1)
                .execute()
            )
            next_id = (
                int(max_res.data[0]["salesman_id"]) + 1 if max_res.data else 1
            )
            return (
                sb.table("Salesman")
                .insert([{"salesman_id": next_id, **row}])
                .execute()
            )

    try:
        insert_res = execute_db(_insert_salesman)
    except Exception as e:
        if created_uid:
            try:
                execute_db(lambda sb: sb.auth.admin.delete_user(created_uid))
            except Exception:
                pass
        print(f"--- STAFF INSERT ERROR: {e} ---")
        raise HTTPException(
            status_code=500,
            detail="Failed to save staff profile to database. Please try again.",
        )

    staff_row = (insert_res.data or [{}])[0]
    return {
        "staff": {
            "salesman_id": staff_row.get("salesman_id"),
            "full_name": staff_row.get("full_name", full_name),
            "email": staff_row.get("email", email),
            "role": staff_row.get("role", role),
        }
    }