import { useState, useEffect } from 'react';
import {
  Plus,
  Search,
  X,
  CheckCircle2,
  CircleAlert,
  TrendingUp,
  PackagePlus,
  RefreshCw,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import './Inventory.css';

export default function Inventory({ onNavigate }) {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!isAddModalOpen && !restockProduct) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !isSubmitting) {
        setIsAddModalOpen(false);
        setRestockProduct(null);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isAddModalOpen, restockProduct, isSubmitting]);

  async function fetchInventoryData() {
    setIsLoading(true);
    setLoadFailed(false);
    const [{ data: prodData, error: prodErr }, { data: catData, error: catErr }] = await Promise.all([
      supabase
        .from('Product')
        .select('*, Category(category_name, markup_percent)')
        .order('product_id'),
      supabase.from('Category').select('*').order('category_id'),
    ]);

    if (prodErr || catErr) {
      setLoadFailed(true);
      setStatusMessage({
        type: 'error',
        text: 'Could not load inventory data from Supabase.',
      });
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

    if (
      !name ||
      isNaN(catId) ||
      isNaN(cost) ||
      cost <= 0 ||
      isNaN(stock) ||
      stock < 0 ||
      isNaN(reorder) ||
      reorder < 0
    ) {
      setStatusMessage({
        type: 'error',
        text: 'Please fill in all fields with valid positive numbers.',
      });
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
        text: `Added "${name}" (Selling price: RM ${sellingPrice.toFixed(2)} with ${markup}% markup).`,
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
      setStatusMessage({
        type: 'error',
        text: 'Supplier cost and restock quantity must be greater than 0.',
      });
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
        text: `Restocked "${updatedName}" (+${addedQty} units, now ${updatedStock} total). Updated selling price: RM ${newSellingPrice.toFixed(2)}.`,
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
      <div id="inventory-loading" className="page">
        <div className="state">Loading master inventory…</div>
      </div>
    );
  }

  return (
    <div id="inventory-page" className="page">
      <div id="inventory-header-card" className="page-header">
        <div id="inventory-header-info">
          <h2 id="inventory-title" className="page-title">Inventory</h2>
          <p id="inventory-subtitle" className="page-description">
            Manage {products.length} products, add items, and restock with automatic category markup.
          </p>
        </div>
        <div className="page-actions">
          <button
            id="inventory-add-item-btn"
            className="btn"
            type="button"
            onClick={openAddModal}
          >
            <Plus aria-hidden="true" />
            <span>Add product</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div
          id="inventory-status-banner"
          className={`alert ${
            statusMessage.type === 'success' ? 'alert-success' : 'alert-destructive'
          } is-${statusMessage.type}`}
          role={statusMessage.type === 'error' ? 'alert' : 'status'}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 aria-hidden="true" />
          ) : (
            <CircleAlert aria-hidden="true" />
          )}
          <span id="inventory-status-text" className="alert-body">
            {statusMessage.text}
          </span>
          {loadFailed && (
            <button type="button" className="btn btn-sm btn-outline" onClick={fetchInventoryData}>
              <RefreshCw aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
          <button
            id="inventory-status-close-btn"
            className="btn btn-ghost btn-icon btn-xs"
            type="button"
            aria-label="Dismiss message"
            onClick={() => setStatusMessage(null)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div id="inventory-toolbar">
        <div id="inventory-filters">
          <div className="input-with-icon inventory-search-wrap">
            <Search aria-hidden="true" />
            <input
              id="inventory-search-input"
              className="input"
              type="text"
              aria-label="Search products"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search products…"
            />
          </div>

          <select
            id="inventory-category-select"
            className="select inventory-category-select"
            aria-label="Filter by category"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
          >
            <option value="ALL">All categories</option>
            {categories.map((cat) => (
              <option key={cat.category_id} value={cat.category_id}>
                {cat.category_name}
              </option>
            ))}
          </select>

          <button
            id="inventory-low-stock-filter-btn"
            className={`btn btn-sm ${lowStockOnly ? 'btn-destructive is-active' : 'btn-outline'}`}
            type="button"
            aria-pressed={lowStockOnly}
            onClick={() => setLowStockOnly(!lowStockOnly)}
          >
            Low stock only ({lowStockCount})
          </button>
        </div>

        <div id="inventory-count" className="muted tabular">
          Showing <strong>{filteredProducts.length}</strong> of {products.length} items
        </div>
      </div>

      {/* Products Table */}
      <div id="inventory-table-card" className="card">
        <div className="table-wrap card-flush">
          <table id="inventory-table" className="table">
            <thead>
              <tr id="inventory-thead-row">
                <th className="inventory-th">Product</th>
                <th className="inventory-th">Category</th>
                <th className="inventory-th num">Cost price</th>
                <th className="inventory-th num">Selling price</th>
                <th className="inventory-th num">Stock</th>
                <th className="inventory-th">Status</th>
                <th className="inventory-th">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredProducts.length === 0 ? (
                <tr id="inventory-empty-row">
                  <td id="inventory-empty-cell" colSpan={7}>
                    <div className="state">
                      {loadFailed
                        ? 'Could not load inventory products.'
                        : 'No products match your current search or filter.'}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredProducts.map((p) => {
                  const isLow = p.current_stock < p.reorder_level;
                  return (
                    <tr key={p.product_id} className="inventory-row">
                      <td className="inventory-cell inventory-cell-name">{p.product_name}</td>
                      <td className="inventory-cell inventory-cell-category">
                        {p.Category?.category_name ? (
                          <span className="inventory-cat-cell">
                            <span className="badge badge-outline">{p.Category.category_name}</span>
                            {p.Category.markup_percent !== undefined && (
                              <span className="inventory-markup-hint tabular">
                                {p.Category.markup_percent}%
                              </span>
                            )}
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="inventory-cell inventory-cell-cost num">
                        RM {Number(p.cost_price).toFixed(2)}
                      </td>
                      <td className="inventory-cell inventory-cell-price num">
                        RM {Number(p.product_price).toFixed(2)}
                      </td>
                      <td
                        className={`inventory-cell inventory-cell-stock num ${
                          isLow ? 'is-low' : 'is-ok'
                        }`}
                      >
                        {p.current_stock}
                        <span className="inventory-reorder-hint"> / min {p.reorder_level}</span>
                      </td>
                      <td className="inventory-cell">
                        <span className={`badge ${isLow ? 'badge-destructive' : 'badge-success'}`}>
                          {isLow ? 'Low stock' : 'In stock'}
                        </span>
                      </td>
                      <td className="inventory-cell">
                        <div className="inventory-row-actions">
                          <button
                            type="button"
                            className="btn btn-xs btn-outline inventory-restock-btn"
                            onClick={() => openRestockModal(p)}
                          >
                            <PackagePlus aria-hidden="true" />
                            <span>Restock</span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-xs btn-ghost inventory-forecast-btn"
                            onClick={() => onNavigate?.('forecast', p.product_name)}
                          >
                            <TrendingUp aria-hidden="true" />
                            <span>Forecast</span>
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
      </div>

      {/* ADD NEW ITEM MODAL */}
      {isAddModalOpen && (
        /* Keyboard users dismiss with Escape or Cancel */
        /* unslop-anything-ignore clickable-div */
        <div
          id="inventory-add-modal-backdrop"
          className="dialog-backdrop inventory-modal-backdrop"
          onClick={() => !isSubmitting && setIsAddModalOpen(false)}
        >
          {/* Inner container stops backdrop click propagation */}
          {/* unslop-anything-ignore clickable-div */}
          <div
            id="inventory-add-modal"
            className="dialog-content inventory-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inventory-add-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="inventory-add-modal-title" className="dialog-title">
              Add new product
            </h3>
            <form id="inventory-add-form" className="inventory-modal-form" onSubmit={handleAddSubmit}>
              <div id="inventory-add-name-group" className="field">
                <label htmlFor="inventory-add-name-input" className="label inventory-field-label">
                  Product name
                </label>
                <input
                  id="inventory-add-name-input"
                  className="input inventory-field-input"
                  type="text"
                  autoFocus
                  required
                  value={newItem.product_name}
                  onChange={(e) => setNewItem({ ...newItem, product_name: e.target.value })}
                  placeholder="e.g. Organic Oat Milk 1L"
                />
              </div>

              <div id="inventory-add-category-group" className="field">
                <label htmlFor="inventory-add-category-select" className="label inventory-field-label">
                  Category
                </label>
                <select
                  id="inventory-add-category-select"
                  className="select inventory-field-select"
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

              <div id="inventory-add-cost-group" className="field">
                <label htmlFor="inventory-add-cost-input" className="label inventory-field-label">
                  Supplier cost price (RM)
                </label>
                <input
                  id="inventory-add-cost-input"
                  className="input tabular inventory-field-input"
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
                <div id="inventory-add-stock-group" className="field">
                  <label htmlFor="inventory-add-stock-input" className="label inventory-field-label">
                    Initial stock
                  </label>
                  <input
                    id="inventory-add-stock-input"
                    className="input tabular inventory-field-input"
                    type="number"
                    min="0"
                    required
                    value={newItem.current_stock}
                    onChange={(e) => setNewItem({ ...newItem, current_stock: e.target.value })}
                  />
                </div>
                <div id="inventory-add-reorder-group" className="field">
                  <label htmlFor="inventory-add-reorder-input" className="label inventory-field-label">
                    Reorder level
                  </label>
                  <input
                    id="inventory-add-reorder-input"
                    className="input tabular inventory-field-input"
                    type="number"
                    min="0"
                    required
                    value={newItem.reorder_level}
                    onChange={(e) => setNewItem({ ...newItem, reorder_level: e.target.value })}
                  />
                </div>
              </div>

              <div id="inventory-add-markup-preview" className="alert alert-info">
                <div className="alert-body">
                  Selling price ({newItemMarkup}% markup):{' '}
                  <strong className="tabular">
                    {newItemPreviewPrice ? `RM ${newItemPreviewPrice}` : 'Enter cost price'}
                  </strong>
                </div>
              </div>

              <div id="inventory-add-modal-actions" className="dialog-footer inventory-modal-actions">
                <button
                  id="inventory-add-cancel-btn"
                  className="btn btn-outline inventory-modal-cancel-btn"
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIsAddModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  id="inventory-add-submit-btn"
                  className="btn"
                  type="submit"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Saving…' : 'Add product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RESTOCK MODAL */}
      {restockProduct && (
        /* Keyboard users dismiss with Escape or Cancel */
        /* unslop-anything-ignore clickable-div */
        <div
          id="inventory-restock-modal-backdrop"
          className="dialog-backdrop inventory-modal-backdrop"
          onClick={() => !isSubmitting && setRestockProduct(null)}
        >
          {/* Inner container stops backdrop click propagation */}
          {/* unslop-anything-ignore clickable-div */}
          <div
            id="inventory-restock-modal"
            className="dialog-content inventory-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="inventory-restock-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 id="inventory-restock-modal-title" className="dialog-title">
                Restock product
              </h3>
              <p id="inventory-restock-modal-subtitle" className="dialog-description">
                {restockProduct.product_name} ({restockProduct.Category?.category_name || 'Uncategorized'})
              </p>
            </div>

            <form
              id="inventory-restock-form"
              className="inventory-modal-form"
              onSubmit={handleRestockSubmit}
            >
              <div id="inventory-restock-cost-group" className="field">
                <label htmlFor="inventory-restock-cost-input" className="label inventory-field-label">
                  New supplier cost (RM) — current RM {Number(restockProduct.cost_price).toFixed(2)}
                </label>
                <input
                  id="inventory-restock-cost-input"
                  className="input tabular inventory-field-input"
                  type="number"
                  step="0.01"
                  min="0.01"
                  autoFocus
                  required
                  value={restockCost}
                  onChange={(e) => setRestockCost(e.target.value)}
                />
              </div>

              <div id="inventory-restock-qty-group" className="field">
                <label htmlFor="inventory-restock-qty-input" className="label inventory-field-label">
                  Quantity receiving (units)
                </label>
                <input
                  id="inventory-restock-qty-input"
                  className="input tabular inventory-field-input"
                  type="number"
                  min="1"
                  required
                  value={restockQty}
                  onChange={(e) => setRestockQty(e.target.value)}
                />
              </div>

              <div id="inventory-restock-preview" className="alert alert-info inventory-restock-preview">
                <div className="alert-body">
                  <div id="inventory-restock-preview-stock-row">
                    Stock level: <strong className="tabular">{restockProduct.current_stock}</strong> to{' '}
                    <strong id="inventory-restock-preview-stock" className="tabular">
                      {!isNaN(parsedRestockQty) && parsedRestockQty > 0
                        ? restockProduct.current_stock + parsedRestockQty
                        : restockProduct.current_stock}
                    </strong>
                  </div>
                  <div id="inventory-restock-preview-price-row">
                    Selling price ({restockMarkup}% markup):{' '}
                    <strong className="tabular">
                      RM {Number(restockProduct.product_price).toFixed(2)}
                    </strong>{' '}
                    to{' '}
                    <strong id="inventory-restock-preview-price" className="tabular">
                      {restockPreviewPrice ? `RM ${restockPreviewPrice}` : '—'}
                    </strong>
                  </div>
                </div>
              </div>

              <div
                id="inventory-restock-modal-actions"
                className="dialog-footer inventory-modal-actions"
              >
                <button
                  id="inventory-restock-cancel-btn"
                  className="btn btn-outline inventory-modal-cancel-btn"
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setRestockProduct(null)}
                >
                  Cancel
                </button>
                <button
                  id="inventory-restock-submit-btn"
                  className="btn"
                  type="submit"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Updating…' : 'Confirm restock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
