// backend/services/sheetsApi.js
const { google } = require("googleapis");

const SCOPES = ["https://www.googleapis.com/auth/spreadsheets"];
const KEYFILE =
  process.env.GOOGLE_APPLICATION_CREDENTIALIALS || // (your env typo)
  process.env.GOOGLE_APPLICATION_CREDENTIALS;

let _sheets = null;

async function sheetsClient() {
  if (_sheets) return _sheets;
  const auth = new google.auth.GoogleAuth({ keyFile: KEYFILE, scopes: SCOPES });
  _sheets = google.sheets({ version: "v4", auth });
  return _sheets;
}

async function readTab(spreadsheetId, tabName, a1Range = "A:Z") {
  const sheets = await sheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${tabName}!${a1Range}`,
  });
  const values = res.data.values || [];
  return { headers: values[0] || [], rows: values.slice(1) };
}

async function appendRow(spreadsheetId, tabName, row) {
  const sheets = await sheetsClient();
  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${tabName}!A:Z`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [row] },
  });
}

module.exports = { readTab, appendRow };
