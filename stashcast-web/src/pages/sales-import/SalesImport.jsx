import { useState, useEffect, useRef, Fragment } from 'react';
import {
  Download,
  Upload,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  CircleAlert,
  RefreshCw,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import './SalesImport.css';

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
  const [historyError, setHistoryError] = useState(null);
  const [expandedSaleId, setExpandedSaleId] = useState(null);
  const [saleItemsCache, setSaleItemsCache] = useState({});
  const [loadingItemsId, setLoadingItemsId] = useState(null);
  const [itemsErrorMap, setItemsErrorMap] = useState({});

  const [isLoading, setIsLoading] = useState(true);
  const [initialError, setInitialError] = useState(null);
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
    setInitialError(null);
    const [prodRes, staffRes, userRes] = await Promise.all([
      supabase
        .from('Product')
        .select('product_id, product_name, product_price, current_stock')
        .order('product_name'),
      supabase.from('Salesman').select('salesman_id, full_name, email, role'),
      supabase.auth.getUser(),
    ]);

    if (prodRes.error || staffRes.error) {
      setInitialError(
        prodRes.error?.message || staffRes.error?.message || 'Could not load catalog from Supabase.'
      );
    }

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
    setHistoryError(null);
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
    if (error) {
      console.error('Sales history fetch error:', error);
      setHistoryError(error.message || 'Could not load sales history.');
      setSalesHistory([]);
    } else {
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
    setItemsErrorMap((prev) => ({ ...prev, [salesId]: null }));
    const { data, error } = await supabase
      .from('Sales_List')
      .select('sales_list_id, quantity_sold, subtotal, Product(product_name, product_price)')
      .eq('sales_id', salesId)
      .order('sales_list_id');

    if (error) {
      console.error('Sale line items error:', error);
      setItemsErrorMap((prev) => ({
        ...prev,
        [salesId]: error.message || 'Could not load line items.',
      }));
    } else {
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
      const { data } = await supabase.from('Sales').select('sale_date').in('sale_date', chunk);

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
        setStatusMessage({
          type: 'error',
          text: 'CSV file must have a header row and at least one sales row.',
        });
        return;
      }

      const headers = parseCSVLine(lines[0]).map((h) => h.toLowerCase().replace(/\s+/g, '_'));
      const dateIdx = headers.findIndex((h) =>
        ['sale_date', 'date', 'transaction_date'].includes(h)
      );
      const prodIdx = headers.findIndex((h) =>
        ['product_name', 'product', 'item', 'item_name'].includes(h)
      );
      const qtyIdx = headers.findIndex((h) => ['quantity_sold', 'quantity', 'qty'].includes(h));

      if (dateIdx === -1 || prodIdx === -1 || qtyIdx === -1) {
        setParsedRows([]);
        setStatusMessage({
          type: 'error',
          text: 'Missing required columns. Your CSV header must include: sale_date, product_name, quantity_sold.',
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
          errorText: errors.join('; '),
        };
      });

      setParsedRows(validated);

      // Check Supabase for any sale dates that already exist
      const uniqueValidDates = [
        ...new Set(validated.filter((r) => r.sale_date).map((r) => r.sale_date)),
      ];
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
          total_amount: parseFloat(dayTotal.toFixed(2)),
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
          ...p,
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
        subtotal: row.subtotal,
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
            ...item,
          }));
          const { error: retryListErr } = await supabase.from('Sales_List').insert(explicitChunk);
          if (retryListErr) throw retryListErr;
        }
      }

      // Optional: Deduct imported quantities from live stock
      if (deductStock) {
        const qtyByProductId = {};
        rowsToImport.forEach((row) => {
          qtyByProductId[row.product_id] =
            (qtyByProductId[row.product_id] || 0) + row.quantity_sold;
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
        }${deductStock ? ' and updated live stock' : ''}.`,
      });
    } catch (err) {
      console.error('Sales import error:', err);
      setStatusMessage({
        type: 'error',
        text: `Import failed: ${err.message || 'Check Supabase permissions for Sales and Sales_List.'}`,
      });
    }

    setIsImporting(false);
  }

  const totalPages = Math.max(1, Math.ceil(totalSalesCount / PAGE_SIZE));

  if (isLoading) {
    return (
      <div id="sales-import-loading" className="page">
        <div className="state">Loading sales records workspace…</div>
      </div>
    );
  }

  return (
    <div id="sales-import-page" className="page">
      <div id="sales-import-header-card" className="page-header">
        <div id="sales-import-header-info">
          <h2 id="sales-import-title" className="page-title">
            Sales import &amp; history
          </h2>
          <p id="sales-import-subtitle" className="page-description">
            Upload POS sales records (<code>sale_date, product_name, quantity_sold</code>) and inspect daily line items.
          </p>
        </div>

        <div className="page-actions">
          <button
            id="sales-import-template-btn"
            className="btn btn-outline btn-sm"
            type="button"
            onClick={handleDownloadTemplate}
          >
            <Download aria-hidden="true" />
            <span>Download sample CSV</span>
          </button>
        </div>
      </div>

      {initialError && (
        <div className="alert alert-destructive" role="alert">
          <CircleAlert aria-hidden="true" />
          <div className="alert-body">Could not load catalog metadata: {initialError}</div>
          <button type="button" className="btn btn-sm btn-outline" onClick={loadInitialData}>
            <RefreshCw aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {statusMessage && (
        <div
          id="sales-import-status-banner"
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
          <span id="sales-import-status-text" className="alert-body">
            {statusMessage.text}
          </span>
          <button
            id="sales-import-status-close-btn"
            className="btn btn-ghost btn-icon btn-xs"
            type="button"
            aria-label="Dismiss message"
            onClick={() => setStatusMessage(null)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Section 1: CSV Upload & Duplicate Protection */}
      <div id="sales-import-upload-card" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Upload sales CSV</h3>
            <p className="card-description">
              Validate columns and check for existing dates before writing to Supabase
            </p>
          </div>
        </div>

        <div id="sales-import-dropzone">
          <Upload className="sales-import-dropzone-icon" aria-hidden="true" />
          <div id="sales-import-dropzone-title">
            {fileName ? `Selected file: ${fileName}` : 'Choose a sales CSV file to upload'}
          </div>
          <p id="sales-import-dropzone-hint">
            <strong>Important:</strong> Required columns are <code>sale_date</code> (YYYY-MM-DD or DD/MM/YYYY),{' '}
            <code>product_name</code>, and <code>quantity_sold</code>.
          </p>
          <div id="sales-import-file-controls">
            <label htmlFor="sales-import-file-input" className="sr-only">
              Choose sales CSV file
            </label>
            <input
              id="sales-import-file-input"
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
            />
            {fileName && (
              <button
                id="sales-import-clear-file-btn"
                className="btn btn-outline btn-sm"
                type="button"
                onClick={handleClearFile}
                disabled={isImporting}
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Import Options */}
        <div id="sales-import-options-grid">
          <label id="sales-import-skip-duplicates-option" className="sales-import-option-label">
            <input
              id="sales-import-skip-duplicates-checkbox"
              className="sales-import-checkbox"
              type="checkbox"
              checked={skipDuplicateDates}
              onChange={(e) => setSkipDuplicateDates(e.target.checked)}
            />
            <span>
              <strong>Skip dates already in database (recommended)</strong>
              <span className="sales-import-option-desc">
                Prevents double-counting when files overlap with existing sales dates.
              </span>
            </span>
          </label>

          <label id="sales-import-deduct-stock-option" className="sales-import-option-label">
            <input
              id="sales-import-deduct-stock-checkbox"
              className="sales-import-checkbox"
              type="checkbox"
              checked={deductStock}
              onChange={(e) => setDeductStock(e.target.checked)}
            />
            <span>
              <strong>Deduct imported quantities from live stock</strong>
              <span className="sales-import-option-desc">
                Leave unchecked when backfilling past weeks. Check only for new sales not yet subtracted.
              </span>
            </span>
          </label>
        </div>

        {/* Preview & Validation Results */}
        {isCheckingDuplicates ? (
          <div id="sales-import-checking-text" className="state">
            Checking uploaded dates against existing sales records…
          </div>
        ) : (
          parsedRows.length > 0 && (
            <div id="sales-import-preview-section">
              <div id="sales-import-summary-grid">
                <div id="sales-import-stat-ready" className="sales-import-stat-card">
                  <div className="sales-import-stat-label">Ready to import</div>
                  <div className="sales-import-stat-value tabular">{rowsToImport.length}</div>
                  <div className="sales-import-stat-sub">
                    Across {uniqueImportDatesCount} date(s)
                  </div>
                </div>

                <div
                  id="sales-import-stat-duplicates"
                  className={`sales-import-stat-card${
                    skippedDuplicateRows.length > 0 ? ' has-warning' : ''
                  }`}
                >
                  <div className="sales-import-stat-label">Duplicate dates skipped</div>
                  <div className="sales-import-stat-value tabular">
                    {skippedDuplicateRows.length}
                  </div>
                  <div className="sales-import-stat-sub">
                    {existingDates.size} existing date(s) detected
                  </div>
                </div>

                <div
                  id="sales-import-stat-invalid"
                  className={`sales-import-stat-card${invalidRows.length > 0 ? ' has-error' : ''}`}
                >
                  <div className="sales-import-stat-label">Invalid rows</div>
                  <div className="sales-import-stat-value tabular">{invalidRows.length}</div>
                </div>

                <div id="sales-import-stat-revenue" className="sales-import-stat-card">
                  <div className="sales-import-stat-label">Est. revenue</div>
                  <div className="sales-import-stat-value tabular">
                    RM{' '}
                    {previewRevenue.toLocaleString('en-MY', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </div>
                </div>
              </div>

              <div id="sales-import-preview-table-wrapper" className="table-wrap table-bordered">
                <table id="sales-import-preview-table" className="table">
                  <thead>
                    <tr id="sales-import-preview-thead-row">
                      <th className="sales-import-preview-th">Row</th>
                      <th className="sales-import-preview-th">Sale date</th>
                      <th className="sales-import-preview-th">Product</th>
                      <th className="sales-import-preview-th num">Qty</th>
                      <th className="sales-import-preview-th num">Est. subtotal</th>
                      <th className="sales-import-preview-th">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rowsWithStatus.slice(0, 50).map((row) => {
                      const rowStateClass = !row.isValid
                        ? ' is-invalid'
                        : row.willSkipAsDuplicate
                        ? ' is-skipped'
                        : '';
                      return (
                        <tr
                          key={row.rowNumber}
                          className={`sales-import-preview-row${rowStateClass}`}
                        >
                          <td className="sales-import-preview-td sales-import-preview-rownum tabular">
                            #{row.rowNumber}
                          </td>
                          <td className="sales-import-preview-td tabular">
                            {row.sale_date || row.rawDate}
                          </td>
                          <td className="sales-import-preview-td sales-import-preview-product">
                            {row.product_name || '—'}
                          </td>
                          <td className="sales-import-preview-td num">{row.quantity_sold}</td>
                          <td className="sales-import-preview-td num">
                            {row.isValid ? `RM ${row.subtotal.toFixed(2)}` : '—'}
                          </td>
                          <td className="sales-import-preview-td">
                            {!row.isValid ? (
                              <span className="badge badge-destructive">{row.errorText}</span>
                            ) : row.willSkipAsDuplicate ? (
                              <span className="badge badge-warning">Duplicate date (skipped)</span>
                            ) : row.isDuplicateDate ? (
                              <span className="badge badge-secondary">Date exists (will add)</span>
                            ) : (
                              <span className="badge badge-success">Ready</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {rowsWithStatus.length > 50 && (
                <div id="sales-import-preview-note" className="muted">
                  Showing first 50 rows of {rowsWithStatus.length}. All {rowsToImport.length}{' '}
                  eligible row(s) will be imported.
                </div>
              )}

              <div id="sales-import-preview-actions">
                <button
                  id="sales-import-cancel-btn"
                  className="btn btn-outline"
                  type="button"
                  disabled={isImporting}
                  onClick={handleClearFile}
                >
                  Cancel
                </button>
                <button
                  id="sales-import-confirm-btn"
                  className={`btn${rowsToImport.length > 0 ? ' is-ready' : ''}`}
                  type="button"
                  disabled={isImporting || rowsToImport.length === 0}
                  onClick={handleConfirmImport}
                >
                  {isImporting ? 'Importing…' : `Import ${rowsToImport.length} row(s)`}
                </button>
              </div>
            </div>
          )
        )}
      </div>

      {/* Section 2: Full Sales History with Date Filter, Pagination & Expandable Line Items */}
      <div id="sales-import-history-card" className="card">
        <div id="sales-import-history-header" className="card-header">
          <div id="sales-import-history-heading">
            <h3 id="sales-import-history-title" className="card-title">
              Sales history ({totalSalesCount} records)
            </h3>
            <p id="sales-import-history-subtitle" className="card-description">
              Select <strong>View items</strong> on any record to inspect line items from{' '}
              <code>Sales_List</code>.
            </p>
          </div>

          <div id="sales-import-date-filters">
            <div className="sales-import-date-field">
              <label htmlFor="sales-import-from-date" className="label sales-import-date-label">
                From
              </label>
              <input
                id="sales-import-from-date"
                className="input sales-import-date-input"
                type="date"
                value={filterFromDate}
                onChange={(e) => {
                  setFilterFromDate(e.target.value);
                  setCurrentPage(1);
                }}
              />
            </div>
            <div className="sales-import-date-field">
              <label htmlFor="sales-import-to-date" className="label sales-import-date-label">
                To
              </label>
              <input
                id="sales-import-to-date"
                className="input sales-import-date-input"
                type="date"
                value={filterToDate}
                onChange={(e) => {
                  setFilterToDate(e.target.value);
                  setCurrentPage(1);
                }}
              />
            </div>
            {(filterFromDate || filterToDate) && (
              <button
                id="sales-import-reset-dates-btn"
                className="btn btn-sm btn-ghost"
                type="button"
                onClick={() => {
                  setFilterFromDate('');
                  setFilterToDate('');
                  setCurrentPage(1);
                }}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {historyError ? (
          <div className="alert alert-destructive" role="alert">
            <CircleAlert aria-hidden="true" />
            <div className="alert-body">Could not load sales history: {historyError}</div>
            <button
              type="button"
              className="btn btn-sm btn-outline"
              onClick={() => fetchSalesHistory(currentPage, filterFromDate, filterToDate)}
            >
              <RefreshCw aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : isLoadingHistory ? (
          <div id="sales-import-history-loading" className="state">
            Loading sales history…
          </div>
        ) : salesHistory.length === 0 ? (
          <div id="sales-import-history-empty" className="state">
            No sales records found for the selected date range.
          </div>
        ) : (
          <div id="sales-import-history-table-wrapper" className="table-wrap card-flush">
            <table id="sales-import-history-table" className="table">
              <thead>
                <tr id="sales-import-history-thead-row">
                  <th className="sales-import-history-th">Sales ID</th>
                  <th className="sales-import-history-th">Sale date</th>
                  <th className="sales-import-history-th">Recorded by</th>
                  <th className="sales-import-history-th num">Total amount</th>
                  <th className="sales-import-history-th">Details</th>
                </tr>
              </thead>
              <tbody>
                {salesHistory.map((s) => {
                  const isExpanded = expandedSaleId === s.sales_id;
                  const lineItems = saleItemsCache[s.sales_id] || [];
                  const isLoadingItems = loadingItemsId === s.sales_id;
                  const itemsErr = itemsErrorMap[s.sales_id];

                  return (
                    <Fragment key={s.sales_id}>
                      <tr
                        className={`sales-import-history-row${isExpanded ? ' is-expanded' : ''}`}
                      >
                        <td className="sales-import-history-td sales-import-history-id tabular">
                          #{s.sales_id}
                        </td>
                        <td className="sales-import-history-td sales-import-history-date tabular">
                          {s.sale_date}
                        </td>
                        <td className="sales-import-history-td sales-import-history-staff">
                          {staffMap[s.salesman_id] || `Staff #${s.salesman_id}`}
                        </td>
                        <td className="sales-import-history-td sales-import-history-total num">
                          RM {Number(s.total_amount || 0).toFixed(2)}
                        </td>
                        <td className="sales-import-history-td">
                          <button
                            type="button"
                            className="btn btn-xs btn-outline sales-import-toggle-items-btn"
                            aria-expanded={isExpanded}
                            onClick={() => handleToggleSaleItems(s.sales_id)}
                          >
                            {isExpanded ? (
                              <>
                                <ChevronUp aria-hidden="true" />
                                <span>Hide items</span>
                              </>
                            ) : (
                              <>
                                <ChevronDown aria-hidden="true" />
                                <span>View items</span>
                              </>
                            )}
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="sales-import-expanded-row">
                          <td colSpan={5} className="sales-import-expanded-cell">
                            {isLoadingItems ? (
                              <div className="sales-import-items-message">Loading line items…</div>
                            ) : itemsErr ? (
                              <div className="alert alert-destructive" role="alert">
                                <CircleAlert aria-hidden="true" />
                                <div className="alert-body">{itemsErr}</div>
                              </div>
                            ) : lineItems.length === 0 ? (
                              <div className="sales-import-items-message">
                                No line items recorded for this sale.
                              </div>
                            ) : (
                              <div>
                                <div className="sales-import-items-title">
                                  Line items for sale #{s.sales_id} ({s.sale_date}) —{' '}
                                  {lineItems.length} product(s)
                                </div>
                                <div className="table-wrap table-bordered sales-import-items-scroll">
                                  <table className="table sales-import-items-table">
                                    <thead>
                                      <tr className="sales-import-items-thead-row">
                                        <th className="sales-import-items-th">Product</th>
                                        <th className="sales-import-items-th num">Qty sold</th>
                                        <th className="sales-import-items-th num">Unit price</th>
                                        <th className="sales-import-items-th num">Subtotal</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {lineItems.map((item) => {
                                        const unitPrice =
                                          item.quantity_sold > 0
                                            ? Number(item.subtotal) / Number(item.quantity_sold)
                                            : Number(item.Product?.product_price || 0);
                                        return (
                                          <tr
                                            key={item.sales_list_id}
                                            className="sales-import-items-row"
                                          >
                                            <td className="sales-import-items-td sales-import-items-product">
                                              {item.Product?.product_name ||
                                                `Product #${item.sales_list_id}`}
                                            </td>
                                            <td className="sales-import-items-td num">
                                              {item.quantity_sold}
                                            </td>
                                            <td className="sales-import-items-td sales-import-items-unit-price num">
                                              RM {unitPrice.toFixed(2)}
                                            </td>
                                            <td className="sales-import-items-td sales-import-items-subtotal num">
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
        <div id="sales-import-pagination" className="card-footer">
          <span id="sales-import-pagination-info" className="muted tabular">
            Page <strong>{currentPage}</strong> of <strong>{totalPages}</strong> ({totalSalesCount}{' '}
            records)
          </span>
          <div id="sales-import-pagination-buttons">
            <button
              id="sales-import-prev-btn"
              className="btn btn-sm btn-outline sales-import-page-btn"
              type="button"
              disabled={currentPage <= 1 || isLoadingHistory}
              onClick={() => {
                setExpandedSaleId(null);
                setCurrentPage((p) => Math.max(1, p - 1));
              }}
            >
              <ChevronLeft aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              id="sales-import-next-btn"
              className="btn btn-sm btn-outline sales-import-page-btn"
              type="button"
              disabled={currentPage >= totalPages || isLoadingHistory}
              onClick={() => {
                setExpandedSaleId(null);
                setCurrentPage((p) => Math.min(totalPages, p + 1));
              }}
            >
              <span>Next</span>
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
