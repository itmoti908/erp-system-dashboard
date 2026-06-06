// backend/routes/inventoryRoutes.js
const express = require("express");
const router = express.Router();
const inventoryService = require("../services/inventoryService");

// GET /api/inventory/items (for dropdown)
router.get("/items", async (req, res) => {
  try {
    const items = await inventoryService.listItemsForDropdown();
    res.json({ items });
  } catch (err) {
    res.status(500).json({ error: err.message || "Failed to load items" });
  }
});


// GET /api/inventory/stock
router.get("/stock", async (req, res) => {
  try {
    const rows = await inventoryService.getStockSummary();
    res.json({ ok: true, rows, totalSkus: rows.length });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: "Failed to compute stock" });
  }
});

// GET /api/inventory/ledger?limit=50
router.get("/ledger", async (req, res) => {
  try {
    const limit = Number(req.query.limit || 50);
    const rows = await inventoryService.getLedger(limit);
    res.json({ ok: true, rows, total: rows.length });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: "Failed to load ledger" });
  }
});

// POST /api/inventory/txn
router.post("/txn", async (req, res) => {
  try {
    const result = await inventoryService.postTxn(req.body || {});
    res.json(result);
  } catch (e) {
    const status = e.status || 500;
    res.status(status).json({
      ok: false,
      error: e.message || "Failed to post txn",
      rejected_id: e.rejected_id,
      available_stock: e.available_stock,
    });
  }
});

module.exports = router;
