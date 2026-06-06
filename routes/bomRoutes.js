const express = require("express");
const router = express.Router();
const bomService = require("../services/bomService");

// GET /api/boms  (list)
router.get("/", async (req, res) => {
  try {
    const rows = await bomService.listBoms();
    res.json({ ok: true, rows, total: rows.length });
  } catch (e) {
    console.error(e);
    res.status(500).json({ ok: false, error: e.message || "Failed to load BOMs" });
  }
});

// GET /api/boms/:bom_id  (detail)
router.get("/:bom_id", async (req, res) => {
  try {
    const bom_id = String(req.params.bom_id || "").trim();
    const data = await bomService.getBomDetail(bom_id);
    res.json({ ok: true, ...data });
  } catch (e) {
    const status = e.status || 500;
    res.status(status).json({ ok: false, error: e.message || "Failed to load BOM detail" });
  }
});

module.exports = router;
