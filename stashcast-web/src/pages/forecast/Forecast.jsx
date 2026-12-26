import { useState, useEffect, useRef } from 'react';
import {
  Download,
  Filter,
  RefreshCw,
  CircleAlert,
  Info,
  X,
} from 'lucide-react';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { supabase } from '@/lib/supabase';
import { mlFetch } from '@/lib/api';
import './Forecast.css';

const HORIZON_OPTIONS = [
  {
    days: 7,
    label: '7 Days',
    guidance: 'Short-term guide',
    notice:
      'Best for active restocking. Based on past day-of-week and payday trends; sudden promotions or local events are not factored in.',
  },
  {
    days: 28,
    label: '28 Days',
    guidance: 'Monthly planning',
    notice:
      'Useful for monthly stock budgeting. Accuracy drops further out, so check live stock weekly before placing large restock orders.',
  },
  {
    days: 84,
    label: '12 Weeks',
    guidance: 'Long-term rough estimate',
    notice:
      'Grouped into 12 weekly totals for rough long-term planning only—not exact restocking. Assumes past patterns repeat and cannot predict festive spikes.',
  },
];

function getDefaultHorizon() {
  try {
    const saved = localStorage.getItem('stashcast_prefs');
    if (saved) {
      const parsed = JSON.parse(saved);
      if ([7, 28, 84].includes(Number(parsed.defaultHorizon))) {
        return Number(parsed.defaultHorizon);
      }
    }
  } catch {
    // Ignore invalid localStorage data
  }
  return 7;
}

