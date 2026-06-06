// backend/services/productBriefService.js
const { readRange } = require("../googleSheetClient");

const PRODUCT_BRIEF_SHEET_ID = process.env.PRODUCT_BRIEF_SHEET_ID;
const PRODUCT_BRIEF_TAB_NAME =
  process.env.PRODUCT_BRIEF_TAB_NAME || "Enquiry Capture Form";

function normalize(str) {
  return (str || "").toString().trim().toLowerCase();
}

async function listRecentProductBriefs(limit = 25) {
  if (!PRODUCT_BRIEF_SHEET_ID) {
    console.warn("PRODUCT_BRIEF_SHEET_ID not set in .env");
    return [];
  }

  const range = `${PRODUCT_BRIEF_TAB_NAME}!A1:Z`;
  const rows = await readRange(range, PRODUCT_BRIEF_SHEET_ID);

  if (!rows || rows.length < 2) return [];

  const [headerRow, ...data] = rows;
  const headers = headerRow.map(normalize);

  const idx = (label) => headers.indexOf(normalize(label));

  const col = {
    timestamp: 0, // Google Form always puts Timestamp in col A
    salesPerson: idx("Sales Person Name"),
    companyName: idx("Company Name"),
    companyLocation: idx("Company Location"),
    contactPerson: idx("Contact Person"),
    contactNumber: idx("Contact Number"),
    emailAddress: idx("Email Address"),
    productVertical: idx("Product Vertical"),
    requirement: idx("Requirement"),
    source: idx("Source"),
    salesCategory: idx("Sales Category"),
  };

  const safeVal = (row, i) => (i === -1 ? "" : (row[i] || ""));

  // Latest entries sabse niche – reverse and take top `limit`
  const recent = data.filter(r => r && r.length && r[0]).reverse().slice(0, limit);

  return recent.map((row) => ({
    timestamp: safeVal(row, col.timestamp),
    salesPerson: safeVal(row, col.salesPerson),
    companyName: safeVal(row, col.companyName),
    companyLocation: safeVal(row, col.companyLocation),
    contactPerson: safeVal(row, col.contactPerson),
    contactNumber: safeVal(row, col.contactNumber),
    emailAddress: safeVal(row, col.emailAddress),
    productVertical: safeVal(row, col.productVertical),
    requirement: safeVal(row, col.requirement),
    source: safeVal(row, col.source),
    salesCategory: safeVal(row, col.salesCategory),
  }));
}

module.exports = {
  listRecentProductBriefs,
};
