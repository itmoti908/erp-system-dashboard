// services/sheetsClient.js
const path = require("path");
const { google } = require("googleapis");

function getSheetsClient() {
  const keyFile =
    process.env.GOOGLE_APPLICATION_CREDENTIALIALS
      ? path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALIALS)
      : path.resolve(process.cwd(), "service-account-key.json");

  const auth = new google.auth.GoogleAuth({
    keyFile,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });

  return google.sheets({ version: "v4", auth });
}

function getSpreadsheetId() {
  // Your env uses SHEET_ID (keep fallback too)
  return process.env.SHEET_ID || process.env.GS_SHEET_ID;
}

module.exports = { getSheetsClient, getSpreadsheetId };
