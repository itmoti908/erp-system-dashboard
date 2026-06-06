// // backend/services/inventoryService.js
// const crypto = require("crypto");
// const { readRange, appendRow } = require("../googleSheetClient");
// const { validateSku, updateItemField } = require("./itemsService");

// const TXNS_SHEET = process.env.INVENTORY_TXNS_SHEET || "INVENTORY_TXNS";
// const LEDGER_SHEET = process.env.INVENTORY_LEDGER_SHEET || "INVENTORY_LEDGER";
// const ITEMS_SHEET = process.env.ITEMS_SHEET_NAME || "ITEMS_MASTER";

// function rowsToObjects(rows) {
//   if (!rows || !rows.length) return [];
//   const headers = rows[0].map(h => String(h || "").trim());
//   return rows.slice(1).map(r => {
//     const o = {};
//     headers.forEach((h, i) => (o[h] = r[i] ?? ""));
//     return o;
//   });
// }

// function uuid() {
//   return crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
// }

// function safeNum(v) {
//   if (v === "" || v === null || v === undefined) return 0;
//   const n = Number(v);
//   return Number.isNaN(n) ? 0 : n;
// }

// // 1) Items list (for IMS + Stock page)
// async function listInventoryItems() {
//   const rows = await readRange(`${ITEMS_SHEET}!A1:N`);
//   const items = rowsToObjects(rows);

//   // Return in a frontend-friendly format (your ims.js expects these)
//   const mapped = items
//     .filter(it => it.sku)
//     .map(it => {
//       const stock = safeNum(it.current_stock);
//       const stdPack = safeNum(it.std_pack_qty);

//       return {
//         skuNumber: String(it.sku).trim(),
//         materialName: it.item_name || it.item_description || "",
//         level: it.derived_role || it.item_category || "",
//         source: it.category_type || "",
//         uom: it.uom || "",
//         leadTime: safeNum(it.lead_time_days),
//         stockOnHand: stock,

//         // you don’t have min/max in sheet, so using std_pack_qty as target
//         minLevel: stdPack || Math.round(stock * 0.7),
//         maxLevel: stdPack ? stdPack * 2 : Math.round(stock * 2),
//       };
//     });

//   return mapped;
// }

// // 2) Ledger list (for movements table)
// async function listInventoryLedger({ sku, limit = 50 } = {}) {
//   const ledgerRows = await readRange(`${LEDGER_SHEET}!A1:Z`);
//   const ledger = rowsToObjects(ledgerRows);

//   let rows = ledger.filter(r => r.txn_id);

//   if (sku) {
//     const key = String(sku).trim();
//     rows = rows.filter(r => String(r.sku || "").trim() === key);
//   }

//   // Sort by datetime desc (best effort)
//   rows.sort((a, b) => String(b.txn_datetime || "").localeCompare(String(a.txn_datetime || "")));

//   // Join item_name for UI (optional but useful)
//   const items = await listInventoryItems();
//   const nameMap = new Map(items.map(i => [String(i.skuNumber), i.materialName]));

//   const mapped = rows.slice(0, limit).map(r => {
//     const inQty = safeNum(r.qty_in_num || r.qty_in);
//     const outQty = safeNum(r.qty_out_num || r.qty_out);
//     const type = inQty > 0 ? "IN" : "OUT";
//     const signedQty = inQty > 0 ? inQty : -outQty;

//     return {
//       date: String(r.txn_datetime || "").split("T")[0] || "",
//       sku: String(r.sku || "").trim(),
//       name: nameMap.get(String(r.sku || "").trim()) || "",
//       type,
//       qty: signedQty,
//       ref: r.ref_no || "",
//       user: r.created_by || "",
//       warehouse: r.warehouse || "",
//     };
//   });

//   return mapped;
// }

