// backend/services/itemsService.js

const {
  readRange,
  appendRow,
  appendRows,
  writeRange,
} = require('../googleSheetClient');

// 👉 Tab name: change if your sheet tab is named differently
const ITEMS_SHEET_NAME = process.env.ITEMS_SHEET_NAME || 'ITEMS_MASTER';

// Columns in ITEMS_MASTER (0-based index)
const COLS = {
  sku: 0,
  item_name: 1,
  item_description: 2,
  item_category: 3,
  uom: 4,
  item_status: 5,
  std_pack_qty: 6,
  lead_time_days: 7,
  ims_active: 8,
  category_type: 9,
  current_stock: 10,
  last_sync: 11,
  client_tag: 12,
  derived_role: 13,
};
// Simple SKU prefix config – adjust as per your scheme
// e.g. 04xxxx = FG, 05xxxx = SFG, 02xxxx = RM
const SKU_PREFIX = {
  FG: process.env.FG_SKU_PREFIX || '04',
  SFG: process.env.SFG_SKU_PREFIX || '05',
  RM: process.env.RM_SKU_PREFIX || '02',
};

// Simple in-memory cache so we don't hit Sheets on every request
let cache = null;
let cacheLoadedAt = 0;
const CACHE_TTL_MS = 60 * 1000; // 1 minute – adjust later if needed

