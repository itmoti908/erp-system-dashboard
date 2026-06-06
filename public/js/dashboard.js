// public/js/dashboard.js
// SAFE Dashboard bootstrap: nav first, then data loads. No duplicate DOMContentLoaded.
// No optional-chaining assignment bugs. No redeclare errors.

(function () {
  // -----------------------------
  // GLOBAL SAFE STATE
  // -----------------------------
  window.itemsPerPage = window.itemsPerPage ?? 10;
  window.currentPage = window.currentPage ?? { boms: 1, ims: 1 };
  window.filters = window.filters ?? { boms: {}, ims: {} };

  window.bomData = window.bomData || [];
  window.imsData = window.imsData || [];
  window.stockMovements = window.stockMovements || [];

  // -----------------------------
  // NAVIGATION (fallback if shared.js missing)
  // -----------------------------
  window.navigateToPage =
    window.navigateToPage ||
    function navigateToPage(page) {
      document.querySelectorAll(".nav-item").forEach((nav) => {
        nav.classList.toggle("active", nav.getAttribute("data-page") === page);
      });

      const titles = {
        dashboard: "Dashboard",
        briefs: "Product Briefs",
        boms: "BOM List",
        "bom-detail": "BOM Detail",
        ims: "SKU / IMS Master",
        stock: "Stock & Movements",
        chat: "Internal Chat Assistant",
        rfqs: "RFQ List",
        pos: "Purchase Orders",
      };

      const titleEl = document.getElementById("pageTitle");
      if (titleEl) titleEl.textContent = titles[page] || "Dashboard";

      document.querySelectorAll(".page-section").forEach((sec) => {
        sec.classList.remove("active");
      });

      const activeSec = document.getElementById(page);
      if (activeSec) activeSec.classList.add("active");
    };

  window.goToBOMs = window.goToBOMs || function goToBOMs() {
    window.navigateToPage("boms");
  };

  // -----------------------------
  // DASHBOARD CARDS (safe)
  // -----------------------------
  window.renderDashboardCards =
    window.renderDashboardCards ||
    function renderDashboardCards() {
      const bomData = window.bomData || [];
      const imsData = window.imsData || [];

      const totalBOMsEl = document.getElementById("totalBOMs");
      if (totalBOMsEl) totalBOMsEl.textContent = String(bomData.length);

      const bomsThisMonthEl = document.getElementById("bomsThisMonth");
      if (bomsThisMonthEl) {
        const now = new Date();
        const month = now.getMonth();
        const year = now.getFullYear();

        const count = bomData.filter((b) => {
          if (!b.lastUpdated) return false;
          const d = new Date(b.lastUpdated);
          return d.getMonth() === month && d.getFullYear() === year;
        }).length;

        bomsThisMonthEl.textContent = String(count);
      }

      const lowStockCount = imsData.filter(
        (i) => Number(i.stockOnHand || 0) < Number(i.minLevel || 0)
      ).length;

      const lowStockEl = document.getElementById("lowStockSKUs");
      if (lowStockEl) lowStockEl.textContent = String(lowStockCount);
    };

  // -----------------------------
  // DASHBOARD CHARTS (safe)
  // -----------------------------
  window.initializeDashboardCharts =
    window.initializeDashboardCharts ||
    async function initializeDashboardCharts() {
      let data;
      try {
        const res = await fetch("/api/dashboard");
        if (!res.ok) throw new Error("HTTP " + res.status);
        data = await res.json();
      } catch (err) {
        console.warn("Dashboard API failed; using defaults:", err);
        data = {
          totalBoms: (window.bomData || []).length,
          bomsThisMonth: 0,
          lowStockSkus: 0,
          openProductionPlans: 0,
          rmConsumption: { labels: [], values: [] },
          stockByLevel: { FG: 0, SFG: 0, RM: 0 },
          systemAlerts: { lowStockCount: 0, pendingBomCount: 0, missingBomCount: 0 },
        };
      }

      // Card overrides from API (safe assignment)
      const el1 = document.getElementById("totalBOMs");
      if (el1 && data.totalBoms != null) el1.textContent = String(data.totalBoms);

      const el2 = document.getElementById("bomsThisMonth");
      if (el2 && data.bomsThisMonth != null) el2.textContent = String(data.bomsThisMonth);

      const el3 = document.getElementById("lowStockSKUs");
      if (el3 && data.lowStockSkus != null) el3.textContent = String(data.lowStockSkus);

      const openPlansCard = document.querySelector(".stat-card:nth-child(4) .stat-value");
      if (openPlansCard) openPlansCard.textContent = String(data.openProductionPlans ?? 0);

      // Charts (only if Chart exists + canvas exists)
      if (typeof Chart !== "undefined") {
        const c1 = document.getElementById("consumptionChart");
        if (c1 && c1.getContext) {
          const ctx1 = c1.getContext("2d");
          const rc = data.rmConsumption || { labels: [], values: [] };

          if (window.rmConsumptionChart?.destroy) window.rmConsumptionChart.destroy();
          window.rmConsumptionChart = new Chart(ctx1, {
            type: "bar",
            data: {
              labels: rc.labels,
              datasets: [{ label: "RM Consumption", data: rc.values }],
            },
            options: {
              responsive: true,
              maintainAspectRatio: false,
              plugins: { legend: { display: false } },
            },
          });
        }

        const c2 = document.getElementById("stockChart");
        if (c2 && c2.getContext) {
          const ctx2 = c2.getContext("2d");
          const sbl = data.stockByLevel || {};
          const labels2 = ["FG", "SFG", "RM"];
          const values2 = labels2.map((k) => sbl[k] || 0);

          if (window.stockByLevelChart?.destroy) window.stockByLevelChart.destroy();
          window.stockByLevelChart = new Chart(ctx2, {
            type: "doughnut",
            data: { labels: labels2, datasets: [{ data: values2 }] },
            options: { responsive: true, maintainAspectRatio: false },
          });
        }
      }

      // Alerts (safe)
      if (typeof window.showAlertsPopup === "function") {
        window.showAlertsPopup(data.systemAlerts || {});
      }
    };

  // -----------------------------
  // ALERTS POPUP (safe)
  // -----------------------------
  window.showAlertsPopup =
    window.showAlertsPopup ||
    function showAlertsPopup(systemAlerts) {
      const issues = [];
      if ((systemAlerts.lowStockCount || 0) > 0)
        issues.push(`Low stock: ${systemAlerts.lowStockCount} SKUs below minimum level.`);
      if ((systemAlerts.pendingBomCount || 0) > 0)
        issues.push(`Pending BOMs: ${systemAlerts.pendingBomCount} BOM(s) not yet Active.`);
      if ((systemAlerts.missingBomCount || 0) > 0)
        issues.push(`Missing BOM: ${systemAlerts.missingBomCount} FG SKUs without BOM.`);

      if (!issues.length) return;

      const list = document.getElementById("alerts-modal-list");
      const modal = document.getElementById("alerts-modal");
      if (!list || !modal) return;

      list.innerHTML = "";
      issues.forEach((msg) => {
        const li = document.createElement("li");
        li.textContent = msg;
        list.appendChild(li);
      });

      modal.style.display = "flex";
    };

  // -----------------------------
  // DATA LOADERS (define only if missing)
  // -----------------------------
  window.loadBomDataFromBackend =
    window.loadBomDataFromBackend ||
    async function loadBomDataFromBackend() {
      try {
        const res = await fetch("/api/boms");
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();

        window.bomData = (data.boms || []).map((raw) => ({
          id: raw.bom_id || raw.id || "",
          fgSku: raw.fg_sku || raw.fgSku || "",
          client: raw.client || "",
          category: raw.category || "",
          source: raw.source || "",
          status: raw.status || "Draft",
          lastUpdated: raw.lastUpdated || raw.last_updated || "",
        }));

        localStorage.setItem("bomData", JSON.stringify(window.bomData));
      } catch (e) {
        console.warn("[BOM] backend failed; using localStorage.", e);
        const stored = localStorage.getItem("bomData");
        window.bomData = stored ? JSON.parse(stored) : [];
      }
      return window.bomData;
    };

  window.loadStockMovementsFromBackend =
    window.loadStockMovementsFromBackend ||
    async function loadStockMovementsFromBackend() {
      try {
        const res = await fetch("/api/inventory/ledger?limit=50");
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        const rows = data.ledger || [];

        window.stockMovements = rows.map((r) => {
          const t = String(r.type || r.txn_type || "").toUpperCase();
          const qty = Number(r.qty || r.qty_in || r.qty_out || 0);
          return {
            date: String(r.date || r.txn_datetime || "").split(" ")[0],
            sku: r.sku,
            name: r.name || r.item_name || "",
            type: t,
            qty: t === "OUT" ? -qty : qty,
            ref: r.ref || r.ref_no || "",
            user: r.user || r.created_by || "",
            warehouse: r.warehouse || "",
          };
        });

        localStorage.setItem("stockMovements", JSON.stringify(window.stockMovements));
      } catch (e) {
        console.warn("[LEDGER] backend failed; using localStorage.", e);
        window.stockMovements = JSON.parse(localStorage.getItem("stockMovements") || "[]");
      }
      return window.stockMovements;
    };

  // -----------------------------
  // MAIN INITIALIZER (ONE TIME)
  // -----------------------------
  document.addEventListener("DOMContentLoaded", async () => {
    // ✅ 1) Bind sidebar clicks FIRST (nav works even if init fails)
    document.querySelectorAll(".nav-item").forEach((item) => {
      item.addEventListener("click", () => {
        const page = item.getAttribute("data-page");
        window.navigateToPage(page);

        // lazy loads
        if (page === "briefs" && typeof window.loadProductBriefs === "function") window.loadProductBriefs();
        if (page === "rfqs" && typeof window.loadRFQList === "function") window.loadRFQList();
        if (page === "pos" && typeof window.loadPOList === "function") window.loadPOList();
      });
    });

    // ✅ 2) close alerts modal
    const alertsClose = document.getElementById("alerts-modal-close");
    if (alertsClose) {
      alertsClose.addEventListener("click", () => {
        const m = document.getElementById("alerts-modal");
        if (m) m.style.display = "none";
      });
    }

    // ✅ 3) Chat enter key support (doesn't crash if missing)
    const floatInput = document.getElementById("floatChatInput");
    if (floatInput) {
      floatInput.addEventListener("keypress", (e) => {
        if (e.key === "Enter" && typeof window.sendFloatMessage === "function") {
          window.sendFloatMessage();
        }
      });
    }
    const mainInput = document.getElementById("chatMainInput");
    if (mainInput) {
      mainInput.addEventListener("keypress", (e) => {
        if (e.key === "Enter" && typeof window.sendMainMessage === "function") {
          window.sendMainMessage();
        }
      });
    }

    // ✅ 4) IMS filters (safe)
    ["imsSearchInput", "imsLevelFilter", "imsSourceFilter"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(id === "imsSearchInput" ? "input" : "change", () => {
        if (typeof window.applyIMSFilters === "function") window.applyIMSFilters();
      });
    });

    // ✅ 5) Now do data loads (safe - one failure won’t kill others)
    try {
      if (typeof window.loadIMSDataFromBackend === "function") await window.loadIMSDataFromBackend();
    } catch (e) {
      console.warn("IMS load failed:", e);
    }

    try {
      if (typeof window.loadBomDataFromBackend === "function") await window.loadBomDataFromBackend();
    } catch (e) {
      console.warn("BOM load failed:", e);
    }

    try {
      if (typeof window.loadStockMovementsFromBackend === "function") await window.loadStockMovementsFromBackend();
    } catch (e) {
      console.warn("Ledger load failed:", e);
    }

    // ✅ 6) Render (safe)
    try {
      if (typeof window.initializeDashboardCharts === "function") await window.initializeDashboardCharts();
    } catch (e) {
      console.warn("Charts failed:", e);
    }

    try {
      if (typeof window.renderDashboardCards === "function") window.renderDashboardCards();
    } catch (e) {
      console.warn("Cards render failed:", e);
    }

    if (typeof window.renderBOMTable === "function") window.renderBOMTable();
    if (typeof window.renderIMSTable === "function") window.renderIMSTable();
    if (typeof window.renderStockTable === "function") window.renderStockTable();
    if (typeof window.renderMovementsTable === "function") window.renderMovementsTable();
  });
})();
