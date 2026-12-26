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
import { mlFetch } from '@/lib/api';
import { readSheet } from 'read-excel-file/browser';
import {
  cleanCellText,
  parseCSVText,
  normalizeDate,
  formatRawDateForDisplay,
  parsePositiveQuantity,
  parseOptionalNonNegativeNumber,
  parseOptionalNonNegativeInt,
  aggregateSalesListRows,
} from './salesImportParsers';
import './SalesImport.css';

const PAGE_SIZE = 15;
const CREATE_CATEGORY_VALUE = '__CREATE__';
const DEFAULT_NEW_CATEGORY_MARKUP = '20';

function escapeCsvValue(val) {
  const str = String(val ?? '');
  return str.includes(',') || str.includes('"') || str.includes('\n')
    ? `"${str.replace(/"/g, '""')}"`
    : str;
}

function normalizeCategoryKey(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function stripSimplePlural(key) {
  return key
    .split(' ')
    .map((word) => (word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word))
    .join(' ');
}

function findMatchingCategory(rawCategory, categories) {
  const key = normalizeCategoryKey(rawCategory);
  if (!key) return null;

  const exact = categories.find((cat) => normalizeCategoryKey(cat.category_name) === key);
  if (exact) return exact;

  const singularKey = stripSimplePlural(key);
  return (
    categories.find((cat) => stripSimplePlural(normalizeCategoryKey(cat.category_name)) === singularKey) ||
    null
  );
}

async function fetchAllProducts() {
  const BATCH_SIZE = 1000;
  const allProducts = [];
  let from = 0;

  while (true) {
    const { data, error } = await supabase
      .from('Product')
      .select('product_id, product_name, product_price, cost_price, current_stock, category_id, Category(category_name)')
      .order('product_id', { ascending: true })
      .range(from, from + BATCH_SIZE - 1);

    if (error) return { data: null, error };
    const batch = data || [];
    allProducts.push(...batch);
    if (batch.length < BATCH_SIZE) break;
    from += BATCH_SIZE;
  }

  allProducts.sort((a, b) =>
    String(a.product_name || '').localeCompare(String(b.product_name || ''), undefined, {
      sensitivity: 'base',
    })
  );

  return { data: allProducts, error: null };
}

export default function SalesImport() {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [staffMap, setStaffMap] = useState({});
  const [managerId, setManagerId] = useState(1);

  // CSV Upload & Duplicate Check States
  const [fileName, setFileName] = useState('');
  const [parsedRows, setParsedRows] = useState([]);
  const [hasCategoryColumn, setHasCategoryColumn] = useState(false);
  const [unmatchedCategories, setUnmatchedCategories] = useState([]);
  const [categoryMappings, setCategoryMappings] = useState({});
  const [autoCreateProducts, setAutoCreateProducts] = useState(false);
  const [aggregateDailyProducts, setAggregateDailyProducts] = useState(true);
  const [isParsingFile, setIsParsingFile] = useState(false);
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
    const [prodRes, catRes, staffRes, userRes] = await Promise.all([
      fetchAllProducts(),
      supabase
        .from('Category')
        .select('category_id, category_name, markup_percent')
        .order('category_id'),
      supabase.from('Salesman').select('salesman_id, full_name, email, role'),
      supabase.auth.getUser(),
    ]);

    if (prodRes.error || catRes.error || staffRes.error) {
      setInitialError(
        prodRes.error?.message ||
          catRes.error?.message ||
          staffRes.error?.message ||
          'Could not load catalog from Supabase.'
      );
    }

    if (prodRes.data) setProducts(prodRes.data);
    if (catRes.data) setCategories(catRes.data);

    if (staffRes.data) {
      const lookup = {};
      staffRes.data.forEach((s) => {
        lookup[s.salesman_id] = s.full_name;
      });
      setStaffMap(lookup);

      const email = userRes?.data?.user?.email;
      const matched = staffRes.data.find((s) => s.email?.toLowerCase() === email?.toLowerCase());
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
      return d.toLocaleDateString('en-CA');
    };

    const sampleProducts = products.slice(0, 4);
    const rows = ['sale_date,product_name,category,quantity_sold'];

    if (sampleProducts.length > 0) {
      sampleProducts.forEach((p, idx) => {
        const catName = p.Category?.category_name || categories[0]?.category_name || 'General';
        rows.push(
          `${fmt(idx % 2)},${escapeCsvValue(p.product_name)},${escapeCsvValue(catName)},${10 + idx * 5}`
        );
      });
    } else {
      rows.push(`${fmt(1)},Mineral Water 500ml,Beverages & Confectionery,25`);
      rows.push(`${fmt(1)},White Sandwich Bread 400g,Pantry & Dry Staples,18`);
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

    // Query in chunks of 100 dates and paginate each chunk so >1,000 receipts never truncate
    const CHUNK_SIZE = 100;
    const PAGE = 1000;
    for (let i = 0; i < uniqueDates.length; i += CHUNK_SIZE) {
      const chunk = uniqueDates.slice(i, i + CHUNK_SIZE);
      let from = 0;
      while (true) {
        const { data, error } = await supabase
          .from('Sales')
          .select('sale_date')
          .in('sale_date', chunk)
          .order('sales_id', { ascending: true })
          .range(from, from + PAGE - 1);

        if (error) throw error;
        const rows = data || [];
        rows.forEach((row) => {
          if (row.sale_date) foundDates.add(row.sale_date);
        });
        if (rows.length < PAGE) break;
        from += PAGE;
      }
    }

    return foundDates;
  }

  // --- 2. PARSE, VALIDATE & CHECK DUPLICATES ---
  async function handleFileChange(e) {
    const file = e.target.files?.[0];
    if (!file) return;

    setStatusMessage(null);
    setFileName(file.name);
    setHasCategoryColumn(false);
    setUnmatchedCategories([]);
    setCategoryMappings({});
    setExistingDates(new Set());

    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith('.xls')) {
      setParsedRows([]);
      setStatusMessage({
        type: 'error',
        text: 'Legacy .xls files are not supported. Please save the file as .xlsx or .csv and upload again.',
      });
      return;
    }

    setIsParsingFile(true);
    let parsed;

    try {
      let grid;
      if (lowerName.endsWith('.xlsx')) {
        grid = await readSheet(file);
      } else {
        const rawText = await file.text();
        grid = parseCSVText(rawText);
      }

      const headerRowIdx = grid.findIndex(
        (row) => Array.isArray(row) && row.some((cell) => cleanCellText(cell).length > 0)
      );

      if (headerRowIdx === -1) {
        setParsedRows([]);
        setStatusMessage({
          type: 'error',
          text: 'The uploaded file must contain a header row and at least one sales row.',
        });
        return;
      }

      const headers = grid[headerRowIdx].map((h) =>
        cleanCellText(h).toLowerCase().replace(/\s+/g, '_')
      );
      const dateIdx = headers.findIndex((h) =>
        ['sale_date', 'date', 'transaction_date'].includes(h)
      );
      const prodIdx = headers.findIndex((h) =>
        ['product_name', 'product', 'item', 'item_name'].includes(h)
      );
      const qtyIdx = headers.findIndex((h) => ['quantity_sold', 'quantity', 'qty'].includes(h));
      const catIdx = headers.findIndex((h) =>
        ['category', 'category_name', 'product_category', 'cat'].includes(h)
      );
      const costIdx = headers.findIndex((h) => ['cost_price', 'cost', 'unit_cost'].includes(h));
      const priceIdx = headers.findIndex((h) =>
        ['unit_price', 'product_price', 'selling_price', 'price'].includes(h)
      );
      const stockIdx = headers.findIndex((h) =>
        ['current_stock', 'stock', 'initial_stock'].includes(h)
      );
      const reorderIdx = headers.findIndex((h) => ['reorder_level', 'min_stock'].includes(h));

      if (dateIdx === -1 || prodIdx === -1 || qtyIdx === -1) {
        setParsedRows([]);
        setStatusMessage({
          type: 'error',
          text: 'Missing required columns. Your .xlsx or .csv header must include: sale_date, product_name, quantity_sold.',
        });
        return;
      }

      setHasCategoryColumn(catIdx !== -1);

      const productMap = {};
      products.forEach((p) => {
        productMap[cleanCellText(p.product_name).toLowerCase()] = p;
      });

      const unmatchedMap = {};
      parsed = [];

      for (let rowIndex = headerRowIdx + 1; rowIndex < grid.length; rowIndex++) {
        const cols = grid[rowIndex];
        if (!Array.isArray(cols) || cols.every((cell) => cleanCellText(cell).length === 0)) {
          continue;
        }

        const rawDateCell = cols[dateIdx];
        const rawDate = formatRawDateForDisplay(rawDateCell);
        const rawProduct = cleanCellText(cols[prodIdx]);
        const { rawQty, qty, qtyValid } = parsePositiveQuantity(cols[qtyIdx]);
        const rawCategory = catIdx !== -1 ? cleanCellText(cols[catIdx]) : '';
        const rawCategoryKey = normalizeCategoryKey(rawCategory);
        const matchedCategory = rawCategory ? findMatchingCategory(rawCategory, categories) : null;
        const matchedProduct = productMap[rawProduct.toLowerCase()] || null;

        const csvCost = costIdx !== -1 ? parseOptionalNonNegativeNumber(cols[costIdx]) : null;
        const csvUnitPrice = priceIdx !== -1 ? parseOptionalNonNegativeNumber(cols[priceIdx]) : null;
        const csvStock = stockIdx !== -1 ? parseOptionalNonNegativeInt(cols[stockIdx]) : null;
        const csvReorder = reorderIdx !== -1 ? parseOptionalNonNegativeInt(cols[reorderIdx]) : null;

        if (!matchedProduct && rawCategoryKey && !matchedCategory) {
          if (!unmatchedMap[rawCategoryKey]) {
            unmatchedMap[rawCategoryKey] = {
              key: rawCategoryKey,
              displayName: rawCategory,
              rowCount: 0,
              productSet: new Set(),
            };
          }
          unmatchedMap[rawCategoryKey].rowCount += 1;
          if (rawProduct) {
            unmatchedMap[rawCategoryKey].productSet.add(rawProduct.toLowerCase());
          }
        }

        parsed.push({
          rowNumber: rowIndex + 1,
          rawDate,
          sale_date: normalizeDate(rawDateCell),
          rawProduct,
          matchedProduct,
          rawCategory,
          rawCategoryKey,
          matchedCategory,
          rawQty,
          qty,
          qtyValid,
          csvCost,
          csvUnitPrice,
          csvStock,
          csvReorder,
        });
      }

      if (parsed.length === 0) {
        setParsedRows([]);
        setStatusMessage({
          type: 'error',
          text: 'The uploaded file must contain a header row and at least one sales row.',
        });
        return;
      }

      const unmatchedList = Object.values(unmatchedMap).map(
        ({ key, displayName, rowCount, productSet }) => ({
          key,
          displayName,
          rowCount,
          productCount: productSet.size,
        })
      );

      const defaultTargetId = categories[0] ? String(categories[0].category_id) : '';
      const initialMappings = {};
      unmatchedList.forEach((item) => {
        initialMappings[item.key] = {
          mode: 'create',
          targetCategoryId: defaultTargetId,
          markupPercent: DEFAULT_NEW_CATEGORY_MARKUP,
        };
      });

      setUnmatchedCategories(unmatchedList);
      setCategoryMappings(initialMappings);
      setParsedRows(parsed);
    } catch (err) {
      console.error('Sales file parse error:', err);
      setParsedRows([]);
      setStatusMessage({
        type: 'error',
        text: `Could not read file: ${err?.message || 'Make sure it is a valid .xlsx or .csv file.'}`,
      });
      return;
    } finally {
      setIsParsingFile(false);
    }

    // Check Supabase for any sale dates that already exist
    const uniqueValidDates = [
      ...new Set(parsed.filter((r) => r.sale_date).map((r) => r.sale_date)),
    ];
    setIsCheckingDuplicates(true);
    try {
      const duplicatesFound = await checkExistingDatesInDB(uniqueValidDates);
      setExistingDates(duplicatesFound);
    } catch (err) {
      console.error('Duplicate date check error:', err);
      setExistingDates(new Set());
      setStatusMessage({
        type: 'error',
        text: `Could not verify existing sales dates: ${err?.message || 'Check your Supabase connection.'}`,
      });
    } finally {
      setIsCheckingDuplicates(false);
    }
  }

  function handleClearFile() {
    setFileName('');
    setParsedRows([]);
    setHasCategoryColumn(false);
    setUnmatchedCategories([]);
    setCategoryMappings({});
    setExistingDates(new Set());
    setStatusMessage(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function handleCategoryActionChange(categoryKey, selectedValue) {
    setCategoryMappings((prev) => {
      const current = prev[categoryKey] || {
        mode: 'create',
        targetCategoryId: categories[0] ? String(categories[0].category_id) : '',
        markupPercent: DEFAULT_NEW_CATEGORY_MARKUP,
      };
      if (selectedValue === CREATE_CATEGORY_VALUE) {
        return { ...prev, [categoryKey]: { ...current, mode: 'create' } };
      }
      return {
        ...prev,
        [categoryKey]: { ...current, mode: 'map', targetCategoryId: selectedValue },
      };
    });
  }

  function handleCategoryMarkupChange(categoryKey, value) {
    setCategoryMappings((prev) => {
      const current = prev[categoryKey] || {
        mode: 'create',
        targetCategoryId: categories[0] ? String(categories[0].category_id) : '',
        markupPercent: DEFAULT_NEW_CATEGORY_MARKUP,
      };
      return { ...prev, [categoryKey]: { ...current, markupPercent: value } };
    });
  }

  // --- COMPUTE EFFECTIVE IMPORTABLE ROWS (reacts live to mapping & option toggles) ---
  const categoryById = {};
  categories.forEach((cat) => {
    categoryById[String(cat.category_id)] = cat;
  });

  const unmatchedByKey = {};
  unmatchedCategories.forEach((item) => {
    unmatchedByKey[item.key] = item;
  });

  const rowsWithStatus = parsedRows.map((row) => {
    let resolvedCategory = null;

    if (row.matchedProduct) {
      const existingCat = categoryById[String(row.matchedProduct.category_id)];
      if (existingCat) {
        resolvedCategory = {
          type: 'existing',
          categoryId: existingCat.category_id,
          name: existingCat.category_name,
          markup: Number(existingCat.markup_percent || 0),
          isMapped: false,
        };
      }
    } else if (row.matchedCategory) {
      resolvedCategory = {
        type: 'existing',
        categoryId: row.matchedCategory.category_id,
        name: row.matchedCategory.category_name,
        markup: Number(row.matchedCategory.markup_percent || 0),
        isMapped: false,
      };
    } else if (row.rawCategoryKey && categoryMappings[row.rawCategoryKey]) {
      const mapping = categoryMappings[row.rawCategoryKey];
      if (mapping.mode === 'map') {
        const target = categoryById[String(mapping.targetCategoryId)];
        if (target) {
          resolvedCategory = {
            type: 'existing',
            categoryId: target.category_id,
            name: target.category_name,
            markup: Number(target.markup_percent || 0),
            isMapped: true,
            sourceCategory: row.rawCategory,
          };
        }
      } else {
        const parsedMarkup = parseFloat(mapping.markupPercent);
        const markupValid = !isNaN(parsedMarkup) && parsedMarkup >= 0 && parsedMarkup <= 500;
        resolvedCategory = {
          type: 'new',
          key: row.rawCategoryKey,
          name: unmatchedByKey[row.rawCategoryKey]?.displayName || row.rawCategory,
          markup: markupValid ? parsedMarkup : 0,
          markupInvalid: !markupValid,
        };
      }
    } else if (categories[0]) {
      resolvedCategory = {
        type: 'existing',
        categoryId: categories[0].category_id,
        name: categories[0].category_name,
        markup: Number(categories[0].markup_percent || 0),
        isMapped: false,
      };
    }

    const errors = [];
    if (!row.sale_date) errors.push('Invalid date');
    if (!row.rawProduct) errors.push('Missing product name');
    if (!row.matchedProduct && !autoCreateProducts) {
      errors.push('Product not found in catalog');
    }
    if (!row.matchedProduct && autoCreateProducts && !resolvedCategory) {
      errors.push('No category available for new product');
    }
    if (autoCreateProducts && resolvedCategory?.markupInvalid) {
      errors.push('Invalid markup % for new category');
    }
    if (!row.qtyValid) errors.push('Quantity must be a whole number > 0');
    if (row.csvCost !== null && isNaN(row.csvCost)) errors.push('Invalid cost price');
    if (row.csvUnitPrice !== null && isNaN(row.csvUnitPrice)) errors.push('Invalid unit price');

    const isNewProduct = !row.matchedProduct && autoCreateProducts;
    const categoryChangedOnExisting = false;

    let unitPrice = 0;
    let resolvedCostPrice = 0;

    if (row.matchedProduct) {
      unitPrice = Number(row.matchedProduct.product_price || 0);
      resolvedCostPrice = Number(row.matchedProduct.cost_price || 0);
    } else if (isNewProduct) {
      const markup = resolvedCategory ? resolvedCategory.markup : 0;
      const hasValidCost = row.csvCost !== null && !isNaN(row.csvCost);
      const hasValidPrice = row.csvUnitPrice !== null && !isNaN(row.csvUnitPrice);

      if (hasValidCost) {
        resolvedCostPrice = row.csvCost;
        unitPrice = hasValidPrice
          ? row.csvUnitPrice
          : parseFloat((row.csvCost * (1 + markup / 100)).toFixed(2));
      } else if (hasValidPrice) {
        unitPrice = row.csvUnitPrice;
        resolvedCostPrice = parseFloat((row.csvUnitPrice / (1 + markup / 100)).toFixed(2));
      }
    }

    const isValid = errors.length === 0;
    const subtotal = isValid ? parseFloat((row.qty * unitPrice).toFixed(2)) : 0;
    const isDuplicateDate = Boolean(row.sale_date && existingDates.has(row.sale_date));
    const willSkipAsDuplicate = isValid && isDuplicateDate && skipDuplicateDates;
    const willImport = isValid && !willSkipAsDuplicate;

    return {
      ...row,
      product_name: row.matchedProduct ? row.matchedProduct.product_name : row.rawProduct,
      product_id: row.matchedProduct ? row.matchedProduct.product_id : null,
      quantity_sold: row.qtyValid ? row.qty : row.rawQty,
      unit_price: unitPrice,
      resolvedCostPrice,
      resolvedCategory,
      isNewProduct,
      categoryChangedOnExisting,
      subtotal,
      isValid,
      errorText: errors.join('; '),
      isDuplicateDate,
      willSkipAsDuplicate,
      willImport,
    };
  });

  const rowsToImport = rowsWithStatus.filter((r) => r.willImport);
  const skippedDuplicateRows = rowsWithStatus.filter((r) => r.willSkipAsDuplicate);
  const invalidRows = rowsWithStatus.filter((r) => !r.isValid);
  const uniqueImportDatesCount = new Set(rowsToImport.map((r) => r.sale_date)).size;
  const previewRevenue = rowsToImport.reduce((sum, r) => sum + r.subtotal, 0);
  const aggregatedImportCount = aggregateDailyProducts
    ? new Set(
        rowsToImport.map(
          (row) =>
            `${row.sale_date}::${
              row.product_id ? `id:${row.product_id}` : `name:${row.product_name.trim().toLowerCase()}`
            }`
        )
      ).size
    : rowsToImport.length;

  const newCategoriesToCreateMap = {};
  const newProductNamesSet = new Set();
  rowsToImport.forEach((row) => {
    if (row.resolvedCategory?.type === 'new') {
      newCategoriesToCreateMap[row.resolvedCategory.key] = row.resolvedCategory;
    }
    if (row.isNewProduct && row.product_name) {
      newProductNamesSet.add(row.product_name.toLowerCase());
    }
  });
  const newCategoriesToCreate = Object.values(newCategoriesToCreateMap);
  const newProductsToCreateCount = newProductNamesSet.size;
  const hasInvalidMarkupMapping =
    autoCreateProducts &&
    unmatchedCategories.some((item) => {
    const mapping = categoryMappings[item.key];
    if (!mapping || mapping.mode !== 'create') return false;
    const val = parseFloat(mapping.markupPercent);
    const isInvalid = isNaN(val) || val < 0 || val > 500;
    if (!isInvalid) return false;
    return rowsWithStatus.some(
      (r) =>
        r.rawCategoryKey === item.key &&
        !(r.sale_date && existingDates.has(r.sale_date) && skipDuplicateDates)
    );
  });
  const showCategoryColumn = hasCategoryColumn || newProductsToCreateCount > 0;

// --- 3. SAVE IMPORTABLE ROWS TO SUPABASE (Category -> Product -> Sales -> Sales_List) ---
  async function handleConfirmImport() {
    if (rowsToImport.length === 0 || hasInvalidMarkupMapping) return;

    setIsImporting(true);
    setStatusMessage(null);

    try {
      // Step 1: Insert any new Category rows referenced by importable rows
      const createdCategoryIdByKey = {};
      if (newCategoriesToCreate.length > 0) {
        const categoryPayloads = newCategoriesToCreate.map((cat) => ({
          category_name: cat.name,
          markup_percent: cat.markup,
        }));

        let { data: catData, error: catError } = await supabase
          .from('Category')
          .insert(categoryPayloads)
          .select('category_id, category_name, markup_percent');

        if (catError && catError.code === '23505') {
          const { data: maxCatRow } = await supabase
            .from('Category')
            .select('category_id')
            .order('category_id', { ascending: false })
            .limit(1);

          const startCatId = (maxCatRow?.[0]?.category_id || 0) + 1;
          const explicitCategoryPayloads = categoryPayloads.map((p, idx) => ({
            category_id: startCatId + idx,
            ...p,
          }));

          const retry = await supabase
            .from('Category')
            .insert(explicitCategoryPayloads)
            .select('category_id, category_name, markup_percent');

          catData = retry.data;
          catError = retry.error;
        }

        if (catError) throw catError;

        (catData || []).forEach((insertedCat) => {
          createdCategoryIdByKey[normalizeCategoryKey(insertedCat.category_name)] =
            insertedCat.category_id;
        });
      }

      const resolveFinalCategoryId = (row) => {
        if (!row.resolvedCategory) return null;
        if (row.resolvedCategory.type === 'new') {
          return createdCategoryIdByKey[row.resolvedCategory.key] ?? null;
        }
        return row.resolvedCategory.categoryId ?? null;
      };

      // Step 2: Insert any new Product rows referenced by importable rows (deduplicated by name)
      const createdProductIdByName = {};
      const createdProductStockById = {};
      const newProductPayloadMap = {};

      rowsToImport.forEach((row) => {
        if (!row.isNewProduct) return;
        const nameKey = row.product_name.trim().toLowerCase();
        const existing = newProductPayloadMap[nameKey];
        if (!existing) {
          newProductPayloadMap[nameKey] = {
            product_name: row.product_name.trim(),
            category_id: resolveFinalCategoryId(row),
            previous_cost_price: row.resolvedCostPrice,
            cost_price: row.resolvedCostPrice,
            product_price: row.unit_price,
            current_stock: row.csvStock !== null && !isNaN(row.csvStock) ? row.csvStock : 0,
            reorder_level: row.csvReorder !== null && !isNaN(row.csvReorder) ? row.csvReorder : 30,
          };
          return;
        }
        if (existing.product_price === 0 && row.unit_price > 0) {
          existing.product_price = row.unit_price;
          existing.cost_price = row.resolvedCostPrice;
          existing.previous_cost_price = row.resolvedCostPrice;
        }
        if (existing.current_stock === 0 && row.csvStock !== null && !isNaN(row.csvStock) && row.csvStock > 0) {
          existing.current_stock = row.csvStock;
        }
      });

      const newProductPayloads = Object.values(newProductPayloadMap);
      if (newProductPayloads.length > 0) {
        const PROD_CHUNK_SIZE = 500;
        let needsExplicitProdIds = false;
        let nextProdId = 1;

        for (let i = 0; i < newProductPayloads.length; i += PROD_CHUNK_SIZE) {
          const chunk = newProductPayloads.slice(i, i + PROD_CHUNK_SIZE);
          let prodData = null;

          if (!needsExplicitProdIds) {
            const { data, error: prodError } = await supabase
              .from('Product')
              .insert(chunk)
              .select('product_id, product_name, current_stock');

            if (prodError && prodError.code === '23505') {
              needsExplicitProdIds = true;
              const { data: maxProdRow } = await supabase
                .from('Product')
                .select('product_id')
                .order('product_id', { ascending: false })
                .limit(1);
              nextProdId = (maxProdRow?.[0]?.product_id || 0) + 1;
            } else if (prodError) {
              throw prodError;
            } else {
              prodData = data;
            }
          }

          if (needsExplicitProdIds) {
            const explicitChunk = chunk.map((p) => ({
              product_id: nextProdId++,
              ...p,
            }));

            const { data: retryData, error: retryProdErr } = await supabase
              .from('Product')
              .insert(explicitChunk)
              .select('product_id, product_name, current_stock');

            if (retryProdErr) throw retryProdErr;
            prodData = retryData;
          }

          (prodData || []).forEach((insertedProd) => {
            createdProductIdByName[insertedProd.product_name.trim().toLowerCase()] =
              insertedProd.product_id;
            createdProductStockById[insertedProd.product_id] = Number(
              insertedProd.current_stock || 0
            );
          });
        }
      }

      // Step 3: Update category_id on existing products whose resolved CSV category changed
      const existingProductCategoryUpdates = {};
      rowsToImport.forEach((row) => {
        if (!row.categoryChangedOnExisting || !row.product_id) return;
        const finalCatId = resolveFinalCategoryId(row);
        if (finalCatId !== null) {
          existingProductCategoryUpdates[row.product_id] = finalCatId;
        }
      });

      const recategorizedEntries = Object.entries(existingProductCategoryUpdates);
      if (recategorizedEntries.length > 0) {
        const UPDATE_BATCH_SIZE = 25;
        for (let i = 0; i < recategorizedEntries.length; i += UPDATE_BATCH_SIZE) {
          const batch = recategorizedEntries.slice(i, i + UPDATE_BATCH_SIZE);
          const updateResults = await Promise.all(
            batch.map(([pid, categoryId]) =>
              supabase
                .from('Product')
                .update({ category_id: categoryId })
                .eq('product_id', Number(pid))
            )
          );
          const failedUpdate = updateResults.find((res) => res.error);
          if (failedUpdate) throw failedUpdate.error;
        }
      }

      // Step 4: Insert Sales and Sales_List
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

      const resolvedRowsForList = rowsToImport.map((row) => ({
        ...row,
        finalProductId:
          row.product_id || createdProductIdByName[row.product_name.trim().toLowerCase()],
      }));

      const salesListPayloads = aggregateDailyProducts
        ? aggregateSalesListRows(resolvedRowsForList, dateToSalesId)
        : resolvedRowsForList.map((row) => ({
            sales_id: dateToSalesId[row.sale_date],
            product_id: row.finalProductId,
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

      // Optional: Deduct imported quantities from fresh live stock and verify errors
      if (deductStock) {
        const qtyByProductId = {};
        resolvedRowsForList.forEach((row) => {
          qtyByProductId[row.finalProductId] =
            (qtyByProductId[row.finalProductId] || 0) + row.quantity_sold;
        });

        const productIdsToDeduct = Object.keys(qtyByProductId).map((id) => Number(id));
        const freshStockById = { ...createdProductStockById };
        const FETCH_CHUNK = 500;
        for (let i = 0; i < productIdsToDeduct.length; i += FETCH_CHUNK) {
          const idChunk = productIdsToDeduct.slice(i, i + FETCH_CHUNK);
          const { data: latestProds, error: latestStockErr } = await supabase
            .from('Product')
            .select('product_id, current_stock')
            .in('product_id', idChunk);
          if (latestStockErr) throw latestStockErr;
          (latestProds || []).forEach((p) => {
            freshStockById[p.product_id] = Number(p.current_stock || 0);
          });
        }

        const stockEntries = Object.entries(qtyByProductId);
        const UPDATE_BATCH_SIZE = 25;
        for (let i = 0; i < stockEntries.length; i += UPDATE_BATCH_SIZE) {
          const batch = stockEntries.slice(i, i + UPDATE_BATCH_SIZE);
          const stockResults = await Promise.all(
            batch.map(([pid, deductedQty]) => {
              const current = Number(freshStockById[pid] || 0);
              const newStock = Math.max(0, current - deductedQty);
              return supabase
                .from('Product')
                .update({ current_stock: newStock })
                .eq('product_id', Number(pid));
            })
          );
          const failedStock = stockResults.find((res) => res.error);
          if (failedStock) throw failedStock.error;
        }
      }

      const importedCount = rowsToImport.length;
      const skippedCount = skippedDuplicateRows.length;
      const createdCatCount = Object.keys(createdCategoryIdByKey).length;
      const createdProdCount = Object.keys(createdProductIdByName).length;
      const recategorizedCount = recategorizedEntries.length;
      const importedRevenue = previewRevenue;

      const extras = [];
      if (createdCatCount > 0) extras.push(`created ${createdCatCount} new category(ies)`);
      if (createdProdCount > 0) extras.push(`added ${createdProdCount} new product(s)`);
      if (recategorizedCount > 0) extras.push(`updated category for ${recategorizedCount} product(s)`);
      if (skippedCount > 0) extras.push(`skipped ${skippedCount} duplicate-date row(s)`);
      if (deductStock) extras.push('updated live stock');

      handleClearFile();
      setSaleItemsCache({});
      setExpandedSaleId(null);
      setCurrentPage(1);
      await loadInitialData();
      await fetchSalesHistory(1, filterFromDate, filterToDate);
      mlFetch('/forecast-all?refresh=true').catch(() => {});

      const summaryCountText =
        aggregateDailyProducts && salesListPayloads.length < importedCount
          ? `${salesListPayloads.length} daily line items (aggregated from ${importedCount} uploaded rows)`
          : `${importedCount} sales line items`;

      setStatusMessage({
        type: 'success',
        text: `Imported ${summaryCountText} across ${saleDates.length} day(s) (RM ${importedRevenue.toFixed(2)})${
          extras.length > 0 ? `. Also ${extras.join(', ')}` : ''
        }.`,
      });
    } catch (err) {
      console.error('Sales import error:', err);
      setStatusMessage({
        type: 'error',
        text: `Import failed: ${err.message || 'Check Supabase permissions for Category, Product, Sales, and Sales_List.'}`,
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

      {/* Section 1: Sales File Upload & Duplicate Protection */}
      <div id="sales-import-upload-card" className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Upload sales file</h3>
            <p className="card-description">
              Validate columns and check for existing dates before writing to Supabase
            </p>
          </div>
        </div>

        <div id="sales-import-dropzone">
          <Upload className="sales-import-dropzone-icon" aria-hidden="true" />
          <div id="sales-import-dropzone-title">
            {fileName ? `Selected file: ${fileName}` : 'Choose a sales .xlsx or .csv file to upload'}
          </div>
          <p id="sales-import-dropzone-hint">
            <strong>Important:</strong> Accepts <code>.xlsx</code> or <code>.csv</code>. Required columns:{' '}
            <code>sale_date</code> (Excel date, YYYY-MM-DD, or DD/MM/YYYY), <code>product_name</code>, and{' '}
            <code>quantity_sold</code>. Optional: <code>category</code>, <code>cost_price</code>,{' '}
            <code>unit_price</code>.
          </p>
          <div id="sales-import-file-controls">
            <label htmlFor="sales-import-file-input" className="sr-only">
              Choose sales .xlsx or .csv file
            </label>
            <input
              id="sales-import-file-input"
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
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

          <label id="sales-import-auto-create-option" className="sales-import-option-label">
            <input
              id="sales-import-auto-create-checkbox"
              className="sales-import-checkbox"
              type="checkbox"
              checked={autoCreateProducts}
              onChange={(e) => setAutoCreateProducts(e.target.checked)}
            />
            <span>
              <strong>Auto-create products not in catalog</strong>
              <span className="sales-import-option-desc">
                Adds missing CSV products to Inventory using their mapped or new category.
              </span>
            </span>
          </label>

          <label id="sales-import-aggregate-daily-option" className="sales-import-option-label">
            <input
              id="sales-import-aggregate-daily-checkbox"
              className="sales-import-checkbox"
              type="checkbox"
              checked={aggregateDailyProducts}
              onChange={(e) => setAggregateDailyProducts(e.target.checked)}
            />
            <span>
              <strong>Aggregate same-day product sales (recommended)</strong>
              <span className="sales-import-option-desc">
                Combines multiple receipts for the same product on the same day into one daily line item.
              </span>
            </span>
          </label>
        </div>

        {/* Preview & Validation Results */}
        {isParsingFile ? (
          <div id="sales-import-parsing-text" className="state">
            Reading uploaded file…
          </div>
        ) : isCheckingDuplicates ? (
          <div id="sales-import-checking-text" className="state">
            Checking uploaded dates against existing sales records…
          </div>
        ) : (
parsedRows.length > 0 && (
            <div id="sales-import-preview-section">
              {autoCreateProducts && unmatchedCategories.length > 0 && (
                <div id="sales-import-category-mapping">
                  <div className="sales-import-mapping-header">
                    <div>
                      <h4 className="sales-import-mapping-title">
                        Unmatched categories ({unmatchedCategories.length})
                      </h4>
                      <p className="sales-import-mapping-desc">
                        Map each unknown CSV category to an existing database category or create it as a new category with a markup percentage.
                      </p>
                    </div>
                  </div>

                  <div className="sales-import-mapping-list">
                    {unmatchedCategories.map((item) => {
                      const mapping = categoryMappings[item.key] || {
                        mode: 'create',
                        targetCategoryId: categories[0] ? String(categories[0].category_id) : '',
                        markupPercent: DEFAULT_NEW_CATEGORY_MARKUP,
                      };
                      const isCreate = mapping.mode === 'create';
                      const parsedMarkup = parseFloat(mapping.markupPercent);
                      const markupInvalid =
                        isCreate && (isNaN(parsedMarkup) || parsedMarkup < 0 || parsedMarkup > 500);
                      const selectValue = isCreate
                        ? CREATE_CATEGORY_VALUE
                        : String(mapping.targetCategoryId);

                      return (
                        <div key={item.key} className="sales-import-mapping-row">
                          <div className="sales-import-mapping-source">
                            <span className="sales-import-mapping-name">{item.displayName}</span>
                            <span className="sales-import-mapping-meta">
                              {item.rowCount} row(s), {item.productCount} product(s)
                            </span>
                          </div>

                          <div className="sales-import-mapping-controls">
                            <label
                              htmlFor={`sales-import-cat-select-${item.key}`}
                              className="sr-only"
                            >
                              Action for category {item.displayName}
                            </label>
                            <select
                              id={`sales-import-cat-select-${item.key}`}
                              className="select sales-import-mapping-select"
                              value={selectValue}
                              onChange={(e) =>
                                handleCategoryActionChange(item.key, e.target.value)
                              }
                            >
                              <option value={CREATE_CATEGORY_VALUE}>
                                + Create as new category
                              </option>
                              {categories.length > 0 && (
                                <optgroup label="Map to existing category">
                                  {categories.map((cat) => (
                                    <option key={cat.category_id} value={String(cat.category_id)}>
                                      {cat.category_name} ({cat.markup_percent}% markup)
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                            </select>

                            {isCreate && (
                              <div className="sales-import-mapping-markup-field">
                                <label
                                  htmlFor={`sales-import-cat-markup-${item.key}`}
                                  className="sales-import-mapping-markup-label"
                                >
                                  Markup (%)
                                </label>
                                <input
                                  id={`sales-import-cat-markup-${item.key}`}
                                  className="input tabular sales-import-mapping-markup-input"
                                  type="number"
                                  min="0"
                                  max="500"
                                  step="0.5"
                                  aria-invalid={markupInvalid ? 'true' : undefined}
                                  value={mapping.markupPercent}
                                  onChange={(e) =>
                                    handleCategoryMarkupChange(item.key, e.target.value)
                                  }
                                />
                              </div>
                            )}

                            <span
                              className={`badge ${isCreate ? 'badge-secondary' : 'badge-outline'}`}
                            >
                              {isCreate ? 'New category' : 'Mapped'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div id="sales-import-summary-grid">
                <div id="sales-import-stat-ready" className="sales-import-stat-card">
                  <div className="sales-import-stat-label">Ready to import</div>
                  <div className="sales-import-stat-value tabular">{rowsToImport.length}</div>
                  <div className="sales-import-stat-sub">
                    Across {uniqueImportDatesCount} date(s)
                    {aggregateDailyProducts && aggregatedImportCount < rowsToImport.length
                      ? ` · ${aggregatedImportCount} daily item(s)`
                      : ''}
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
                      {showCategoryColumn && (
                        <th className="sales-import-preview-th">Category</th>
                      )}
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
                            <span className="sales-import-preview-product-wrap">
                              <span>{row.product_name || '—'}</span>
                              {row.isNewProduct && (
                                <span className="badge badge-secondary">New</span>
                              )}
                            </span>
                          </td>
                          {showCategoryColumn && (
                            <td className="sales-import-preview-td">
                              {row.resolvedCategory ? (
                                <span className="sales-import-preview-category-wrap">
                                  <span>{row.resolvedCategory.name}</span>
                                  {row.resolvedCategory.type === 'new' ? (
                                    <span className="badge badge-secondary">New</span>
                                  ) : row.resolvedCategory.isMapped ? (
                                    <span className="badge badge-outline">Mapped</span>
                                  ) : null}
                                </span>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                          )}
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
                            ) : row.categoryChangedOnExisting ? (
                              <span className="badge badge-success">Ready (updates category)</span>
                            ) : row.isNewProduct ? (
                              <span className="badge badge-success">Ready (new item)</span>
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
                  className={`btn${
                    rowsToImport.length > 0 && !hasInvalidMarkupMapping ? ' is-ready' : ''
                  }`}
                  type="button"
                  disabled={isImporting || rowsToImport.length === 0 || hasInvalidMarkupMapping}
                  onClick={handleConfirmImport}
                >
                  {isImporting
                    ? 'Importing…'
                    : aggregateDailyProducts && aggregatedImportCount < rowsToImport.length
                    ? `Import ${aggregatedImportCount} daily item(s)`
                    : `Import ${rowsToImport.length} row(s)`}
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