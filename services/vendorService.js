const { readRange } = require("../googleSheetClient");
const CENTRAL_SHEET_ID = process.env.CENTRAL_ERP_SHEET_ID;

// same helper again
function rowsToObjects(rows) {
  if (!rows || !rows.length) return [];
  const headers = rows[0];
  return rows.slice(1).map(row => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = row[idx] ?? "";
    });
    return obj;
  });
}

async function getVendorsForSku(sku) {
  // vendor_items
  const vendorItemRows = await readRange("VENDOR_ITEMS!A1:Z", CENTRAL_SHEET_ID);
  const vendorItems = rowsToObjects(vendorItemRows);

  // vendor master
  const vendorRows = await readRange("VENDOR_MASTER!A1:Z", CENTRAL_SHEET_ID);
  const vendors = rowsToObjects(vendorRows);

  const vendorIndex = {};
  vendors.forEach(v => {
    vendorIndex[v.vendor_id] = v;
  });

  return vendorItems
    .filter(vi => String(vi.sku) === String(sku))
    .map(vi => ({
      ...vendorIndex[vi.vendor_id],
      last_rate: vi.last_rate,
      default_lead_time: vi.default_lead_time,
    }));
}

module.exports = { getVendorsForSku };
