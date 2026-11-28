import { useState, useEffect } from 'react';
import { supabase } from './supabase';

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
      <div style={{ background: 'white', padding: '24px', borderRadius: '8px', border: '1px solid #e2e8f0', color: '#64748b' }}>
        Loading category markups...
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header Card */}
      <div style={{ background: 'white', padding: '20px 24px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
        <h2 style={{ margin: '0 0 6px 0', color: '#0f172a' }}>Category Markup Configuration</h2>
        <p style={{ margin: 0, fontSize: '14px', color: '#64748b' }}>
          Adjust the profit markup percentage for any category. Saving automatically recalculates the retail selling price (<code>Cost × (1 + Markup %)</code>) for all products in that category.
        </p>
      </div>

      {/* Feedback Banner */}
      {statusMessage && (
        <div style={{
          padding: '12px 16px',
          borderRadius: '8px',
          fontSize: '14px',
          background: statusMessage.type === 'success' ? '#f0fdf4' : '#fef2f2',
          border: `1px solid ${statusMessage.type === 'success' ? '#86efac' : '#f87171'}`,
          color: statusMessage.type === 'success' ? '#166534' : '#991b1b'
        }}>
          {statusMessage.text}
        </div>
      )}

      {/* Categories Table */}
      <div style={{ background: 'white', borderRadius: '8px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
              <th style={{ padding: '14px 16px', fontSize: '13px', color: '#475569' }}>Category</th>
              <th style={{ padding: '14px 16px', fontSize: '13px', color: '#475569' }}>Products</th>
              <th style={{ padding: '14px 16px', fontSize: '13px', color: '#475569' }}>Current Markup</th>
              <th style={{ padding: '14px 16px', fontSize: '13px', color: '#475569' }}>New Markup (%)</th>
              <th style={{ padding: '14px 16px', fontSize: '13px', color: '#475569' }}>Actions</th>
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
                  <tr key={cat.category_id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '14px 16px', fontWeight: 600, color: '#0f172a' }}>
                      {cat.category_name}
                    </td>
                    <td style={{ padding: '14px 16px', color: '#475569', fontSize: '14px' }}>
                      {catProducts.length} items
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <span style={{
                        background: '#eef2ff',
                        color: '#4338ca',
                        padding: '4px 10px',
                        borderRadius: '12px',
                        fontSize: '13px',
                        fontWeight: 'bold'
                      }}>
                        {cat.markup_percent}%
                      </span>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="500"
                          value={draftVal}
                          onChange={(e) => handleMarkupInput(cat.category_id, e.target.value)}
                          style={{
                            width: '85px',
                            padding: '7px 10px',
                            borderRadius: '6px',
                            border: hasChanged ? '1px solid #4f46e5' : '1px solid #cbd5e1',
                            fontSize: '14px'
                          }}
                        />
                        <span style={{ color: '#64748b', fontSize: '14px' }}>%</span>
                      </div>
                    </td>
                    <td style={{ padding: '14px 16px' }}>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          disabled={isSaving || !hasChanged}
                          onClick={() => handleSaveMarkup(cat)}
                          style={{
                            padding: '7px 14px',
                            borderRadius: '6px',
                            border: 'none',
                            background: hasChanged ? '#4f46e5' : '#e2e8f0',
                            color: hasChanged ? 'white' : '#94a3b8',
                            cursor: hasChanged && !isSaving ? 'pointer' : 'not-allowed',
                            fontWeight: 'bold',
                            fontSize: '13px'
                          }}
                        >
                          {isSaving ? 'Updating...' : 'Save & Recalculate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpandedCatId(isExpanded ? null : cat.category_id)}
                          style={{
                            padding: '7px 12px',
                            borderRadius: '6px',
                            border: '1px solid #cbd5e1',
                            background: 'white',
                            color: '#334155',
                            cursor: 'pointer',
                            fontSize: '13px'
                          }}
                        >
                          {isExpanded ? 'Hide Preview' : 'Preview Prices'}
                        </button>
                      </div>
                    </td>
                  </tr>

                  {/* Expandable Live Price Impact Preview */}
                  {isExpanded && (
                    <tr key={`preview-${cat.category_id}`} style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                      <td colSpan={5} style={{ padding: '14px 24px' }}>
                        <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#475569', marginBottom: '8px' }}>
                          PRICE PREVIEW FOR {cat.category_name.toUpperCase()} ({isNaN(parsedDraft) ? cat.markup_percent : parsedDraft}% MARKUP)
                        </div>
                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', background: 'white', border: '1px solid #e2e8f0' }}>
                          <thead>
                            <tr style={{ background: '#f1f5f9' }}>
                              <th style={{ padding: '8px 12px', textAlign: 'left' }}>Product</th>
                              <th style={{ padding: '8px 12px', textAlign: 'left' }}>Cost Price</th>
                              <th style={{ padding: '8px 12px', textAlign: 'left' }}>Current Selling Price</th>
                              <th style={{ padding: '8px 12px', textAlign: 'left' }}>Projected Selling Price</th>
                            </tr>
                          </thead>
                          <tbody>
                            {catProducts.map((p) => {
                              const effectiveMarkup = isNaN(parsedDraft) ? Number(cat.markup_percent) : parsedDraft;
                              const projectedPrice = (Number(p.cost_price) * (1 + effectiveMarkup / 100)).toFixed(2);
                              return (
                                <tr key={p.product_id} style={{ borderTop: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '8px 12px' }}>{p.product_name}</td>
                                  <td style={{ padding: '8px 12px' }}>RM {Number(p.cost_price).toFixed(2)}</td>
                                  <td style={{ padding: '8px 12px' }}>RM {Number(p.product_price).toFixed(2)}</td>
                                  <td style={{
                                    padding: '8px 12px',
                                    fontWeight: 'bold',
                                    color: hasChanged ? '#4f46e5' : '#0f172a'
                                  }}>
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