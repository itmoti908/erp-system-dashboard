// backend/services/graphService.js

const { readRange, writeRange } = require('../googleSheetClient');

const ITEMS_SHEET_NAME = process.env.ITEMS_SHEET_NAME || 'ITEMS_MASTER';
const BOM_LINES_SHEET_NAME = process.env.BOM_LINES_SHEET_NAME || 'BOM_LINES';

// BOM_LINES columns (0-based index)
// bom_id | line_no | parent_line_no | component_sku | component_desc | qty_per_unit | uom |
// wastage_percent | vendor | lead_time_days | cost_each | is_optional
const BL_COLS = {
  bom_id: 0,
  line_no: 1,
  parent_line_no: 2,
  component_sku: 3,
};

// ITEMS_MASTER columns (0-based index)
// sku | item_name | item_description | item_category | uom | item_status | std_pack_qty |
// lead_time_days | ims_active | category_type | current_stock | last_sync | client_tag | derived_role
const IM_COLS = {
  sku: 0,
  derived_role: 13,
};

/**
 * Build a map of SKU → role (FG / SFG / RM) based on BOM_LINES graph.
 *
 * Logic:
 *   - parentSet = SKUs that appear as parents (root FG or referenced by parent_line_no)
 *   - childSet  = SKUs that appear as children (any line with a parent_line_no > 0)
 *
 *   If SKU ∈ parentSet and not in childSet → FG
 *   If SKU ∈ parentSet and in childSet     → SFG
 *   If SKU not in parentSet but in childSet → RM
 */
async function buildSkuRoleMap() {
  const rows = await readRange(`${BOM_LINES_SHEET_NAME}!A2:L`);
  if (!rows || rows.length === 0) {
    console.warn('[graphService] No BOM_LINES rows found.');
    return {};
  }

  // 1) Build lookup: for each bom_id, map line_no → component_sku
  const bomLineLookup = {}; // { [bom_id]: { [line_no]: sku } }

  for (const row of rows) {
    const bomId = row[BL_COLS.bom_id];
    const lineNoRaw = row[BL_COLS.line_no];
    const skuRaw = row[BL_COLS.component_sku];

    if (!bomId || !lineNoRaw || !skuRaw) continue;

    const lineNo = parseInt(lineNoRaw, 10);
    const sku = String(skuRaw).trim();
    if (!lineNo || !sku) continue;

    if (!bomLineLookup[bomId]) bomLineLookup[bomId] = {};
    bomLineLookup[bomId][lineNo] = sku;
  }

  const parentSet = new Set();
  const childSet = new Set();

  // 2) Walk rows again to figure parent/child relationships
  for (const row of rows) {
    const bomId = row[BL_COLS.bom_id];
    const lineNoRaw = row[BL_COLS.line_no];
    const parentLineRaw = row[BL_COLS.parent_line_no];
    const skuRaw = row[BL_COLS.component_sku];

    if (!bomId || !lineNoRaw || !skuRaw) continue;

    const lineNo = parseInt(lineNoRaw, 10);
    const parentLineNo = parseInt(parentLineRaw || '0', 10);
    const sku = String(skuRaw).trim();
    if (!lineNo || !sku) continue;

    if (parentLineNo && parentLineNo > 0) {
      // This line is a child of some parent line
      const parentSku = bomLineLookup[bomId]?.[parentLineNo];
      if (parentSku) {
        parentSet.add(parentSku);
      }
      childSet.add(sku);
    } else {
      // Root line (FG) – treat as parent
      parentSet.add(sku);
    }
  }

  // 3) Build roles map
  const allSkus = new Set([...parentSet, ...childSet]);
  const roles = {}; // { [sku]: 'FG' | 'SFG' | 'RM' }

  for (const sku of allSkus) {
    const isParent = parentSet.has(sku);
    const isChild = childSet.has(sku);

    let role = '';
    if (isParent && !isChild) role = 'FG';
    else if (isParent && isChild) role = 'SFG';
    else if (!isParent && isChild) role = 'RM';
    else role = ''; // unknown / not used in BOM_LINES

    roles[sku] = role;
  }

  console.log('[graphService] buildSkuRoleMap → total SKUs with role:', Object.keys(roles).length);
  return roles;
}

/**
 * Recompute derived_role for all items in ITEMS_MASTER based on BOM_LINES.
 *
 * Returns: number of items updated.
 */
async function updateItemRoles() {
  const roles = await buildSkuRoleMap();

  // Read all items (without header)
  const rows = await readRange(`${ITEMS_SHEET_NAME}!A2:N`);
  if (!rows || rows.length === 0) {
    console.warn('[graphService] No ITEMS_MASTER rows found.');
    return 0;
  }

  const updatedRows = [];
  let updatedCount = 0;

  for (const row of rows) {
    if (!row || row.length === 0) {
      updatedRows.push(row);
      continue;
    }

    const skuRaw = row[IM_COLS.sku];
    if (!skuRaw) {
      updatedRows.push(row);
      continue;
    }

    const sku = String(skuRaw).trim();
    const newRole = roles[sku] || '';

    // Ensure row has at least up to derived_role column
    while (row.length <= IM_COLS.derived_role) {
      row.push('');
    }

    const oldRole = row[IM_COLS.derived_role] || '';

    if (oldRole !== newRole) {
      row[IM_COLS.derived_role] = newRole;
      updatedCount++;
    }

    updatedRows.push(row);
  }

  // Overwrite all data rows (A2:N) with updatedRows
  await writeRange(`${ITEMS_SHEET_NAME}!A2:N`, updatedRows);

  console.log('[graphService] updateItemRoles → updated items:', updatedCount);
  return updatedCount;
}

module.exports = {
  buildSkuRoleMap,
  updateItemRoles,
};
