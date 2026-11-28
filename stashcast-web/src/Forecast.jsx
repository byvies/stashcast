import { useState, useEffect } from 'react';
import { supabase } from './supabase';
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer
} from 'recharts';

const HORIZON_OPTIONS = [
  {
    days: 7,
    label: '7 Days',
    confidence: 'High Confidence',
    bg: '#f0fdf4',
    border: '#86efac',
    text: '#166534',
    notice: 'Best for active restocking. Based on past day-of-week and payday trends—sudden promotions or local events are not factored in.'
  },
  {
    days: 28,
    label: '28 Days',
    confidence: 'Moderate Confidence',
    bg: '#fffbeb',
    border: '#fcd34d',
    text: '#92400e',
    notice: 'Useful for monthly stock budgeting. Accuracy drops further out, so check live stock weekly before placing large restock orders.'
  },
  {
    days: 84,
    label: '12 Weeks',
    confidence: 'Rough Estimate (Weekly)',
    bg: '#fff7ed',
    border: '#fdba74',
    text: '#9a3412',
    notice: 'Grouped into 12 weekly totals for rough long-term planning only—not exact restocking. Assumes past patterns repeat and cannot predict festive spikes or sudden market changes.'
  }
];

export default function Forecast({ initialProduct }) {
  const [products, setProducts] = useState([]);
  const [selectedProduct, setSelectedProduct] = useState(initialProduct || '');
  const [forecastHorizon, setForecastHorizon] = useState(7);

  // Single-Product Forecast States
  const [forecastData, setForecastData] = useState([]);
  const [forecastMAE, setForecastMAE] = useState(null);
  const [forecastTotal, setForecastTotal] = useState(null);
  const [isForecasting, setIsForecasting] = useState(false);
  const [forecastError, setForecastError] = useState(null);

  // Store-Wide 7-Day Restock Table States
  const [storeSummary, setStoreSummary] = useState([]);
  const [isLoadingSummary, setIsLoadingSummary] = useState(true);
  const [summaryError, setSummaryError] = useState(false);
  const [restockFilter, setRestockFilter] = useState('ALL'); // 'ALL' | 'URGENT'

  useEffect(() => {
    initializePage();
  }, []);

  // If user navigated here by clicking a specific product on Dashboard or Inventory
  useEffect(() => {
    if (initialProduct) {
      setSelectedProduct(initialProduct);
      runSingleForecast(initialProduct, forecastHorizon);
    }
  }, [initialProduct]);

  async function initializePage() {
    // 1. Load product catalog from Supabase
    const { data: prodData } = await supabase
      .from('Product')
      .select('*, Category(category_name, markup_percent)')
      .order('product_name');

    const catalog = prodData || [];
    setProducts(catalog);

    // Pick initial product: passed target -> or first catalog item
    const defaultProduct = initialProduct || (catalog[0]?.product_name ?? '');
    if (defaultProduct) {
      setSelectedProduct(defaultProduct);
      await runSingleForecast(defaultProduct, 7);
    }

    // 2. Load store-wide 7-day forecast summary
    await fetchStorewideSummary();
  }

  async function runSingleForecast(productName, days) {
    if (!productName) return;
    setIsForecasting(true);
    setForecastError(null);

    try {
      const response = await fetch(
        `http://localhost:8000/forecast/${encodeURIComponent(productName)}?days=${days}`
      );
      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.detail || `Server error (${response.status})`);
      }

      if (result && result.forecast) {
        setForecastData(result.forecast);
        setForecastMAE(result.mae ?? null);
        setForecastTotal(result.total_predicted ?? null);
      } else {
        throw new Error('Unexpected response format from ML backend.');
      }
    } catch (err) {
      console.error('Single forecast error:', err);
      setForecastError(err.message || 'Could not connect to FastAPI on port 8000.');
      setForecastData([]);
      setForecastMAE(null);
      setForecastTotal(null);
    }

    setIsForecasting(false);
  }

  async function fetchStorewideSummary() {
    setIsLoadingSummary(true);
    setSummaryError(false);
    try {
      const response = await fetch('http://localhost:8000/forecast-all');
      if (!response.ok) throw new Error('Failed to fetch storewide forecast');
      const data = await response.json();
      setStoreSummary(data.summary || []);
    } catch (err) {
      console.error('Storewide summary error:', err);
      setSummaryError(true);
    }
    setIsLoadingSummary(false);
  }

  function handleProductChange(productName) {
    setSelectedProduct(productName);
    runSingleForecast(productName, forecastHorizon);
  }

  function handleHorizonChange(newDays) {
    setForecastHorizon(newDays);
    if (selectedProduct) {
      runSingleForecast(selectedProduct, newDays);
    }
  }

  function handleInspectFromTable(productName) {
    setSelectedProduct(productName);
    runSingleForecast(productName, forecastHorizon);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleDownloadCSV() {
    const restockRows = storeSummary.filter((item) => item.suggested_restock_qty > 0);
    if (restockRows.length === 0) {
      alert('All products have enough stock to cover the next 7 days—no restock list needed.');
      return;
    }

    const headers = [
      'Product',
      'Current Stock',
      'Reorder Level',
      'Predicted 7-Day Demand',
      'Suggested Restock Qty',
      'Unit Cost (RM)',
      'Est. Restock Cost (RM)',
      'Status'
    ];

    const csvLines = [
      headers.join(','),
      ...restockRows.map((item) =>
        [
          `"${String(item.product).replace(/"/g, '""')}"`,
          item.stock,
          item.reorder_level,
          item.predicted_7d_demand,
          item.suggested_restock_qty,
          Number(item.cost_rm).toFixed(2),
          Number(item.est_restock_cost_rm).toFixed(2),
          item.status
        ].join(',')
      )
    ];

    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `stashcast_restock_plan_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  // --- Derived Values ---
  const activeHorizon = HORIZON_OPTIONS.find((h) => h.days === forecastHorizon) || HORIZON_OPTIONS[0];
  const currentProductObj = products.find((p) => p.product_name === selectedProduct);

  const currentStock = currentProductObj ? Number(currentProductObj.current_stock || 0) : null;
  const unitCost = currentProductObj ? Number(currentProductObj.cost_price || 0) : 0;
  const horizonShortfall =
    forecastTotal !== null && currentStock !== null
      ? Math.max(0, forecastTotal - currentStock)
      : null;
  const horizonEstCost =
    horizonShortfall !== null ? (horizonShortfall * unitCost).toFixed(2) : null;

  const urgentCount = storeSummary.filter((item) => item.status !== 'OK').length;
  const totalRestockCostRM = storeSummary.reduce(
    (sum, item) => sum + Number(item.est_restock_cost_rm || 0),
    0
  );

  const visibleSummary =
    restockFilter === 'URGENT'
      ? storeSummary.filter((item) => item.status !== 'OK')
      : storeSummary;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* Section 1: Interactive Single-Product Forecast Workspace */}
      <div style={{ background: 'white', padding: '24px', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '14px' }}>
          <div>
            <h2 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>Demand Forecast</h2>
            <p style={{ margin: 0, fontSize: '14px', color: '#64748b' }}>
              Select any product and timeframe to run a Scikit-Learn Random Forest demand prediction.
            </p>
          </div>

          {/* Horizon Toggles */}
          <div style={{ display: 'flex', gap: '6px' }}>
            {HORIZON_OPTIONS.map((opt) => {
              const isActive = forecastHorizon === opt.days;
              return (
                <button
                  key={opt.days}
                  type="button"
                  disabled={isForecasting}
                  onClick={() => handleHorizonChange(opt.days)}
                  style={{
                    padding: '8px 14px',
                    fontSize: '13px',
                    fontWeight: 'bold',
                    borderRadius: '6px',
                    border: isActive ? '1px solid #0066cc' : '1px solid #cbd5e1',
                    background: isActive ? '#0066cc' : 'white',
                    color: isActive ? 'white' : '#334155',
                    cursor: 'pointer'
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Product Selector Dropdown */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <label htmlFor="forecast-product-select" style={{ fontSize: '13px', fontWeight: 600, color: '#334155' }}>
            Product:
          </label>
          <select
            id="forecast-product-select"
            value={selectedProduct}
            onChange={(e) => handleProductChange(e.target.value)}
            disabled={isForecasting}
            style={{
              minWidth: '280px',
              padding: '9px 12px',
              borderRadius: '6px',
              border: '1px solid #cbd5e1',
              fontSize: '14px',
              background: 'white'
            }}
          >
            {products.map((p) => (
              <option key={p.product_id} value={p.product_name}>
                {p.product_name} — ({p.Category?.category_name || 'Uncategorized'})
              </option>
            ))}
          </select>

          {forecastMAE !== null && !forecastError && (
            <span style={{
              fontSize: '12px',
              background: '#e0f2fe',
              color: '#0369a1',
              padding: '5px 10px',
              borderRadius: '14px',
              fontWeight: 'bold'
            }}>
              Avg. Daily Error: ±{forecastMAE} units/day
            </span>
          )}
        </div>

        {/* Confidence & Reliability Banner */}
        <div style={{
          background: activeHorizon.bg,
          border: `1px solid ${activeHorizon.border}`,
          color: activeHorizon.text,
          padding: '10px 14px',
          borderRadius: '6px',
          fontSize: '13px',
          lineHeight: '1.45'
        }}>
          <strong>{activeHorizon.label} — {activeHorizon.confidence}:</strong> {activeHorizon.notice}
        </div>

        {/* Selected Product Quick Stats */}
        {currentProductObj && !forecastError && !isForecasting && forecastTotal !== null && (
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: '12px'
          }}>
            <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Current Stock</div>
              <div style={{ fontSize: '20px', fontWeight: 'bold', color: '#0f172a', marginTop: '4px' }}>
                {currentStock} units
              </div>
            </div>

            <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>
                Predicted ({activeHorizon.label})
              </div>
              <div style={{ fontSize: '20px', fontWeight: 'bold', color: '#0066cc', marginTop: '4px' }}>
                {forecastTotal} units
              </div>
            </div>

            <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>
                Est. Shortfall ({activeHorizon.label})
              </div>
              <div style={{
                fontSize: '20px',
                fontWeight: 'bold',
                color: horizonShortfall > 0 ? '#dc2626' : '#16a34a',
                marginTop: '4px'
              }}>
                {horizonShortfall > 0 ? `${horizonShortfall} units` : 'Sufficient'}
              </div>
            </div>

            <div style={{ background: '#f8fafc', padding: '12px 14px', borderRadius: '6px', border: '1px solid #e2e8f0' }}>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>
                Est. Restock Cost
              </div>
              <div style={{ fontSize: '20px', fontWeight: 'bold', color: '#4f46e5', marginTop: '4px' }}>
                RM {horizonEstCost}
              </div>
            </div>
          </div>
        )}

        {/* Main Line Chart */}
        {isForecasting ? (
          <p style={{ color: '#64748b', textAlign: 'center', padding: '60px 0', margin: 0 }}>
            Running {activeHorizon.label} ML forecast for {selectedProduct}...
          </p>
        ) : forecastError ? (
          <div style={{
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            padding: '16px',
            borderRadius: '6px',
            fontSize: '14px'
          }}>
            <strong>Forecast Unavailable:</strong> {forecastError}
          </div>
        ) : forecastData.length > 0 ? (
          <div style={{ height: '300px', width: '100%' }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={forecastData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} minTickGap={18} />
                <YAxis width={45} tick={{ fontSize: 12 }} />
                <Tooltip formatter={(value) => [`${value} units`, 'Predicted Demand']} />
                <Line type="monotone" dataKey="predicted_demand" stroke="#0066cc" strokeWidth={3} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : null}
      </div>

      {/* Section 2: Store-Wide 7-Day Restock Plan + CSV Export */}
      <div style={{ background: 'white', padding: '24px', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h3 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>Store-Wide 7-Day Restock Plan</h3>
            <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>
              {urgentCount} items need attention · Total estimated 7-day restock budget:{' '}
              <strong style={{ color: '#4f46e5' }}>
                RM {totalRestockCostRM.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </strong>
            </p>
          </div>

          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setRestockFilter(restockFilter === 'ALL' ? 'URGENT' : 'ALL')}
              style={{
                padding: '8px 12px',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: 'bold',
                cursor: 'pointer',
                border: restockFilter === 'URGENT' ? '1px solid #dc2626' : '1px solid #cbd5e1',
                background: restockFilter === 'URGENT' ? '#fef2f2' : 'white',
                color: restockFilter === 'URGENT' ? '#b91c1c' : '#334155'
              }}
            >
              {restockFilter === 'URGENT' ? `Showing Urgent (${urgentCount})` : `Filter Urgent Only (${urgentCount})`}
            </button>

            <button
              type="button"
              disabled={isLoadingSummary || storeSummary.length === 0}
              onClick={handleDownloadCSV}
              style={{
                padding: '8px 14px',
                background: '#16a34a',
                color: 'white',
                border: 'none',
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              Download Restock CSV
            </button>
          </div>
        </div>

        {isLoadingSummary ? (
          <p style={{ color: '#64748b', fontSize: '14px', padding: '20px 0' }}>
            Calculating 7-day ML predictions for all products...
          </p>
        ) : summaryError ? (
          <p style={{ color: '#991b1b', fontSize: '14px' }}>
            Could not load store-wide summary. Check if FastAPI is running on port 8000.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '14px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Product</th>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Current Stock</th>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>7-Day Demand</th>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Suggested Restock</th>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Est. Cost (RM)</th>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Status</th>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Chart</th>
                </tr>
              </thead>
              <tbody>
                {visibleSummary.map((item) => {
                  const isCritical = item.status === 'CRITICAL';
                  const isLow = item.status === 'LOW_STOCK';
                  const badgeStyle = isCritical
                    ? { bg: '#fef2f2', color: '#b91c1c', border: '#fecaca' }
                    : isLow
                    ? { bg: '#fffbeb', color: '#b45309', border: '#fde68a' }
                    : { bg: '#f0fdf4', color: '#15803d', border: '#bbf7d0' };

                  return (
                    <tr
                      key={item.product}
                      style={{
                        borderBottom: '1px solid #f1f5f9',
                        background: item.product === selectedProduct ? '#eff6ff' : 'transparent'
                      }}
                    >
                      <td style={{ padding: '10px 12px', fontWeight: 600, color: '#0f172a' }}>{item.product}</td>
                      <td style={{ padding: '10px 12px' }}>{item.stock}</td>
                      <td style={{ padding: '10px 12px', fontWeight: 'bold', color: '#0066cc' }}>
                        {item.predicted_7d_demand}
                      </td>
                      <td style={{
                        padding: '10px 12px',
                        fontWeight: 'bold',
                        color: item.suggested_restock_qty > 0 ? '#dc2626' : '#64748b'
                      }}>
                        {item.suggested_restock_qty > 0 ? `+${item.suggested_restock_qty}` : '0'}
                      </td>
                      <td style={{ padding: '10px 12px', fontWeight: 500 }}>
                        RM {Number(item.est_restock_cost_rm).toFixed(2)}
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <span style={{
                          padding: '3px 9px',
                          borderRadius: '12px',
                          fontSize: '11px',
                          fontWeight: 'bold',
                          background: badgeStyle.bg,
                          color: badgeStyle.color,
                          border: `1px solid ${badgeStyle.border}`
                        }}>
                          {item.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td style={{ padding: '10px 12px' }}>
                        <button
                          type="button"
                          onClick={() => handleInspectFromTable(item.product)}
                          style={{
                            padding: '5px 10px',
                            background: item.product === selectedProduct ? '#0066cc' : 'white',
                            color: item.product === selectedProduct ? 'white' : '#0066cc',
                            border: '1px solid #0066cc',
                            borderRadius: '5px',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer'
                          }}
                        >
                          {item.product === selectedProduct ? 'Viewing' : 'Inspect'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}