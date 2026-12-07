import { useState, useEffect } from 'react';
import { supabase } from './supabase';
import {
  LineChart, Line,
  BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer
} from 'recharts';
import './Dashboard.css';

const HORIZON_OPTIONS = [
  {
    days: 7,
    label: '7 Days',
    confidence: 'High Confidence',
    notice: 'Best for active restocking. Based on past day-of-week and payday trends—sudden promotions are not factored in.'
  },
  {
    days: 28,
    label: '28 Days',
    confidence: 'Moderate Confidence',
    notice: 'Useful for monthly stock budgeting. Accuracy drops further out, so check live stock weekly before placing large orders.'
  },
  {
    days: 84,
    label: '12 Weeks',
    confidence: 'Rough Estimate (Weekly)',
    notice: 'Grouped into weekly totals for long-term planning only—not exact restocking. Assumes past patterns repeat.'
  }
];

export default function Dashboard({ onNavigate }) {
  const [products, setProducts] = useState([]);
  const [randomItems, setRandomItems] = useState([]);

  // Pre-loaded Top-Seller Forecast Spotlight States (3 Selectable Items + 3 Horizons)
  const [spotlightChoices, setSpotlightChoices] = useState([]);
  const [spotlightProduct, setSpotlightProduct] = useState(null);
  const [forecastHorizon, setForecastHorizon] = useState(7);
  const [spotlightForecast, setSpotlightForecast] = useState([]);
  const [spotlightTotal, setSpotlightTotal] = useState(null);
  const [spotlightMAE, setSpotlightMAE] = useState(null);
  const [estRestockCost, setEstRestockCost] = useState(null);
  const [isLoadingSpotlight, setIsLoadingSpotlight] = useState(true);
  const [spotlightError, setSpotlightError] = useState(false);

  useEffect(() => {
    loadDashboardData();
  }, []);

  async function loadDashboardData() {
    // 1. Load Products + Categories from Supabase
    const { data: prodData } = await supabase
      .from('Product')
      .select('*, Category(category_name, markup_percent)')
      .order('product_id');

    if (prodData) {
      setProducts(prodData);
      pickRandomItems(prodData);
    }

    // 2. Load store-wide forecast for KPI restock cost & 3 random top sellers
    setIsLoadingSpotlight(true);
    setSpotlightError(false);
    try {
      const allRes = await fetch('http://localhost:8000/forecast-all');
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
        await fetchSpotlightForecast(pickedThree[0], 7);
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
      const fcRes = await fetch(
        `http://localhost:8000/forecast/${encodeURIComponent(productName)}?days=${days}`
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
    <div id="dashboard-page">

      {/* Low-Stock Alert Banner */}
      {lowStockItems.length > 0 && (
        <div id="dashboard-low-stock-banner">
          <div id="dashboard-low-stock-text">
            <strong>Low Stock Alert ({lowStockItems.length} items):</strong>{' '}
            {lowStockItems.slice(0, 4).map((item) => `${item.product_name} (${item.current_stock})`).join(', ')}
            {lowStockItems.length > 4 && ` +${lowStockItems.length - 4} more`}
          </div>
          <button
            id="dashboard-review-stock-btn"
            type="button"
            onClick={() => onNavigate?.('inventory')}
          >
            Review Stock →
          </button>
        </div>
      )}

      {/* Row 1: Top KPI Cards */}
      <div id="dashboard-kpi-grid">
        <div id="dashboard-kpi-total-products" className="dashboard-kpi-card">
          <div className="dashboard-kpi-label">Total Products</div>
          <div id="dashboard-kpi-total-products-value" className="dashboard-kpi-value">{products.length}</div>
          <div className="dashboard-kpi-sub">Across {categoryChartData.length} categories</div>
        </div>

        <div id="dashboard-kpi-low-stock" className="dashboard-kpi-card">
          <div className="dashboard-kpi-label">Low Stock Items</div>
          <div
            id="dashboard-kpi-low-stock-value"
            className={`dashboard-kpi-value ${lowStockItems.length > 0 ? 'is-alert' : 'is-ok'}`}
          >
            {lowStockItems.length}
          </div>
          <div className="dashboard-kpi-sub">Below reorder level</div>
        </div>

        <div id="dashboard-kpi-inventory-value" className="dashboard-kpi-card">
          <div className="dashboard-kpi-label">Inventory Cost Value</div>
          <div id="dashboard-kpi-inventory-value-amount" className="dashboard-kpi-value">
            RM {totalInventoryValue.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="dashboard-kpi-sub">Current stock × cost price</div>
        </div>

        <div id="dashboard-kpi-restock-cost" className="dashboard-kpi-card">
          <div className="dashboard-kpi-label">Est. 7-Day Restock Cost</div>
          <div id="dashboard-kpi-restock-cost-amount" className="dashboard-kpi-value">
            {estRestockCost !== null
              ? `RM ${estRestockCost.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
              : '—'}
          </div>
          <div className="dashboard-kpi-sub">Based on ML shortfall</div>
        </div>
      </div>

      {/* Row 2: Pre-Loaded Forecast Spotlight & Category Bar Chart */}
      <div id="dashboard-charts-grid">
        {/* Left: Pre-loaded Top-Seller Forecast Spotlight */}
        <div id="dashboard-spotlight-card" className="dashboard-chart-card">
          {/* Header + Open Full Forecast Button */}
          <div id="dashboard-spotlight-header">
            <div id="dashboard-spotlight-heading">
              <h3 id="dashboard-spotlight-title" className="dashboard-section-title">Top-Seller Forecast Spotlight</h3>
              <p id="dashboard-spotlight-subtitle" className="dashboard-section-subtitle">
                Switch between 3 top-selling items and forecast timeframes
              </p>
            </div>
            <button
              id="dashboard-open-forecast-btn"
              type="button"
              onClick={() => onNavigate?.('forecast', spotlightProduct)}
            >
              Open Full Forecast →
            </button>
          </div>

          {/* 3 Selectable Top-Seller Item Buttons */}
          {spotlightChoices.length > 0 && (
            <div id="dashboard-spotlight-choices">
              {spotlightChoices.map((itemName, idx) => {
                const isSelected = spotlightProduct === itemName;
                return (
                  <button
                    key={itemName}
                    id={`dashboard-spotlight-choice-${idx + 1}`}
                    className={`dashboard-choice-btn${isSelected ? ' is-selected' : ''}`}
                    type="button"
                    disabled={isLoadingSpotlight}
                    onClick={() => handleSelectSpotlightItem(itemName)}
                  >
                    {itemName}
                  </button>
                );
              })}
            </div>
          )}

          {/* 3 Forecast Horizon Toggle Buttons + Stats */}
          <div id="dashboard-spotlight-controls">
            <div id="dashboard-horizon-buttons">
              {HORIZON_OPTIONS.map((opt) => {
                const isActive = forecastHorizon === opt.days;
                return (
                  <button
                    key={opt.days}
                    id={`dashboard-horizon-${opt.days}d-btn`}
                    className={`dashboard-horizon-btn${isActive ? ' is-active' : ''}`}
                    type="button"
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
                  <span id="dashboard-spotlight-total-badge">
                    Total: {spotlightTotal} units
                  </span>
                )}
                {spotlightMAE !== null && (
                  <span id="dashboard-spotlight-mae-badge">
                    Avg. Error: ±{spotlightMAE}/day
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Accuracy / Reliability Notice */}
          <div
            id="dashboard-horizon-notice"
            className={`dashboard-horizon-notice dashboard-horizon-notice--${activeHorizon.days}`}
          >
            <strong>{activeHorizon.label} — {activeHorizon.confidence}:</strong> {activeHorizon.notice}
          </div>

          {/* Forecast Line Chart */}
          {isLoadingSpotlight ? (
            <p id="dashboard-spotlight-loading">
              Loading {activeHorizon.label} ML forecast...
            </p>
          ) : spotlightError || spotlightForecast.length === 0 ? (
            <p id="dashboard-spotlight-error">
              Could not reach the ML backend on port 8000. Start FastAPI to view live forecasts.
            </p>
          ) : (
            <div id="dashboard-spotlight-chart">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={spotlightForecast}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={20} />
                  <YAxis width={40} tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(value) => [`${value} units`, 'Predicted Demand']} />
                  <Line type="monotone" dataKey="predicted_demand" stroke="#0066cc" strokeWidth={3} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Right: Inventory by Category Bar Chart */}
        <div id="dashboard-category-card" className="dashboard-chart-card">
          <div id="dashboard-category-heading">
            <h3 id="dashboard-category-title" className="dashboard-section-title">Inventory Stock by Category</h3>
            <p id="dashboard-category-subtitle" className="dashboard-section-subtitle">
              Total live units currently on hand across each product category
            </p>
          </div>

          <div id="dashboard-category-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={categoryChartData} margin={{ top: 10, right: 10, left: 0, bottom: 20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="category" tick={{ fontSize: 11 }} interval={0} angle={-15} textAnchor="end" />
                <YAxis width={40} tick={{ fontSize: 11 }} />
                <Tooltip
                  labelFormatter={(_label, payload) => payload?.[0]?.payload?.fullName || _label}
                  formatter={(value) => [`${value} units`, 'Total Stock']}
                />
                <Bar dataKey="totalStock" fill="#4f46e5" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Row 3: Random Inventory Snapshot */}
      <div id="dashboard-snapshot-card">
        <div id="dashboard-snapshot-header">
          <div id="dashboard-snapshot-heading">
            <h3 id="dashboard-snapshot-title" className="dashboard-section-title">Inventory Snapshot</h3>
            <p id="dashboard-snapshot-subtitle" className="dashboard-section-subtitle">
              Showing 6 random items from your catalog
            </p>
          </div>
          <div id="dashboard-snapshot-actions">
            <button
              id="dashboard-shuffle-btn"
              type="button"
              onClick={() => pickRandomItems(products)}
            >
              Shuffle Items
            </button>
            <button
              id="dashboard-view-inventory-btn"
              type="button"
              onClick={() => onNavigate?.('inventory')}
            >
              View Full Inventory ({products.length}) →
            </button>
          </div>
        </div>

        <table id="dashboard-snapshot-table">
          <thead>
            <tr id="dashboard-snapshot-thead-row">
              <th className="dashboard-snapshot-th">Product</th>
              <th className="dashboard-snapshot-th">Category</th>
              <th className="dashboard-snapshot-th">Selling Price</th>
              <th className="dashboard-snapshot-th">Stock</th>
              <th className="dashboard-snapshot-th">Status</th>
            </tr>
          </thead>
          <tbody>
            {randomItems.map((p) => {
              const isLow = p.current_stock < p.reorder_level;
              return (
                <tr key={p.product_id} className="dashboard-snapshot-row">
                  <td className="dashboard-snapshot-cell dashboard-snapshot-name">{p.product_name}</td>
                  <td className="dashboard-snapshot-cell dashboard-snapshot-category">
                    {p.Category?.category_name || '—'}
                  </td>
                  <td className="dashboard-snapshot-cell dashboard-snapshot-price">RM {Number(p.product_price).toFixed(2)}</td>
                  <td className={`dashboard-snapshot-cell dashboard-snapshot-stock ${isLow ? 'is-low' : 'is-ok'}`}>
                    {p.current_stock}
                  </td>
                  <td className="dashboard-snapshot-cell">
                    <span className={`dashboard-status-badge ${isLow ? 'is-low' : 'is-ok'}`}>
                      {isLow ? 'LOW STOCK' : 'OK'}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}