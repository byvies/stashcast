export function cleanCellText(val) {
  return String(val ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseCSVText(rawText) {
  const text = String(rawText ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (text[i + 1] === '\n') i++;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export function normalizeDate(raw) {
  if (raw instanceof Date) {
    if (isNaN(raw.getTime())) return null;
    const year = raw.getUTCFullYear();
    const month = raw.getUTCMonth() + 1;
    const day = raw.getUTCDate();
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 20000 || raw > 80000) return null;
    const utcMs = Date.UTC(1899, 11, 30) + Math.floor(raw) * 86400000;
    const dt = new Date(utcMs);
    if (isNaN(dt.getTime())) return null;
    const year = dt.getUTCFullYear();
    const month = dt.getUTCMonth() + 1;
    const day = dt.getUTCDate();
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  const val = cleanCellText(raw);
  let year;
  let month;
  let day;

  const isoMatch = val.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  const dmyMatch = val.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:\s.*)?$/);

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

export function formatRawDateForDisplay(raw) {
  if (raw instanceof Date) return normalizeDate(raw) || '';
  return cleanCellText(raw);
}

export function parsePositiveQuantity(raw) {
  if (typeof raw === 'number') {
    const qtyValid = Number.isInteger(raw) && raw > 0;
    return { rawQty: String(raw), qty: raw, qtyValid };
  }

  const rawQty = cleanCellText(raw);
  const qty = parseInt(rawQty, 10);
  const qtyValid = !isNaN(qty) && qty > 0 && String(qty) === rawQty;
  return { rawQty, qty, qtyValid };
}

export function parseOptionalNonNegativeNumber(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : NaN;
  }

  const val = cleanCellText(raw);
  if (!val) return null;
  const num = parseFloat(val);
  if (isNaN(num) || num < 0) return NaN;
  return num;
}

export function parseOptionalNonNegativeInt(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 ? raw : NaN;
  }

  const val = cleanCellText(raw);
  if (!val) return null;
  const num = parseInt(val, 10);
  if (isNaN(num) || num < 0 || String(num) !== val) return NaN;
  return num;
}

export function aggregateSalesListRows(resolvedRows, dateToSalesId) {
  const grouped = new Map();

  resolvedRows.forEach((row) => {
    const key = `${row.sale_date}::${row.finalProductId}`;
    const existing = grouped.get(key);
    if (existing) {
      existing.quantity_sold += Number(row.quantity_sold);
      existing.subtotal += Number(row.subtotal);
    } else {
      grouped.set(key, {
        sales_id: dateToSalesId[row.sale_date],
        product_id: row.finalProductId,
        quantity_sold: Number(row.quantity_sold),
        subtotal: Number(row.subtotal),
      });
    }
  });

  return Array.from(grouped.values(), (item) => ({
    ...item,
    subtotal: parseFloat(item.subtotal.toFixed(2)),
  }));
}
