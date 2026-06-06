// backend/googleSheetClient.js
const { google } = require("googleapis");
const path = require("path");

// Service account auth
const auth = new google.auth.GoogleAuth({
  keyFile: path.join(__dirname, process.env.GOOGLE_APPLICATION_CREDENTIALS),
  scopes: ["https://www.googleapis.com/auth/spreadsheets"],
});

async function getSheetsClient() {
  const authClient = await auth.getClient();
  const sheets = google.sheets({ version: "v4", auth: authClient });
  return sheets;
}

// READ: return 2D array of values
// sheetIdOverride -> agar pass karo to wahi sheet use hogi, warna SHEET_ID
async function readRange(rangeA1, sheetIdOverride) {
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetIdOverride || process.env.SHEET_ID,
    range: rangeA1,
  });
  return res.data.values || [];
}

async function writeRange(rangeA1, values2D, sheetIdOverride) {
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.update({
    spreadsheetId: sheetIdOverride || process.env.SHEET_ID,
    range: rangeA1,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: values2D },
  });
  return res.data;
}

async function appendRow(sheetName, rowValues, sheetIdOverride) {
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.append({
    spreadsheetId: sheetIdOverride || process.env.SHEET_ID,
    range: `${sheetName}!A:Z`,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [rowValues] },
  });
  return res.data;
}

async function appendRows(sheetName, rows, sheetIdOverride) {
  const sheets = await getSheetsClient();
  const res = await sheets.spreadsheets.values.append({
    spreadsheetId: sheetIdOverride || process.env.SHEET_ID,
    range: `${sheetName}!A:Z`,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: rows },
  });
  return res.data;
}

module.exports = {
  readRange,
  writeRange,
  appendRow,
  appendRows
};
