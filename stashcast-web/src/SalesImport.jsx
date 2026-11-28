import { useState, useEffect, useRef, Fragment } from 'react';
import { supabase } from './supabase';

const PAGE_SIZE = 15;

// Handles quoted CSV values (e.g. "Product, Special") cleanly
function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

// Accepts YYYY-MM-DD, DD/MM/YYYY, or DD-MM-YYYY and returns YYYY-MM-DD
function normalizeDate(raw) {
  const val = String(raw || '').trim();
  let year, month, day;

  const isoMatch = val.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  const dmyMatch = val.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);

  if (isoMatch) {
    year = parseInt(isoMatch[1], 10);
    month = parseInt(isoMatch[2], 10);
    day = parseInt(isoMatch[3], 10);
  } else if (dmyMatch) {
    day = parseInt(dmyMatch[1], 10);
    month = parseInt(dmyMatch[2], 10);
    year = parseInt(dmyMatch[3], 10);
  } else {
    return null;
  }

  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return null;
  }

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export default function SalesImport() {
  const [products, setProducts] = useState([]);
  const [staffMap, setStaffMap] = useState({});
  const [managerId, setManagerId] = useState(1);

  // CSV Upload & Duplicate Check States
  const [fileName, setFileName] = useState('');
  const [parsedRows, setParsedRows] = useState([]);
  const [existingDates, setExistingDates] = useState(new Set());
  const [isCheckingDuplicates, setIsCheckingDuplicates] = useState(false);
  const [skipDuplicateDates, setSkipDuplicateDates] = useState(true);
  const [deductStock, setDeductStock] = useState(false);

  // Full Sales History & Expandable Line Items States
  const [salesHistory, setSalesHistory] = useState([]);
  const [totalSalesCount, setTotalSalesCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [filterFromDate, setFilterFromDate] = useState('');
  const [filterToDate, setFilterToDate] = useState('');
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [expandedSaleId, setExpandedSaleId] = useState(null);
  const [saleItemsCache, setSaleItemsCache] = useState({});
  const [loadingItemsId, setLoadingItemsId] = useState(null);

  const [isLoading, setIsLoading] = useState(true);
  const [isImporting, setIsImporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);

  const fileInputRef = useRef(null);

  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    fetchSalesHistory(currentPage, filterFromDate, filterToDate);
  }, [currentPage, filterFromDate, filterToDate]);

  async function loadInitialData() {
    setIsLoading(true);
    const [prodRes, staffRes, userRes] = await Promise.all([
      supabase.from('Product').select('product_id, product_name, product_price, current_stock').order('product_name'),
      supabase.from('Salesman').select('salesman_id, full_name, email, role'),
      supabase.auth.getUser()
    ]);

    if (prodRes.data) setProducts(prodRes.data);

    if (staffRes.data) {
      const lookup = {};
      staffRes.data.forEach((s) => {
        lookup[s.salesman_id] = s.full_name;
      });
      setStaffMap(lookup);

      const email = userRes?.data?.user?.email;
      const matched = staffRes.data.find((s) => s.email === email);
      if (matched?.salesman_id) setManagerId(matched.salesman_id);
    }

    setIsLoading(false);
  }

  // --- FETCH PAGINATED & FILTERED SALES HISTORY ---
  async function fetchSalesHistory(page, fromDate, toDate) {
    setIsLoadingHistory(true);
    const fromIdx = (page - 1) * PAGE_SIZE;
    const toIdx = fromIdx + PAGE_SIZE - 1;

    let query = supabase
      .from('Sales')
      .select('sales_id, sale_date, total_amount, salesman_id', { count: 'exact' })
      .order('sale_date', { ascending: false })
      .order('sales_id', { ascending: false })
      .range(fromIdx, toIdx);

    if (fromDate) query = query.gte('sale_date', fromDate);
    if (toDate) query = query.lte('sale_date', toDate);

    const { data, count, error } = await query;
    if (!error) {
      setSalesHistory(data || []);
      setTotalSalesCount(count || 0);
    }
    setIsLoadingHistory(false);
  }

  // --- EXPAND A SALE RECORD TO VIEW FULL SALES_LIST LINE ITEMS ---
  async function handleToggleSaleItems(salesId) {
    if (expandedSaleId === salesId) {
      setExpandedSaleId(null);
      return;
    }

    setExpandedSaleId(salesId);

    // Use cached line items if already loaded
    if (saleItemsCache[salesId]) return;

    setLoadingItemsId(salesId);
    const { data, error } = await supabase
      .from('Sales_List')
      .select('sales_list_id, quantity_sold, subtotal, Product(product_name, product_price)')
      .eq('sales_id', salesId)
      .order('sales_list_id');

    if (!error) {
      setSaleItemsCache((prev) => ({ ...prev, [salesId]: data || [] }));
    }
    setLoadingItemsId(null);
  }

  // --- 1. DOWNLOAD READY-TO-TEST CSV TEMPLATE ---
  function handleDownloadTemplate() {
    const today = new Date();
    const fmt = (offsetDays) => {
      const d = new Date(today);
      d.setDate(d.getDate() - offsetDays);
      return d.toISOString().slice(0, 10);
    };

    const sampleProducts = products.slice(0, 4);
    const rows = ['sale_date,product_name,quantity_sold'];

    if (sampleProducts.length > 0) {
      sampleProducts.forEach((p, idx) => {
        const safeName = p.product_name.includes(',') ? `"${p.product_name}"` : p.product_name;
        rows.push(`${fmt(idx % 2)},${safeName},${10 + idx * 5}`);
      });
    } else {
      rows.push(`${fmt(1)},Mineral Water 500ml,25`);
      rows.push(`${fmt(1)},White Sandwich Bread 400g,18`);
    }

    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'stashcast_sales_template.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  // --- CHECK WHICH DATES IN THE CSV ALREADY EXIST IN SUPABASE ---
  async function checkExistingDatesInDB(uniqueDates) {
    if (uniqueDates.length === 0) return new Set();
    const foundDates = new Set();

    // Query in chunks of 100 dates so it works even for multi-year CSV files
    const CHUNK_SIZE = 100;
    for (let i = 0; i < uniqueDates.length; i += CHUNK_SIZE) {
      const chunk = uniqueDates.slice(i, i + CHUNK_SIZE);
      const { data } = await supabase
        .from('Sales')
        .select('sale_date')
        .in('sale_date', chunk);

      (data || []).forEach((row) => {
        if (row.sale_date) foundDates.add(row.sale_date);
      });
    }

    return foundDates;
  }

  // --- 2. PARSE, VALIDATE & CHECK DUPLICATES ---
  function handleFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    setStatusMessage(null);
    setFileName(file.name);
    setExistingDates(new Set());

    const reader = new FileReader();
    reader.onload = async (event) => {
      const rawText = String(event.target?.result || '').replace(/^\uFEFF/, '');
      const lines = rawText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);

      if (lines.length < 2) {
        setParsedRows([]);
        setStatusMessage({ type: 'error', text: 'CSV file must have a header row and at least one sales row.' });
        return;
      }

      const headers = parseCSVLine(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
      const dateIdx = headers.findIndex((h) => ['sale_date', 'date', 'transaction_date'].includes(h));
      const prodIdx = headers.findIndex((h) => ['product_name', 'product', 'item', 'item_name'].includes(h));
      const qtyIdx = headers.findIndex((h) => ['quantity_sold', 'quantity', 'qty'].includes(h));

      if (dateIdx === -1 || prodIdx === -1 || qtyIdx === -1) {
        setParsedRows([]);
        setStatusMessage({
          type: 'error',
          text: 'Missing required columns. Your CSV header must include: sale_date, product_name, quantity_sold.'
        });
        return;
      }

      const productMap = {};
      products.forEach((p) => {
        productMap[p.product_name.trim().toLowerCase()] = p;
      });

      const validated = lines.slice(1).map((line, index) => {
        const cols = parseCSVLine(line);
        const rawDate = cols[dateIdx] || '';
        const rawProduct = cols[prodIdx] || '';
        const rawQty = cols[qtyIdx] || '';

        const errors = [];
        const cleanDate = normalizeDate(rawDate);
        if (!cleanDate) errors.push('Invalid date');

        const matchedProduct = productMap[rawProduct.trim().toLowerCase()];
        if (!matchedProduct) errors.push('Product not found in catalog');

        const qty = parseInt(rawQty, 10);
        if (isNaN(qty) || qty <= 0 || String(qty) !== rawQty.trim()) {
          errors.push('Quantity must be a whole number > 0');
        }

        const unitPrice = matchedProduct ? Number(matchedProduct.product_price || 0) : 0;
        const subtotal = errors.length === 0 ? parseFloat((qty * unitPrice).toFixed(2)) : 0;

        return {
          rowNumber: index + 2,
          rawDate,
          sale_date: cleanDate,
          product_name: matchedProduct ? matchedProduct.product_name : rawProduct,
          product_id: matchedProduct ? matchedProduct.product_id : null,
          quantity_sold: isNaN(qty) ? rawQty : qty,
          unit_price: unitPrice,
          subtotal,
          isValid: errors.length === 0,
          errorText: errors.join('; ')
        };
      });

      setParsedRows(validated);

      // Check Supabase for any sale dates that already exist
      const uniqueValidDates = [...new Set(validated.filter((r) => r.sale_date).map((r) => r.sale_date))];
      setIsCheckingDuplicates(true);
      const duplicatesFound = await checkExistingDatesInDB(uniqueValidDates);
      setExistingDates(duplicatesFound);
      setIsCheckingDuplicates(false);
    };

    reader.readAsText(file);
  }

  function handleClearFile() {
    setFileName('');
    setParsedRows([]);
    setExistingDates(new Set());
    setStatusMessage(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  // --- COMPUTE EFFECTIVE IMPORTABLE ROWS ---
  const rowsWithStatus = parsedRows.map((row) => {
    const isDuplicateDate = Boolean(row.sale_date && existingDates.has(row.sale_date));
    const willSkipAsDuplicate = row.isValid && isDuplicateDate && skipDuplicateDates;
    const willImport = row.isValid && !willSkipAsDuplicate;
    return { ...row, isDuplicateDate, willSkipAsDuplicate, willImport };
  });

  const rowsToImport = rowsWithStatus.filter((r) => r.willImport);
  const skippedDuplicateRows = rowsWithStatus.filter((r) => r.willSkipAsDuplicate);
  const invalidRows = rowsWithStatus.filter((r) => !r.isValid);
  const uniqueImportDatesCount = new Set(rowsToImport.map((r) => r.sale_date)).size;
  const previewRevenue = rowsToImport.reduce((sum, r) => sum + r.subtotal, 0);

  // --- 3. SAVE IMPORTABLE ROWS TO SUPABASE (Sales + Sales_List) ---
  async function handleConfirmImport() {
    if (rowsToImport.length === 0) return;

    setIsImporting(true);
    setStatusMessage(null);

    try {
      const groupedByDate = {};
      rowsToImport.forEach((row) => {
        if (!groupedByDate[row.sale_date]) {
          groupedByDate[row.sale_date] = [];
        }
        groupedByDate[row.sale_date].push(row);
      });

      const saleDates = Object.keys(groupedByDate).sort();
      const salesPayloads = saleDates.map((d) => {
        const dayTotal = groupedByDate[d].reduce((sum, r) => sum + r.subtotal, 0);
        return {
          sale_date: d,
          salesman_id: managerId,
          total_amount: parseFloat(dayTotal.toFixed(2))
        };
      });

      // Insert into Sales (with sequence fallback)
      let { data: salesData, error: salesError } = await supabase
        .from('Sales')
        .insert(salesPayloads)
        .select('sales_id, sale_date');

      if (salesError && salesError.code === '23505') {
        const { data: maxRow } = await supabase
          .from('Sales')
          .select('sales_id')
          .order('sales_id', { ascending: false })
          .limit(1);

        const startSalesId = (maxRow?.[0]?.sales_id || 0) + 1;
        const explicitSalesPayloads = salesPayloads.map((p, idx) => ({
          sales_id: startSalesId + idx,
          ...p
        }));

        const retry = await supabase
          .from('Sales')
          .insert(explicitSalesPayloads)
          .select('sales_id, sale_date');

        salesData = retry.data;
        salesError = retry.error;
      }

      if (salesError) throw salesError;
      const insertedSales = salesData || [];

      const dateToSalesId = {};
      insertedSales.forEach((s) => {
        dateToSalesId[s.sale_date] = s.sales_id;
      });

      const salesListPayloads = rowsToImport.map((row) => ({
        sales_id: dateToSalesId[row.sale_date],
        product_id: row.product_id,
        quantity_sold: row.quantity_sold,
        subtotal: row.subtotal
      }));

      // Insert Sales_List in chunks of 500 (with sequence fallback)
      const CHUNK_SIZE = 500;
      let needsExplicitListIds = false;
      let nextListId = 1;

      for (let i = 0; i < salesListPayloads.length; i += CHUNK_SIZE) {
        const chunk = salesListPayloads.slice(i, i + CHUNK_SIZE);

        if (!needsExplicitListIds) {
          const { error: listErr } = await supabase.from('Sales_List').insert(chunk);
          if (listErr && listErr.code === '23505') {
            needsExplicitListIds = true;
            const { data: maxListRow } = await supabase
              .from('Sales_List')
              .select('sales_list_id')
              .order('sales_list_id', { ascending: false })
              .limit(1);
            nextListId = (maxListRow?.[0]?.sales_list_id || 0) + 1;
          } else if (listErr) {
            throw listErr;
          }
        }

        if (needsExplicitListIds) {
          const explicitChunk = chunk.map((item) => ({
            sales_list_id: nextListId++,
            ...item
          }));
          const { error: retryListErr } = await supabase.from('Sales_List').insert(explicitChunk);
          if (retryListErr) throw retryListErr;
        }
      }

      // Optional: Deduct imported quantities from live stock
      if (deductStock) {
        const qtyByProductId = {};
        rowsToImport.forEach((row) => {
          qtyByProductId[row.product_id] = (qtyByProductId[row.product_id] || 0) + row.quantity_sold;
        });

        await Promise.all(
          Object.entries(qtyByProductId).map(([pid, deductedQty]) => {
            const prod = products.find((p) => String(p.product_id) === String(pid));
            const current = Number(prod?.current_stock || 0);
            const newStock = Math.max(0, current - deductedQty);
            return supabase
              .from('Product')
              .update({ current_stock: newStock })
              .eq('product_id', Number(pid));
          })
        );
      }

      const importedCount = rowsToImport.length;
      const skippedCount = skippedDuplicateRows.length;
      const importedRevenue = previewRevenue;

      handleClearFile();
      setSaleItemsCache({});
      setExpandedSaleId(null);
      setCurrentPage(1);
      await loadInitialData();
      await fetchSalesHistory(1, filterFromDate, filterToDate);

      setStatusMessage({
        type: 'success',
        text: `Imported ${importedCount} sales line items across ${saleDates.length} day(s) (RM ${importedRevenue.toFixed(2)})${
          skippedCount > 0 ? `. Skipped ${skippedCount} duplicate-date row(s)` : ''
        }${deductStock ? ' and updated live stock' : ''}.`
      });
    } catch (err) {
      console.error('Sales import error:', err);
      setStatusMessage({
        type: 'error',
        text: `Import failed: ${err.message || 'Check Supabase table permissions for Sales and Sales_List.'}`
      });
    }

    setIsImporting(false);
  }

  const totalPages = Math.max(1, Math.ceil(totalSalesCount / PAGE_SIZE));

  if (isLoading) {
    return (
      <div style={{ background: 'white', padding: '24px', borderRadius: '8px', border: '1px solid #e2e8f0', color: '#64748b' }}>
        Loading sales records workspace...
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* Header + Template Download */}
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
          <h2 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>Sales Records & CSV Import</h2>
          <p style={{ margin: 0, fontSize: '14px', color: '#64748b' }}>
            Upload missing or external POS sales records (<code>sale_date, product_name, quantity_sold</code>) and inspect full daily sales line items.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadTemplate}
          style={{
            padding: '9px 14px',
            background: 'white',
            color: '#4f46e5',
            border: '1px solid #c7d2fe',
            borderRadius: '6px',
            fontWeight: 'bold',
            fontSize: '13px',
            cursor: 'pointer'
          }}
        >
          Download Sample CSV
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

      {/* Section 1: CSV Upload & Duplicate Protection */}
      <div style={{
        background: 'white',
        padding: '24px',
        borderRadius: '8px',
        border: '1px solid #e2e8f0',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px'
      }}>
        <div style={{
          border: '2px dashed #cbd5e1',
          borderRadius: '8px',
          padding: '26px 20px',
          textAlign: 'center',
          background: '#f8fafc'
        }}>
          <div style={{ fontSize: '15px', fontWeight: 600, color: '#0f172a', marginBottom: '6px' }}>
            {fileName ? `Selected file: ${fileName}` : 'Choose a Sales CSV file to upload'}
          </div>
          <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '14px' }}>
            Required columns: <strong>sale_date</strong> (YYYY-MM-DD or DD/MM/YYYY), <strong>product_name</strong>, <strong>quantity_sold</strong>
          </div>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
              style={{ fontSize: '13px' }}
            />
            {fileName && (
              <button
                type="button"
                onClick={handleClearFile}
                disabled={isImporting}
                style={{
                  padding: '5px 10px',
                  background: 'white',
                  border: '1px solid #cbd5e1',
                  borderRadius: '5px',
                  fontSize: '12px',
                  cursor: 'pointer'
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Import Options */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '12px' }}>
          <label style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px',
            fontSize: '13px',
            color: '#334155',
            cursor: 'pointer',
            background: '#f8fafc',
            padding: '12px 14px',
            borderRadius: '6px',
            border: '1px solid #e2e8f0'
          }}>
            <input
              type="checkbox"
              checked={skipDuplicateDates}
              onChange={(e) => setSkipDuplicateDates(e.target.checked)}
              style={{ marginTop: '2px' }}
            />
            <span>
              <strong>Skip dates already in database (Recommended)</strong>
              <br />
              <span style={{ color: '#64748b', fontSize: '12px' }}>
                Prevents double-counting when uploading files that overlap with existing sales dates. Only missing dates will be added.
              </span>
            </span>
          </label>

          <label style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px',
            fontSize: '13px',
            color: '#334155',
            cursor: 'pointer',
            background: '#f8fafc',
            padding: '12px 14px',
            borderRadius: '6px',
            border: '1px solid #e2e8f0'
          }}>
            <input
              type="checkbox"
              checked={deductStock}
              onChange={(e) => setDeductStock(e.target.checked)}
              style={{ marginTop: '2px' }}
            />
            <span>
              <strong>Also deduct imported quantities from live stock</strong>
              <br />
              <span style={{ color: '#64748b', fontSize: '12px' }}>
                Leave unchecked when backfilling past missing weeks. Check only for brand-new sales not yet subtracted from shelf stock.
              </span>
            </span>
          </label>
        </div>

        {/* Preview & Validation Results */}
        {isCheckingDuplicates ? (
          <p style={{ color: '#64748b', fontSize: '14px', margin: '8px 0' }}>
            Checking uploaded dates against existing Supabase sales records...
          </p>
        ) : parsedRows.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginTop: '4px' }}>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: '12px'
            }}>
              <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', padding: '12px', borderRadius: '6px' }}>
                <div style={{ fontSize: '11px', color: '#15803d', fontWeight: 600, textTransform: 'uppercase' }}>Ready to Import</div>
                <div style={{ fontSize: '22px', fontWeight: 'bold', color: '#166534', marginTop: '2px' }}>{rowsToImport.length}</div>
                <div style={{ fontSize: '11px', color: '#15803d' }}>Across {uniqueImportDatesCount} date(s)</div>
              </div>

              <div style={{
                background: skippedDuplicateRows.length > 0 ? '#fffbeb' : '#f8fafc',
                border: `1px solid ${skippedDuplicateRows.length > 0 ? '#fde68a' : '#e2e8f0'}`,
                padding: '12px',
                borderRadius: '6px'
              }}>
                <div style={{ fontSize: '11px', color: skippedDuplicateRows.length > 0 ? '#b45309' : '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>
                  Duplicate Dates Skipped
                </div>
                <div style={{ fontSize: '22px', fontWeight: 'bold', color: skippedDuplicateRows.length > 0 ? '#b45309' : '#0f172a', marginTop: '2px' }}>
                  {skippedDuplicateRows.length}
                </div>
                <div style={{ fontSize: '11px', color: '#64748b' }}>
                  {existingDates.size} existing date(s) detected
                </div>
              </div>

              <div style={{
                background: invalidRows.length > 0 ? '#fef2f2' : '#f8fafc',
                border: `1px solid ${invalidRows.length > 0 ? '#fecaca' : '#e2e8f0'}`,
                padding: '12px',
                borderRadius: '6px'
              }}>
                <div style={{ fontSize: '11px', color: invalidRows.length > 0 ? '#b91c1c' : '#64748b', fontWeight: 600, textTransform: 'uppercase' }}>
                  Invalid Rows
                </div>
                <div style={{ fontSize: '22px', fontWeight: 'bold', color: invalidRows.length > 0 ? '#dc2626' : '#0f172a', marginTop: '2px' }}>
                  {invalidRows.length}
                </div>
              </div>

              <div style={{ background: '#eef2ff', border: '1px solid #c7d2fe', padding: '12px', borderRadius: '6px' }}>
                <div style={{ fontSize: '11px', color: '#4338ca', fontWeight: 600, textTransform: 'uppercase' }}>Est. Revenue</div>
                <div style={{ fontSize: '22px', fontWeight: 'bold', color: '#3730a3', marginTop: '2px' }}>
                  RM {previewRevenue.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
              </div>
            </div>

            {/* Preview Table */}
            <div style={{ overflowX: 'auto', border: '1px solid #e2e8f0', borderRadius: '6px', maxHeight: '300px', overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', position: 'sticky', top: 0 }}>
                    <th style={{ padding: '9px 12px', color: '#475569' }}>Row</th>
                    <th style={{ padding: '9px 12px', color: '#475569' }}>Sale Date</th>
                    <th style={{ padding: '9px 12px', color: '#475569' }}>Product</th>
                    <th style={{ padding: '9px 12px', color: '#475569' }}>Qty</th>
                    <th style={{ padding: '9px 12px', color: '#475569' }}>Est. Subtotal</th>
                    <th style={{ padding: '9px 12px', color: '#475569' }}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rowsWithStatus.slice(0, 50).map((row) => (
                    <tr
                      key={row.rowNumber}
                      style={{
                        borderBottom: '1px solid #f1f5f9',
                        background: !row.isValid
                          ? '#fef2f2'
                          : row.willSkipAsDuplicate
                          ? '#fffbeb'
                          : 'white'
                      }}
                    >
                      <td style={{ padding: '8px 12px', color: '#64748b' }}>#{row.rowNumber}</td>
                      <td style={{ padding: '8px 12px' }}>{row.sale_date || row.rawDate}</td>
                      <td style={{ padding: '8px 12px', fontWeight: 500 }}>{row.product_name || '—'}</td>
                      <td style={{ padding: '8px 12px' }}>{row.quantity_sold}</td>
                      <td style={{ padding: '8px 12px' }}>
                        {row.isValid ? `RM ${row.subtotal.toFixed(2)}` : '—'}
                      </td>
                      <td style={{ padding: '8px 12px' }}>
                        {!row.isValid ? (
                          <span style={{ color: '#b91c1c', fontWeight: 'bold', fontSize: '12px' }}>{row.errorText}</span>
                        ) : row.willSkipAsDuplicate ? (
                          <span style={{ color: '#b45309', fontWeight: 'bold', fontSize: '12px' }}>Date already exists (Skipped)</span>
                        ) : row.isDuplicateDate ? (
                          <span style={{ color: '#4f46e5', fontWeight: 'bold', fontSize: '12px' }}>Date exists (Will add)</span>
                        ) : (
                          <span style={{ color: '#15803d', fontWeight: 'bold', fontSize: '12px' }}>Ready</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {rowsWithStatus.length > 50 && (
              <div style={{ fontSize: '12px', color: '#64748b' }}>
                Showing first 50 rows of {rowsWithStatus.length}. All {rowsToImport.length} eligible row(s) will be imported.
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                disabled={isImporting}
                onClick={handleClearFile}
                style={{
                  padding: '10px 16px',
                  background: 'white',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  cursor: 'pointer'
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isImporting || rowsToImport.length === 0}
                onClick={handleConfirmImport}
                style={{
                  padding: '10px 18px',
                  background: rowsToImport.length > 0 ? '#4f46e5' : '#cbd5e1',
                  color: 'white',
                  border: 'none',
                  borderRadius: '6px',
                  fontWeight: 'bold',
                  cursor: rowsToImport.length > 0 && !isImporting ? 'pointer' : 'not-allowed'
                }}
              >
                {isImporting ? 'Importing to Supabase...' : `Import ${rowsToImport.length} Row(s)`}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Section 2: Full Sales History with Date Filter, Pagination & Expandable Line Items */}
      <div style={{ background: 'white', padding: '24px', borderRadius: '8px', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h3 style={{ margin: '0 0 4px 0', color: '#0f172a' }}>Full Sales History ({totalSalesCount} records)</h3>
            <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>
              Click <strong>View Items</strong> on any date to inspect the complete product breakdown from <code>Sales_List</code>.
            </p>
          </div>

          {/* Date Range Filters */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <label style={{ fontSize: '12px', color: '#475569' }}>
              From:{' '}
              <input
                type="date"
                value={filterFromDate}
                onChange={(e) => {
                  setFilterFromDate(e.target.value);
                  setCurrentPage(1);
                }}
                style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px' }}
              />
            </label>
            <label style={{ fontSize: '12px', color: '#475569' }}>
              To:{' '}
              <input
                type="date"
                value={filterToDate}
                onChange={(e) => {
                  setFilterToDate(e.target.value);
                  setCurrentPage(1);
                }}
                style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '13px' }}
              />
            </label>
            {(filterFromDate || filterToDate) && (
              <button
                type="button"
                onClick={() => {
                  setFilterFromDate('');
                  setFilterToDate('');
                  setCurrentPage(1);
                }}
                style={{
                  padding: '6px 10px',
                  background: '#f1f5f9',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  fontSize: '12px',
                  cursor: 'pointer'
                }}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {isLoadingHistory ? (
          <p style={{ color: '#64748b', fontSize: '14px', padding: '16px 0' }}>Loading sales history...</p>
        ) : salesHistory.length === 0 ? (
          <p style={{ color: '#64748b', fontSize: '14px', padding: '16px 0' }}>
            No sales records found for the selected date range.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '14px' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Sales ID</th>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Sale Date</th>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Recorded By</th>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Total Amount</th>
                  <th style={{ padding: '10px 12px', color: '#475569' }}>Details</th>
                </tr>
              </thead>
              <tbody>
                {salesHistory.map((s) => {
                  const isExpanded = expandedSaleId === s.sales_id;
                  const lineItems = saleItemsCache[s.sales_id] || [];
                  const isLoadingItems = loadingItemsId === s.sales_id;

                  return (
                    <Fragment key={s.sales_id}>
                      <tr style={{ borderBottom: '1px solid #f1f5f9', background: isExpanded ? '#f8fafc' : 'white' }}>
                        <td style={{ padding: '10px 12px', color: '#64748b' }}>#{s.sales_id}</td>
                        <td style={{ padding: '10px 12px', fontWeight: 600, color: '#0f172a' }}>{s.sale_date}</td>
                        <td style={{ padding: '10px 12px', color: '#475569' }}>
                          {staffMap[s.salesman_id] || `Staff #${s.salesman_id}`}
                        </td>
                        <td style={{ padding: '10px 12px', fontWeight: 'bold', color: '#0f172a' }}>
                          RM {Number(s.total_amount || 0).toFixed(2)}
                        </td>
                        <td style={{ padding: '10px 12px' }}>
                          <button
                            type="button"
                            onClick={() => handleToggleSaleItems(s.sales_id)}
                            style={{
                              padding: '5px 11px',
                              background: isExpanded ? '#4f46e5' : 'white',
                              color: isExpanded ? 'white' : '#4f46e5',
                              border: '1px solid #c7d2fe',
                              borderRadius: '5px',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: 'pointer'
                            }}
                          >
                            {isExpanded ? 'Hide Items' : 'View Items'}
                          </button>
                        </td>
                      </tr>

                      {/* Expandable Full Sales_List Breakdown */}
                      {isExpanded && (
                        <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
                          <td colSpan={5} style={{ padding: '14px 20px' }}>
                            {isLoadingItems ? (
                              <div style={{ fontSize: '13px', color: '#64748b' }}>Loading line items...</div>
                            ) : lineItems.length === 0 ? (
                              <div style={{ fontSize: '13px', color: '#64748b' }}>No line items recorded for this sale.</div>
                            ) : (
                              <div>
                                <div style={{ fontSize: '12px', fontWeight: 'bold', color: '#475569', marginBottom: '8px' }}>
                                  LINE ITEMS FOR SALE #{s.sales_id} ({s.sale_date}) — {lineItems.length} PRODUCT(S)
                                </div>
                                <div style={{ maxHeight: '280px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '6px' }}>
                                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', background: 'white' }}>
                                    <thead>
                                      <tr style={{ background: '#f1f5f9', position: 'sticky', top: 0 }}>
                                        <th style={{ padding: '8px 12px', textAlign: 'left' }}>Product</th>
                                        <th style={{ padding: '8px 12px', textAlign: 'left' }}>Qty Sold</th>
                                        <th style={{ padding: '8px 12px', textAlign: 'left' }}>Unit Price</th>
                                        <th style={{ padding: '8px 12px', textAlign: 'left' }}>Subtotal</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {lineItems.map((item) => {
                                        const unitPrice = item.quantity_sold > 0
                                          ? Number(item.subtotal) / Number(item.quantity_sold)
                                          : Number(item.Product?.product_price || 0);
                                        return (
                                          <tr key={item.sales_list_id} style={{ borderTop: '1px solid #f1f5f9' }}>
                                            <td style={{ padding: '8px 12px', fontWeight: 500 }}>
                                              {item.Product?.product_name || `Product #${item.sales_list_id}`}
                                            </td>
                                            <td style={{ padding: '8px 12px' }}>{item.quantity_sold}</td>
                                            <td style={{ padding: '8px 12px', color: '#64748b' }}>
                                              RM {unitPrice.toFixed(2)}
                                            </td>
                                            <td style={{ padding: '8px 12px', fontWeight: 'bold' }}>
                                              RM {Number(item.subtotal || 0).toFixed(2)}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Controls */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', paddingTop: '6px' }}>
          <span style={{ fontSize: '13px', color: '#64748b' }}>
            Page <strong>{currentPage}</strong> of <strong>{totalPages}</strong> ({totalSalesCount} total records)
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              disabled={currentPage <= 1 || isLoadingHistory}
              onClick={() => {
                setExpandedSaleId(null);
                setCurrentPage((p) => Math.max(1, p - 1));
              }}
              style={{
                padding: '7px 12px',
                background: 'white',
                border: '1px solid #cbd5e1',
                borderRadius: '6px',
                fontSize: '13px',
                cursor: currentPage > 1 ? 'pointer' : 'not-allowed',
                opacity: currentPage > 1 ? 1 : 0.5
              }}
            >
              ← Previous
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages || isLoadingHistory}
              onClick={() => {
                setExpandedSaleId(null);
                setCurrentPage((p) => Math.min(totalPages, p + 1));
              }}
              style={{
                padding: '7px 12px',
                background: 'white',
                border: '1px solid #cbd5e1',
                borderRadius: '6px',
                fontSize: '13px',
                cursor: currentPage < totalPages ? 'pointer' : 'not-allowed',
                opacity: currentPage < totalPages ? 1 : 0.5
              }}
            >
              Next →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}