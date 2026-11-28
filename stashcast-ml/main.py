import os
import json
import threading
from datetime import datetime, timedelta
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from supabase import create_client, Client
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error
from dotenv import load_dotenv
from openai import OpenAI

load_dotenv(override=True)
app = FastAPI(title="StashCast ML Engine")

# Allow the React frontend to communicate with this server
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Initialize Supabase with thread-safe lock & auto-reconnect
SUPABASE_URL = os.environ.get("SUPABASE_URL")
SUPABASE_KEY = os.environ.get("SUPABASE_KEY")
db_lock = threading.Lock()


def create_supabase_client() -> Client:
    return create_client(SUPABASE_URL, SUPABASE_KEY)


supabase: Client = create_supabase_client()


def execute_db(query_fn):
    """Runs Supabase queries one at a time and resets the client if Windows drops the HTTP/2 socket."""
    global supabase
    with db_lock:
        try:
            return query_fn(supabase)
        except Exception as e:
            print(f"--- DB CONNECTION RESET & RETRY: {e} ---")
            supabase = create_supabase_client()
            return query_fn(supabase)


# Initialize OpenAI-compatible LLM client (works with OpenRouter, Cerebras, etc.)
LLM_API_KEY = os.environ.get("LLM_API_KEY")
LLM_BASE_URL = os.environ.get("LLM_BASE_URL")
LLM_MODEL = os.environ.get("LLM_MODEL", "gpt-oss-120b")

llm_client = OpenAI(
    api_key=LLM_API_KEY,
    base_url=LLM_BASE_URL,
) if LLM_API_KEY else None


class AIQuestion(BaseModel):
    question: str


# --- 1. SINGLE-PRODUCT ML FORECAST (FOR CHART: 7D / 28D / 12W) ---
@app.get("/forecast/{product_name}")
def get_forecast(product_name: str, days: int = 7):
    print(f"--- DEBUG: Searching Supabase for '{product_name}' ({days} days) ---")

    product_res = execute_db(
        lambda sb: sb.table("Product").select("product_id").eq("product_name", product_name).execute()
    )
    if not product_res.data:
        print(f"--- DEBUG: '{product_name}' not found in Product table! ---")
        raise HTTPException(status_code=404, detail="Product not found in database")

    product_id = product_res.data[0]["product_id"]

    sales_res = execute_db(
        lambda sb: sb.table("Sales_List")
        .select("quantity_sold, Sales(sale_date)")
        .eq("product_id", product_id)
        .limit(2000)
        .execute()
    )

    data = sales_res.data
    if not data:
        raise HTTPException(status_code=404, detail="No historical sales data found for this product")

    formatted_data = []
    for row in data:
        if row.get("Sales"):
            formatted_data.append({
                "transaction_date": row["Sales"]["sale_date"],
                "quantity_sold": row["quantity_sold"]
            })

    df = pd.DataFrame(formatted_data)
    df['transaction_date'] = pd.to_datetime(df['transaction_date'])
    df = df.groupby('transaction_date')['quantity_sold'].sum().reset_index()
    df = df.sort_values('transaction_date')

    df['day_of_week'] = df['transaction_date'].dt.dayofweek
    df['day_of_month'] = df['transaction_date'].dt.day
    df['month'] = df['transaction_date'].dt.month

    X = df[['day_of_week', 'day_of_month', 'month']]
    y = df['quantity_sold']

    model = RandomForestRegressor(n_estimators=100, random_state=42)
    model.fit(X, y)

    # Calculate average daily unit error (MAE) for user trust
    if len(df) >= 5:
        split = int(len(df) * 0.8)
        eval_model = RandomForestRegressor(n_estimators=100, random_state=42)
        eval_model.fit(X.iloc[:split], y.iloc[:split])
        test_preds = eval_model.predict(X.iloc[split:])
        mae = round(float(mean_absolute_error(y.iloc[split:], test_preds)), 1)
    else:
        mae = round(float(mean_absolute_error(y, model.predict(X))), 1)

    future_dates = [datetime.now() + timedelta(days=i) for i in range(1, days + 1)]
    future_df = pd.DataFrame({
        'transaction_date': future_dates,
        'day_of_week': [d.weekday() for d in future_dates],
        'day_of_month': [d.day for d in future_dates],
        'month': [d.month for d in future_dates]
    })

    predictions = model.predict(future_df[['day_of_week', 'day_of_month', 'month']])
    daily_preds = [max(0, int(round(pred))) for pred in predictions]

    # Group into 12 weekly totals when forecasting 12 weeks (84 days)
    if days >= 84:
        results = []
        for week_idx in range(0, len(daily_preds), 7):
            chunk = daily_preds[week_idx:week_idx + 7]
            week_start = future_dates[week_idx].strftime('%d %b')
            results.append({
                "date": f"W{week_idx // 7 + 1} ({week_start})",
                "predicted_demand": int(sum(chunk))
            })
        granularity = "weekly"
    else:
        results = [
            {"date": future_dates[i].strftime('%d %b'), "predicted_demand": daily_preds[i]}
            for i in range(len(daily_preds))
        ]
        granularity = "daily"

    return {
        "product": product_name,
        "days": days,
        "granularity": granularity,
        "mae": mae,
        "total_predicted": int(sum(daily_preds)),
        "forecast": results
    }


