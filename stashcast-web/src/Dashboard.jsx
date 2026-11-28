import { useState, useEffect } from 'react';
import { supabase } from './supabase';
import {
  LineChart, Line,
  BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer
} from 'recharts';

const HORIZON_OPTIONS = [
  {
    days: 7,
    label: '7 Days',
    confidence: 'High Confidence',
    bg: '#f0fdf4',
    border: '#86efac',
    text: '#166534',
    notice: 'Best for active restocking. Based on past day-of-week and payday trends—sudden promotions are not factored in.'
  },
  {
    days: 28,
    label: '28 Days',
    confidence: 'Moderate Confidence',
    bg: '#fffbeb',
    border: '#fcd34d',
    text: '#92400e',
    notice: 'Useful for monthly stock budgeting. Accuracy drops further out, so check live stock weekly before placing large orders.'
  },
  {
    days: 84,
    label: '12 Weeks',
    confidence: 'Rough Estimate (Weekly)',
    bg: '#fff7ed',
    border: '#fdba74',
    text: '#9a3412',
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
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* Low-Stock Alert Banner */}
      {lowStockItems.length > 0 && (
        <div style={{
          background: '#fef2f2',
          border: '1px solid #f87171',
          color: '#991b1b',
          padding: '12px 16px',
          borderRadius: '8px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          flexWrap: 'wrap'
        }}>
          <div style={{ fontSize: '14px' }}>
            <strong>Low Stock Alert ({lowStockItems.length} items):</strong>{' '}
            {lowStockItems.slice(0, 4).map((item) => `${item.product_name} (${item.current_stock})`).join(', ')}
            {lowStockItems.length > 4 && ` +${lowStockItems.length - 4} more`}
          </div>
          <button
            type="button"
            onClick={() => onNavigate?.('inventory')}
            style={{
              padding: '6px 12px',
              background: '#dc2626',
              color: 'white',
              border: 'none',
              borderRadius: '6px',
              fontSize: '12px',
              fontWeight: 'bold',
              cursor: 'pointer'
            }}
          >
            Review Stock →
          </button>
        </div>
      )}

      {/* Row 1: Top KPI Cards */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
        gap: '16px'
      }}>
        <div style={{ background: 'white', padding: '18px 20px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Total Products</div>
          <div style={{ fontSize: '26px', fontWeight: 'bold', color: '#0f172a', marginTop: '6px' }}>{products.length}</div>
          <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>Across {categoryChartData.length} categories</div>
        </div>

        <div style={{ background: 'white', padding: '18px 20px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Low Stock Items</div>
          <div style={{ fontSize: '26px', fontWeight: 'bold', color: lowStockItems.length > 0 ? '#dc2626' : '#16a34a', marginTop: '6px' }}>
            {lowStockItems.length}
          </div>
          <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>Below reorder level</div>
        </div>

        <div style={{ background: 'white', padding: '18px 20px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Inventory Cost Value</div>
          <div style={{ fontSize: '26px', fontWeight: 'bold', color: '#0f172a', marginTop: '6px' }}>
            RM {totalInventoryValue.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>Current stock × cost price</div>
        </div>

        <div style={{ background: 'white', padding: '18px 20px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>Est. 7-Day Restock Cost</div>
          <div style={{ fontSize: '26px', fontWeight: 'bold', color: '#4f46e5', marginTop: '6px' }}>
            {estRestockCost !== null
              ? `RM ${estRestockCost.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
              : '—'}
          </div>
          <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>Based on ML shortfall</div>
        </div>
      </div>

      {/* Row 2: Pre-Loaded Forecast Spotlight & Category Bar Chart */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(400px, 1fr))',
        gap: '20px'
      }}>
        {/* Left: Pre-loaded Top-Seller Forecast Spotlight */}
        <div style={{
          background: 'white',
          padding: '20px',
          borderRadius: '8px',
          border: '1px solid #e2e8f0',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px'
        }}>
          {/* Header + Open Full Forecast Button */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', flexWrap: 'wrap' }}>
            <div>
              <h3 style={{ margin: 0, color: '#0f172a' }}>Top-Seller Forecast Spotlight</h3>
              <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#64748b' }}>
                Switch between 3 top-selling items and forecast timeframes
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate?.('forecast', spotlightProduct)}
              style={{
                padding: '7px 12px',
                background: '#0066cc',
                color: 'white',
                border: 'none',
                borderRadius: '6px',
                fontSize: '12px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              Open Full Forecast →
            </button>
          </div>

          {/* 3 Selectable Top-Seller Item Buttons */}
          {spotlightChoices.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {spotlightChoices.map((itemName) => {
                const isSelected = spotlightProduct === itemName;
                return (
                  <button
                    key={itemName}
                    type="button"
                    disabled={isLoadingSpotlight}
                    onClick={() => handleSelectSpotlightItem(itemName)}
                    style={{
                      padding: '6px 10px',
                      fontSize: '12px',
                      fontWeight: isSelected ? 'bold' : 500,
                      borderRadius: '16px',
                      border: isSelected ? '1px solid #4f46e5' : '1px solid #cbd5e1',
                      background: isSelected ? '#eef2ff' : 'white',
                      color: isSelected ? '#4338ca' : '#334155',
                      cursor: 'pointer'
                    }}
                  >
                    {itemName}
                  </button>
                );
              })}
            </div>
          )}

          {/* 3 Forecast Horizon Toggle Buttons + Stats */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', gap: '6px' }}>
              {HORIZON_OPTIONS.map((opt) => {
                const isActive = forecastHorizon === opt.days;
                return (
                  <button
                    key={opt.days}
                    type="button"
                    disabled={isLoadingSpotlight}
                    onClick={() => handleHorizonChange(opt.days)}
                    style={{
                      padding: '5px 10px',
                      fontSize: '12px',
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

            {!isLoadingSpotlight && !spotlightError && (
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {spotlightTotal !== null && (
                  <span style={{ fontSize: '11px', background: '#f1f5f9', color: '#1e293b', padding: '3px 8px', borderRadius: '12px', fontWeight: 'bold' }}>
                    Total: {spotlightTotal} units
                  </span>
                )}
                {spotlightMAE !== null && (
                  <span style={{ fontSize: '11px', background: '#e0f2fe', color: '#0369a1', padding: '3px 8px', borderRadius: '12px', fontWeight: 'bold' }}>
                    Avg. Error: ±{spotlightMAE}/day
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Accuracy / Reliability Notice */}
          <div style={{
            background: activeHorizon.bg,
            border: `1px solid ${activeHorizon.border}`,
            color: activeHorizon.text,
            padding: '8px 10px',
            borderRadius: '6px',
            fontSize: '11px',
            lineHeight: '1.4'
          }}>
            <strong>{activeHorizon.label} — {activeHorizon.confidence}:</strong> {activeHorizon.notice}
          </div>

          {/* Forecast Line Chart */}
          {isLoadingSpotlight ? (
            <p style={{ color: '#64748b', fontSize: '14px', padding: '55px 0', textAlign: 'center', margin: 0 }}>
              Loading {activeHorizon.label} ML forecast...
            </p>
          ) : spotlightError || spotlightForecast.length === 0 ? (
            <p style={{ color: '#991b1b', fontSize: '13px', padding: '40px 0', textAlign: 'center', margin: 0 }}>
              Could not reach the ML backend on port 8000. Start FastAPI to view live forecasts.
            </p>
          ) : (
            <div style={{ height: '210px', width: '100%' }}>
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
        <div style={{
          background: 'white',
          padding: '20px',
          borderRadius: '8px',
          border: '1px solid #e2e8f0',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px'
        }}>
          <div>
            <h3 style={{ margin: 0, color: '#0f172a' }}>Inventory Stock by Category</h3>
            <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#64748b' }}>
              Total live units currently on hand across each product category
            </p>
          </div>

          <div style={{ height: '300px', width: '100%' }}>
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
      <div style={{ background: 'white', padding: '20px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          marginBottom: '14px'
        }}>
          <div>
            <h3 style={{ margin: 0, color: '#0f172a' }}>Inventory Snapshot</h3>
            <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: '#64748b' }}>
              Showing 6 random items from your catalog
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={() => pickRandomItems(products)}
              style={{
                padding: '7px 12px',
                background: 'white',
                color: '#334155',
                border: '1px solid #cbd5e1',
                borderRadius: '6px',
                fontSize: '12px',
                cursor: 'pointer'
              }}
            >
              Shuffle Items
            </button>
            <button
              type="button"
              onClick={() => onNavigate?.('inventory')}
              style={{
                padding: '7px 14px',
                background: '#0f172a',
                color: 'white',
                border: 'none',
                borderRadius: '6px',
                fontSize: '12px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              View Full Inventory ({products.length}) →
            </button>
          </div>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '14px' }}>
          <thead>
            <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
              <th style={{ padding: '10px 12px', color: '#475569' }}>Product</th>
              <th style={{ padding: '10px 12px', color: '#475569' }}>Category</th>
              <th style={{ padding: '10px 12px', color: '#475569' }}>Selling Price</th>
              <th style={{ padding: '10px 12px', color: '#475569' }}>Stock</th>
              <th style={{ padding: '10px 12px', color: '#475569' }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {randomItems.map((p) => {
              const isLow = p.current_stock < p.reorder_level;
              return (
                <tr key={p.product_id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '10px 12px', fontWeight: 500, color: '#0f172a' }}>{p.product_name}</td>
                  <td style={{ padding: '10px 12px', color: '#64748b', fontSize: '13px' }}>
                    {p.Category?.category_name || '—'}
                  </td>
                  <td style={{ padding: '10px 12px', fontWeight: 'bold' }}>RM {Number(p.product_price).toFixed(2)}</td>
                  <td style={{ padding: '10px 12px', fontWeight: 'bold', color: isLow ? '#dc2626' : '#16a34a' }}>
                    {p.current_stock}
                  </td>
                  <td style={{ padding: '10px 12px' }}>
                    <span style={{
                      padding: '3px 9px',
                      borderRadius: '12px',
                      fontSize: '11px',
                      fontWeight: 'bold',
                      background: isLow ? '#fef2f2' : '#f0fdf4',
                      color: isLow ? '#b91c1c' : '#15803d',
                      border: `1px solid ${isLow ? '#fecaca' : '#bbf7d0'}`
                    }}>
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