router.get("/", async (req, res) => {
  try {
    const items = await getItemsFromSheet(); // your helper
    res.json({ items });
  } catch (err) {
    console.error("Error loading items", err);
    res.status(500).json({ error: "Failed to load items" });
  }
});

// GET /api/items/search?q=hdpe
router.get("/search", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim().toLowerCase();
    const limit = Math.min(25, Number(req.query.limit || 10));

    const items = await inventoryService.listItemsForDropDown(); 
    // (Ye function aap add karoge inventoryService me below)

    const filtered = items
      .filter(x => !q || String(x.item_name).toLowerCase().includes(q) || String(x.sku).includes(q))
      .slice(0, limit);

    res.json({ ok: true, items: filtered });
  } catch (e) {
    res.status(500).json({ ok: false, error: "Search failed" });
  }
});
