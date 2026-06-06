// public/js/shared.js
// Global shared helpers required by bom.js, ims.js, dashboard.js etc.

(function () {
  // defaults
  window.itemsPerPage = window.itemsPerPage ?? 10;
  window.currentPage = window.currentPage ?? { boms: 1, ims: 1 };
  window.filters = window.filters ?? { boms: {}, ims: {} };

  // applyFilters must exist because bom.js calls it
  window.applyFilters =
    window.applyFilters ||
    function applyFilters(data, filtersObj) {
      const f = filtersObj || {};
      return (data || []).filter((item) => {
        for (const key in f) {
          const val = f[key];
          if (!val) continue;

          if (key === "search") {
            const s = String(val).toLowerCase();
            const ok = Object.values(item).some((v) =>
              String(v ?? "").toLowerCase().includes(s)
            );
            if (!ok) return false;
          } else {
            if (String(item[key] ?? "") !== String(val)) return false;
          }
        }
        return true;
      });
    };

  // ✅ Navigation (sidebar click uses this)
  window.navigateToPage =
    window.navigateToPage ||
    function navigateToPage(page) {
      // active sidebar
      document.querySelectorAll(".nav-item").forEach((nav) => {
        nav.classList.toggle("active", nav.getAttribute("data-page") === page);
      });

      // page title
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

      // sections
      document
        .querySelectorAll(".page-section")
        .forEach((sec) => sec.classList.remove("active"));
      const activeSec = document.getElementById(page);
      if (activeSec) activeSec.classList.add("active");
    };

  // ✅ Pagination (bom.js calls renderPagination("bom", ...))
  window.renderPagination =
    window.renderPagination ||
    function renderPagination(type, totalItems) {
      const totalPages = Math.max(1, Math.ceil((totalItems || 0) / window.itemsPerPage));
      const key = type === "bom" ? "boms" : "ims";
      const current = window.currentPage[key] || 1;

      const infoEl = document.getElementById(
        type === "bom" ? "bomPaginationInfo" : "imsPaginationInfo"
      );
      const controlsEl = document.getElementById(
        type === "bom" ? "bomPaginationControls" : "imsPaginationControls"
      );
      if (!infoEl || !controlsEl) return;

      const start = totalItems === 0 ? 0 : (current - 1) * window.itemsPerPage + 1;
      const end = Math.min(totalItems, start + window.itemsPerPage - 1);
      infoEl.textContent = totalItems === 0 ? "0 of 0" : `${start} - ${end} of ${totalItems}`;

      const btn = (label, page, disabled, active) => `
        <button class="page-btn ${active ? "active" : ""}"
          ${disabled ? "disabled" : ""}
          onclick="changePage('${type}', ${page})">${label}</button>
      `;

      let html = btn("←", current - 1, current <= 1, false);

      for (let i = 1; i <= totalPages; i++) {
        if (i === 1 || i === totalPages || Math.abs(i - current) <= 1) {
          html += btn(i, i, false, i === current);
        } else if (Math.abs(i - current) === 2) {
          html += `<span style="padding:0 8px;">...</span>`;
        }
      }

      html += btn("→", current + 1, current >= totalPages, false);
      controlsEl.innerHTML = html;
    };

  // ✅ Called by pagination buttons
  window.changePage =
    window.changePage ||
    function changePage(type, page) {
      const key = type === "bom" ? "boms" : "ims";

      const totalItems =
        type === "bom"
          ? window.applyFilters(window.bomData || [], window.filters.boms || {}).length
          : window.applyFilters(window.imsData || [], window.filters.ims || {}).length;

      const totalPages = Math.max(1, Math.ceil(totalItems / window.itemsPerPage));
      if (page < 1 || page > totalPages) return;

      window.currentPage[key] = page;

      if (type === "bom" && typeof window.renderBOMTable === "function") window.renderBOMTable();
      if (type !== "bom" && typeof window.renderIMSTable === "function") window.renderIMSTable();
    };
})();
