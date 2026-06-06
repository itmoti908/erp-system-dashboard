// backend/services/productionService.js
const crypto = require("crypto");
const inventoryService = require("./inventoryService");
const sheetsApi = require("./sheetsApi"); // ✅ use this only

const CENTRAL_SHEET_ID = process.env.SHEET_ID || process.env.GS_SHEET_ID;
const BOM_SHEET_ID = process.env.INTELLIGENT_BOM_SHEET_ID; // set this in .env

function toNum(v) {
  const n = Number(String(v ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}
function hm(headers = []) {
  const map = {};
  headers.forEach((h, i) => (map[String(h || "").trim()] = i));
  return map;
}

function uid(prefix = "prod-") {
  return prefix + (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
}

/**
 * Find BOM lines from Intelligent BOM sheet (without storing BOM in Central ERP)
 * Expects:
 *  - BOM_HEADER tab: BOM_ID, FG_SKU, Created_At (or similar)
 *  - BOM_LINES tab: BOM_ID, Parent_SKU, Component_SKU, Component_Item_Type, Qty_per_FG
 */
async function getBomForFg(fgSku) {
  if (!BOM_SHEET_ID) throw new Error("INTELLIGENT_BOM_SHEET_ID missing in .env");

  const headerTab = await sheetsApi.readTab(BOM_SHEET_ID, "BOM_HEADER", "A:Z");
  const linesTab = await sheetsApi.readTab(BOM_SHEET_ID, "BOM_LINES", "A:Z");

  const hH = hm(headerTab.headers);
  const lH = hm(linesTab.headers);

  const hBomId = hH["BOM_ID"];
  const hFgSku = hH["FG_SKU"];
  const hCreated = hH["Created_At"] ?? hH["Created At"] ?? hH["created_at"];

  // pick latest BOM_HEADER row for this FG
  const candidates = headerTab.rows
    .map((r) => ({
      bom_id: String(r[hBomId] ?? "").trim(),
      fg_sku: String(r[hFgSku] ?? "").trim(),
      created_at: String(r[hCreated] ?? "").trim(),
    }))
    .filter(x => x.bom_id && x.fg_sku === String(fgSku).trim());

  if (!candidates.length) return null;

  candidates.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const chosen = candidates[0];

  const idxBomId = lH["BOM_ID"];
  const idxParent = lH["Parent_SKU"];
  const idxCompSku = lH["Component_SKU"];
  const idxCompType = lH["Component_Item_Type"];
  const idxQty = lH["Qty_per_FG"];

  const lines = linesTab.rows
    .filter(r =>
      String(r[idxBomId] ?? "").trim() === chosen.bom_id &&
      String(r[idxParent] ?? "").trim() === String(fgSku).trim()
    )
    .map(r => ({
      rm_sku: String(r[idxCompSku] ?? "").trim(),
      item_type: String(r[idxCompType] ?? "").trim(), // RM/SFG
      qty_per_fg: toNum(r[idxQty]),
    }))
    .filter(x => x.rm_sku && x.qty_per_fg > 0);

  return {
    bom_id: chosen.bom_id,
    bom_last_updated: chosen.created_at,
    lines,
  };
}

async function preview({ fg_sku, qty_produced }) {
  const fgSku = String(fg_sku || "").trim();
  const qty = toNum(qty_produced);
  if (!fgSku || qty <= 0) throw new Error("fg_sku and qty_produced required");

  const bom = await getBomForFg(fgSku);
  if (!bom) return { bom: null, lines: [] };

  // current stock map from central ledger
  const stockRows = await inventoryService.getStockSummary();
  const stockMap = new Map(stockRows.map(r => [String(r.sku), toNum(r.stock)]));

  // consume only RM (you can include SFG too if you want)
  const rmLines = bom.lines.filter(x => String(x.item_type).toUpperCase() === "RM");

  const lines = rmLines.map(l => {
    const required = l.qty_per_fg * qty;
    const available = stockMap.get(l.rm_sku) ?? 0;
    const shortage = Math.max(0, required - available);
    return {
      rm_sku: l.rm_sku,
      required_qty: required,
      available,
      shortage,
    };
  });

  return { bom: { bom_id: bom.bom_id, bom_last_updated: bom.bom_last_updated }, lines };
}

async function post(payload) {
  const fg_sku = String(payload.fg_sku || "").trim();
  const qty_produced = toNum(payload.qty_produced);
  const warehouse = String(payload.warehouse || "Warehouse").trim();
  const ref_no = String(payload.ref_no || "").trim();
  const created_by = String(payload.created_by || "Web-User").trim();
  const shift = String(payload.shift || "").trim();
  const machine = String(payload.machine || "").trim();
  const operator = String(payload.operator || "").trim();

  if (!fg_sku || qty_produced <= 0) throw new Error("fg_sku and qty_produced required");
  if (!ref_no) throw new Error("ref_no required");

  const prev = await preview({ fg_sku, qty_produced });
  const anyShort = (prev.lines || []).some(l => toNum(l.shortage) > 0);
  if (anyShort) {
    throw new Error("RM shortage detected. Cannot post consumption.");
  }

  const prod_id = uid("PROD-");
  const ts = new Date().toISOString();

  // 1) FG output IN
  await inventoryService.postTxn({
    sku: fg_sku,
    txn_type: "IN",
    qty: qty_produced,
    warehouse,
    ref_no,
    remark: `Production Output ${prod_id}`,
    created_by,
  });

  // 2) RM consumption OUT (many lines)
  for (const l of (prev.lines || [])) {
    await inventoryService.postTxn({
      sku: l.rm_sku,
      txn_type: "OUT",
      qty: toNum(l.required_qty),
      warehouse,
      ref_no,
      remark: `Auto RM consumption for ${fg_sku} (${prod_id})`,
      created_by,
    });
  }

  // 3) Save a production event in CENTRAL sheet (PRODUCTION_EVENTS tab)
  // Create this tab in central sheet:
  // prod_id,ts,fg_sku,qty,warehouse,ref_no,shift,machine,operator,created_by,bom_id,bom_last_updated
  await sheetsApi.appendRow(CENTRAL_SHEET_ID, "PRODUCTION_EVENTS", [
    prod_id,
    ts,
    fg_sku,
    qty_produced,
    warehouse,
    ref_no,
    shift,
    machine,
    operator,
    created_by,
    prev.bom?.bom_id || "",
    prev.bom?.bom_last_updated || "",
  ]);

  return { ok: true, prod_id };
}

module.exports = { preview, post };
