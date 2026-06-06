const express = require("express");
const router = express.Router();

const { buildDashboardMetrics } = require("../services/dashboardService");

router.get("/", async (req, res) => {
  try {
    const data = await buildDashboardMetrics();
    res.json(data);
  } catch (err) {
    console.error("Dashboard error:", err);
    res.status(500).json({ error: err.message || "Dashboard failed" });
  }
});

module.exports = router;
