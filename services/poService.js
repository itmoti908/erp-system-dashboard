async function createPODraft(rfqId, bestLines, createdBy) {
  const poId = "PO-" + Date.now();

  // PO_MASTER row
  await appendRow("PO_MASTER", [
    poId,
    bestLines[0].vendor_id, // assuming one vendor; later handle multi
    "Draft",
    new Date().toISOString(),
    "", // approved_by
    ""
  ]);

  // PO_LINES rows
  for (const line of bestLines) {
    await appendRow("PO_LINES", [
      poId,
      line.sku,
      line.rate,
      line.lead_time_days
      // add qty, uom etc from RFQ_LINES if needed
    ]);
  }

  return poId;
}

module.exports = { createPODraft };