export default function Forecast({ initialProduct }) {
  const [products, setProducts] = useState([]);
  const [productsError, setProductsError] = useState(null);
  const [selectedProduct, setSelectedProduct] = useState(initialProduct || '');
  const [forecastHorizon, setForecastHorizon] = useState(getDefaultHorizon);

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
  const [csvNotice, setCsvNotice] = useState(null);

  useEffect(() => {
    initializePage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync selectedProduct only if initialProduct prop changes after initial mount
  const prevInitialProductRef = useRef(initialProduct);
  useEffect(() => {
    if (initialProduct && initialProduct !== prevInitialProductRef.current) {
      prevInitialProductRef.current = initialProduct;
      setSelectedProduct(initialProduct);
      runSingleForecast(initialProduct, forecastHorizon);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialProduct]);

  async function initializePage() {
    setProductsError(null);
    // 1. Load product catalog from Supabase
    const { data: prodData, error: prodErr } = await supabase
      .from('Product')
      .select('*, Category(category_name, markup_percent)')
      .order('product_name');

    if (prodErr) {
      console.error('Forecast catalog load error:', prodErr);
      setProductsError(prodErr.message || 'Could not load product catalog from Supabase.');
    }

    const catalog = prodData || [];
    setProducts(catalog);

    // Pick initial product: passed target -> or first catalog item
    const defaultProduct = initialProduct || (catalog[0]?.product_name ?? '');
    if (defaultProduct) {
      setSelectedProduct(defaultProduct);
      await runSingleForecast(defaultProduct, forecastHorizon);
    }

    // 2. Load store-wide 7-day forecast summary
    await fetchStorewideSummary();
  }

  async function runSingleForecast(productName, days) {
    if (!productName) return;
    setIsForecasting(true);
    setForecastError(null);

    try {
      const response = await mlFetch(
        `/forecast/${encodeURIComponent(productName)}?days=${days}`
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
        throw new Error('Unexpected response format from the forecast service.');
      }
    } catch (err) {
      console.error('Single forecast error:', err);
      setForecastError(
        err.message && !err.message.toLowerCase().includes('failed to fetch')
          ? err.message
          : "The forecast service isn't responding. Check that it's running, then try again."
      );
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
      const response = await mlFetch('/forecast-all');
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
    setCsvNotice(null);
    const restockRows = storeSummary.filter((item) => item.suggested_restock_qty > 0);
    if (restockRows.length === 0) {
      setCsvNotice(
        'All products have enough stock to cover the next 7 days, so no restock list is needed.'
      );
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
      'Status',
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
          item.status,
        ].join(',')
      ),
    ];

    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `stashcast_restock_plan_${new Date().toLocaleDateString('en-CA')}.csv`;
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
    <div id="forecast-page" className="page">
      <div className="page-header">
        <div>
          <h2 id="forecast-title" className="page-title">Demand forecast</h2>
          <p id="forecast-subtitle" className="page-description">
            Time-series ML demand predictions by product and horizon.
          </p>
        </div>
      </div>

      {productsError && (
        <div className="alert alert-destructive" role="alert">
          <CircleAlert aria-hidden="true" />
          <div className="alert-body">
            Could not load product catalog: {productsError}
          </div>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={initializePage}
          >
            <RefreshCw aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Section 1: Interactive Single-Product Forecast Workspace */}
      <div id="forecast-workspace-card" className="card forecast-card">
        <div id="forecast-workspace-header" className="card-header">
          <div id="forecast-workspace-heading">
            <h3 className="card-title">Product demand outlook</h3>
            <p className="card-description">
              Compare projected unit demand against current stock
            </p>
          </div>

          <div id="forecast-horizon-buttons" className="segmented" role="group" aria-label="Forecast horizon">
            {HORIZON_OPTIONS.map((opt) => {
              const isActive = forecastHorizon === opt.days;
              return (
                <button
                  key={opt.days}
                  id={`forecast-horizon-${opt.days}d-btn`}
                  className={`forecast-horizon-btn${isActive ? ' is-active' : ''}`}
                  type="button"
                  aria-pressed={isActive}
                  disabled={isForecasting}
                  onClick={() => handleHorizonChange(opt.days)}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Product Selector Dropdown */}
        <div id="forecast-product-bar">
          <label id="forecast-product-label" htmlFor="forecast-product-select" className="label">
            Product
          </label>
          <select
            id="forecast-product-select"
            className="select"
            value={selectedProduct}
            onChange={(e) => handleProductChange(e.target.value)}
            disabled={isForecasting || products.length === 0}
          >
            {products.length === 0 && <option value="">No products available</option>}
            {products.map((p) => (
              <option key={p.product_id} value={p.product_name}>
                {p.product_name} ({p.Category?.category_name || 'Uncategorized'})
              </option>
            ))}
          </select>

          {forecastMAE !== null && !forecastError && (
            <span id="forecast-mae-badge" className="badge badge-outline">
              Avg. daily error: ±{forecastMAE} units/day
            </span>
          )}
        </div>

        {/* Planning Guidance Banner */}
        <div
          id="forecast-horizon-notice"
          className={`alert ${
            activeHorizon.days === 84 ? 'alert-warning' : 'alert-info'
          } forecast-horizon-notice--${activeHorizon.days}`}
        >
          <Info aria-hidden="true" />
          <div className="alert-body">
            <strong>
              {activeHorizon.label} ({activeHorizon.guidance}):
            </strong>{' '}
            {activeHorizon.notice}
          </div>
        </div>

        {/* Selected Product Quick Stats */}
        {currentProductObj && !forecastError && !isForecasting && forecastTotal !== null && (
          <div id="forecast-stats-grid">
            <div id="forecast-stat-stock" className="forecast-stat-card">
              <div className="forecast-stat-label">Current stock</div>
              <div id="forecast-stat-stock-value" className="forecast-stat-value tabular">
                {currentStock} units
              </div>
            </div>

            <div id="forecast-stat-predicted" className="forecast-stat-card">
              <div className="forecast-stat-label">Predicted ({activeHorizon.label})</div>
              <div id="forecast-stat-predicted-value" className="forecast-stat-value tabular">
                {forecastTotal} units
              </div>
            </div>

            <div id="forecast-stat-shortfall" className="forecast-stat-card">
              <div className="forecast-stat-label">Est. shortfall ({activeHorizon.label})</div>
              <div
                id="forecast-stat-shortfall-value"
                className={`forecast-stat-value tabular ${
                  horizonShortfall > 0 ? 'is-shortfall' : 'is-sufficient'
                }`}
              >
                {horizonShortfall > 0 ? `${horizonShortfall} units` : 'Sufficient'}
              </div>
            </div>

            <div id="forecast-stat-cost" className="forecast-stat-card">
              <div className="forecast-stat-label">Est. restock cost</div>
              <div id="forecast-stat-cost-value" className="forecast-stat-value tabular">
                RM {horizonEstCost}
              </div>
            </div>
          </div>
        )}

        {/* Main Line Chart */}
        {isForecasting ? (
          <div id="forecast-chart-loading" className="state">
            Running {activeHorizon.label} forecast for {selectedProduct}…
          </div>
        ) : forecastError ? (
          <div id="forecast-chart-error" className="alert alert-destructive" role="alert">
            <CircleAlert aria-hidden="true" />
            <div className="alert-body">
              <strong>Forecast unavailable:</strong> {forecastError}
            </div>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => runSingleForecast(selectedProduct, forecastHorizon)}
            >
              <RefreshCw aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : forecastData.length > 0 ? (
          <div id="forecast-main-chart">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={forecastData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                <XAxis
                  dataKey="date"
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  minTickGap={18}
                  tick={{ fontSize: 12 }}
                />
                <YAxis
                  width={45}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  tick={{ fontSize: 12 }}
                />
                <Tooltip formatter={(value) => [`${value} units`, 'Predicted demand']} />
                <Line
                  type="monotone"
                  dataKey="predicted_demand"
                  stroke="var(--chart-1)"
                  strokeWidth={2.5}
                  dot={{ r: 3 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : null}
      </div>

      {/* Section 2: Store-Wide 7-Day Restock Plan + CSV Export */}
      <div id="forecast-restock-card" className="card forecast-card">
        <div id="forecast-restock-header" className="card-header">
          <div id="forecast-restock-heading">
            <h3 id="forecast-restock-title" className="card-title">
              Store-wide 7-day restock plan
            </h3>
            <p id="forecast-restock-subtitle" className="card-description">
              {urgentCount} items need attention. Estimated 7-day restock budget:{' '}
              <strong id="forecast-total-restock-cost" className="tabular">
                RM{' '}
                {totalRestockCostRM.toLocaleString('en-MY', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </strong>
            </p>
          </div>

          <div id="forecast-restock-actions">
            <button
              id="forecast-urgent-filter-btn"
              className={`btn btn-sm ${
                restockFilter === 'URGENT' ? 'btn-destructive is-urgent' : 'btn-outline'
              }`}
              type="button"
              aria-pressed={restockFilter === 'URGENT'}
              onClick={() => setRestockFilter(restockFilter === 'ALL' ? 'URGENT' : 'ALL')}
            >
              <Filter aria-hidden="true" />
              <span>
                {restockFilter === 'URGENT'
                  ? `Showing urgent (${urgentCount})`
                  : `Urgent only (${urgentCount})`}
              </span>
            </button>

            <button
              id="forecast-download-csv-btn"
              className="btn btn-sm"
              type="button"
              disabled={isLoadingSummary || storeSummary.length === 0}
              onClick={handleDownloadCSV}
            >
              <Download aria-hidden="true" />
              <span>Download restock CSV</span>
            </button>
          </div>
        </div>

        {csvNotice && (
          <div className="alert alert-info" role="status">
            <Info aria-hidden="true" />
            <div className="alert-body">{csvNotice}</div>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-xs"
              aria-label="Dismiss notice"
              onClick={() => setCsvNotice(null)}
            >
              <X aria-hidden="true" />
            </button>
          </div>
        )}

        {isLoadingSummary ? (
          <div id="forecast-summary-loading" className="state">
            Calculating 7-day demand predictions across all products…
          </div>
        ) : summaryError ? (
          <div id="forecast-summary-error" className="alert alert-destructive" role="alert">
            <CircleAlert aria-hidden="true" />
            <div className="alert-body">
              Could not load the store-wide restock plan. Check that the forecast service is running, then try again.
            </div>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={fetchStorewideSummary}
            >
              <RefreshCw aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : (
          <div id="forecast-restock-table-wrapper" className="table-wrap card-flush">
            <table id="forecast-restock-table" className="table">
              <thead>
                <tr id="forecast-restock-thead-row">
                  <th className="forecast-restock-th">Product</th>
                  <th className="forecast-restock-th num">Current stock</th>
                  <th className="forecast-restock-th num">7-day demand</th>
                  <th className="forecast-restock-th num">Suggested restock</th>
                  <th className="forecast-restock-th num">Est. cost (RM)</th>
                  <th className="forecast-restock-th">Status</th>
                  <th className="forecast-restock-th">Chart</th>
                </tr>
              </thead>
              <tbody>
                {visibleSummary.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <div className="state">
                        {restockFilter === 'URGENT'
                          ? 'No urgent restock items right now.'
                          : 'No restock summary records available.'}
                      </div>
                    </td>
                  </tr>
                ) : (
                  visibleSummary.map((item) => {
                    const isCritical = item.status === 'CRITICAL';
                    const isLow = item.status === 'LOW_STOCK';
                    const badgeClass = isCritical
                      ? 'badge-destructive'
                      : isLow
                      ? 'badge-warning'
                      : 'badge-success';
                    const isSelected = item.product === selectedProduct;

                    return (
                      <tr
                        key={item.product}
                        className={`forecast-restock-row${isSelected ? ' is-selected' : ''}`}
                      >
                        <td className="forecast-cell forecast-cell-product">{item.product}</td>
                        <td className="forecast-cell num">{item.stock}</td>
                        <td className="forecast-cell forecast-cell-demand num">
                          {item.predicted_7d_demand}
                        </td>
                        <td
                          className={`forecast-cell forecast-cell-restock num${
                            item.suggested_restock_qty > 0 ? ' has-restock' : ''
                          }`}
                        >
                          {item.suggested_restock_qty > 0 ? `+${item.suggested_restock_qty}` : '0'}
                        </td>
                        <td className="forecast-cell forecast-cell-cost num">
                          RM {Number(item.est_restock_cost_rm).toFixed(2)}
                        </td>
                        <td className="forecast-cell">
                          <span className={`badge ${badgeClass}`}>
                            {item.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="forecast-cell">
                          <button
                            type="button"
                            className={`btn btn-xs ${
                              isSelected ? 'btn-secondary is-selected' : 'btn-outline'
                            } forecast-inspect-btn`}
                            onClick={() => handleInspectFromTable(item.product)}
                          >
                            {isSelected ? 'Viewing' : 'Inspect'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}