// // 3) Create stock txn (writes TXNS + LEDGER + updates ITEMS_MASTER current_stock)
// async function createInventoryTxn(payload) {
//   const {
//     sku,
//     txn_type,           // IN / OUT / Opening / Adjust
//     qty,
//     warehouse = "",
//     ref_no = "",
//     remark = "",
//     created_by = "Web-User",
//     source = "Manual",
//     user_location = "",
//     ref_type = "Manual",
//     location = "",
//   } = payload || {};

//   if (!sku) throw new Error("sku is required");
//   if (!txn_type) throw new Error("txn_type is required");
//   const q = safeNum(qty);
//   if (!q || q <= 0) throw new Error("qty must be > 0");

//   const item = await validateSku(sku);
//   if (!item) throw new Error(`SKU "${sku}" not found in ITEMS_MASTER`);

//   const now = new Date().toISOString();
//   const id = uuid();

//   // IN increases stock, OUT decreases stock
//   const isIn = String(txn_type).toUpperCase() !== "OUT";
//   const changeQty = isIn ? q : -q;

//   // --- 1) Append INVENTORY_TXNS (raw log) ---
//   // Header you showed:
//   // txn_id,timestamp,sku,change_qty,uom,source,related_ref,user_location,validation_status,txn_type,ref_type,location,created_by
//   const txnsRow = [
//     id,
//     now,
//     String(sku).trim(),
//     changeQty,
//     item.uom || "",
//     source,
//     ref_no,
//     user_location,
//     "OK",
//     txn_type,
//     ref_type,
//     location || warehouse,
//     created_by,
//   ];
//   await appendRow(TXNS_SHEET, txnsRow);

//   // --- 2) Append INVENTORY_LEDGER (clean ledger) ---
//   // Header you showed:
//   // txn_id,txn_datetime,sku,txn_type,qty_in,qty_out,warehouse,ref_no,remark,created_by,qty_in_num,qty_out_num
//   const qtyIn = isIn ? q : "";
//   const qtyOut = !isIn ? q : "";
//   const ledgerRow = [
//     id,
//     now,
//     String(sku).trim(),
//     txn_type,
//     qtyIn,
//     qtyOut,
//     warehouse,
//     ref_no,
//     remark,
//     created_by,
//     isIn ? q : 0,
//     !isIn ? q : 0,
//   ];
//   await appendRow(LEDGER_SHEET, ledgerRow);

//   // --- 3) Update ITEMS_MASTER current_stock ---
//   const current = safeNum(item.current_stock);
//   const updated = current + changeQty;
//   await updateItemField(sku, "current_stock", updated);

//   return {
//     success: true,
//     txn_id: id,
//     sku: String(sku).trim(),
//     txn_type,
//     change_qty: changeQty,
//     updated_stock: updated,
//     uom: item.uom || "",
//   };
// }

// module.exports = {
//   listInventoryItems,
//   listInventoryLedger,
//   createInventoryTxn,
// };


// // services/inventoryService.js
// const { google } = require("googleapis");
// const crypto = require("crypto");

// const SHEET_ID = process.env.SHEET_ID || process.env.GS_SHEET_ID;
// const KEYFILE =
//   process.env.GOOGLE_APPLICATION_CREDENTIALIALS || // (your env has this typo)
//   process.env.GOOGLE_APPLICATION_CREDENTIALS;

// const SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];

// function uid(prefix = "") {
//   return prefix + crypto.randomUUID();
// }

// function toNum(v) {
//   const n = Number(String(v ?? "").replace(/,/g, "").trim());
//   return Number.isFinite(n) ? n : 0;
// }

// function headerMap(headers = []) {
//   const map = {};
//   headers.forEach((h, i) => (map[String(h || "").trim()] = i));
//   return map;
// }

// async function sheetsClient() {
//   const auth = new google.auth.GoogleAuth({ keyFile: KEYFILE, scopes: SCOPES });
//   return google.sheets({ version: "v4", auth });
// }

// async function readTab(tabName) {
//   const sheets = await sheetsClient();
//   const res = await sheets.spreadsheets.values.get({
//     spreadsheetId: SHEET_ID,
//     range: `${tabName}!A:Z`,
//   });
//   const values = res.data.values || [];
//   const headers = values[0] || [];
//   const rows = values.slice(1);
//   return { headers, rows };
// }

