import { useState, useEffect } from 'react';
import { supabase } from './supabase';
import './Inventory.css';

export default function Inventory({ onNavigate }) {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState(null);

  // Search & Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  // Add New Item Modal States
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newItem, setNewItem] = useState({
    product_name: '',
    category_id: '',
    cost_price: '',
    current_stock: '30',
    reorder_level: '30',
  });

  // Restock Modal States
  const [restockProduct, setRestockProduct] = useState(null);
  const [restockCost, setRestockCost] = useState('');
  const [restockQty, setRestockQty] = useState('50');

  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    fetchInventoryData();
  }, []);

  async function fetchInventoryData() {
    setIsLoading(true);
    const [{ data: prodData, error: prodErr }, { data: catData, error: catErr }] = await Promise.all([
      supabase
        .from('Product')
        .select('*, Category(category_name, markup_percent)')
        .order('product_id'),
      supabase
        .from('Category')
        .select('*')
        .order('category_id'),
    ]);

    if (prodErr || catErr) {
      setStatusMessage({ type: 'error', text: 'Failed to load inventory data from Supabase.' });
    } else {
      setProducts(prodData || []);
      setCategories(catData || []);
      if (catData && catData.length > 0 && !newItem.category_id) {
        setNewItem((prev) => ({ ...prev, category_id: String(catData[0].category_id) }));
      }
    }
    setIsLoading(false);
  }

  // --- ADD NEW ITEM ---
  function openAddModal() {
    setStatusMessage(null);
    setNewItem({
      product_name: '',
      category_id: categories[0] ? String(categories[0].category_id) : '',
      cost_price: '',
      current_stock: '30',
      reorder_level: '30',
    });
    setIsAddModalOpen(true);
  }

  async function handleAddSubmit(e) {
    e.preventDefault();
    const name = newItem.product_name.trim();
    const catId = parseInt(newItem.category_id, 10);
    const cost = parseFloat(newItem.cost_price);
    const stock = parseInt(newItem.current_stock, 10);
    const reorder = parseInt(newItem.reorder_level, 10);

    if (!name || isNaN(catId) || isNaN(cost) || cost <= 0 || isNaN(stock) || stock < 0 || isNaN(reorder) || reorder < 0) {
      setStatusMessage({ type: 'error', text: 'Please fill in all fields with valid positive numbers.' });
      return;
    }

    const chosenCategory = categories.find((c) => c.category_id === catId);
    const markup = Number(chosenCategory?.markup_percent ?? 0);
    const sellingPrice = parseFloat((cost * (1 + markup / 100)).toFixed(2));

    const payload = {
      product_name: name,
      category_id: catId,
      previous_cost_price: cost,
      cost_price: cost,
      product_price: sellingPrice,
      current_stock: stock,
      reorder_level: reorder,
    };

    setIsSubmitting(true);
    try {
      let { error } = await supabase.from('Product').insert([payload]);

      // Fallback if Postgres auto-increment sequence wasn't synced after CSV seed import
      if (error && error.code === '23505') {
        const nextId = products.reduce((max, p) => Math.max(max, Number(p.product_id || 0)), 0) + 1;
        const retry = await supabase.from('Product').insert([{ product_id: nextId, ...payload }]);
        error = retry.error;
      }

      if (error) throw error;

      setIsAddModalOpen(false);
      await fetchInventoryData();
      setStatusMessage({
        type: 'success',
        text: `Added "${name}" (Selling Price: RM ${sellingPrice.toFixed(2)} with ${markup}% markup).`,
      });
    } catch (err) {
      console.error('Add item error:', err);
      setStatusMessage({ type: 'error', text: `Could not add product: ${err.message}` });
    }
    setIsSubmitting(false);
  }

  // --- RESTOCK MODAL ---
  function openRestockModal(product) {
    setStatusMessage(null);
    setRestockProduct(product);
    setRestockCost(String(product.cost_price));
    setRestockQty('50');
  }

  async function handleRestockSubmit(e) {
    e.preventDefault();
    if (!restockProduct) return;

    const newCost = parseFloat(restockCost);
    const addedQty = parseInt(restockQty, 10);

    if (isNaN(newCost) || newCost <= 0 || isNaN(addedQty) || addedQty <= 0) {
      setStatusMessage({ type: 'error', text: 'Supplier cost and restock quantity must be greater than 0.' });
      return;
    }

    const markup = Number(restockProduct.Category?.markup_percent ?? 0);
    const newSellingPrice = parseFloat((newCost * (1 + markup / 100)).toFixed(2));
    const updatedStock = Number(restockProduct.current_stock || 0) + addedQty;

    setIsSubmitting(true);
    try {
      const { error } = await supabase
        .from('Product')
        .update({
          previous_cost_price: restockProduct.cost_price,
          cost_price: newCost,
          product_price: newSellingPrice,
          current_stock: updatedStock,
        })
        .eq('product_id', restockProduct.product_id);

      if (error) throw error;

      const updatedName = restockProduct.product_name;
      setRestockProduct(null);
      await fetchInventoryData();
      setStatusMessage({
        type: 'success',
        text: `Restocked "${updatedName}" (+${addedQty} units → ${updatedStock} total). Updated selling price: RM ${newSellingPrice.toFixed(2)}.`,
      });
    } catch (err) {
      console.error('Restock error:', err);
      setStatusMessage({ type: 'error', text: `Could not restock item: ${err.message}` });
    }
    setIsSubmitting(false);
  }

  // --- FILTERED PRODUCTS ---
  const filteredProducts = products.filter((p) => {
    const matchesSearch = p.product_name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesCategory =
      selectedCategory === 'ALL' || String(p.category_id) === String(selectedCategory);
    const matchesLowStock = !lowStockOnly || p.current_stock < p.reorder_level;
    return matchesSearch && matchesCategory && matchesLowStock;
  });

  const lowStockCount = products.filter((p) => p.current_stock < p.reorder_level).length;

  // Live preview calculations for modals
  const selectedNewCat = categories.find((c) => String(c.category_id) === String(newItem.category_id));
  const newItemMarkup = Number(selectedNewCat?.markup_percent ?? 0);
  const parsedNewCost = parseFloat(newItem.cost_price);
  const newItemPreviewPrice =
    !isNaN(parsedNewCost) && parsedNewCost > 0
      ? (parsedNewCost * (1 + newItemMarkup / 100)).toFixed(2)
      : null;

  const restockMarkup = Number(restockProduct?.Category?.markup_percent ?? 0);
  const parsedRestockCost = parseFloat(restockCost);
  const parsedRestockQty = parseInt(restockQty, 10);
  const restockPreviewPrice =
    restockProduct && !isNaN(parsedRestockCost) && parsedRestockCost > 0
      ? (parsedRestockCost * (1 + restockMarkup / 100)).toFixed(2)
      : null;

  if (isLoading) {
    return (
      <div id="inventory-loading">
        Loading master inventory...
      </div>
    );
  }

  return (
    <div id="inventory-page">
      {/* Header + Add New Item Button */}
      <div id="inventory-header-card">
        <div id="inventory-header-info">
          <h2 id="inventory-title">Master Inventory</h2>
          <p id="inventory-subtitle">
            Manage all {products.length} store products, add new items, and restock inventory with automatic category markup.
          </p>
        </div>
        <button
          id="inventory-add-item-btn"
          type="button"
          onClick={openAddModal}
        >
          + Add New Item
        </button>
      </div>

      {/* Feedback Banner */}
      {statusMessage && (
        <div
          id="inventory-status-banner"
          className={`inventory-status-banner is-${statusMessage.type}`}
        >
          <span id="inventory-status-text">{statusMessage.text}</span>
          <button
            id="inventory-status-close-btn"
            type="button"
            onClick={() => setStatusMessage(null)}
          >
            ✕
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div id="inventory-toolbar">
        <div id="inventory-filters">
          <input
            id="inventory-search-input"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search product name..."
          />

          <select
            id="inventory-category-select"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
          >
            <option value="ALL">All Categories</option>
            {categories.map((cat) => (
              <option key={cat.category_id} value={cat.category_id}>
                {cat.category_name}
              </option>
            ))}
          </select>

          <button
            id="inventory-low-stock-filter-btn"
            className={lowStockOnly ? 'is-active' : ''}
            type="button"
            onClick={() => setLowStockOnly(!lowStockOnly)}
          >
            Low Stock Only ({lowStockCount})
          </button>
        </div>

        <div id="inventory-count">
          Showing <strong>{filteredProducts.length}</strong> of {products.length} items
        </div>
      </div>

      {/* Products Table */}
      <div id="inventory-table-card">
        <table id="inventory-table">
          <thead>
            <tr id="inventory-thead-row">
              <th className="inventory-th">Product</th>
              <th className="inventory-th">Category</th>
              <th className="inventory-th">Cost Price</th>
              <th className="inventory-th">Selling Price</th>
              <th className="inventory-th">Stock</th>
              <th className="inventory-th">Status</th>
              <th className="inventory-th">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredProducts.length === 0 ? (
              <tr id="inventory-empty-row">
                <td id="inventory-empty-cell" colSpan={7}>
                  No products match your current search or filter.
                </td>
              </tr>
            ) : (
              filteredProducts.map((p) => {
                const isLow = p.current_stock < p.reorder_level;
                return (
                  <tr key={p.product_id} className="inventory-row">
                    <td className="inventory-cell inventory-cell-name">
                      {p.product_name}
                    </td>
                    <td className="inventory-cell inventory-cell-category">
                      {p.Category?.category_name || '—'}
                      {p.Category?.markup_percent !== undefined && (
                        <span className="inventory-markup-hint">
                          ({p.Category.markup_percent}%)
                        </span>
                      )}
                    </td>
                    <td className="inventory-cell inventory-cell-cost">
                      RM {Number(p.cost_price).toFixed(2)}
                    </td>
                    <td className="inventory-cell inventory-cell-price">
                      RM {Number(p.product_price).toFixed(2)}
                    </td>
                    <td className={`inventory-cell inventory-cell-stock ${isLow ? 'is-low' : 'is-ok'}`}>
                      {p.current_stock}
                      <span className="inventory-reorder-hint">
                        / min {p.reorder_level}
                      </span>
                    </td>
                    <td className="inventory-cell">
                      <span className={`inventory-status-badge ${isLow ? 'is-low' : 'is-ok'}`}>
                        {isLow ? 'LOW STOCK' : 'OK'}
                      </span>
                    </td>
                    <td className="inventory-cell">
                      <div className="inventory-row-actions">
                        <button
                          type="button"
                          className="inventory-restock-btn"
                          onClick={() => openRestockModal(p)}
                        >
                          Restock
                        </button>
                        <button
                          type="button"
                          className="inventory-forecast-btn"
                          onClick={() => onNavigate?.('forecast', p.product_name)}
                        >
                          Forecast
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* ADD NEW ITEM MODAL */}
      {isAddModalOpen && (
        <div
          id="inventory-add-modal-backdrop"
          className="inventory-modal-backdrop"
          onClick={() => !isSubmitting && setIsAddModalOpen(false)}
        >
          <div
            id="inventory-add-modal"
            className="inventory-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="inventory-add-modal-title">Add New Product</h3>
            <form id="inventory-add-form" className="inventory-modal-form" onSubmit={handleAddSubmit}>
              <div id="inventory-add-name-group">
                <label htmlFor="inventory-add-name-input" className="inventory-field-label">
                  Product Name
                </label>
                <input
                  id="inventory-add-name-input"
                  className="inventory-field-input"
                  type="text"
                  required
                  value={newItem.product_name}
                  onChange={(e) => setNewItem({ ...newItem, product_name: e.target.value })}
                  placeholder="e.g. Organic Oat Milk 1L"
                />
              </div>

              <div id="inventory-add-category-group">
                <label htmlFor="inventory-add-category-select" className="inventory-field-label">
                  Category
                </label>
                <select
                  id="inventory-add-category-select"
                  className="inventory-field-select"
                  value={newItem.category_id}
                  onChange={(e) => setNewItem({ ...newItem, category_id: e.target.value })}
                >
                  {categories.map((cat) => (
                    <option key={cat.category_id} value={cat.category_id}>
                      {cat.category_name} ({cat.markup_percent}% markup)
                    </option>
                  ))}
                </select>
              </div>

              <div id="inventory-add-cost-group">
                <label htmlFor="inventory-add-cost-input" className="inventory-field-label">
                  Supplier Cost Price (RM)
                </label>
                <input
                  id="inventory-add-cost-input"
                  className="inventory-field-input"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={newItem.cost_price}
                  onChange={(e) => setNewItem({ ...newItem, cost_price: e.target.value })}
                  placeholder="e.g. 8.50"
                />
              </div>

              <div id="inventory-add-stock-grid">
                <div id="inventory-add-stock-group">
                  <label htmlFor="inventory-add-stock-input" className="inventory-field-label">
                    Initial Stock
                  </label>
                  <input
                    id="inventory-add-stock-input"
                    className="inventory-field-input"
                    type="number"
                    min="0"
                    required
                    value={newItem.current_stock}
                    onChange={(e) => setNewItem({ ...newItem, current_stock: e.target.value })}
                  />
                </div>
                <div id="inventory-add-reorder-group">
                  <label htmlFor="inventory-add-reorder-input" className="inventory-field-label">
                    Reorder Level
                  </label>
                  <input
                    id="inventory-add-reorder-input"
                    className="inventory-field-input"
                    type="number"
                    min="0"
                    required
                    value={newItem.reorder_level}
                    onChange={(e) => setNewItem({ ...newItem, reorder_level: e.target.value })}
                  />
                </div>
              </div>

              {/* Auto-Markup Preview */}
              <div id="inventory-add-markup-preview">
                Auto-calculated Selling Price ({newItemMarkup}% markup):{' '}
                <strong>{newItemPreviewPrice ? `RM ${newItemPreviewPrice}` : 'Enter cost price'}</strong>
              </div>

              <div id="inventory-add-modal-actions" className="inventory-modal-actions">
                <button
                  id="inventory-add-cancel-btn"
                  className="inventory-modal-cancel-btn"
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIsAddModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  id="inventory-add-submit-btn"
                  type="submit"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Saving...' : 'Add Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESTOCK MODAL */}
      {restockProduct && (
        <div
          id="inventory-restock-modal-backdrop"
          className="inventory-modal-backdrop"
          onClick={() => !isSubmitting && setRestockProduct(null)}
        >
          <div
            id="inventory-restock-modal"
            className="inventory-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="inventory-restock-modal-title">Restock Product</h3>
            <p id="inventory-restock-modal-subtitle">
              {restockProduct.product_name} ({restockProduct.Category?.category_name})
            </p>

            <form id="inventory-restock-form" className="inventory-modal-form" onSubmit={handleRestockSubmit}>
              <div id="inventory-restock-cost-group">
                <label htmlFor="inventory-restock-cost-input" className="inventory-field-label">
                  New Supplier Cost (RM) — Current: RM {Number(restockProduct.cost_price).toFixed(2)}
                </label>
                <input
                  id="inventory-restock-cost-input"
                  className="inventory-field-input"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={restockCost}
                  onChange={(e) => setRestockCost(e.target.value)}
                />
              </div>

              <div id="inventory-restock-qty-group">
                <label htmlFor="inventory-restock-qty-input" className="inventory-field-label">
                  Quantity Receiving (Units)
                </label>
                <input
                  id="inventory-restock-qty-input"
                  className="inventory-field-input"
                  type="number"
                  min="1"
                  required
                  value={restockQty}
                  onChange={(e) => setRestockQty(e.target.value)}
                />
              </div>

              {/* Live Restock & Markup Preview */}
              <div id="inventory-restock-preview">
                <div id="inventory-restock-preview-stock-row">
                  Stock Level: <strong>{restockProduct.current_stock}</strong> →{' '}
                  <strong id="inventory-restock-preview-stock">
                    {!isNaN(parsedRestockQty) && parsedRestockQty > 0
                      ? restockProduct.current_stock + parsedRestockQty
                      : restockProduct.current_stock}
                  </strong>
                </div>
                <div id="inventory-restock-preview-price-row">
                  Selling Price ({restockMarkup}% markup): <strong>RM {Number(restockProduct.product_price).toFixed(2)}</strong> →{' '}
                  <strong id="inventory-restock-preview-price">
                    {restockPreviewPrice ? `RM ${restockPreviewPrice}` : '—'}
                  </strong>
                </div>
              </div>

              <div id="inventory-restock-modal-actions" className="inventory-modal-actions">
                <button
                  id="inventory-restock-cancel-btn"
                  className="inventory-modal-cancel-btn"
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setRestockProduct(null)}
                >
                  Cancel
                </button>
                <button
                  id="inventory-restock-submit-btn"
                  type="submit"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Updating...' : 'Confirm Restock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}