// Convert 1-based column index (1 = A) to letter
function columnIndexToLetter(index) {
  let letters = '';
  while (index > 0) {
    const remainder = (index - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    index = Math.floor((index - 1) / 26);
  }
  return letters;
}

/**
 * Update a single field for a given SKU in ITEMS_MASTER
 */
// ... COLS, ITEMS_SHEET_NAME etc same as before

async function updateItemField(sku, field, value) {
  const allowedFields = [
    'std_pack_qty',
    'lead_time_days',
    'client_tag',
    'category_type',
    'current_stock',
  ];

  if (!allowedFields.includes(field)) {
    throw new Error(`Field "${field}" not allowed for inline update`);
  }

  // 1) Header row se column index nikaalo
  const headerRows = await readRange(`${ITEMS_SHEET_NAME}!1:1`);
  const headers = (headerRows && headerRows[0]) || [];
  const colIndex = headers.indexOf(field); // 0-based

  if (colIndex === -1) {
    throw new Error(`Field "${field}" not found in header row`);
  }

  // 2) Sare SKU column padho (A2:A...)
  const skuRows = await readRange(`${ITEMS_SHEET_NAME}!A2:A`);
  const bodySkuNorm = normalizeSku(sku);
  let rowIndex = null;

  for (let i = 0; i < skuRows.length; i++) {
    const rowSku = (skuRows[i][0] || '');
    const rowSkuNorm = normalizeSku(rowSku);
    if (rowSkuNorm === bodySkuNorm) {
      rowIndex = i + 2; // row2 se start
      break;
    }
  }
  if (!rowIndex) {
    throw new Error(`SKU "${sku}" not found in ITEMS_MASTER`);
  }

  // 3) Cell range build karo aur value likho
  const colLetter = columnIndexToLetter(colIndex + 1);
  const cellRange = `${ITEMS_SHEET_NAME}!${colLetter}${rowIndex}`;
  await writeRange(cellRange, [[value]]);

  // 4) last_sync update (agar column hai)
  const lastSyncIndex = headers.indexOf('last_sync');
  if (lastSyncIndex !== -1) {
    const lsLetter = columnIndexToLetter(lastSyncIndex + 1);
    const lsRange = `${ITEMS_SHEET_NAME}!${lsLetter}${rowIndex}`;
    await writeRange(lsRange, [[new Date().toISOString()]]);
  }

  clearItemsCache();
  return { sku, field, value };
}


/**
 * Record low-stock PO suggestions into PO_SUGGESTIONS sheet
 * Sheet header: timestamp | sku | name | current_stock | min_target | suggested_po_qty | uom | status
 */
async function recordLowStockPO(items = []) {
  if (!items.length) return { inserted: 0 };

  const rows = items.map((it) => [
    new Date().toISOString(),
    it.sku || '',
    it.name || it.item_name || '',
    it.current_stock ?? '',
    it.min_target ?? '',
    it.suggested_po_qty ?? '',
    it.uom || '',
    'NEW',
  ]);

  await appendRows('PO_SUGGESTIONS', rows);

  return { inserted: rows.length };
}

/**
 * Log WhatsApp low-stock alert into ALERT_LOGS sheet
 * Sheet header: timestamp | channel | type | message | top_skus
 */
async function recordWhatsAppAlert({ message, top_items = [] }) {
  const row = [
    new Date().toISOString(),
    'WhatsApp',
    'low-stock',
    message || '',
    (top_items || []).join(','),
  ];

  await appendRow('ALERT_LOGS', row);

  return { logged: true };
}

/**
 * Internal helper: load all items from ITEMS_MASTER into memory.
 * Returns: { bySku: { [sku]: itemObj }, list: itemObj[] }
 */
async function loadItems(forceReload = false) {
  const now = Date.now();
  if (!forceReload && cache && now - cacheLoadedAt < CACHE_TTL_MS) {
    return cache;
  }

  const range = `${ITEMS_SHEET_NAME}!A2:N`; // 14 columns (A–N)
  const rows = await readRange(range);

  const bySku = {};
  const list = [];

  for (const row of rows) {
  if (!row || row.length === 0) continue;

  const skuRaw = row[COLS.sku];
  if (!skuRaw) continue;

  const skuDisplay = String(skuRaw).trim();   // jo sheet me dikhega
  const skuKey = normalizeSku(skuDisplay);    // internal key for matching

  if (!skuKey) continue;

  const item = {
    sku: skuDisplay,              // original value (040001 / 400001)
    item_name: row[COLS.item_name] || '',
    item_description: row[COLS.item_description] || '',
    item_category: row[COLS.item_category] || '',
    uom: row[COLS.uom] || '',
    item_status: row[COLS.item_status] || '',
    std_pack_qty: safeNumber(row[COLS.std_pack_qty]),
    lead_time_days: safeNumber(row[COLS.lead_time_days]),
    ims_active: toBool(row[COLS.ims_active]),
    category_type: row[COLS.category_type] || '',
    current_stock: safeNumber(row[COLS.current_stock]),
    last_sync: row[COLS.last_sync] || '',
    client_tag: row[COLS.client_tag] || '',
    derived_role: row[COLS.derived_role] || '',
  };

  bySku[skuKey] = item;  // mapping normalized key → item
  list.push(item);
}


  cache = { bySku, list };
  cacheLoadedAt = now;
  return cache;
}


async function generateNextSku() {
  // Simple numeric sequence: take max existing numeric SKU, +1
  const rows = await readRange(`${ITEMS_SHEET_NAME}!A2:A`);
  let max = 0;

  for (const r of rows) {
    const raw = (r[COLS.sku] || '').toString().trim();
    if (!raw) continue;
    const n = parseInt(raw, 10);
    if (Number.isNaN(n)) continue;
    if (n > max) max = n;
  }

  const next = max + 1;
  // 6-digit style: 040001, 040002...
  return String(next).padStart(6, '0');
}
async function generateNextSkuForRole(role) {
  const rows = await readRange("ITEMS_MASTER!A:Z");
  const items = rowsToObjects(rows);

  const skus = items
    .filter(r => r.derived_role === role && r.sku)
    .map(r => parseInt(r.sku, 10))
    .filter(n => !isNaN(n));

  const maxSku = skus.length ? Math.max(...skus) : 0;
  const next = maxSku + 1;

  return String(next).padStart(6, '0'); // e.g. "000123"
}


// Create a new item row in ITEMS_MASTER
async function createItemInIMS({
  item_name,
  item_description = '',
  derived_role,              // 'FG' | 'SFG' | 'RM'
  category_type,             // 'Manufactured' | 'Jobwork' | 'Purchase'
  uom,
  client_tag = '',
  pack_size = '',
  segment = '',              // DEFENCE / DOMESTIC / EXPORT etc. (optional)
  std_pack_qty = 0,
  lead_time_days = 0
}) {
  if (!item_name || !derived_role || !category_type || !uom) {
    throw new Error('item_name, derived_role, category_type, and uom are required');
  }

  const sku = await generateNextSku();
  const now = new Date().toISOString();

  const item_category =
    derived_role === 'FG'
      ? 'FINISHED GOODS'
      : derived_role === 'SFG'
      ? 'SEMI-FINISHED'
      : derived_role === 'RM'
      ? 'RAW MATERIAL'
      : '';

  const desc = item_description || (pack_size ? `${item_name} – ${pack_size}` : item_name);

  const row = [];
  row[COLS.sku] = sku;
  row[COLS.item_name] = item_name;
  row[COLS.item_description] = desc;
  row[COLS.item_category] = item_category || segment;
  row[COLS.uom] = uom;
  row[COLS.item_status] = 'ACTIVE';
  row[COLS.std_pack_qty] = std_pack_qty;
  row[COLS.lead_time_days] = lead_time_days;
  row[COLS.ims_active] = true;
  row[COLS.category_type] = category_type;
  row[COLS.current_stock] = 0;
  row[COLS.last_sync] = now;
  row[COLS.client_tag] = client_tag;
  row[COLS.derived_role] = derived_role;

  await appendRow(ITEMS_SHEET_NAME, row);
  clearItemsCache();

  return {
    sku,
    item_name,
    derived_role,
    category_type,
    uom,
    client_tag,
    pack_size
  };
}

// Try to find an existing FG for a product brief
async function findFgByBrief({ client, product_name, pack_size, segment } = {}) {
  const { list } = await loadItems();

  const qProd   = (product_name || '').toLowerCase();
  const qClient = (client || '').toLowerCase();
  const qSeg    = (segment || '').toLowerCase();

  const candidates = list.filter((it) => {
    const role = (it.derived_role || '').toUpperCase();
    if (role !== 'FG') return false;

    const text = `${it.item_name || ''} ${it.item_description || ''}`.toLowerCase();
    const clientTag = (it.client_tag || '').toLowerCase();

    if (qProd   && !text.includes(qProd)) return false;
    if (qClient && !text.includes(qClient) && !clientTag.includes(qClient)) return false;
    if (qSeg    && !clientTag.includes(qSeg)) return false;

    return true;
  });

  return candidates[0] || null;
}

/**
 * Public: clear cache (for tests or after updates)
 */
function clearItemsCache() {
  cache = null;
  cacheLoadedAt = 0;
}

/**
 * Public: get map of sku → item
 */
async function loadItemsMap(forceReload = false) {
  const { bySku } = await loadItems(forceReload);
  return bySku;
}

/**
 * Public: validate a single SKU.
 * Returns:
 *   - full item object if found
 *   - null if not found
 */
async function validateSku(sku) {
  if (!sku) return null;
  const map = await loadItemsMap();
  const key = normalizeSku(sku);
  return map[key] || null;
}


/**
 * Public: search items by text and optional filters.
 * Options:
 *   - text: search in sku, name, description
 *   - client: filter by client_tag if provided
 *   - category_type: filter by category_type if provided
 *   - limit: max results (default 10)
 */
async function searchItems(options = {}) {
  const { text = '', client, category_type, limit = 10 } = options;

  const query = String(text).trim().toLowerCase();
  const { list } = await loadItems();

  let results = list;

  if (client) {
    const c = String(client).trim().toLowerCase();
    results = results.filter((it) =>
      (it.client_tag || '').toLowerCase().includes(c)
    );
  }

  if (category_type) {
    const ct = String(category_type).trim().toLowerCase();
    results = results.filter((it) =>
      (it.category_type || '').toLowerCase().includes(ct)
    );
  }

  if (query) {
    results = results.filter((it) => {
      const sku = (it.sku || '').toLowerCase();
      const name = (it.item_name || '').toLowerCase();
      const desc = (it.item_description || '').toLowerCase();

      return sku.includes(query) || name.includes(query) || desc.includes(query);
    });
  }

  // simple sort: active first, then by description
  results.sort((a, b) => {
    const aActive = a.item_status === 'ACTIVE' || a.ims_active === true;
    const bActive = b.item_status === 'ACTIVE' || b.ims_active === true;
    if (aActive !== bActive) return aActive ? -1 : 1;

    return (a.item_description || '').localeCompare(b.item_description || '');
  });

  return results.slice(0, limit);
}


// Utility: normalize SKUs so "040001" and "400001" match
function normalizeSku(value) {
  if (value === null || value === undefined) return '';

  const str = String(value).trim();
  if (!str) return '';

  // Agar sirf digits hain (0-9), to leading zeros hata do
  if (/^\d+$/.test(str)) {
    return String(parseInt(str, 10)); // "040001" → 400001 → "400001"
  }

  // Alphanumeric SKUs ke liye as-is (optional: uppercase)
  return str.toUpperCase();
}


/**
 * Utility: safely convert to number, or null
 */
function safeNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isNaN(n) ? null : n;
}

/**
 * Utility: convert spreadsheet TRUE/FALSE / yes/no / 1/0 to boolean
 */
function toBool(value) {
  if (typeof value === 'boolean') return value;
  if (value === null || value === undefined) return false;

  const v = String(value).trim().toLowerCase();
  if (['true', 'yes', 'y', '1'].includes(v)) return true;
  if (['false', 'no', 'n', '0'].includes(v)) return false;
  return false;
}

module.exports = {
  searchItems,
  updateItemField,
  recordLowStockPO,
  recordWhatsAppAlert,
  loadItemsMap,
  validateSku,
  clearItemsCache,
 generateNextSku,
  createItemInIMS,
  findFgByBrief,
  loadItems,
  generateNextSkuForRole,
};