// async function appendRow(tabName, row) {
//   const sheets = await sheetsClient();
//   await sheets.spreadsheets.values.append({
//     spreadsheetId: SHEET_ID,
//     range: `${tabName}!A:Z`,
//     valueInputOption: "USER_ENTERED",
//     requestBody: { values: [row] },
//   });
// }

// async function updateCell(tabName, a1, value) {
//   const sheets = await sheetsClient();
//   await sheets.spreadsheets.values.update({
//     spreadsheetId: SHEET_ID,
//     range: `${tabName}!${a1}`,
//     valueInputOption: "USER_ENTERED",
//     requestBody: { values: [[value]] },
//   });
// }

// /**
//  * Compute stock summary from INVENTORY_LEDGER.
//  * Returns rows: { sku, qtyIn, qtyOut, stock, item_name?, min_level?, max_level? }
//  */
// async function getStockSummary() {
//   const { headers, rows } = await readTab("INVENTORY_LEDGER");
//   const hm = headerMap(headers);

//   const idxSku = hm["sku"];
//   const idxIn = hm["qty_in"] ?? hm["qty_in_num"];
//   const idxOut = hm["qty_out"] ?? hm["qty_out_num"];

//   const agg = new Map();
//   for (const r of rows) {
//     const sku = String(r[idxSku] ?? "").trim();
//     if (!sku) continue;
//     const qtyIn = toNum(r[idxIn]);
//     const qtyOut = toNum(r[idxOut]);

//     const prev = agg.get(sku) || { sku, qtyIn: 0, qtyOut: 0 };
//     prev.qtyIn += qtyIn;
//     prev.qtyOut += qtyOut;
//     agg.set(sku, prev);
//   }

//   // join items master for item_name / min/max if available
//   let itemMap = new Map();
//   try {
//     const items = await readTab("ITEMS_MASTER");
//     const ihm = headerMap(items.headers);
//     const iSku = ihm["sku"];
//     const iName = ihm["item_name"] ?? ihm["material_name"];
//     const iMin = ihm["min_level"] ?? ihm["min_stock"] ?? ihm["min"];
//     const iMax = ihm["max_level"] ?? ihm["max_stock"] ?? ihm["max"];
//     const iCur = ihm["current_stock"];

//     for (const r of items.rows) {
//       const sku = String(r[iSku] ?? "").trim();
//       if (!sku) continue;
//       itemMap.set(sku, {
//         item_name: r[iName] ?? "",
//         min_level: iMin != null ? toNum(r[iMin]) : null,
//         max_level: iMax != null ? toNum(r[iMax]) : null,
//         _itemsRowIndex: items.rows.indexOf(r) + 2, // +2 because header row
//         _currentStockColIndex: iCur,
//         _itemsHeaders: items.headers,
//       });
//     }
//   } catch (e) {
//     // ok if ITEMS_MASTER not readable
//   }

//   const out = Array.from(agg.values()).map((x) => {
//     const stock = x.qtyIn - x.qtyOut;
//     const meta = itemMap.get(x.sku) || {};
//     return {
//       sku: x.sku,
//       qtyIn: x.qtyIn,
//       qtyOut: x.qtyOut,
//       stock,
//       item_name: meta.item_name || "",
//       min_level: meta.min_level ?? null,
//       max_level: meta.max_level ?? null,
//     };
//   });

//   // sort by sku for stable view
//   out.sort((a, b) => String(a.sku).localeCompare(String(b.sku)));

//   return out;
// }

// async function getLedger(limit = 50) {
//   const { headers, rows } = await readTab("INVENTORY_LEDGER");
//   const hm = headerMap(headers);

