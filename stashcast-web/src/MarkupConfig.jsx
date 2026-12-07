import { useState, useEffect } from 'react';
import { supabase } from './supabase';
import './MarkupConfig.css';

export default function MarkupConfig() {
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [draftMarkups, setDraftMarkups] = useState({});
  const [expandedCatId, setExpandedCatId] = useState(null);
  const [savingId, setSavingId] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState(null);

  useEffect(() => {
    fetchMarkupData();
  }, []);

  async function fetchMarkupData() {
    setIsLoading(true);
    const [{ data: catData, error: catErr }, { data: prodData, error: prodErr }] = await Promise.all([
      supabase.from('Category').select('*').order('category_id'),
      supabase.from('Product').select('product_id, product_name, category_id, cost_price, product_price').order('product_name')
    ]);

    if (catErr || prodErr) {
      setStatusMessage({ type: 'error', text: 'Failed to load categories or products from Supabase.' });
    } else {
      setCategories(catData || []);
      setProducts(prodData || []);

      const initialDrafts = {};
      (catData || []).forEach((c) => {
        initialDrafts[c.category_id] = c.markup_percent;
      });
      setDraftMarkups(initialDrafts);
    }
    setIsLoading(false);
  }

  function handleMarkupInput(categoryId, value) {
    setDraftMarkups((prev) => ({ ...prev, [categoryId]: value }));
  }

  async function handleSaveMarkup(category) {
    const newMarkup = parseFloat(draftMarkups[category.category_id]);

    if (isNaN(newMarkup) || newMarkup < 0 || newMarkup > 500) {
      setStatusMessage({ type: 'error', text: 'Please enter a valid markup percentage between 0% and 500%.' });
      return;
    }

    setSavingId(category.category_id);
    setStatusMessage(null);

    try {
      // 1. Update Category markup_percent
      const { error: catUpdateError } = await supabase
        .from('Category')
        .update({ markup_percent: newMarkup })
        .eq('category_id', category.category_id);

      if (catUpdateError) throw catUpdateError;

      // 2. Recalculate selling price for every product in this category
      const affectedProducts = products.filter((p) => p.category_id === category.category_id);

      const updateResults = await Promise.all(
        affectedProducts.map((p) => {
          const newPrice = parseFloat((Number(p.cost_price) * (1 + newMarkup / 100)).toFixed(2));
          return supabase
            .from('Product')
            .update({ product_price: newPrice })
            .eq('product_id', p.product_id);
        })
      );

      const failedUpdate = updateResults.find((res) => res.error);
      if (failedUpdate) throw failedUpdate.error;

      await fetchMarkupData();
      setStatusMessage({
        type: 'success',
        text: `Updated "${category.category_name}" to ${newMarkup}% and recalculated selling prices for ${affectedProducts.length} products.`
      });
    } catch (err) {
      console.error('Markup update error:', err);
      setStatusMessage({
        type: 'error',
        text: `Could not update markup: ${err.message || 'Check Supabase RLS policies for Category/Product.'}`
      });
    }

    setSavingId(null);
  }

  if (isLoading) {
    return (
      <div id="markup-loading">
        Loading category markups...
      </div>
    );
  }

  return (
    <div id="markup-page">
      {/* Header Card */}
      <div id="markup-header-card">
        <h2 id="markup-title">Category Markup Configuration</h2>
        <p id="markup-subtitle">
          Adjust the profit markup percentage for any category. Saving automatically recalculates the retail selling price (<code>Cost × (1 + Markup %)</code>) for all products in that category.
        </p>
      </div>

      {/* Feedback Banner */}
      {statusMessage && (
        <div
          id="markup-status-banner"
          className={`markup-status-banner is-${statusMessage.type}`}
        >
          {statusMessage.text}
        </div>
      )}

      {/* Categories Table */}
      <div id="markup-table-card">
        <table id="markup-table">
          <thead>
            <tr id="markup-thead-row">
              <th className="markup-th">Category</th>
              <th className="markup-th">Products</th>
              <th className="markup-th">Current Markup</th>
              <th className="markup-th">New Markup (%)</th>
              <th className="markup-th">Actions</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((cat) => {
              const catProducts = products.filter((p) => p.category_id === cat.category_id);
              const draftVal = draftMarkups[cat.category_id] ?? cat.markup_percent;
              const parsedDraft = parseFloat(draftVal);
              const hasChanged = !isNaN(parsedDraft) && parsedDraft !== Number(cat.markup_percent);
              const isExpanded = expandedCatId === cat.category_id;
              const isSaving = savingId === cat.category_id;

              return (
                <>
                  <tr key={cat.category_id} className="markup-category-row">
                    <td className="markup-cell markup-cell-name">
                      {cat.category_name}
                    </td>
                    <td className="markup-cell markup-cell-count">
                      {catProducts.length} items
                    </td>
                    <td className="markup-cell">
                      <span className="markup-percent-badge">
                        {cat.markup_percent}%
                      </span>
                    </td>
                    <td className="markup-cell">
                      <div className="markup-input-group">
                        <input
                          id={`markup-input-${cat.category_id}`}
                          className={`markup-input${hasChanged ? ' is-changed' : ''}`}
                          type="number"
                          step="0.5"
                          min="0"
                          max="500"
                          value={draftVal}
                          onChange={(e) => handleMarkupInput(cat.category_id, e.target.value)}
                        />
                        <span className="markup-percent-symbol">%</span>
                      </div>
                    </td>
                    <td className="markup-cell">
                      <div className="markup-actions">
                        <button
                          type="button"
                          className={`markup-save-btn${hasChanged ? ' is-changed' : ''}`}
                          disabled={isSaving || !hasChanged}
                          onClick={() => handleSaveMarkup(cat)}
                        >
                          {isSaving ? 'Updating...' : 'Save & Recalculate'}
                        </button>
                        <button
                          type="button"
                          className="markup-preview-btn"
                          onClick={() => setExpandedCatId(isExpanded ? null : cat.category_id)}
                        >
                          {isExpanded ? 'Hide Preview' : 'Preview Prices'}
                        </button>
                      </div>
                    </td>
                  </tr>

                  {/* Expandable Live Price Impact Preview */}
                  {isExpanded && (
                    <tr key={`preview-${cat.category_id}`} className="markup-preview-row">
                      <td colSpan={5} className="markup-preview-cell">
                        <div className="markup-preview-title">
                          PRICE PREVIEW FOR {cat.category_name.toUpperCase()} ({isNaN(parsedDraft) ? cat.markup_percent : parsedDraft}% MARKUP)
                        </div>
                        <table className="markup-preview-table">
                          <thead>
                            <tr className="markup-preview-thead-row">
                              <th className="markup-preview-th">Product</th>
                              <th className="markup-preview-th">Cost Price</th>
                              <th className="markup-preview-th">Current Selling Price</th>
                              <th className="markup-preview-th">Projected Selling Price</th>
                            </tr>
                          </thead>
                          <tbody>
                            {catProducts.map((p) => {
                              const effectiveMarkup = isNaN(parsedDraft) ? Number(cat.markup_percent) : parsedDraft;
                              const projectedPrice = (Number(p.cost_price) * (1 + effectiveMarkup / 100)).toFixed(2);
                              return (
                                <tr key={p.product_id} className="markup-preview-item-row">
                                  <td className="markup-preview-td">{p.product_name}</td>
                                  <td className="markup-preview-td">RM {Number(p.cost_price).toFixed(2)}</td>
                                  <td className="markup-preview-td">RM {Number(p.product_price).toFixed(2)}</td>
                                  <td className={`markup-preview-td markup-preview-projected${hasChanged ? ' is-changed' : ''}`}>
                                    RM {projectedPrice}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </td>
                    </tr>
                  )}
                </>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}