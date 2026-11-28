import { useState, useEffect } from 'react';
import { supabase } from './supabase';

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
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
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
          color: statusMessage.type === 'success' ? '#166534' : '#991b1b',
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

      <div style={{ display: 'flex', gap: '20px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {/* Product Grid */}
        <div style={{
          flex: '2 1 520px',
          background: 'var(--bg-card)',
          padding: '20px',
          borderRadius: '8px',
          border: '1px solid var(--border-color)',
        }}>
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '12px',
            flexWrap: 'wrap',
            marginBottom: '16px',
          }}>
            <div>
              <h2 style={{ margin: '0 0 2px 0', color: 'var(--text-primary)' }}>POS Catalog</h2>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Click any product to add to order{staffName ? ` · Cashier: ${staffName}` : ''}
              </div>
            </div>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search products..."
              style={{
                minWidth: '220px',
                padding: '8px 12px',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                fontSize: '13px',
              }}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '12px' }}>
            {filteredProducts.map((p) => {
              const outOfStock = p.current_stock <= 0;
              const isLow = p.current_stock < p.reorder_level;
              return (
                <button
                  key={p.product_id}
                  type="button"
                  disabled={outOfStock}
                  onClick={() => addToCart(p)}
                  style={{
                    textAlign: 'left',
                    border: '1px solid var(--border-color)',
                    background: 'var(--bg-subtle)',
                    color: 'var(--text-primary)',
                    padding: '12px',
                    borderRadius: '8px',
                    cursor: outOfStock ? 'not-allowed' : 'pointer',
                    opacity: outOfStock ? 0.5 : 1,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '8px',
                  }}
                >
                  <div style={{ fontWeight: 600, fontSize: '14px', lineHeight: 1.3 }}>
                    {p.product_name}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '13px' }}>
                    <strong>RM {Number(p.product_price).toFixed(2)}</strong>
                    <span style={{
                      fontWeight: 'bold',
                      fontSize: '12px',
                      color: outOfStock || isLow ? '#dc2626' : '#16a34a',
                    }}>
                      {outOfStock ? 'Out of stock' : `${p.current_stock} left`}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Shopping Cart */}
        <div style={{
          flex: '1 1 300px',
          background: 'var(--bg-card)',
          padding: '20px',
          borderRadius: '8px',
          border: '1px solid var(--border-color)',
          position: 'sticky',
          top: '80px',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
            <h2 style={{ margin: 0, color: 'var(--text-primary)' }}>Current Order</h2>
            {cart.length > 0 && (
              <button
                type="button"
                disabled={isCheckingOut}
                onClick={() => setCart([])}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: '#dc2626',
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                }}
              >
                Clear Cart
              </button>
            )}
          </div>

          {cart.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: '14px', margin: '20px 0' }}>
              Cart is empty. Select items from the catalog to start a sale.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {cart.map((item) => (
                <div
                  key={item.product_id}
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '6px',
                    paddingBottom: '10px',
                    borderBottom: '1px solid var(--border-color)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '13px' }}>
                    <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{item.product_name}</span>
                    <strong style={{ whiteSpace: 'nowrap' }}>
                      RM {(Number(item.product_price) * item.qty).toFixed(2)}
                    </strong>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.product_id, -1)}
                        style={{
                          width: '26px',
                          height: '26px',
                          borderRadius: '5px',
                          border: '1px solid var(--border-color)',
                          background: 'var(--bg-subtle)',
                          color: 'var(--text-primary)',
                          cursor: 'pointer',
                          fontWeight: 'bold',
                        }}
                      >
                        −
                      </button>
                      <span style={{ minWidth: '24px', textAlign: 'center', fontSize: '13px', fontWeight: 600 }}>
                        {item.qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.product_id, 1)}
                        style={{
                          width: '26px',
                          height: '26px',
                          borderRadius: '5px',
                          border: '1px solid var(--border-color)',
                          background: 'var(--bg-subtle)',
                          color: 'var(--text-primary)',
                          cursor: 'pointer',
                          fontWeight: 'bold',
                        }}
                      >
                        +
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeFromCart(item.product_id)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: 'var(--text-muted)',
                        fontSize: '12px',
                        cursor: 'pointer',
                      }}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '4px' }}>
                <span style={{ fontSize: '15px', fontWeight: 600, color: 'var(--text-secondary)' }}>Total</span>
                <span style={{ fontSize: '20px', fontWeight: 'bold', color: 'var(--text-primary)' }}>
                  RM {cartTotal.toFixed(2)}
                </span>
              </div>

              <button
                type="button"
                disabled={isCheckingOut}
                onClick={handleCheckout}
                style={{
                  width: '100%',
                  padding: '12px',
                  background: '#0066cc',
                  color: 'white',
                  border: 'none',
                  borderRadius: '6px',
                  fontWeight: 'bold',
                  fontSize: '14px',
                  cursor: isCheckingOut ? 'not-allowed' : 'pointer',
                  opacity: isCheckingOut ? 0.7 : 1,
                }}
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