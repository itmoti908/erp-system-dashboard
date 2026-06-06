// public/js/stock.js
(() => {
  // ---------- SAFE GLOBAL STATE ----------
  window.__ERP__ = window.__ERP__ || {};
  const ERP = window.__ERP__;

  ERP.stock = ERP.stock || {
    rows: [],
    ledger: [],
    items: [],
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]));
  }

  function setTxnError(msg) {
    const box = $("stockTxnError");
    if (!box) return;

    if (!msg) {
      box.classList.add("hidden");
      box.textContent = "";
      return;
    }
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  async function fetchJson(url, options) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  async function fetchJsonFirst(urls, options) {
    let lastErr = null;
    for (const url of urls) {
      try {
        const { res, data } = await fetchJson(url, options);
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error("All fetch attempts failed");
  }

  // ---------- HELPERS ----------
  function buildItemNameMap() {
    const map = new Map();
    (ERP.stock.items || []).forEach((it) => {
      const sku = String(it.sku ?? it.skuNumber ?? "").trim();
      const name = String(it.item_name ?? it.materialName ?? it.name ?? "").trim();
      if (sku) map.set(sku, name);
    });
    return map;
  }

  // ---------- LOADERS ----------
  async function loadStockSummaryFromBackend() {
    const data = await fetchJsonFirst(["/api/inventory/stock"]);
    ERP.stock.rows = data.rows || [];
    return ERP.stock.rows;
  }

  async function loadLedgerFromBackend(limit = 50) {
    const data = await fetchJsonFirst(
      [`/api/inventory/ledger?limit=${limit}`, "/api/inventory/ledger"]
    );
    ERP.stock.ledger = data.rows || [];
    return ERP.stock.ledger;
  }

  async function loadItemsForDropdown() {
    // Try your endpoints
    const data = await fetchJsonFirst(["/api/inventory/items", "/api/items"]);
    ERP.stock.items = data.items || [];
    return ERP.stock.items;
  }

  // ---------- RENDERERS ----------
  function renderStockTable() {
    const tbody = $("stockTableBody");
    if (!tbody) return;

    const rows = ERP.stock.rows || [];

    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="6" style="color:#64748b;text-align:center;">No stock rows</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((r) => {
        const stock = Number(r.stock ?? 0);
        const min = r.min_level != null ? Number(r.min_level) : null;
        const max = r.max_level != null ? Number(r.max_level) : null;

        let status = "adequate";
        if (min != null && stock < min) status = "low";
        if (min == null && stock <= 0) status = "low";

        return `
          <tr>
            <td>${escapeHtml(r.sku)}</td>
            <td>${escapeHtml(r.item_name || "")}</td>
            <td>${escapeHtml(stock)}</td>
            <td>${min == null ? "-" : escapeHtml(min)}</td>
            <td>${max == null ? "-" : escapeHtml(max)}</td>
            <td><span class="status-badge status-${status}">${status.toUpperCase()}</span></td>
          </tr>
        `;
      })
      .join("");
  }

  function renderMovementsTable() {
    const tbody = $("movementsTableBody");
    if (!tbody) return;

    const rows = ERP.stock.ledger || [];
    const nameMap = buildItemNameMap();

    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="7" style="color:#64748b;text-align:center;">No movements yet</td></tr>`;
      return;
    }

    tbody.innerHTML = rows
      .map((x) => {
        const sku = String(x.sku ?? "").trim();
        const name = x.item_name || nameMap.get(sku) || "";

        // backend sends qty_in / qty_out numbers
        const qty = String(x.txn_type).toUpperCase() === "OUT" ? (x.qty_out ?? 0) : (x.qty_in ?? 0);

        return `
          <tr>
            <td>${escapeHtml(x.txn_datetime || "")}</td>
            <td>${escapeHtml(sku)}</td>
            <td>${escapeHtml(name)}</td>
            <td>${escapeHtml(x.txn_type)}</td>
            <td>${escapeHtml(qty)}</td>
            <td>${escapeHtml(x.ref_no || "")}</td>
            <td>${escapeHtml(x.created_by || "")}</td>
          </tr>
        `;
      })
      .join("");
  }

  function fillSkuDropdown() {
    const sel = $("stockSKU");
    if (!sel) return;

    const items = ERP.stock.items || [];
    sel.innerHTML =
      `<option value="">Select SKU</option>` +
      items
        .map((it) => {
          const sku = it.sku ?? it.skuNumber ?? "";
          const name = it.item_name ?? it.materialName ?? it.name ?? "";
          return `<option value="${escapeHtml(sku)}">${escapeHtml(sku)} — ${escapeHtml(name)}</option>`;
        })
        .join("");
  }

  // ---------- MODAL CONTROL ----------
  function openStockUpdateModal() {
    setTxnError("");
    const modal = $("stockUpdateModal");
    if (modal) modal.classList.add("active");

    if (!(ERP.stock.items || []).length) {
      loadItemsForDropdown()
        .then(() => fillSkuDropdown())
        .catch(() => {
          // still allow modal to open
        });
    } else {
      fillSkuDropdown();
    }
  }

  function closeStockUpdateModal() {
    setTxnError("");
    const modal = $("stockUpdateModal");
    if (modal) modal.classList.remove("active");
    const form = $("stockUpdateForm");
    if (form) form.reset();
  }

  // ---------- POST TXN ----------
  async function updateStock(event) {
    event.preventDefault();
    setTxnError("");

    const sku = ($("stockSKU")?.value || "").trim();
    const txn_type = ($("movementType")?.value || "").trim().toUpperCase(); // IN / OUT
    const qty = Number($("movementQty")?.value || 0);
    const ref_no = ($("movementRef")?.value || "").trim();

    if (!sku || !txn_type || !qty || qty <= 0 || !ref_no) {
      setTxnError("Please fill SKU, type, quantity (>0) and reference.");
      return;
    }

    const submitBtn =
      event?.submitter ||
      $("stockUpdateForm")?.querySelector('button[type="submit"]');

    try {
      if (submitBtn) submitBtn.disabled = true;

      const { res, data } = await fetchJson("/api/inventory/txn", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku,
          txn_type,
          qty,
          ref_no,
          warehouse: "Warehouse",
          remark: "",
          created_by: "Web-User",
        }),
      });

      if (!res.ok) {
        // ERP-grade rejection details from backend
        const msgParts = [];
        msgParts.push(data.error || "Failed to post transaction");

        if (data.available_stock != null) {
          msgParts.push(`Available: ${data.available_stock}`);
        }
        if (data.rejected_id) {
          msgParts.push(`Rejected ID: ${data.rejected_id}`);
        }

        setTxnError(msgParts.join(" | "));

        // keep modal open & focus qty for quick fix
        $("movementQty")?.focus();
        return;
      }

      // success
      closeStockUpdateModal();

      // Refresh UI
      await loadItemsForDropdown().catch(() => {}); // keep names updated
      await loadStockSummaryFromBackend();
      await loadLedgerFromBackend(50);

      renderStockTable();
      renderMovementsTable();

      // refresh dashboard cards
      if (typeof window.renderDashboardCards === "function") {
        window.renderDashboardCards();
      }
    } catch (e) {
      console.error(e);
      setTxnError("Network / server error while posting transaction.");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  // ---------- INIT: STOCK PAGE ----------
  async function initStockUI() {
    const stockBody = $("stockTableBody");
    const movBody = $("movementsTableBody");
    if (!stockBody && !movBody) return;

    try {
      // IMPORTANT: load items first so names work everywhere
      await loadItemsForDropdown().catch(() => {});
      fillSkuDropdown();

      await loadStockSummaryFromBackend();
      await loadLedgerFromBackend(50);

      renderStockTable();
      renderMovementsTable();
    } catch (e) {
      console.error(e);
    }
  }

  // ---------- KEEP YOUR PLAN PRODUCTION MODAL LOGIC ----------
  function initPlanProductionModal() {
    const openBtn = $("openPlanModalBtn");
    const planModal = $("planModal");
    const closeBtn = $("closePlanModalBtn");
    const submitBtn = $("planSubmitBtn");
    const tbody = $("planResultTbody");

    if (!openBtn || !planModal || !closeBtn || !submitBtn || !tbody) return;

    openBtn.addEventListener("click", () => {
      planModal.classList.remove("hidden");
    });

    closeBtn.addEventListener("click", () => {
      planModal.classList.add("hidden");
      tbody.innerHTML = "";
    });

    submitBtn.addEventListener("click", async () => {
      const fgSku = ($("planFgSku")?.value || "").trim();
      const qty = Number($("planQty")?.value || 0);
      const reqDate = $("planRequiredDate")?.value || "";

      if (!fgSku || !qty) {
        alert("Please enter FG SKU and quantity");
        return;
      }

      try {
        tbody.innerHTML = `<tr><td colspan="6">Checking requirement...</td></tr>`;

        const res = await fetch("/api/plan-requirement", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fgSku,
            quantity: qty,
            requiredDate: reqDate,
            requestedBy: "Web-User",
          }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "API error");

        tbody.innerHTML = "";
        (data.requirements || []).forEach((r) => {
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td>${escapeHtml(r.sku)}</td>
            <td>${escapeHtml(r.item_name || "")}</td>
            <td>${escapeHtml(r.uom || "")}</td>
            <td>${escapeHtml(r.required_qty || 0)}</td>
            <td>${escapeHtml(r.current_stock || 0)}</td>
            <td>${escapeHtml(r.shortage || 0)}</td>
          `;
          tbody.appendChild(tr);
        });
      } catch (e) {
        console.error(e);
        alert("Failed to calculate requirement");
        tbody.innerHTML = "";
      }
    });
  }

  // expose functions used by HTML onclick
  window.openStockUpdateModal = window.openStockUpdateModal || openStockUpdateModal;
  window.closeStockUpdateModal = window.closeStockUpdateModal || closeStockUpdateModal;
  window.updateStock = window.updateStock || updateStock;

  // if dashboard.js expects these:
  window.loadStockMovementsFromBackend = window.loadStockMovementsFromBackend || loadLedgerFromBackend;
  window.renderStockTable = window.renderStockTable || renderStockTable;
  window.renderMovementsTable = window.renderMovementsTable || renderMovementsTable;

  document.addEventListener("DOMContentLoaded", async () => {
    initPlanProductionModal();
    await initStockUI();
  });
})();
