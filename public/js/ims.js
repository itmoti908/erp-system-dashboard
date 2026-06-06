// ims.js (SAFE, NO GLOBAL RE-DECLARES)
// Works for:
// 1) Your main SPA (index.html + dashboard.js)
// 2) A standalone ims.html that contains the same IDs
// Fixes: imsData already declared, itemsPerPage undefined, mapping undefined values

(() => {
  window.__ERP__ = window.__ERP__ || {};
  const ERP = window.__ERP__;

  // Shared defaults (only create if missing)
  if (typeof ERP.itemsPerPage !== "number") ERP.itemsPerPage = 10;
  ERP.currentPage = ERP.currentPage || { ims: 1 };
  ERP.filters = ERP.filters || { ims: { level: "", source: "", search: "" } };

  // Ensure global data exists (do NOT use `let imsData = ...` globally)
  if (!Array.isArray(window.imsData)) window.imsData = [];

  const escapeHtml = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function normalizeIMSItem(it) {
    return {
      skuNumber: it.sku ?? it.skuNumber ?? "",
      materialName: it.item_name ?? it.materialName ?? it.item_description ?? it.name ?? "",
      level: String(it.derived_role ?? it.level ?? ""),
      source: String(it.source ?? it.source_type ?? ""),
      uom: it.uom ?? "",
      leadTime: Number(it.lead_time_days ?? it.lead_time ?? 0),
      stockOnHand: Number(it.current_stock ?? it.stockOnHand ?? 0),
      minLevel: Number(it.min_level ?? it.min_stock ?? it.minLevel ?? 0),
      maxLevel: Number(it.max_level ?? it.maxLevel ?? 0),
    };
  }

  async function fetchJsonFirst(urls) {
    let lastErr = null;
    for (const url of urls) {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        return await res.json();
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error("All fetch attempts failed");
  }

  async function loadIMSDataFromBackend() {
    try {
      // Try both endpoints (your project has used both /api/inventory/items and /api/items)
      const json = await fetchJsonFirst(["/api/inventory/items", "/api/items"]);
      const list = json.items || [];
      window.imsData = list.map(normalizeIMSItem);
      localStorage.setItem("imsData", JSON.stringify(window.imsData));
    } catch (e) {
      console.warn("IMS backend load failed, using localStorage.", e);
      window.imsData = JSON.parse(localStorage.getItem("imsData") || "[]");
    }

    renderIMSTable();
    return window.imsData;
  }

  function applyIMSFilters() {
    ERP.filters.ims = {
      level:  document.getElementById("imsLevelFilter")?.value || "",
      source: document.getElementById("imsSourceFilter")?.value || "",
      search: (document.getElementById("imsSearchInput")?.value || "").toLowerCase().trim(),
    };
    ERP.currentPage.ims = 1;
    renderIMSTable();
  }

  function filterIMSData(data) {
    const f = ERP.filters.ims || {};
    return data.filter((row) => {
      if (f.level && String(row.level) !== String(f.level)) return false;
      if (f.source && String(row.source) !== String(f.source)) return false;
      if (f.search) {
        const hay = (
          row.skuNumber + " " +
          row.materialName + " " +
          row.level + " " +
          row.source + " " +
          row.uom
        ).toLowerCase();
        if (!hay.includes(f.search)) return false;
      }
      return true;
    });
  }

  function renderPaginationIMS(totalItems) {
    const infoEl = document.getElementById("imsPaginationInfo");
    const controlsEl = document.getElementById("imsPaginationControls");
    if (!infoEl || !controlsEl) return;

    const per = ERP.itemsPerPage;
    const totalPages = Math.max(1, Math.ceil(totalItems / per));
    const current = ERP.currentPage.ims;

    const start = totalItems === 0 ? 0 : (current - 1) * per + 1;
    const end   = Math.min(totalItems, (current - 1) * per + per);
    infoEl.textContent = totalItems === 0 ? "0 of 0" : `${start} - ${end} of ${totalItems}`;

    const btn = (label, page, disabled = false, active = false) =>
      `<button class="page-btn ${active ? "active" : ""}" ${disabled ? "disabled" : ""} data-page="${page}">${label}</button>`;

    let html = btn("←", current - 1, current <= 1);

    for (let i = 1; i <= totalPages; i++) {
      if (i === 1 || i === totalPages || Math.abs(i - current) <= 1) {
        html += btn(String(i), i, false, i === current);
      } else if (Math.abs(i - current) === 2) {
        html += `<span class="ellipsis">...</span>`;
      }
    }

    html += btn("→", current + 1, current >= totalPages);

    controlsEl.innerHTML = html;
    controlsEl.querySelectorAll("button[data-page]").forEach(b => {
      b.addEventListener("click", () => {
        const page = Number(b.dataset.page);
        if (!Number.isFinite(page)) return;
        if (page < 1 || page > totalPages) return;
        ERP.currentPage.ims = page;
        renderIMSTable();
      });
    });
  }

  function renderIMSTable() {
    const tbody = document.getElementById("imsTableBody");
    if (!tbody) return;

    const data = filterIMSData(window.imsData || []);
    const per = ERP.itemsPerPage;
    const current = ERP.currentPage.ims;
    const start = (current - 1) * per;
    const pageData = data.slice(start, start + per);

    tbody.innerHTML = pageData.map(item => `
      <tr>
        <td class="mono">${escapeHtml(item.skuNumber)}</td>
        <td>${escapeHtml(item.materialName)}</td>
        <td>${escapeHtml(item.level)}</td>
        <td>${escapeHtml(item.source)}</td>
        <td>${escapeHtml(item.uom)}</td>
        <td>${escapeHtml(item.leadTime)}</td>
        <td>${escapeHtml(item.stockOnHand)}</td>
        <td>
          <div class="action-buttons">
            <button class="action-btn" data-edit="${escapeHtml(item.skuNumber)}">Edit</button>
            <button class="action-btn danger" data-del="${escapeHtml(item.skuNumber)}">Delete</button>
          </div>
        </td>
      </tr>
    `).join("");

    // actions (safe binding)
    tbody.querySelectorAll("button[data-del]").forEach(btn => {
      btn.addEventListener("click", () => deleteSKU(btn.dataset.del));
    });
    tbody.querySelectorAll("button[data-edit]").forEach(btn => {
      btn.addEventListener("click", () => editSKU(btn.dataset.edit));
    });

    renderPaginationIMS(data.length);
  }

  // Local-only edit/delete (same behavior as your earlier ims.js)
  function deleteSKU(skuNumber) {
    if (!skuNumber) return;
    if (!confirm(`Delete SKU ${skuNumber}?`)) return;
    window.imsData = (window.imsData || []).filter(i => i.skuNumber !== skuNumber);
    localStorage.setItem("imsData", JSON.stringify(window.imsData));
    renderIMSTable();
  }

  function editSKU(skuNumber) {
    alert(`Edit SKU ${skuNumber} (UI coming soon).`);
  }

  // Expose for dashboard.js and other scripts
  window.loadIMSDataFromBackend = window.loadIMSDataFromBackend || loadIMSDataFromBackend;
  window.renderIMSTable = window.renderIMSTable || renderIMSTable;
  window.applyIMSFilters = window.applyIMSFilters || applyIMSFilters;

  // Auto-wire listeners when elements exist (standalone ims.html)
  document.addEventListener("DOMContentLoaded", () => {
    const hasIMSUI = document.getElementById("imsTableBody");
    if (!hasIMSUI) return;

    // Filter listeners
    ["imsSearchInput","imsLevelFilter","imsSourceFilter"].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener(id === "imsSearchInput" ? "input" : "change", applyIMSFilters);
    });

    // If dashboard.js didn't already load, load now.
    if (!Array.isArray(window.imsData) || window.imsData.length === 0) {
      loadIMSDataFromBackend().catch(console.error);
    } else {
      renderIMSTable();
    }
  });
})();