//   const idxId = hm["txn_id"];
//   const idxTs = hm["txn_datetime"] ?? hm["txn_dateime"] ?? hm["timestamp"];
//   const idxSku = hm["sku"];
//   const idxType = hm["txn_type"];
//   const idxIn = hm["qty_in"] ?? hm["qty_in_num"];
//   const idxOut = hm["qty_out"] ?? hm["qty_out_num"];
//   const idxWh = hm["warehouse"];
//   const idxRef = hm["ref_no"];
//   const idxRemark = hm["remark"];
//   const idxBy = hm["created_by"];

//   const mapped = rows
//     .filter((r) => String(r[idxSku] ?? "").trim())
//     .map((r) => ({
//       txn_id: r[idxId] ?? "",
//       txn_datetime: r[idxTs] ?? "",
//       sku: String(r[idxSku] ?? "").trim(),
//       txn_type: r[idxType] ?? "",
//       qty_in: toNum(r[idxIn]),
//       qty_out: toNum(r[idxOut]),
//       warehouse: r[idxWh] ?? "",
//       ref_no: r[idxRef] ?? "",
//       remark: r[idxRemark] ?? "",
//       created_by: r[idxBy] ?? "",
//     }));

//   // latest first (sheet is usually append-last)
//   mapped.reverse();
//   return mapped.slice(0, Math.max(1, Number(limit) || 50));
// }


// async function listItemsForDropdown() {
//   const items = await readTab("ITEMS_MASTER");
//   const hm = headerMap(items.headers);
//   const idxSku = hm["sku"];
//   const idxName = hm["item_name"] ?? hm["material_name"];
//   const idxUom = hm["uom"];

//   return items.rows
//     .map(r => ({
//       sku: String(r[idxSku] ?? "").trim(),
//       item_name: r[idxName] ?? "",
//       uom: r[idxUom] ?? "",
//     }))
//     .filter(x => x.sku);
// }
// /**
//  * POST txn with ERP validation:
//  * OUT allowed only if stock >= qty
//  * else → save to REJECTED_TXNS and throw error
//  */
// async function postTxn(payload) {
//   const sku = String(payload.sku ?? "").trim();
//   const txn_type = String(payload.txn_type ?? "").trim().toUpperCase();
//   const qty = toNum(payload.qty);
//   const warehouse = String(payload.warehouse ?? "").trim() || "Warehouse";
//   const ref_no = String(payload.ref_no ?? "").trim();
//   const remark = String(payload.remark ?? "").trim();
//   const created_by = String(payload.created_by ?? "").trim() || "Web-User";

//   if (!sku) throw Object.assign(new Error("SKU is required"), { status: 400 });
//   if (!txn_type) throw Object.assign(new Error("txn_type is required"), { status: 400 });
//   if (qty <= 0) throw Object.assign(new Error("qty must be > 0"), { status: 400 });

//   // compute current stock
//   const stockRows = await getStockSummary();
//   const row = stockRows.find((r) => String(r.sku) === sku);
//   const available = row ? toNum(row.stock) : 0;

//   // ERP rule
//   if (txn_type === "OUT" && qty > available) {
//     const rejected_id = uid("rej-");
//     await appendRow("REJECTED_TXNS", [
//       rejected_id,
//       new Date().toISOString(),
//       sku,
//       txn_type,
//       qty,
//       available,
//       warehouse,
//       ref_no,
//       remark,
//       created_by,
//       `Insufficient stock. Requested ${qty}, available ${available}.`,
//     ]);

//     const err = new Error(`Insufficient stock. Available ${available}, requested ${qty}.`);
//     err.status = 400;
//     err.rejected_id = rejected_id;
//     err.available_stock = available;
//     throw err;
//   }

//   // ledger row (match your header style)
//   const txn_id = uid("");
//   const ts = new Date().toISOString();

//   const qty_in = txn_type === "IN" ? qty : 0;
//   const qty_out = txn_type === "OUT" ? qty : 0;

