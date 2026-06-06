// backend/services/bomService.js
const { readTab } = require("./sheetsApi");

const BOM_SHEET_ID = process.env.BOM_SHEET_ID;
const BOM_LINES_TAB = process.env.BOM_LINES_TAB || "BOM_LINES";
const BOM_HEADER_TAB = process.env.BOM_HEADER_TAB || "BOM_HEADER"; // optional

function toNum(v) {
  const n = Number(String(v ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}

function headerMap(headers = []) {
  const map = {};
  headers.forEach((h, i) => (map[String(h || "").trim()] = i));
  return map;
}

async function getBomForFg(fgSku) {
  if (!BOM_SHEET_ID) throw new Error("BOM_SHEET_ID missing in .env");

  const fgKey = String(fgSku).trim();

  // 1) Read BOM_LINES
  const linesTab = await readTab(BOM_SHEET_ID, BOM_LINES_TAB);
  const hm = headerMap(linesTab.headers);

  const iBom = hm["BOM_ID"];
  const iParentSku = hm["Parent_SKU"];
  const iParentType = hm["Parent_Item_Type"];
  const iCompSku = hm["Component_SKU"];
  const iQty = hm["Qty_per_FG"];

  if (iBom == null || iParentSku == null || iCompSku == null || iQty == null) {
    throw new Error("BOM_LINES missing required columns (BOM_ID, Parent_SKU, Component_SKU, Qty_per_FG)");
  }

  // 2) Filter rows for this FG
  const fgRows = linesTab.rows
    .filter(r => String(r[iParentSku] ?? "").trim() === fgKey)
    .filter(r => (iParentType == null ? true : String(r[iParentType] ?? "").trim().toUpperCase() === "FG"));

  if (!fgRows.length) {
    const err = new Error(`No BOM lines found for FG SKU ${fgKey}`);
    err.status = 404;
    throw err;
  }

  // 3) Pick BOM_ID (latest). Best: use BOM_HEADER if it exists, else last BOM_ID seen.
  let pickedBomId = String(fgRows[fgRows.length - 1][iBom] ?? "").trim();

  try {
    const head = await readTab(BOM_SHEET_ID, BOM_HEADER_TAB);
    const hh = headerMap(head.headers);
    const hBom = hh["BOM_ID"];
    const hUpdated = hh["Last_Updated"] ?? hh["last_updated"] ?? hh["Updated_At"] ?? hh["timestamp"];

    if (hBom != null && hUpdated != null) {
      const candidates = head.rows
        .filter(r => String(r[hBom] ?? "").trim())
        .map(r => ({ bom_id: String(r[hBom]).trim(), last_updated: String(r[hUpdated] ?? "") }))
        .filter(x => fgRows.some(fr => String(fr[iBom] ?? "").trim() === x.bom_id))
        .sort((a,b) => String(b.last_updated).localeCompare(String(a.last_updated)));

      if (candidates.length) pickedBomId = candidates[0].bom_id;
    }
  } catch (_) {
    // BOM_HEADER not present -> OK
  }

  // 4) Build lines for that BOM_ID
  const lines = fgRows
    .filter(r => String(r[iBom] ?? "").trim() === pickedBomId)
    .map(r => ({
      rm_sku: String(r[iCompSku] ?? "").trim(),
      qty_per_fg: toNum(r[iQty]),
    }))
    .filter(x => x.rm_sku && x.qty_per_fg > 0);

  return {
    bom_meta: { bom_id: pickedBomId, bom_last_updated: "" },
    lines,
  };
}

async function listBomHeaders() {
  if (!BOM_SHEET_ID) throw new Error("BOM_SHEET_ID missing in .env");

  const head = await readTab(BOM_SHEET_ID, BOM_HEADER_TAB);
  const hh = headerMap(head.headers);

  // Try to support different header spellings
  const hBom = hh["BOM_ID"] ?? hh["bom_id"];
  const hFg  = hh["FG_SKU"] ?? hh["fg_sku"] ?? hh["Parent_SKU"];
  const hClient = hh["Client"] ?? hh["client"] ?? hh["brand"] ?? hh["Client_Name"];
  const hCat = hh["Category"] ?? hh["category"] ?? hh["Level"];
  const hSource = hh["Source"] ?? hh["source"];
  const hStatus = hh["Status"] ?? hh["status"];
  const hUpdated = hh["Last_Updated"] ?? hh["last_updated"] ?? hh["Updated_At"] ?? hh["timestamp"];

  if (hBom == null) throw new Error("BOM_HEADER missing BOM_ID column");

  const rows = head.rows
    .filter(r => String(r[hBom] ?? "").trim())
    .map(r => ({
      bom_id: String(r[hBom] ?? "").trim(),
      fg_sku: hFg != null ? String(r[hFg] ?? "").trim() : "",
      client: hClient != null ? String(r[hClient] ?? "").trim() : "",
      category: hCat != null ? String(r[hCat] ?? "").trim() : "",
      source: hSource != null ? String(r[hSource] ?? "").trim() : "",
      status: hStatus != null ? String(r[hStatus] ?? "").trim() : "",
      last_updated: hUpdated != null ? String(r[hUpdated] ?? "").trim() : "",
    }));

  // latest first (best effort)
  rows.sort((a,b) => String(b.last_updated).localeCompare(String(a.last_updated)));
  return rows;
}

async function getBomLinesByBomId(bomId) {
  if (!BOM_SHEET_ID) throw new Error("BOM_SHEET_ID missing in .env");

  const key = String(bomId).trim();
  const linesTab = await readTab(BOM_SHEET_ID, BOM_LINES_TAB);
  const hm = headerMap(linesTab.headers);

  const iBom = hm["BOM_ID"] ?? hm["bom_id"];
  const iCompSku = hm["Component_SKU"] ?? hm["component_sku"] ?? hm["RM_SKU"] ?? hm["rm_sku"];
  const iQty = hm["Qty_per_FG"] ?? hm["qty_per_fg"] ?? hm["qty"];

  if (iBom == null || iCompSku == null || iQty == null) {
    throw new Error("BOM_LINES missing required columns (BOM_ID, Component_SKU, Qty_per_FG)");
  }

  return linesTab.rows
    .filter(r => String(r[iBom] ?? "").trim() === key)
    .map(r => ({
      bom_id: key,
      rm_sku: String(r[iCompSku] ?? "").trim(),
      qty_per_fg: toNum(r[iQty]),
    }))
    .filter(x => x.rm_sku && x.qty_per_fg > 0);
}

async function listBoms() {
  if (!BOM_SHEET_ID) throw new Error("BOM_SHEET_ID missing in .env");

  // Try BOM_HEADER first
  try {
    const head = await readTab(BOM_SHEET_ID, BOM_HEADER_TAB);
    const hh = headerMap(head.headers);

    const hBom = hh["BOM_ID"];
    const hFg = hh["FG_SKU"] ?? hh["fg_sku"];
    const hClient = hh["client"] ?? hh["Client"];
    const hCategory = hh["category"] ?? hh["Category"];
    const hSource = hh["source"] ?? hh["Source"];
    const hStatus = hh["status"] ?? hh["Status"];
    const hUpdated =
      hh["Last_Updated"] ??
      hh["last_updated"] ??
      hh["Updated_At"] ??
      hh["timestamp"];

    if (hBom == null) throw new Error("BOM_HEADER missing BOM_ID");

    return head.rows
      .map(r => ({
        bom_id: String(r[hBom] ?? "").trim(),
        fg_sku: hFg != null ? String(r[hFg] ?? "").trim() : "",
        client: hClient != null ? String(r[hClient] ?? "").trim() : "",
        category: hCategory != null ? String(r[hCategory] ?? "").trim() : "",
        source: hSource != null ? String(r[hSource] ?? "").trim() : "",
        status: hStatus != null ? String(r[hStatus] ?? "").trim() : "",
        last_updated: hUpdated != null ? String(r[hUpdated] ?? "").trim() : "",
      }))
      .filter(x => x.bom_id);
  } catch (_) {
    // Fallback: build list from BOM_LINES
    const linesTab = await readTab(BOM_SHEET_ID, BOM_LINES_TAB);
    const hm = headerMap(linesTab.headers);

    const iBom = hm["BOM_ID"];
    const iParentSku = hm["Parent_SKU"];
    const iParentType = hm["Parent_Item_Type"];

    if (iBom == null || iParentSku == null) {
      throw new Error("BOM_LINES missing BOM_ID/Parent_SKU");
    }

    const map = new Map();
    for (const r of linesTab.rows) {
      const bom_id = String(r[iBom] ?? "").trim();
      const fg_sku = String(r[iParentSku] ?? "").trim();
      const pType = iParentType != null ? String(r[iParentType] ?? "").trim().toUpperCase() : "FG";
      if (!bom_id || !fg_sku || pType !== "FG") continue;

      if (!map.has(bom_id)) {
        map.set(bom_id, { bom_id, fg_sku, client: "", category: "", source: "", status: "", last_updated: "" });
      }
    }
    return Array.from(map.values());
  }
}

async function getBomDetail(bomId) {
  if (!BOM_SHEET_ID) throw new Error("BOM_SHEET_ID missing in .env");
  const bom_id = String(bomId || "").trim();
  if (!bom_id) {
    const err = new Error("bom_id required");
    err.status = 400;
    throw err;
  }

  // header (optional)
  let bom = { bom_id };
  try {
    const head = await readTab(BOM_SHEET_ID, BOM_HEADER_TAB);
    const hh = headerMap(head.headers);
    const hBom = hh["BOM_ID"];
    if (hBom != null) {
      const row = head.rows.find(r => String(r[hBom] ?? "").trim() === bom_id);
      if (row) {
        bom = {
          bom_id,
          fg_sku: String(row[hh["FG_SKU"] ?? hh["fg_sku"]] ?? "").trim(),
          client: String(row[hh["client"] ?? hh["Client"]] ?? "").trim(),
          category: String(row[hh["category"] ?? hh["Category"]] ?? "").trim(),
          source: String(row[hh["source"] ?? hh["Source"]] ?? "").trim(),
          status: String(row[hh["status"] ?? hh["Status"]] ?? "").trim(),
          last_updated: String(row[hh["Last_Updated"] ?? hh["last_updated"] ?? hh["Updated_At"] ?? hh["timestamp"]] ?? "").trim(),
        };
      }
    }
  } catch (_) {
    // ok if header tab doesn't exist
  }

  const linesTab = await readTab(BOM_SHEET_ID, BOM_LINES_TAB);
  const hm = headerMap(linesTab.headers);

  const iBom = hm["BOM_ID"];
  const iLineNo = hm["Line_No"] ?? hm["line_no"];
  const iParentLineNo = hm["Parent_Line_No"] ?? hm["parent_line_no"];
  const iCompSku = hm["Component_SKU"];
  const iCompDesc = hm["Component_Desc"] ?? hm["component_desc"];
  const iQty = hm["Qty_per_FG"] ?? hm["qty_per_fg"] ?? hm["Qty_per_Unit"] ?? hm["qty_per_unit"];
  const iUom = hm["UOM"] ?? hm["uom"];
  const iWastage = hm["Wastage_%"] ?? hm["wastage_percent"] ?? hm["Wastage_Percent"];
  const iLevel = hm["Level"] ?? hm["level"];
  const iSource = hm["Source"] ?? hm["source"];

  if (iBom == null || iCompSku == null) {
    const err = new Error("BOM_LINES missing required columns (BOM_ID, Component_SKU)");
    err.status = 500;
    throw err;
  }

  const lines = linesTab.rows
    .filter(r => String(r[iBom] ?? "").trim() === bom_id)
    .map((r, idx) => ({
      line_no: iLineNo != null ? Number(r[iLineNo] || 0) : (idx + 1),
      parent_line_no: iParentLineNo != null ? Number(r[iParentLineNo] || 0) : 0,
      component_sku: String(r[iCompSku] ?? "").trim(),
      component_desc: iCompDesc != null ? String(r[iCompDesc] ?? "").trim() : "",
      qty_per_unit: iQty != null ? toNum(r[iQty]) : 0,
      uom: iUom != null ? String(r[iUom] ?? "").trim() : "",
      wastage_percent: iWastage != null ? toNum(r[iWastage]) : 0,
      source: iSource != null ? String(r[iSource] ?? "").trim() : "",
      level: iLevel != null ? String(r[iLevel] ?? "").trim() : "",
    }))
    .filter(x => x.component_sku);

  if (!lines.length) {
    const err = new Error(`No BOM lines found for ${bom_id}`);
    err.status = 404;
    throw err;
  }

  return { bom, lines };
}


module.exports = { getBomForFg,listBomHeaders, getBomLinesByBomId ,listBoms, getBomDetail };
