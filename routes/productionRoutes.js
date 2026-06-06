// backend/routes/productionRoutes.js
const express = require("express");
const router = express.Router();
const productionService = require("../services/productionService");

router.post("/preview", async (req, res) => {
  try {
    const data = await productionService.preview(req.body || {});
    res.json({ ok: true, ...data });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message || "Preview failed" });
  }
});

router.post("/post", async (req, res) => {
  try {
    const data = await productionService.post(req.body || {});
    res.json(data);
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message || "Post failed" });
  }
});

module.exports = router;
