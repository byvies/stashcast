import { useState, useEffect } from 'react';
import { supabase } from './supabase';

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
      <div style={{ background: 'white', padding: '24px', borderRadius: '8px', border: '1px solid #e2e8f0', color: '#64748b' }}>
        Loading master inventory...
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header + Add New Item Button */}
      <div style={{
        background: 'white',
        padding: '20px 24px',
        borderRadius: '8px',
        border: '1px solid #e2e8f0',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '12px'
      }}>
        <div>
          <h2 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>Master Inventory</h2>
          <p style={{ margin: 0, fontSize: '14px', color: '#64748b' }}>
            Manage all {products.length} store products, add new items, and restock inventory with automatic category markup.
          </p>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          style={{
            padding: '10px 16px',
            background: '#4f46e5',
            color: 'white',
            border: 'none',
            borderRadius: '6px',
            fontWeight: 'bold',
            fontSize: '14px',
            cursor: 'pointer'
          }}
        >
          + Add New Item
        </button>
      </div>

      {/* Feedback Banner */}
      {statusMessage && (
        <div style={{
          padding: '12px 16px',
          borderRadius: '8px',
          fontSize: '14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: statusMessage.type === 'success' ? '#f0fdf4' : '#fef2f2',
          border: `1px solid ${statusMessage.type === 'success' ? '#86efac' : '#f87171'}`,
          color: statusMessage.type === 'success' ? '#166534' : '#991b1b'
        }}>
          <span>{statusMessage.text}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', fontSize: '16px' }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div style={{
        background: 'white',
        padding: '16px 20px',
        borderRadius: '8px',
        border: '1px solid #e2e8f0',
        display: 'flex',
        flexWrap: 'wrap',
        gap: '12px',
        alignItems: 'center',
        justifyContent: 'space-between'
      }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', flex: 1, minWidth: '260px' }}>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search product name..."
            style={{
              flex: 1,
              minWidth: '200px',
              padding: '9px 12px',
              borderRadius: '6px',
              border: '1px solid #cbd5e1',
              fontSize: '14px'
            }}
          />

          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            style={{
              padding: '9px 12px',
              borderRadius: '6px',
              border: '1px solid #cbd5e1',
              fontSize: '14px',
              background: 'white'
            }}
          >
            <option value="ALL">All Categories</option>
            {categories.map((cat) => (
              <option key={cat.category_id} value={cat.category_id}>
                {cat.category_name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setLowStockOnly(!lowStockOnly)}
            style={{
              padding: '9px 14px',
              borderRadius: '6px',
              fontSize: '13px',
              fontWeight: 'bold',
              cursor: 'pointer',
              border: lowStockOnly ? '1px solid #dc2626' : '1px solid #cbd5e1',
              background: lowStockOnly ? '#fef2f2' : 'white',
              color: lowStockOnly ? '#b91c1c' : '#334155'
            }}
          >
            Low Stock Only ({lowStockCount})
          </button>
        </div>

        <div style={{ fontSize: '13px', color: '#64748b' }}>
          Showing <strong>{filteredProducts.length}</strong> of {products.length} items
        </div>
      </div>

      {/* Products Table */}
      <div style={{ background: 'white', borderRadius: '8px', border: '1px solid #e2e8f0', overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '14px' }}>
          <thead>
            <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
              <th style={{ padding: '12px 16px', color: '#475569' }}>Product</th>
              <th style={{ padding: '12px 16px', color: '#475569' }}>Category</th>
              <th style={{ padding: '12px 16px', color: '#475569' }}>Cost Price</th>
              <th style={{ padding: '12px 16px', color: '#475569' }}>Selling Price</th>
              <th style={{ padding: '12px 16px', color: '#475569' }}>Stock</th>
              <th style={{ padding: '12px 16px', color: '#475569' }}>Status</th>
              <th style={{ padding: '12px 16px', color: '#475569' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredProducts.length === 0 ? (
              <tr>
                <td colSpan={7} style={{ padding: '30px', textAlign: 'center', color: '#64748b' }}>
                  No products match your current search or filter.
                </td>
              </tr>
            ) : (
              filteredProducts.map((p) => {
                const isLow = p.current_stock < p.reorder_level;
                return (
                  <tr key={p.product_id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '12px 16px', fontWeight: 600, color: '#0f172a' }}>
                      {p.product_name}
                    </td>
                    <td style={{ padding: '12px 16px', color: '#64748b', fontSize: '13px' }}>
                      {p.Category?.category_name || '—'}
                      {p.Category?.markup_percent !== undefined && (
                        <span style={{ marginLeft: '6px', fontSize: '11px', color: '#4f46e5' }}>
                          ({p.Category.markup_percent}%)
                        </span>
                      )}
                    </td>
                    <td style={{ padding: '12px 16px', color: '#334155' }}>
                      RM {Number(p.cost_price).toFixed(2)}
                    </td>
                    <td style={{ padding: '12px 16px', fontWeight: 'bold', color: '#0f172a' }}>
                      RM {Number(p.product_price).toFixed(2)}
                    </td>
                    <td style={{ padding: '12px 16px', fontWeight: 'bold', color: isLow ? '#dc2626' : '#16a34a' }}>
                      {p.current_stock}
                      <span style={{ fontSize: '11px', fontWeight: 'normal', color: '#94a3b8', marginLeft: '4px' }}>
                        / min {p.reorder_level}
                      </span>
                    </td>
                    <td style={{ padding: '12px 16px' }}>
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
                    <td style={{ padding: '12px 16px' }}>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          type="button"
                          onClick={() => openRestockModal(p)}
                          style={{
                            padding: '6px 12px',
                            background: 'white',
                            color: '#0f172a',
                            border: '1px solid #cbd5e1',
                            borderRadius: '6px',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer'
                          }}
                        >
                          Restock
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate?.('forecast', p.product_name)}
                          style={{
                            padding: '6px 12px',
                            background: '#0066cc',
                            color: 'white',
                            border: 'none',
                            borderRadius: '6px',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer'
                          }}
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
          onClick={() => !isSubmitting && setIsAddModalOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            padding: '16px',
            zIndex: 500
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'white',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '460px',
              padding: '24px',
              boxShadow: '0 20px 40px rgba(0,0,0,0.2)'
            }}
          >
            <h3 style={{ margin: '0 0 16px 0', color: '#0f172a' }}>Add New Product</h3>
            <form onSubmit={handleAddSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '5px', color: '#334155' }}>
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  value={newItem.product_name}
                  onChange={(e) => setNewItem({ ...newItem, product_name: e.target.value })}
                  placeholder="e.g. Organic Oat Milk 1L"
                  style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '5px', color: '#334155' }}>
                  Category
                </label>
                <select
                  value={newItem.category_id}
                  onChange={(e) => setNewItem({ ...newItem, category_id: e.target.value })}
                  style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: 'white', boxSizing: 'border-box' }}
                >
                  {categories.map((cat) => (
                    <option key={cat.category_id} value={cat.category_id}>
                      {cat.category_name} ({cat.markup_percent}% markup)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '5px', color: '#334155' }}>
                  Supplier Cost Price (RM)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={newItem.cost_price}
                  onChange={(e) => setNewItem({ ...newItem, cost_price: e.target.value })}
                  placeholder="e.g. 8.50"
                  style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '5px', color: '#334155' }}>
                    Initial Stock
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={newItem.current_stock}
                    onChange={(e) => setNewItem({ ...newItem, current_stock: e.target.value })}
                    style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '5px', color: '#334155' }}>
                    Reorder Level
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={newItem.reorder_level}
                    onChange={(e) => setNewItem({ ...newItem, reorder_level: e.target.value })}
                    style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                  />
                </div>
              </div>

              {/* Auto-Markup Preview */}
              <div style={{
                background: '#eef2ff',
                border: '1px solid #c7d2fe',
                borderRadius: '6px',
                padding: '10px 12px',
                fontSize: '13px',
                color: '#3730a3'
              }}>
                Auto-calculated Selling Price ({newItemMarkup}% markup):{' '}
                <strong>{newItemPreviewPrice ? `RM ${newItemPreviewPrice}` : 'Enter cost price'}</strong>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIsAddModalOpen(false)}
                  style={{ padding: '9px 14px', background: 'white', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  style={{ padding: '9px 16px', background: '#4f46e5', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}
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
          onClick={() => !isSubmitting && setRestockProduct(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.45)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            padding: '16px',
            zIndex: 500
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: 'white',
              borderRadius: '10px',
              width: '100%',
              maxWidth: '440px',
              padding: '24px',
              boxShadow: '0 20px 40px rgba(0,0,0,0.2)'
            }}
          >
            <h3 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>Restock Product</h3>
            <p style={{ margin: '0 0 16px 0', fontSize: '13px', color: '#64748b' }}>
              {restockProduct.product_name} ({restockProduct.Category?.category_name})
            </p>

            <form onSubmit={handleRestockSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '5px', color: '#334155' }}>
                  New Supplier Cost (RM) — Current: RM {Number(restockProduct.cost_price).toFixed(2)}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={restockCost}
                  onChange={(e) => setRestockCost(e.target.value)}
                  style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '5px', color: '#334155' }}>
                  Quantity Receiving (Units)
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={restockQty}
                  onChange={(e) => setRestockQty(e.target.value)}
                  style={{ width: '100%', padding: '9px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>

              {/* Live Restock & Markup Preview */}
              <div style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '6px',
                padding: '12px',
                fontSize: '13px',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                color: '#334155'
              }}>
                <div>
                  Stock Level: <strong>{restockProduct.current_stock}</strong> →{' '}
                  <strong style={{ color: '#16a34a' }}>
                    {!isNaN(parsedRestockQty) && parsedRestockQty > 0
                      ? restockProduct.current_stock + parsedRestockQty
                      : restockProduct.current_stock}
                  </strong>
                </div>
                <div>
                  Selling Price ({restockMarkup}% markup): <strong>RM {Number(restockProduct.product_price).toFixed(2)}</strong> →{' '}
                  <strong style={{ color: '#4f46e5' }}>
                    {restockPreviewPrice ? `RM ${restockPreviewPrice}` : '—'}
                  </strong>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setRestockProduct(null)}
                  style={{ padding: '9px 14px', background: 'white', border: '1px solid #cbd5e1', borderRadius: '6px', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  style={{ padding: '9px 16px', background: '#16a34a', color: 'white', border: 'none', borderRadius: '6px', fontWeight: 'bold', cursor: 'pointer' }}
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