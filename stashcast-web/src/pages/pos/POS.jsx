import { useState, useEffect } from 'react';
import {
  Search,
  X,
  Plus,
  Minus,
  Trash2,
  ShoppingCart,
  CheckCircle2,
  CircleAlert,
  RefreshCw,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { mlFetch } from '@/lib/api';
import './POS.css';

// Local YYYY-MM-DD so late-night/early-morning MYT sales get the right date
function getLocalDateString() {
  return new Date().toLocaleDateString('en-CA');
}

export default function POS() {
  const [products, setProducts] = useState([]);
  const [cart, setCart] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [staffId, setStaffId] = useState(null);
  const [staffName, setStaffName] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);

  useEffect(() => {
    loadPOSData();
  }, []);

  async function loadPOSData() {
    setIsLoading(true);
    setLoadError(null);
    const [prodRes, userRes] = await Promise.all([
      supabase.from('Product').select('*').order('product_name'),
      supabase.auth.getUser(),
    ]);

    if (prodRes.error) {
      console.error('POS load error:', prodRes.error);
      setLoadError(prodRes.error.message || 'Could not load products from Supabase.');
    } else if (prodRes.data) {
      setProducts(prodRes.data);
    }

    const email = userRes?.data?.user?.email;
    if (email) {
      const { data: staff, error: staffErr } = await supabase
        .from('Salesman')
        .select('salesman_id, full_name')
        .ilike('email', email)
        .single();
      if (staffErr || !staff) {
        console.error('POS staff lookup error:', staffErr);
        setLoadError((prev) => prev || 'Could not verify your cashier profile in Salesman table.');
      } else {
        setStaffId(staff.salesman_id);
        setStaffName(staff.full_name);
      }
    }
    setIsLoading(false);
  }

  async function fetchProducts() {
    const { data, error } = await supabase.from('Product').select('*').order('product_name');
    if (error) {
      setLoadError(error.message || 'Could not refresh product stock.');
      return;
    }
    if (data) setProducts(data);
  }

  function addToCart(product) {
    setStatusMessage(null);
    if (product.current_stock <= 0) {
      setStatusMessage({ type: 'error', text: `"${product.product_name}" is out of stock.` });
      return;
    }

    setCart((prev) => {
      const existing = prev.find((item) => item.product_id === product.product_id);
      if (existing) {
        if (existing.qty >= product.current_stock) {
          setStatusMessage({
            type: 'error',
            text: `Only ${product.current_stock} unit(s) of "${product.product_name}" available in stock.`,
          });
          return prev;
        }
        return prev.map((item) =>
          item.product_id === product.product_id ? { ...item, qty: item.qty + 1 } : item
        );
      }
      return [...prev, { ...product, qty: 1 }];
    });
  }

  function updateCartQty(productId, delta) {
    setStatusMessage(null);
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product_id !== productId) return item;
          const nextQty = item.qty + delta;
          if (nextQty > item.current_stock) {
            setStatusMessage({
              type: 'error',
              text: `Cannot exceed available stock (${item.current_stock}) for "${item.product_name}".`,
            });
            return item;
          }
          return { ...item, qty: nextQty };
        })
        .filter((item) => item.qty > 0)
    );
  }

  function removeFromCart(productId) {
    setCart((prev) => prev.filter((item) => item.product_id !== productId));
  }

  async function handleCheckout() {
    if (cart.length === 0 || isCheckingOut) return;
    if (!staffId) {
      setStatusMessage({
        type: 'error',
        text: 'Cashier profile not verified. Please click Retry or sign in again before completing a sale.',
      });
      return;
    }

    setIsCheckingOut(true);
    setStatusMessage(null);

    try {
      const totalAmount = parseFloat(
        cart.reduce((sum, item) => sum + Number(item.product_price) * item.qty, 0).toFixed(2)
      );

      const salePayload = {
        sale_date: getLocalDateString(),
        salesman_id: staffId,
        total_amount: totalAmount,
      };

      // 1. Create Receipt Header (with 23505 sequence fallback)
      let { data: saleData, error: saleError } = await supabase
        .from('Sales')
        .insert([salePayload])
        .select()
        .single();

      if (saleError && saleError.code === '23505') {
        const { data: maxRow } = await supabase
          .from('Sales')
          .select('sales_id')
          .order('sales_id', { ascending: false })
          .limit(1);

        const nextSalesId = (maxRow?.[0]?.sales_id || 0) + 1;
        const retry = await supabase
          .from('Sales')
          .insert([{ sales_id: nextSalesId, ...salePayload }])
          .select()
          .single();

        saleData = retry.data;
        saleError = retry.error;
      }

      if (saleError || !saleData) {
        throw saleError || new Error('Could not create receipt header.');
      }

      // 2. Create Receipt Line Items (with 23505 sequence fallback)
      const lineItems = cart.map((item) => ({
        sales_id: saleData.sales_id,
        product_id: item.product_id,
        quantity_sold: item.qty,
        subtotal: parseFloat((Number(item.product_price) * item.qty).toFixed(2)),
      }));

      let { error: listError } = await supabase.from('Sales_List').insert(lineItems);

      if (listError && listError.code === '23505') {
        const { data: maxListRow } = await supabase
          .from('Sales_List')
          .select('sales_list_id')
          .order('sales_list_id', { ascending: false })
          .limit(1);

        let nextListId = (maxListRow?.[0]?.sales_list_id || 0) + 1;
        const explicitItems = lineItems.map((item) => ({
          sales_list_id: nextListId++,
          ...item,
        }));

        const retryList = await supabase.from('Sales_List').insert(explicitItems);
        listError = retryList.error;
      }

      if (listError) throw listError;

      // 3. Deduct Stock (read latest stock from DB first to avoid stale overwrites)
      const cartProductIds = cart.map((item) => item.product_id);
      const { data: latestProducts, error: latestErr } = await supabase
        .from('Product')
        .select('product_id, current_stock')
        .in('product_id', cartProductIds);

      if (latestErr) throw latestErr;

      const latestStockMap = {};
      (latestProducts || []).forEach((p) => {
        latestStockMap[p.product_id] = Number(p.current_stock || 0);
      });

      const stockResults = await Promise.all(
        cart.map((item) => {
          const currentStock =
            latestStockMap[item.product_id] !== undefined
              ? latestStockMap[item.product_id]
              : Number(item.current_stock || 0);
          return supabase
            .from('Product')
            .update({ current_stock: Math.max(0, currentStock - item.qty) })
            .eq('product_id', item.product_id);
        })
      );

      const stockErr = stockResults.find((res) => res.error)?.error;
      if (stockErr) throw stockErr;

      const itemCount = cart.reduce((sum, item) => sum + item.qty, 0);
      setCart([]);
      await fetchProducts();
      mlFetch('/forecast-all?refresh=true').catch(() => {});
      setStatusMessage({
        type: 'success',
        text: `Sale #${saleData.sales_id} completed (${itemCount} item(s), Total: RM ${totalAmount.toFixed(2)}).`,
      });
    } catch (err) {
      console.error('POS checkout error:', err);
      setStatusMessage({
        type: 'error',
        text: `Checkout failed: ${err.message || 'Check Supabase permissions.'}`,
      });
    }

    setIsCheckingOut(false);
  }

  const filteredProducts = products.filter((p) =>
    p.product_name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const cartTotal = cart.reduce((sum, item) => sum + Number(item.product_price) * item.qty, 0);

  return (
    <div id="pos-page" className="page">
      {loadError && (
        <div className="alert alert-destructive" role="alert">
          <CircleAlert aria-hidden="true" />
          <div className="alert-body">Could not load POS catalog: {loadError}</div>
          <button type="button" className="btn btn-sm btn-outline" onClick={loadPOSData}>
            <RefreshCw aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {statusMessage && (
        <div
          id="pos-status-banner"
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
          <span id="pos-status-text" className="alert-body">
            {statusMessage.text}
          </span>
          <button
            id="pos-status-close-btn"
            className="btn btn-ghost btn-icon btn-xs"
            type="button"
            aria-label="Dismiss message"
            onClick={() => setStatusMessage(null)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      )}

      <div id="pos-workspace">
        {/* Product Grid */}
        <div id="pos-catalog-card" className="card">
          <div id="pos-catalog-header" className="card-header">
            <div id="pos-catalog-heading">
              <div className="pos-heading-row">
                <h2 id="pos-catalog-title" className="card-title">POS catalog</h2>
                {staffName && <span className="badge badge-outline">Cashier: {staffName}</span>}
              </div>
              <p id="pos-catalog-subtitle" className="card-description">
                Select a product to add to the order
              </p>
            </div>
            <div className="input-with-icon pos-search-wrap">
              <Search aria-hidden="true" />
              <input
                id="pos-search-input"
                className="input"
                type="text"
                aria-label="Search products"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search products…"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="state">Loading catalog…</div>
          ) : filteredProducts.length === 0 ? (
            <div className="state">
              {loadError ? 'Catalog unavailable.' : 'No products match your search.'}
            </div>
          ) : (
            <div id="pos-product-grid">
              {filteredProducts.map((p) => {
                const outOfStock = p.current_stock <= 0;
                const isLow = p.current_stock < p.reorder_level;
                return (
                  <button
                    key={p.product_id}
                    type="button"
                    disabled={outOfStock}
                    onClick={() => addToCart(p)}
                    className={`pos-product-card${outOfStock ? ' is-out-of-stock' : ''}`}
                  >
                    <div className="pos-product-name">{p.product_name}</div>
                    <div className="pos-product-meta">
                      <strong className="tabular">RM {Number(p.product_price).toFixed(2)}</strong>
                      <span
                        className={`badge ${
                          outOfStock
                            ? 'badge-destructive'
                            : isLow
                            ? 'badge-warning'
                            : 'badge-secondary'
                        }`}
                      >
                        {outOfStock ? 'Out of stock' : `${p.current_stock} left`}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Shopping Cart */}
        <div id="pos-cart-card" className="card">
          <div id="pos-cart-header" className="card-header">
            <h2 id="pos-cart-title" className="card-title">Current order</h2>
            {cart.length > 0 && (
              <button
                id="pos-clear-cart-btn"
                className="btn btn-xs btn-ghost"
                type="button"
                disabled={isCheckingOut}
                onClick={() => setCart([])}
              >
                Clear cart
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <div id="pos-cart-empty" className="state">
              <ShoppingCart aria-hidden="true" />
              <span>Select items from the catalog to start a sale.</span>
            </div>
          ) : (
            <div id="pos-cart-items">
              {cart.map((item) => (
                <div key={item.product_id} className="pos-cart-item">
                  <div className="pos-cart-item-top">
                    <span className="pos-cart-item-name">{item.product_name}</span>
                    <strong className="pos-cart-item-subtotal tabular">
                      RM {(Number(item.product_price) * item.qty).toFixed(2)}
                    </strong>
                  </div>

                  <div className="pos-cart-item-controls">
                    <div className="pos-qty-group">
                      <button
                        type="button"
                        className="btn btn-xs btn-outline btn-icon pos-qty-btn"
                        aria-label={`Decrease quantity for ${item.product_name}`}
                        onClick={() => updateCartQty(item.product_id, -1)}
                      >
                        <Minus aria-hidden="true" />
                      </button>
                      <span className="pos-qty-value tabular">{item.qty}</span>
                      <button
                        type="button"
                        className="btn btn-xs btn-outline btn-icon pos-qty-btn"
                        aria-label={`Increase quantity for ${item.product_name}`}
                        onClick={() => updateCartQty(item.product_id, 1)}
                      >
                        <Plus aria-hidden="true" />
                      </button>
                    </div>

                    <button
                      type="button"
                      className="btn btn-xs btn-ghost pos-remove-item-btn"
                      aria-label={`Remove ${item.product_name}`}
                      onClick={() => removeFromCart(item.product_id)}
                    >
                      <Trash2 aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              ))}

              <div id="pos-cart-total-row">
                <span id="pos-cart-total-label">Total</span>
                <span id="pos-cart-total-value" className="tabular">
                  RM {cartTotal.toFixed(2)}
                </span>
              </div>

              <button
                id="pos-checkout-btn"
                className="btn btn-lg btn-block"
                type="button"
                disabled={isCheckingOut}
                onClick={handleCheckout}
              >
                {isCheckingOut ? 'Processing sale…' : 'Complete sale'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}