//   await appendRow("INVENTORY_LEDGER", [
//     txn_id,
//     ts,
//     sku,
//     txn_type,
//     qty_in,
//     qty_out,
//     warehouse,
//     ref_no,
//     remark,
//     created_by,
//     qty_in,  // qty_in_num
//     qty_out, // qty_out_num
//   ]);

//   // Optional: update ITEMS_MASTER current_stock if column exists
//   try {
//     const items = await readTab("ITEMS_MASTER");
//     const ihm = headerMap(items.headers);
//     const iSku = ihm["sku"];
//     const iCur = ihm["current_stock"];

//     if (iSku != null && iCur != null) {
//       const idx = items.rows.findIndex((r) => String(r[iSku] ?? "").trim() === sku);
//       if (idx >= 0) {
//         const newStock = available + qty_in - qty_out;
//         const colLetter = String.fromCharCode(65 + iCur); // A=0
//         const rowNumber = idx + 2;
//         await updateCell("ITEMS_MASTER", `${colLetter}${rowNumber}`, newStock);
//       }
//     }
//   } catch (_) {}

//   return {
//     ok: true,
//     txn_id,
//     sku,
//     txn_type,
//     qty,
//     warehouse,
//     ref_no,
//     remark,
//     created_by,
//   };
// }

// async function postRejectedTxn({
//   rejected_id,
//   sku,
//   txn_type,
//   qty,
//   warehouse,
//   ref_no,
//   remark,
//   created_by,
//   meta_json,
// }) {
//   const ts = new Date().toISOString();
//   await appendRow("REJECTED_TXNS", [
//     rejected_id,
//     ts,
//     sku,
//     txn_type,
//     qty,
//     "",          // available (optional)
//     warehouse,
//     ref_no,
//     remark,
//     created_by,
//     meta_json || "",
//   ]);
// }
// module.exports = {
//   getStockSummary,
//   getLedger,
//   postTxn,
//   listItemsForDropdown,
//   postRejectedTxn, 
// };


// backend/services/inventoryService.js
const { google } = require("googleapis");
const crypto = require("crypto");

const CENTRAL_SHEET_ID =
  process.env.CENTRAL_SHEET_ID || process.env.SHEET_ID || process.env.GS_SHEET_ID;

const IMS_SHEET_ID = process.env.IMS_SHEET_ID;

const KEYFILE =
  process.env.GOOGLE_APPLICATION_CREDENTIALIALS ||
  process.env.GOOGLE_APPLICATION_CREDENTIALS;

const SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];

// CENTRAL tabs
const TAB_LEDGER = process.env.INVENTORY_LEDGER_SHEET || "INVENTORY_LEDGER";
const TAB_STOCK_SUMMARY = process.env.STOCK_SUMMARY_SHEET || "STOCK_SUMMARY";
const TAB_REJECTED = process.env.REJECTED_TXNS_SHEET || "REJECTED_TXNS";

// IMS tabs (Source of truth)
const IMS_ITEMS_TAB = process.env.IMS_ITEMS_TAB || "Master Inventory";
const IMS_STOCK_TAB = process.env.IMS_STOCK_TAB || "Product Inventory Level"; // optional later

function makeId(prefix = "") {
  if (crypto.randomUUID) return prefix + crypto.randomUUID();
  return prefix + crypto.randomBytes(16).toString("hex");
}
function nowISO() {
  return new Date().toISOString();
}
function toNum(v) {
  if (v === "" || v === null || v === undefined) return 0;
  const n = Number(String(v).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}
function normHeader(h) {
  return String(h || "").trim().toLowerCase();
}

async function sheetsClient() {
  if (!KEYFILE) throw new Error("Missing GOOGLE_APPLICATION_CREDENTIALS keyFile in .env");
  const auth = new google.auth.GoogleAuth({ keyFile: KEYFILE, scopes: SCOPES });
  return google.sheets({ version: "v4", auth });
}

async function readTab(spreadsheetId, tabName, range = "A:Z") {
  const sheets = await sheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${tabName}!${range}`,
  });
  const values = res.data.values || [];
  const headers = values[0] || [];
  const rows = values.slice(1) || [];
  return { headers, rows };
}

async function appendRow(spreadsheetId, tabName, row) {
  const sheets = await sheetsClient();
  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${tabName}!A:Z`,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [row] },
  });
}

