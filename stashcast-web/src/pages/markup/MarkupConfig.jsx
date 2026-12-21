import { useState, useEffect, Fragment } from 'react';
import { ChevronDown, ChevronUp, CheckCircle2, CircleAlert, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import './MarkupConfig.css';

export default function MarkupConfig() {
  const [categories, setCategories] = useState([]);
  const [products, setProducts] = useState([]);
  const [draftMarkups, setDraftMarkups] = useState({});
  const [expandedCatId, setExpandedCatId] = useState(null);
  const [savingId, setSavingId] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);

  useEffect(() => {
    fetchMarkupData();
  }, []);

  async function fetchMarkupData() {
    setIsLoading(true);
    setLoadFailed(false);
    const [{ data: catData, error: catErr }, { data: prodData, error: prodErr }] = await Promise.all([
      supabase.from('Category').select('*').order('category_id'),
      supabase
        .from('Product')
        .select('product_id, product_name, category_id, cost_price, product_price')
        .order('product_name'),
    ]);

    if (catErr || prodErr) {
      setLoadFailed(true);
      setStatusMessage({
        type: 'error',
        text: 'Could not load categories or products from Supabase.',
      });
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
      setStatusMessage({
        type: 'error',
        text: 'Please enter a valid markup percentage between 0% and 500%.',
      });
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
        text: `Updated "${category.category_name}" to ${newMarkup}% and recalculated selling prices for ${affectedProducts.length} products.`,
      });
    } catch (err) {
      console.error('Markup update error:', err);
      setStatusMessage({
        type: 'error',
        text: `Could not update markup: ${err.message || 'Check Supabase permissions.'}`,
      });
    }

    setSavingId(null);
  }

  if (isLoading) {
    return (
      <div id="markup-loading" className="page">
        <div className="state">Loading category markups…</div>
      </div>
    );
  }

  return (
    <div id="markup-page" className="page">
      <div id="markup-header-card" className="page-header">
        <div>
          <h2 id="markup-title" className="page-title">Markup rules</h2>
          <p id="markup-subtitle" className="page-description">
            Adjust category profit markups. Saving recalculates retail prices (<code>Cost × (1 + Markup %)</code>) for all products in that category.
          </p>
        </div>
      </div>

      {statusMessage && (
        <div
          id="markup-status-banner"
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
          <div className="alert-body">{statusMessage.text}</div>
          {loadFailed && (
            <button type="button" className="btn btn-sm btn-outline" onClick={fetchMarkupData}>
              <RefreshCw aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      <div id="markup-table-card" className="card">
        <div className="table-wrap card-flush">
          <table id="markup-table" className="table">
            <thead>
              <tr id="markup-thead-row">
                <th className="markup-th">Category</th>
                <th className="markup-th num">Products</th>
                <th className="markup-th num">Current markup</th>
                <th className="markup-th">New markup (%)</th>
                <th className="markup-th">Actions</th>
              </tr>
            </thead>
            <tbody>
              {categories.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="state">
                      {loadFailed ? 'Could not load categories.' : 'No categories found.'}
                    </div>
                  </td>
                </tr>
              ) : (
                categories.map((cat) => {
                  const catProducts = products.filter((p) => p.category_id === cat.category_id);
                  const draftVal = draftMarkups[cat.category_id] ?? cat.markup_percent;
                  const parsedDraft = parseFloat(draftVal);
                  const hasChanged = !isNaN(parsedDraft) && parsedDraft !== Number(cat.markup_percent);
                  const isExpanded = expandedCatId === cat.category_id;
                  const isSaving = savingId === cat.category_id;
                  const effectiveMarkup = isNaN(parsedDraft)
                    ? Number(cat.markup_percent)
                    : parsedDraft;

                  return (
                    <Fragment key={cat.category_id}>
                      <tr className="markup-category-row">
                        <td className="markup-cell markup-cell-name">{cat.category_name}</td>
                        <td className="markup-cell markup-cell-count num">
                          {catProducts.length} items
                        </td>
                        <td className="markup-cell num">
                          <span className="badge badge-outline">{cat.markup_percent}%</span>
                        </td>
                        <td className="markup-cell">
                          <div className="markup-input-group">
                            <input
                              id={`markup-input-${cat.category_id}`}
                              className={`input tabular markup-input${hasChanged ? ' is-changed' : ''}`}
                              type="number"
                              step="0.5"
                              min="0"
                              max="500"
                              aria-label={`New markup percentage for ${cat.category_name}`}
                              value={draftVal}
                              onChange={(e) => handleMarkupInput(cat.category_id, e.target.value)}
                            />
                            <span className="markup-percent-symbol" aria-hidden="true">
                              %
                            </span>
                          </div>
                        </td>
                        <td className="markup-cell">
                          <div className="markup-actions">
                            <button
                              type="button"
                              className={`btn btn-sm ${
                                hasChanged ? 'is-changed' : 'btn-outline'
                              } markup-save-btn`}
                              disabled={isSaving || !hasChanged}
                              onClick={() => handleSaveMarkup(cat)}
                            >
                              {isSaving ? 'Updating…' : 'Save & recalculate'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost markup-preview-btn"
                              aria-expanded={isExpanded}
                              onClick={() => setExpandedCatId(isExpanded ? null : cat.category_id)}
                            >
                              {isExpanded ? (
                                <>
                                  <ChevronUp aria-hidden="true" />
                                  <span>Hide preview</span>
                                </>
                              ) : (
                                <>
                                  <ChevronDown aria-hidden="true" />
                                  <span>Preview prices</span>
                                </>
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr key={`preview-${cat.category_id}`} className="markup-preview-row">
                          <td colSpan={5} className="markup-preview-cell">
                            <div className="markup-preview-title">
                              Price preview for {cat.category_name} ({effectiveMarkup}% markup)
                            </div>
                            <div className="table-wrap table-bordered">
                              <table className="table markup-preview-table">
                                <thead>
                                  <tr className="markup-preview-thead-row">
                                    <th className="markup-preview-th">Product</th>
                                    <th className="markup-preview-th num">Cost price</th>
                                    <th className="markup-preview-th num">Current selling price</th>
                                    <th className="markup-preview-th num">Projected selling price</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {catProducts.map((p) => {
                                    const projectedPrice = (
                                      Number(p.cost_price) *
                                      (1 + effectiveMarkup / 100)
                                    ).toFixed(2);
                                    return (
                                      <tr key={p.product_id} className="markup-preview-item-row">
                                        <td className="markup-preview-td">{p.product_name}</td>
                                        <td className="markup-preview-td num">
                                          RM {Number(p.cost_price).toFixed(2)}
                                        </td>
                                        <td className="markup-preview-td num">
                                          RM {Number(p.product_price).toFixed(2)}
                                        </td>
                                        <td
                                          className={`markup-preview-td num markup-preview-projected${
                                            hasChanged ? ' is-changed' : ''
                                          }`}
                                        >
                                          RM {projectedPrice}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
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
