import { useState, useEffect } from 'react';
import { supabase } from './supabase';
import './POS.css';

// Local YYYY-MM-DD so late-night/early-morning MYT sales get the right date
function getLocalDateString() {
  return new Date().toLocaleDateString('en-CA');
}

export default function POS() {
  const [products, setProducts] = useState([]);
  const [cart, setCart] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [staffId, setStaffId] = useState(2);
  const [staffName, setStaffName] = useState('');
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);

  useEffect(() => {
    loadPOSData();
  }, []);

  async function loadPOSData() {
    const [prodRes, userRes] = await Promise.all([
      supabase.from('Product').select('*').order('product_name'),
      supabase.auth.getUser(),
    ]);

    if (prodRes.data) setProducts(prodRes.data);

    const email = userRes?.data?.user?.email;
    if (email) {
      const { data: staff } = await supabase
        .from('Salesman')
        .select('salesman_id, full_name')
        .eq('email', email)
        .single();
      if (staff) {
        setStaffId(staff.salesman_id);
        setStaffName(staff.full_name);
      }
    }
  }

  async function fetchProducts() {
    const { data } = await supabase
      .from('Product')
      .select('*')
      .order('product_name');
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
          item.product_id === product.product_id
            ? { ...item, qty: item.qty + 1 }
            : item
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

      // 3. Deduct Stock
      const stockResults = await Promise.all(
        cart.map((item) =>
          supabase
            .from('Product')
            .update({ current_stock: Math.max(0, Number(item.current_stock) - item.qty) })
            .eq('product_id', item.product_id)
        )
      );

      const stockErr = stockResults.find((res) => res.error)?.error;
      if (stockErr) throw stockErr;

      const itemCount = cart.reduce((sum, item) => sum + item.qty, 0);
      setCart([]);
      await fetchProducts();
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
    <div id="pos-page">
      {/* Feedback Banner */}
      {statusMessage && (
        <div
          id="pos-status-banner"
          className={`pos-status-banner is-${statusMessage.type}`}
        >
          <span id="pos-status-text">{statusMessage.text}</span>
          <button
            id="pos-status-close-btn"
            type="button"
            onClick={() => setStatusMessage(null)}
          >
            ✕
          </button>
        </div>
      )}

      <div id="pos-workspace">
        {/* Product Grid */}
        <div id="pos-catalog-card">
          <div id="pos-catalog-header">
            <div id="pos-catalog-heading">
              <h2 id="pos-catalog-title">POS Catalog</h2>
              <div id="pos-catalog-subtitle">
                Click any product to add to order{staffName ? ` · Cashier: ${staffName}` : ''}
              </div>
            </div>
            <input
              id="pos-search-input"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search products..."
            />
          </div>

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
                  <div className="pos-product-name">
                    {p.product_name}
                  </div>
                  <div className="pos-product-meta">
                    <strong>RM {Number(p.product_price).toFixed(2)}</strong>
                    <span className={`pos-product-stock ${outOfStock || isLow ? 'is-low' : 'is-ok'}`}>
                      {outOfStock ? 'Out of stock' : `${p.current_stock} left`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Shopping Cart */}
        <div id="pos-cart-card">
          <div id="pos-cart-header">
            <h2 id="pos-cart-title">Current Order</h2>
            {cart.length > 0 && (
              <button
                id="pos-clear-cart-btn"
                type="button"
                disabled={isCheckingOut}
                onClick={() => setCart([])}
              >
                Clear Cart
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <p id="pos-cart-empty">
              Cart is empty. Select items from the catalog to start a sale.
            </p>
          ) : (
            <div id="pos-cart-items">
              {cart.map((item) => (
                <div
                  key={item.product_id}
                  className="pos-cart-item"
                >
                  <div className="pos-cart-item-top">
                    <span className="pos-cart-item-name">{item.product_name}</span>
                    <strong className="pos-cart-item-subtotal">
                      RM {(Number(item.product_price) * item.qty).toFixed(2)}
                    </strong>
                  </div>

                  <div className="pos-cart-item-controls">
                    <div className="pos-qty-group">
                      <button
                        type="button"
                        className="pos-qty-btn"
                        onClick={() => updateCartQty(item.product_id, -1)}
                      >
                        −
                      </button>
                      <span className="pos-qty-value">
                        {item.qty}
                      </span>
                      <button
                        type="button"
                        className="pos-qty-btn"
                        onClick={() => updateCartQty(item.product_id, 1)}
                      >
                        +
                      </button>
                    </div>

                    <button
                      type="button"
                      className="pos-remove-item-btn"
                      onClick={() => removeFromCart(item.product_id)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}

              <div id="pos-cart-total-row">
                <span id="pos-cart-total-label">Total</span>
                <span id="pos-cart-total-value">
                  RM {cartTotal.toFixed(2)}
                </span>
              </div>

              <button
                id="pos-checkout-btn"
                type="button"
                disabled={isCheckingOut}
                onClick={handleCheckout}
              >
                {isCheckingOut ? 'Processing Sale...' : 'Complete Sale'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}