function buildHeaderMap(headers) {
  const map = {};
  headers.forEach((h, i) => (map[normHeader(h)] = i));
  return map;
}

/**
 * ✅ IMS Source of Truth: Item Master list
 */
async function listItemsForDropdown() {
  if (!IMS_SHEET_ID) throw new Error("Missing IMS_SHEET_ID in .env");

  const { headers, rows } = await readTab(IMS_SHEET_ID, IMS_ITEMS_TAB, "A:Z");
  const hm = buildHeaderMap(headers);

  const iSku = hm["sku number"];
  const iName = hm["item name"];
  const iUom = hm["uom"];
  const iStatus = hm["item status"];

  if (iSku == null) throw new Error(`IMS tab "${IMS_ITEMS_TAB}" must have "SKU Number" column`);

  return rows
    .map((r) => ({
      sku: String(r[iSku] || "").trim(),
      item_name: iName != null ? String(r[iName] || "").trim() : "",
      uom: iUom != null ? String(r[iUom] || "").trim() : "",
      item_status: iStatus != null ? String(r[iStatus] || "").trim() : "",
    }))
    .filter((x) => x.sku);
}

async function validateSkuExists(sku) {
  const keySku = String(sku || "").trim();
  if (!keySku) return false;
  const items = await listItemsForDropdown();
  return items.some((x) => String(x.sku).trim() === keySku);
}

/**
 * ✅ CENTRAL: Read STOCK_SUMMARY (your screenshot columns)
 * Columns typically: sku | warehouse | in_qty | out_qty | current_stock
 */
async function getStockSummary({ sku, warehouse } = {}) {
  if (!CENTRAL_SHEET_ID) throw new Error("Missing CENTRAL_SHEET_ID in .env");

  const { headers, rows } = await readTab(CENTRAL_SHEET_ID, TAB_STOCK_SUMMARY, "A:Z");
  const hm = buildHeaderMap(headers);

  // Flexible: handle header names if present, else assume A-E
  const iSku = hm["sku"] ?? 0;
  const iWh = hm["warehouse"] ?? 1;
  const iIn = hm["in_qty"] ?? 2;
  const iOut = hm["out_qty"] ?? 3;
  const iCur = hm["current_stock"] ?? 4;

  let data = rows
    .map((r) => ({
      sku: String(r[iSku] || "").trim(),
      warehouse: String(r[iWh] || "").trim(),
      in_qty: toNum(r[iIn]),
      out_qty: toNum(r[iOut]),
      current_stock: toNum(r[iCur]),
    }))
    .filter((x) => x.sku);

  if (sku) data = data.filter((x) => x.sku === String(sku).trim());
  if (warehouse) data = data.filter((x) => x.warehouse === String(warehouse).trim());

  return { ok: true, count: data.length, data };
}

/**
 * ✅ CENTRAL: Read INVENTORY_LEDGER (recent movements)
 */
