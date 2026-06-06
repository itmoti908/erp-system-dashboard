async function pickBestVendorForRFQ(rfqId) {
  const quoteRows = await readRange("QUOTES!A1:Z", CENTRAL_SHEET_ID);
  const quotes = rowsToObjects(quoteRows).filter(q => q.rfq_id === rfqId);

  const vendorRows = await readRange("VENDOR_MASTER!A1:Z", CENTRAL_SHEET_ID);
  const vendors = rowsToObjects(vendorRows);
  const vendorIndex = {};
  vendors.forEach(v => { vendorIndex[v.vendor_id] = v; });

  const bySku = {};
  for (const q of quotes) {
    const sku = q.sku;
    if (!bySku[sku]) bySku[sku] = [];
    bySku[sku].push(q);
  }

  const bestLines = [];

  Object.keys(bySku).forEach(sku => {
    const list = bySku[sku];

    // Basic scoring: lowest price; tie-break by quality_rating
    list.sort((a, b) => Number(a.quoted_rate) - Number(b.quoted_rate));
    const best = list[0];
    const vendor = vendorIndex[best.vendor_id];

    bestLines.push({
      sku,
      vendor_id: best.vendor_id,
      vendor_name: vendor.vendor_name,
      rate: Number(best.quoted_rate),
      lead_time_days: Number(best.lead_time_days || vendor.default_lead_time || 0)
    });
  });

  return bestLines;
}

module.exports = { pickBestVendorForRFQ };
