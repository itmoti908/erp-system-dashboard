const { appendRow } = require("../googleSheetClient");
const { getVendorsForSku } = require("./vendorService");

async function createRFQFromShortages(shortages, createdBy, requiredDate) {
  const rfqId = "RFQ-" + Date.now(); // simple

  // 1) RFQ_MASTER row
  await appendRow("RFQ_MASTER", [
    rfqId,
    new Date().toISOString(),
    createdBy,
    "Open"
  ]);

  // 2) RFQ_LINES rows
  for (const s of shortages) {
    await appendRow("RFQ_LINES", [
      rfqId,
      s.sku,
      s.shortage,
      requiredDate
    ]);
  }

  // 3) Vendors for each sku
  const vendorMap = {};
  for (const s of shortages) {
    vendorMap[s.sku] = await getVendorsForSku(s.sku);
  }
  return { rfqId, vendorMap };
}

module.exports = { createRFQFromShortages };