async function getLedger({ sku, warehouse, limit = 200 } = {}) {
  if (!CENTRAL_SHEET_ID) throw new Error("Missing CENTRAL_SHEET_ID in .env");

  const { headers, rows } = await readTab(CENTRAL_SHEET_ID, TAB_LEDGER, "A:Z");
  const hm = buildHeaderMap(headers);

  // Try header-based positions; fallback to our write format:
  // txn_id, ts, sku, txn_type, qty_in, qty_out, warehouse, ref_no, remark, created_by, ...
  const iId = hm["txn_id"] ?? hm["id"] ?? 0;
  const iTs = hm["ts"] ?? hm["date"] ?? hm["datetime"] ?? 1;
  const iSku = hm["sku"] ?? 2;
  const iType = hm["txn_type"] ?? hm["type"] ?? 3;
  const iIn = hm["qty_in"] ?? hm["in_qty"] ?? 4;
  const iOut = hm["qty_out"] ?? hm["out_qty"] ?? 5;
  const iWh = hm["warehouse"] ?? hm["loc"] ?? 6;
  const iRef = hm["ref_no"] ?? hm["ref"] ?? 7;
  const iRemark = hm["remark"] ?? 8;
  const iBy = hm["created_by"] ?? hm["user"] ?? 9;

  let data = rows
    .map((r) => ({
      txn_id: String(r[iId] || "").trim(),
      ts: String(r[iTs] || "").trim(),
      sku: String(r[iSku] || "").trim(),
      txn_type: String(r[iType] || "").trim(),
      qty_in: toNum(r[iIn]),
      qty_out: toNum(r[iOut]),
      warehouse: String(r[iWh] || "").trim(),
      ref_no: String(r[iRef] || "").trim(),
      remark: String(r[iRemark] || "").trim(),
      created_by: String(r[iBy] || "").trim(),
    }))
    .filter((x) => x.sku);

  if (sku) data = data.filter((x) => x.sku === String(sku).trim());
  if (warehouse) data = data.filter((x) => x.warehouse === String(warehouse).trim());

  // Sort latest first if ts looks ISO-ish
  data.sort((a, b) => (b.ts || "").localeCompare(a.ts || ""));

  return { ok: true, count: data.length, data: data.slice(0, Number(limit) || 200) };
}

/**
 * ✅ Post movement to CENTRAL ledger only (no stock writing to item master)
 */
async function postTxn(payload) {
  if (!CENTRAL_SHEET_ID) throw new Error("Missing CENTRAL_SHEET_ID in .env");

  const sku = String(payload?.sku ?? "").trim();
  const rawType = String(payload?.txn_type ?? "").trim().toUpperCase();
  const qty = toNum(payload?.qty);
  const warehouse = String(payload?.warehouse ?? "").trim() || "Warehouse";
  const ref_no = String(payload?.ref_no ?? "").trim();
  const remark = String(payload?.remark ?? "").trim();
  const created_by = String(payload?.created_by ?? "").trim() || "Web-User";

  if (!sku) throw Object.assign(new Error("SKU is required"), { status: 400 });
  if (!rawType) throw Object.assign(new Error("txn_type is required"), { status: 400 });
  if (qty <= 0) throw Object.assign(new Error("qty must be > 0"), { status: 400 });

  const txn_type =
    rawType === "OUT" || rawType === "ISSUE" || rawType === "CONSUME"
      ? "OUT"
      : "IN";

  const exists = await validateSkuExists(sku);
  if (!exists) {
    throw Object.assign(
      new Error(`SKU "${sku}" not found in IMS "${IMS_ITEMS_TAB}"`),
      { status: 400 }
    );
  }

  const txn_id = makeId("");
  const ts = nowISO();

  const qty_in = txn_type === "IN" ? qty : 0;
  const qty_out = txn_type === "OUT" ? qty : 0;

  await appendRow(CENTRAL_SHEET_ID, TAB_LEDGER, [
    txn_id,
    ts,
    sku,
    txn_type,
    qty_in,
    qty_out,
    warehouse,
    ref_no,
    remark,
    created_by,
  ]);

  return { ok: true, txn_id, ts };
}

async function logRejected(reason, payload) {
  if (!CENTRAL_SHEET_ID) return;
  await appendRow(CENTRAL_SHEET_ID, TAB_REJECTED, [
    makeId("rej-"),
    nowISO(),
    payload?.sku || "",
    payload?.txn_type || "",
    payload?.qty || "",
    payload?.warehouse || "",
    payload?.ref_no || "",
    payload?.remark || "",
    payload?.created_by || "",
    reason || "",
  ]);
}

module.exports = {
  // IMS master
  listItemsForDropdown,
  validateSkuExists,

  // Central views
  getStockSummary,
  getLedger,

  // Posting
  postTxn,
  logRejected,
};
