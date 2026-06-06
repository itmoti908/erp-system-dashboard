// // backend/services/planningService.js
// const { readRange } = require("../googleSheetClient");

// function rowsToObjects(rows) {
//   if (!rows || !rows.length) return [];
//   const headers = rows[0];
//   return rows.slice(1).map(row => {
//     const obj = {};
//     headers.forEach((h, idx) => {
//       obj[h] = row[idx] ?? "";
//     });
//     return obj;
//   });
// }

// // All BOM lines for a given FG SKU
// async function getBOMForFG(fgSku) {
//   const bomRows = await readRange("BOM_LINES!A1:Z");
//   const bomList = rowsToObjects(bomRows);
//   return bomList.filter(
//     r => String(r.fg_sku || "").trim() === String(fgSku || "").trim()
//   );
// }

// // Index ITEMS_MASTER by sku
// async function getItemsIndex() {
//   const itemsRows = await readRange("ITEMS_MASTER!A1:Z");
//   const items = rowsToObjects(itemsRows);
//   const bySku = {};
//   items.forEach(it => {
//     bySku[String(it.sku)] = it;
//   });
//   return bySku;
// }

// async function calculateRequirement(fgSku, quantity) {
//   const components = await getBOMForFG(fgSku);
//   const itemsBySku = await getItemsIndex();

//   const requirements = components.map(c => {
//     const sku = String(c.component_sku || c.sku || "").trim();
//     const perFg = Number(c.qty_per_fg || c.qty || 0);
//     const totalRequired = perFg * quantity;

//     const item = itemsBySku[sku] || {};
//     const currentStock = Number(item.current_stock || 0);
//     const available = currentStock;    // later: minus reserved
//     const shortage = Math.max(0, totalRequired - available);

//     return {
//       sku,
//       name: item.item_name || c.component_name || "",
//       uom: item.uom || c.uom || "",
//       totalRequired,
//       currentStock,
//       shortage,
//       minLevel: Number(item.min_level || item.min_stock || 0),
//       level: item.level || ""
//     };
//   });

//   return requirements;
// }

// module.exports = { calculateRequirement };


// backend/services/planningService.js
const { readRange } = require("../googleSheetClient");

function rowsToObjects(rows) {
  if (!rows || !rows.length) return [];
  const headers = rows[0].map(h => String(h || '').trim());
  return rows.slice(1).map(row => {
    const obj = {};
    headers.forEach((h, idx) => (obj[h] = row[idx] ?? ""));
    return obj;
  });
}

function normalizeSku(value) {
  if (value === null || value === undefined) return "";
  const str = String(value).trim();
  if (!str) return "";
  if (/^\d+$/.test(str)) return String(parseInt(str, 10)); // "040001" => "400001"
  return str.toUpperCase();
}

async function findActiveBomIdForFG(fgSku) {
  const bomRows = await readRange("BOM_MASTER!A1:Z");
  const boms = rowsToObjects(bomRows);

  const key = normalizeSku(fgSku);

  // active + highest version preference
  const matches = boms
    .filter(b => normalizeSku(b.fg_sku) === key)
    .sort((a, b) => Number(b.version || 0) - Number(a.version || 0));

  const active = matches.find(b => String(b.status || '').toUpperCase() === 'ACTIVE');
  return (active || matches[0] || {}).bom_id || "";
}

async function getBomLinesByBomId(bomId) {
  const rows = await readRange("BOM_LINES!A1:Z");
  const lines = rowsToObjects(rows);
  return lines.filter(l => String(l.bom_id || '').trim() === String(bomId || '').trim());
}

async function getItemsIndex() {
  const itemsRows = await readRange("ITEMS_MASTER!A1:Z");
  const items = rowsToObjects(itemsRows);
  const bySku = {};
  items.forEach(it => {
    const k = normalizeSku(it.sku);
    if (k) bySku[k] = it;
  });
  return bySku;
}

async function calculateRequirement(fgSku, quantity) {
  const bomId = await findActiveBomIdForFG(fgSku);
  if (!bomId) throw new Error(`No BOM found for FG SKU: ${fgSku}`);

  const lines = await getBomLinesByBomId(bomId);
  const itemsBySku = await getItemsIndex();

  const qty = Number(quantity || 0);

  const requirements = lines
    .filter(l => Number(l.line_no || 0) !== 1) // skip FG self line
    .filter(l => String(l.is_optional || '').toUpperCase() !== 'TRUE')
    .map(l => {
      const sku = String(l.component_sku || '').trim();
      const skuKey = normalizeSku(sku);

      const perUnit = Number(l.qty_per_unit || 0);
      const wastagePct = Number(l.wastage_percent || 0);
      const totalRequired = perUnit * qty * (1 + wastagePct / 100);

      const item = itemsBySku[skuKey] || {};
      const currentStock = Number(item.current_stock || 0);
      const shortage = Math.max(0, totalRequired - currentStock);

      // ✅ return both naming styles (dashboard.js + rfq_po.js compatibility)
      return {
        sku,
        item_name: item.item_name || l.component_desc || "",
        uom: item.uom || l.uom || "",
        totalRequired,
        currentStock,
        shortage,
        required_qty: totalRequired,
        current_stock: currentStock,
      };
    });

  return requirements;
}

module.exports = { calculateRequirement };