# --- 2. STORE-WIDE ML FORECAST HELPER ---
def build_storewide_summary(days: int = 7):
    """Runs a 7-day ML forecast for every product and compares it against live stock."""
    prod_res = execute_db(
        lambda sb: sb.table("Product").select(
            "product_id, product_name, current_stock, reorder_level, cost_price, product_price"
        ).execute()
    )
    products = prod_res.data or []

    sales_res = execute_db(
        lambda sb: sb.table("Sales_List")
        .select("product_id, quantity_sold, Sales(sale_date)")
        .limit(5000)
        .execute()
    )

    formatted_sales = []
    for row in (sales_res.data or []):
        if row.get("Sales") and row["Sales"].get("sale_date"):
            formatted_sales.append({
                "product_id": row["product_id"],
                "transaction_date": row["Sales"]["sale_date"],
                "quantity_sold": row["quantity_sold"]
            })

    sales_df = pd.DataFrame(formatted_sales)
    if not sales_df.empty:
        sales_df['transaction_date'] = pd.to_datetime(sales_df['transaction_date'])

    future_dates = [datetime.now() + timedelta(days=i) for i in range(1, days + 1)]
    future_X = pd.DataFrame({
        'day_of_week': [d.weekday() for d in future_dates],
        'day_of_month': [d.day for d in future_dates],
        'month': [d.month for d in future_dates]
    })

    summary = []
    for p in products:
        pid = p["product_id"]
        name = p["product_name"]
        current_stock = int(p.get("current_stock") or 0)
        reorder_level = int(p.get("reorder_level") or 0)
        predicted_7d = 0

        if not sales_df.empty:
            p_df = sales_df[sales_df["product_id"] == pid]
            if not p_df.empty:
                daily = p_df.groupby('transaction_date')['quantity_sold'].sum().reset_index()
                if len(daily) >= 3:
                    daily['day_of_week'] = daily['transaction_date'].dt.dayofweek
                    daily['day_of_month'] = daily['transaction_date'].dt.day
                    daily['month'] = daily['transaction_date'].dt.month

                    model = RandomForestRegressor(n_estimators=50, random_state=42)
                    model.fit(daily[['day_of_week', 'day_of_month', 'month']], daily['quantity_sold'])
                    preds = model.predict(future_X)
                    predicted_7d = max(0, int(round(preds.sum())))
                else:
                    predicted_7d = int(round(daily['quantity_sold'].mean() * days))

        shortfall = max(0, predicted_7d - current_stock)
        status = "CRITICAL" if shortfall > 0 else ("LOW_STOCK" if current_stock < reorder_level else "OK")
        cost_rm = float(p.get("cost_price") or 0)

        summary.append({
            "product": name,
            "stock": current_stock,
            "reorder_level": reorder_level,
            "predicted_7d_demand": predicted_7d,
            "suggested_restock_qty": shortfall,
            "cost_rm": cost_rm,
            "est_restock_cost_rm": round(shortfall * cost_rm, 2),
            "status": status
        })

    # Put the most urgent restocks at the top
    summary.sort(key=lambda x: (-x["suggested_restock_qty"], x["stock"]))
    return summary


@app.get("/forecast-all")
def get_storewide_forecast():
    return {"summary": build_storewide_summary()}


# --- 3. AI ASSISTANT ENDPOINT ---
@app.post("/ask-ai")
def ask_ai(payload: AIQuestion):
    if not llm_client:
        raise HTTPException(status_code=500, detail="LLM_API_KEY is missing in your .env file.")

    store_summary = build_storewide_summary()

    system_message = (
        "You are StashCast AI, a practical inventory advisor for an SME retail manager in Malaysia (currency: RM). "
        "You are given live inventory and 7-day Machine Learning demand forecasts for the whole store. "
        "Rules:\n"
        "1. Rely strictly on the provided JSON numbers—never invent products or quantities.\n"
        "2. Prioritize items with status CRITICAL or LOW_STOCK (focus on the top 10 most urgent if there are many).\n"
        "3. When recommending restocks, state the product name, current stock, 7-day predicted demand, "
        "suggested restock quantity, and est_restock_cost_rm.\n"
        "4. Keep answers short, scannable, and formatted with Markdown bullet points."
    )

    user_message = (
        f"STORE INVENTORY & 7-DAY ML FORECAST:\n{json.dumps(store_summary)}\n\n"
        f"MANAGER QUESTION: {payload.question}"
    )

    try:
        completion = llm_client.chat.completions.create(
            model=LLM_MODEL,
            messages=[
                {"role": "system", "content": system_message},
                {"role": "user", "content": user_message},
            ],
            temperature=0.2,
            max_tokens=8000,
            extra_body={"reasoning": {"effort": "low"}},
        )
        choice = completion.choices[0]
        answer = choice.message.content
        print(f"--- FINISH REASON: {choice.finish_reason} ---")
        print("--- LLM ANSWER ---", answer)
        return {"answer": answer or "The AI returned an empty response. Try asking again."}
    except Exception as e:
        print(f"--- LLM ERROR: {e} ---")
        raise HTTPException(status_code=500, detail=f"LLM request failed: {str(e)}")