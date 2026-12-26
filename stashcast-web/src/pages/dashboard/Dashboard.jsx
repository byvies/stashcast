import { useState, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Shuffle,
  RefreshCw,
  CircleAlert,
} from 'lucide-react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { supabase } from '@/lib/supabase';
import { mlFetch } from '@/lib/api';
import './Dashboard.css';

const HORIZON_OPTIONS = [
  {
    days: 7,
    label: '7 Days',
    guidance: 'Short-term guide',
    notice:
      'Best for active restocking. Based on past day-of-week and payday trends; sudden promotions are not factored in.',
  },
  {
    days: 28,
    label: '28 Days',
    guidance: 'Monthly planning',
    notice:
      'Useful for monthly stock budgeting. Accuracy drops further out, so check live stock weekly before placing large orders.',
  },
  {
    days: 84,
    label: '12 Weeks',
    guidance: 'Long-term rough estimate',
    notice:
      'Grouped into weekly totals for long-term planning only—not exact restocking. Assumes past patterns repeat.',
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

export default function Dashboard({ onNavigate }) {
  const [products, setProducts] = useState([]);
  const [randomItems, setRandomItems] = useState([]);
  const [isLoadingProducts, setIsLoadingProducts] = useState(true);
  const [productsError, setProductsError] = useState(null);

  // Pre-loaded Top-Seller Forecast Spotlight States (3 Selectable Items + 3 Horizons)
  const [spotlightChoices, setSpotlightChoices] = useState([]);
  const [spotlightProduct, setSpotlightProduct] = useState(null);
  const [forecastHorizon, setForecastHorizon] = useState(getDefaultHorizon);
  const [spotlightForecast, setSpotlightForecast] = useState([]);
  const [spotlightTotal, setSpotlightTotal] = useState(null);
  const [spotlightMAE, setSpotlightMAE] = useState(null);
  const [estRestockCost, setEstRestockCost] = useState(null);
  const [isLoadingSpotlight, setIsLoadingSpotlight] = useState(true);
  const [spotlightError, setSpotlightError] = useState(false);

  useEffect(() => {
    loadDashboardData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadDashboardData() {
    setIsLoadingProducts(true);
    setProductsError(null);

    // 1. Load Products + Categories from Supabase
    const { data: prodData, error: prodErr } = await supabase
      .from('Product')
      .select('*, Category(category_name, markup_percent)')
      .order('product_id');

    if (prodErr) {
      console.error('Dashboard products error:', prodErr);
      setProductsError(prodErr.message || 'Could not load products from Supabase.');
      setProducts([]);
      setRandomItems([]);
    } else if (prodData) {
      setProducts(prodData);
      pickRandomItems(prodData);
    }
    setIsLoadingProducts(false);

    // 2. Load store-wide forecast for KPI restock cost & 3 sampled top sellers
    setIsLoadingSpotlight(true);
    setSpotlightError(false);
    try {
      const allRes = await mlFetch('/forecast-all');
      if (!allRes.ok) throw new Error('Failed to load store summary');
      const allData = await allRes.json();
      const summary = allData.summary || [];

      const totalRestockRM = summary.reduce(
        (sum, item) => sum + Number(item.est_restock_cost_rm || 0),
        0
      );
      setEstRestockCost(totalRestockRM);

      // Take top 6 highest-demand items, shuffle, and keep 3 selectable choices
      const topPool = [...summary]
        .sort((a, b) => b.predicted_7d_demand - a.predicted_7d_demand)
        .slice(0, 6);
      const pickedThree = topPool
        .sort(() => 0.5 - Math.random())
        .slice(0, 3)
        .map((item) => item.product);

      setSpotlightChoices(pickedThree);

      if (pickedThree.length > 0) {
        await fetchSpotlightForecast(pickedThree[0], forecastHorizon);
      } else {
        setIsLoadingSpotlight(false);
      }
    } catch (err) {
      console.error('Spotlight forecast error:', err);
      setSpotlightError(true);
      setIsLoadingSpotlight(false);
    }
  }

  async function fetchSpotlightForecast(productName, days) {
    setSpotlightProduct(productName);
    setIsLoadingSpotlight(true);
    setSpotlightError(false);
    try {
      const fcRes = await mlFetch(
        `/forecast/${encodeURIComponent(productName)}?days=${days}`
      );
      if (!fcRes.ok) throw new Error('Failed to load spotlight forecast');
      const fcData = await fcRes.json();

      setSpotlightForecast(fcData.forecast || []);
      setSpotlightTotal(fcData.total_predicted ?? null);
      setSpotlightMAE(fcData.mae ?? null);
    } catch (err) {
      console.error('Forecast fetch error:', err);
      setSpotlightError(true);
      setSpotlightForecast([]);
    }
    setIsLoadingSpotlight(false);
  }

  function handleSelectSpotlightItem(productName) {
    if (productName === spotlightProduct) return;
    fetchSpotlightForecast(productName, forecastHorizon);
  }

  function handleHorizonChange(newDays) {
    setForecastHorizon(newDays);
    if (spotlightProduct) {
      fetchSpotlightForecast(spotlightProduct, newDays);
    }
  }

  function pickRandomItems(list) {
    const shuffled = [...list].sort(() => 0.5 - Math.random());
    setRandomItems(shuffled.slice(0, 6));
  }

  // --- Derived Metrics ---
  const lowStockItems = products.filter((p) => p.current_stock < p.reorder_level);
  const totalInventoryValue = products.reduce(
    (sum, p) => sum + Number(p.current_stock || 0) * Number(p.cost_price || 0),
    0
  );

  // Aggregate total stock by category for the Bar Chart
  const categoryMap = {};
  products.forEach((p) => {
    const fullName = p.Category?.category_name || 'Uncategorized';
    const shortName = fullName.split('&')[0].trim();
    if (!categoryMap[fullName]) {
      categoryMap[fullName] = { category: shortName, fullName, totalStock: 0, itemCount: 0 };
    }
    categoryMap[fullName].totalStock += Number(p.current_stock || 0);
    categoryMap[fullName].itemCount += 1;
  });
  const categoryChartData = Object.values(categoryMap);

  const activeHorizon = HORIZON_OPTIONS.find((h) => h.days === forecastHorizon) || HORIZON_OPTIONS[0];

  return (
    <div id="dashboard-page" className="page">
      <div className="page-header">
        <div>
          <h2 className="page-title">Store overview</h2>
          <p className="page-description">
            Live inventory levels and short-term demand forecasts.
          </p>
        </div>
      </div>

      {productsError && (
        <div className="alert alert-destructive" role="alert">
          <CircleAlert aria-hidden="true" />
          <div className="alert-body">
            Could not load store inventory: {productsError}
          </div>
          <button
            type="button"
            className="btn btn-sm btn-outline"
            onClick={loadDashboardData}
          >
            <RefreshCw aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Low-Stock Alert Banner */}
      {!productsError && lowStockItems.length > 0 && (
        <div id="dashboard-low-stock-banner" className="alert" role="status">
          <AlertTriangle aria-hidden="true" />
          <div id="dashboard-low-stock-text" className="alert-body">
            <strong>Low stock alert ({lowStockItems.length} items):</strong>{' '}
            {lowStockItems.slice(0, 4).map((item) => `${item.product_name} (${item.current_stock})`).join(', ')}
            {lowStockItems.length > 4 && ` +${lowStockItems.length - 4} more`}
          </div>
          <button
            id="dashboard-review-stock-btn"
            className="btn btn-sm btn-outline"
            type="button"
            onClick={() => onNavigate?.('inventory')}
          >
            <span>Review stock</span>
            <ArrowRight aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Row 1: Top KPI Cards */}
      <div id="dashboard-kpi-grid">
        <div id="dashboard-kpi-total-products" className="dashboard-kpi-card">
          <div className="dashboard-kpi-label">Total products</div>
          <div id="dashboard-kpi-total-products-value" className="dashboard-kpi-value tabular">
            {isLoadingProducts || productsError ? '—' : products.length}
          </div>
        </div>

        <div id="dashboard-kpi-low-stock" className="dashboard-kpi-card">
          <div className="dashboard-kpi-label">Low stock items</div>
          <div id="dashboard-kpi-low-stock-value" className="dashboard-kpi-value tabular">
            {isLoadingProducts || productsError ? '—' : lowStockItems.length}
          </div>
        </div>

        <div id="dashboard-kpi-inventory-value" className="dashboard-kpi-card">
          <div className="dashboard-kpi-label">Inventory cost value</div>
          <div id="dashboard-kpi-inventory-value-amount" className="dashboard-kpi-value tabular">
            {isLoadingProducts || productsError
              ? '—'
              : `RM ${totalInventoryValue.toLocaleString('en-MY', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
          </div>
        </div>

        <div id="dashboard-kpi-restock-cost" className="dashboard-kpi-card">
          <div className="dashboard-kpi-label">Est. 7-day restock cost</div>
          <div id="dashboard-kpi-restock-cost-amount" className="dashboard-kpi-value tabular">
            {estRestockCost !== null
              ? `RM ${estRestockCost.toLocaleString('en-MY', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`
              : '—'}
          </div>
        </div>
      </div>

      {/* Row 2: Forecast Spotlight & Category Bar Chart */}
      <div id="dashboard-charts-grid">
        {/* Left: Featured Demand Forecast */}
        <div id="dashboard-spotlight-card" className="card dashboard-chart-card">
          <div id="dashboard-spotlight-header" className="card-header">
            <div id="dashboard-spotlight-heading">
              <h3 id="dashboard-spotlight-title" className="card-title">
                Featured demand forecast
              </h3>
              <p id="dashboard-spotlight-subtitle" className="card-description">
                Select from 3 high-demand items and forecast horizons
              </p>
            </div>
            <button
              id="dashboard-open-forecast-btn"
              className="btn btn-sm btn-outline"
              type="button"
              onClick={() => onNavigate?.('forecast', spotlightProduct)}
            >
              <span>Open full forecast</span>
              <ArrowRight aria-hidden="true" />
            </button>
          </div>

          {spotlightChoices.length > 0 && (
            <div id="dashboard-spotlight-choices" className="segmented" role="group" aria-label="Featured products">
              {spotlightChoices.map((itemName, idx) => {
                const isSelected = spotlightProduct === itemName;
                return (
                  <button
                    key={itemName}
                    id={`dashboard-spotlight-choice-${idx + 1}`}
                    className={`dashboard-choice-btn${isSelected ? ' is-selected' : ''}`}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={isLoadingSpotlight}
                    onClick={() => handleSelectSpotlightItem(itemName)}
                  >
                    {itemName}
                  </button>
                );
              })}
            </div>
          )}

          <div id="dashboard-spotlight-controls">
            <div id="dashboard-horizon-buttons" className="segmented" role="group" aria-label="Forecast horizon">
              {HORIZON_OPTIONS.map((opt) => {
                const isActive = forecastHorizon === opt.days;
                return (
                  <button
                    key={opt.days}
                    id={`dashboard-horizon-${opt.days}d-btn`}
                    className={`dashboard-horizon-btn${isActive ? ' is-active' : ''}`}
                    type="button"
                    aria-pressed={isActive}
                    disabled={isLoadingSpotlight}
                    onClick={() => handleHorizonChange(opt.days)}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {!isLoadingSpotlight && !spotlightError && (
              <div id="dashboard-spotlight-stats">
                {spotlightTotal !== null && (
                  <span id="dashboard-spotlight-total-badge" className="badge badge-outline">
                    Total: {spotlightTotal} units
                  </span>
                )}
                {spotlightMAE !== null && (
                  <span id="dashboard-spotlight-mae-badge" className="badge badge-outline">
                    Avg. error: ±{spotlightMAE}/day
                  </span>
                )}
              </div>
            )}
          </div>

          <div
            id="dashboard-horizon-notice"
            className={`alert ${
              activeHorizon.days === 84 ? 'alert-warning' : 'alert-info'
            } dashboard-horizon-notice--${activeHorizon.days}`}
          >
            <div className="alert-body">
              <strong>
                {activeHorizon.label} ({activeHorizon.guidance}):
              </strong>{' '}
              {activeHorizon.notice}
            </div>
          </div>

          {isLoadingSpotlight ? (
            <div id="dashboard-spotlight-loading" className="state">
              <span>Loading {activeHorizon.label} forecast…</span>
            </div>
          ) : spotlightError ? (
            <div id="dashboard-spotlight-error" className="alert alert-destructive" role="alert">
              <CircleAlert aria-hidden="true" />
              <div className="alert-body">
                The forecast service isn&apos;t responding. Check that it&apos;s running, then try again.
              </div>
              <button
                type="button"
                className="btn btn-sm btn-outline"
                onClick={() =>
                  spotlightProduct
                    ? fetchSpotlightForecast(spotlightProduct, forecastHorizon)
                    : loadDashboardData()
                }
              >
                <RefreshCw aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : spotlightForecast.length === 0 ? (
            <div id="dashboard-spotlight-error" className="state">
              <span>No forecast data available for this item.</span>
            </div>
          ) : (
            <div id="dashboard-spotlight-chart">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={spotlightForecast} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                  <XAxis
                    dataKey="date"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    minTickGap={20}
                    tick={{ fontSize: 11 }}
                  />
                  <YAxis width={38} tickLine={false} axisLine={false} tickMargin={8} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(value) => [`${value} units`, 'Predicted demand']} />
                  <Line
                    type="monotone"
                    dataKey="predicted_demand"
                    stroke="var(--chart-1)"
                    strokeWidth={2.5}
                    dot={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Right: Inventory by Category Bar Chart */}
        <div id="dashboard-category-card" className="card dashboard-chart-card">
          <div id="dashboard-category-heading" className="card-header">
            <div>
              <h3 id="dashboard-category-title" className="card-title">
                Inventory stock by category
              </h3>
              <p id="dashboard-category-subtitle" className="card-description">
                Total live units currently on hand across each category
              </p>
            </div>
          </div>

          {isLoadingProducts ? (
            <div className="state">Loading category stock…</div>
          ) : productsError || categoryChartData.length === 0 ? (
            <div className="state">
              {productsError ? 'Inventory data unavailable.' : 'No inventory categories found.'}
            </div>
          ) : (
            <div id="dashboard-category-chart">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categoryChartData} margin={{ top: 10, right: 10, left: 0, bottom: 20 }}>
                  <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                  <XAxis
                    dataKey="category"
                    tickLine={false}
                    axisLine={false}
                    tickMargin={8}
                    interval={0}
                    angle={-15}
                    textAnchor="end"
                    tick={{ fontSize: 11 }}
                  />
                  <YAxis width={40} tickLine={false} axisLine={false} tickMargin={8} tick={{ fontSize: 11 }} />
                  <Tooltip
                    labelFormatter={(_label, payload) => payload?.[0]?.payload?.fullName || _label}
                    formatter={(value) => [`${value} units`, 'Total stock']}
                  />
                  <Bar dataKey="totalStock" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Row 3: Catalog Sample */}
      <div id="dashboard-snapshot-card" className="card">
        <div id="dashboard-snapshot-header" className="card-header">
          <div id="dashboard-snapshot-heading">
            <h3 id="dashboard-snapshot-title" className="card-title">Catalog sample</h3>
            <p id="dashboard-snapshot-subtitle" className="card-description">
              6 sampled items from your inventory
            </p>
          </div>
          <div id="dashboard-snapshot-actions">
            <button
              id="dashboard-shuffle-btn"
              className="btn btn-sm btn-outline"
              type="button"
              disabled={products.length === 0}
              onClick={() => pickRandomItems(products)}
            >
              <Shuffle aria-hidden="true" />
              <span>Shuffle items</span>
            </button>
            <button
              id="dashboard-view-inventory-btn"
              className="btn btn-sm"
              type="button"
              onClick={() => onNavigate?.('inventory')}
            >
              <span>View full inventory ({products.length})</span>
              <ArrowRight aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="table-wrap card-flush">
          <table id="dashboard-snapshot-table" className="table">
            <thead>
              <tr id="dashboard-snapshot-thead-row">
                <th className="dashboard-snapshot-th">Product</th>
                <th className="dashboard-snapshot-th">Category</th>
                <th className="dashboard-snapshot-th num">Selling price</th>
                <th className="dashboard-snapshot-th num">Stock</th>
                <th className="dashboard-snapshot-th">Status</th>
              </tr>
            </thead>
            <tbody>
              {randomItems.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="state">
                      {isLoadingProducts
                        ? 'Loading catalog sample…'
                        : productsError
                        ? 'Could not load catalog items.'
                        : 'No products in catalog.'}
                    </div>
                  </td>
                </tr>
              ) : (
                randomItems.map((p) => {
                  const isLow = p.current_stock < p.reorder_level;
                  return (
                    <tr key={p.product_id} className="dashboard-snapshot-row">
                      <td className="dashboard-snapshot-cell dashboard-snapshot-name">
                        {p.product_name}
                      </td>
                      <td className="dashboard-snapshot-cell dashboard-snapshot-category">
                        {p.Category?.category_name ? (
                          <span className="badge badge-outline">{p.Category.category_name}</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="dashboard-snapshot-cell dashboard-snapshot-price num">
                        RM {Number(p.product_price).toFixed(2)}
                      </td>
                      <td
                        className={`dashboard-snapshot-cell dashboard-snapshot-stock num ${
                          isLow ? 'is-low' : 'is-ok'
                        }`}
                      >
                        {p.current_stock}
                      </td>
                      <td className="dashboard-snapshot-cell">
                        <span className={`badge ${isLow ? 'badge-destructive' : 'badge-success'}`}>
                          {isLow ? 'Low stock' : 'In stock'}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}