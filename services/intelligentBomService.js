const { google } = require("googleapis");

function getSheetsClient() {
  const auth = new google.auth.GoogleAuth({
    credentials: JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON),
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  });
  return google.sheets({ version: "v4", auth });
}

async function readRange(spreadsheetId, range) {
  const sheets = getSheetsClient();
  const resp = await sheets.spreadsheets.values.get({ spreadsheetId, range });
  return resp.data.values || [];
}

async function getBomForFgSku(fgSku) {
  const sheetId = process.env.INTELLIGENT_BOM_SHEET_ID;
  if (!sheetId) throw new Error("INTELLIGENT_BOM_SHEET_ID missing");

  const headerRows = await readRange(sheetId, "BOM_HEADER!A2:H");
  const row = headerRows.find(r => String(r[1] || "").trim() === String(fgSku).trim());
  if (!row) return null;

  const bom_id = String(row[0] || "").trim();
  const fg_name = String(row[2] || "").trim();
  const bom_last_updated = String(row[7] || "").trim(); // Created_At

  const lineRows = await readRange(sheetId, "BOM_LINES!A2:K");
  const lines = lineRows
    .filter(r => String(r[0] || "").trim() === bom_id)
    .map(r => ({
      bom_id,
      parent_sku: String(r[1] || "").trim(),
      component_sku: String(r[3] || "").trim(),
      component_name: String(r[4] || "").trim(),
      component_item_type: String(r[5] || "").trim(), // RM / SFG
      uom: String(r[8] || "").trim(),
      qty_per_fg: Number(r[9] || 0),
    }))
    .filter(x => x.component_sku && x.qty_per_fg > 0);

  return { bom_id, fgSku, fg_name, bom_last_updated, lines };
}

module.exports = { getBomForFgSku };
