// // POST txn → INVENTORY_LEDGER me row append
// // GET stock → ledger se stock compute
// // txn post hote hi ITEMS_MASTER.current_stock update


// // services/inventoryLedgerService.js
// const crypto = require("crypto");
// const { getSheetsClient, getSpreadsheetId } = require("./sheetsClient");

// const SHEET_ID = getSpreadsheetId();
// if (!SHEET_ID) throw new Error("Missing SHEET_ID in .env");

// function nowISO() {
//   return new Date().toISOString();
// }

// function makeTxnId() {
//   return crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex");
// }

// function colToA1(colIndex0) {
//   let n = colIndex0 + 1;
//   let s = "";
//   while (n > 0) {
//     const r = (n - 1) % 26;
//     s = String.fromCharCode(65 + r) + s;
//     n = Math.floor((n - 1) / 26);
//   }
//   return s;
// }

// async function getSheetValues(tab, range = "A:Z") {
//   const sheets = getSheetsClient();
//   const res = await sheets.spreadsheets.values.get({
//     spreadsheetId: SHEET_ID,
//     range: `${tab}!${range}`,
//   });
//   return res.data.values || [];
// }

// async function appendRow(tab, row) {
//   const sheets = getSheetsClient();
//   await sheets.spreadsheets.values.append({
//     spreadsheetId: SHEET_ID,
//     range: `${tab}!A:Z`,
//     valueInputOption: "USER_ENTERED",
//     insertDataOption: "INSERT_ROWS",
//     requestBody: { values: [row] },
//   });
// }

// async function updateCell(tab, rowIndex1, colIndex0, value) {
//   const sheets = getSheetsClient();
//   const colA1 = colToA1(colIndex0);
//   const range = `${tab}!${colA1}${rowIndex1}`;
//   await sheets.spreadsheets.values.update({
//     spreadsheetId: SHEET_ID,
//     range,
//     valueInputOption: "USER_ENTERED",
//     requestBody: { values: [[value]] },
//   });
// }

// async function computeStockSummary() {
//   const values = await getSheetValues("INVENTORY_LEDGER", "A:Z");
//   if (values.length < 2) return { bySku: {}, totalTxns: 0 };

//   const header = values[0].map(h => String(h || "").trim());
//   const idx = (name) => header.indexOf(name);

//   const skuI = idx("sku");
//   const inI  = idx("qty_in_num");
//   const outI = idx("qty_out_num");

//   if (skuI === -1 || inI === -1 || outI === -1) {
//     throw new Error("INVENTORY_LEDGER headers missing (sku/qty_in_num/qty_out_num)");
//   }

//   const bySku = {};
//   for (let r = 1; r < values.length; r++) {
//     const row = values[r];
//     const sku = String(row[skuI] || "").trim();
//     if (!sku) continue;

//     const qtyIn  = Number(row[inI] || 0) || 0;
//     const qtyOut = Number(row[outI] || 0) || 0;

//     if (!bySku[sku]) bySku[sku] = { sku, qtyIn: 0, qtyOut: 0, stock: 0 };
//     bySku[sku].qtyIn += qtyIn;
//     bySku[sku].qtyOut += qtyOut;
//     bySku[sku].stock = bySku[sku].qtyIn - bySku[sku].qtyOut;
//   }

//   return { bySku, totalTxns: values.length - 1 };
// }

// async function recomputeAndUpdateItemStock(sku) {
//   const { bySku } = await computeStockSummary();
//   const stock = bySku[sku]?.stock ?? 0;

//   const items = await getSheetValues("ITEMS_MASTER", "A:Z");
//   if (items.length < 2) return { sku, stock, updated: false, reason: "ITEMS_MASTER empty" };

//   const header = items[0].map(h => String(h || "").trim());
//   const skuCol = header.indexOf("sku");
//   const stockCol = header.indexOf("current_stock");

//   if (skuCol === -1 || stockCol === -1) {
//     return { sku, stock, updated: false, reason: "ITEMS_MASTER missing sku/current_stock headers" };
//   }

//   let row1 = -1;
//   for (let i = 1; i < items.length; i++) {
//     if (String(items[i][skuCol] || "").trim() === String(sku).trim()) {
//       row1 = i + 1; // 1-based row number
//       break;
//     }
//   }

//   if (row1 === -1) return { sku, stock, updated: false, reason: "SKU not found in ITEMS_MASTER" };

//   await updateCell("ITEMS_MASTER", row1, stockCol, stock);
//   return { sku, stock, updated: true };
// }

// /**
//  * POST txn payload:
//  * { sku, txn_type, qty, warehouse, ref_no, remark, created_by }
//  *
//  * txn_type allowed: IN, OUT, OPENING, ADJUST_IN, ADJUST_OUT
//  */
// async function postTxn(payload) {
//   const sku = String(payload.sku || "").trim();
//   const type = String(payload.txn_type || "").trim().toUpperCase();
//   const qtyNum = Number(payload.qty);

//   if (!sku) throw new Error("sku is required");
//   if (!type) throw new Error("txn_type is required");
//   if (!Number.isFinite(qtyNum) || qtyNum <= 0) throw new Error("qty must be a positive number");

//   let qtyIn = 0, qtyOut = 0;
//   if (type === "IN" || type === "OPENING" || type === "ADJUST_IN") qtyIn = qtyNum;
//   else if (type === "OUT" || type === "ADJUST_OUT") qtyOut = qtyNum;
//   else throw new Error("txn_type must be IN/OUT/OPENING/ADJUST_IN/ADJUST_OUT");

//   const txn_id = makeTxnId();
//   const txn_datetime = nowISO();

//   // inventory ledger columns (as per your sheet):
//   // txn_id, txn_datetime, sku, txn_type, qty_in, qty_out, warehouse, ref_no, remark, created_by, qty_in_num, qty_out_num
//   const row = [
//     txn_id,
//     txn_datetime,
//     sku,
//     type,
//     qtyIn ? qtyIn : "",
//     qtyOut ? qtyOut : "",
//     payload.warehouse || "",
//     payload.ref_no || "",
//     payload.remark || "",
//     payload.created_by || "",
//     qtyIn ? qtyIn : 0,
//     qtyOut ? qtyOut : 0,
//   ];

//   await appendRow("INVENTORY_LEDGER", row);

//   const upd = await recomputeAndUpdateItemStock(sku);

//   return {
//     txn_id,
//     sku,
//     txn_type: type,
//     qtyIn,
//     qtyOut,
//     updatedStock: upd.stock,
//     itemsMasterUpdated: upd.updated,
//   };
// }

// module.exports = {
//   postTxn,
//   computeStockSummary,
//   recomputeAndUpdateItemStock,
// };
