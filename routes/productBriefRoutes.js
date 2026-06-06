// backend/routes/productBriefRoutes.js
const express = require('express');
const router = express.Router();

const { listRecentProductBriefs } = require("../services/productBriefService");

router.get("/", async (req, res) => {
  const limit = Number(req.query.limit || 20);
  const briefs = await listRecentProductBriefs(limit);
  res.json({ briefs });
});



module.exports = router;
