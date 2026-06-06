// public/js/production.js
(() => {
  window.__ERP__ = window.__ERP__ || {};
  const ERP = window.__ERP__;
  ERP.prod = ERP.prod || { fgItems: [] };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function setProdError(msg) {
    const box = $("prodError");
    if (!box) return;
    if (!msg) { box.classList.add("hidden"); box.textContent = ""; return; }
    box.textContent = msg;
    box.classList.remove("hidden");
  }

  async function fetchJson(url, options) {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function makeAutoRef() {
    const d = new Date();
    const ymd = d.toISOString().slice(0, 10).replace(/-/g, "");
    const t = String(Date.now()).slice(-5);
    return `PROD-${ymd}-${t}`;
  }

  async function loadFgItems() {
    // backend should support ?level=FG
    const data = await fetchJson("/api/inventory/items?level=FG");
    const items = data.items || [];

    // normalize keys (in case backend returns skuNumber/materialName)
    ERP.prod.fgItems = items.map((it) => ({
      sku: String(it.sku ?? it.skuNumber ?? "").trim(),
      item_name: String(it.item_name ?? it.materialName ?? it.name ?? "").trim(),
      level: String(it.level ?? "").trim(),
    })).filter(x => x.sku);

    return ERP.prod.fgItems;
  }

  function openProductionModal() {
    setProdError("");
    $("productionModal")?.classList.add("active");
    $("prodPreviewBox")?.classList.add("hidden");
    $("confirmProdBtn").disabled = true;

    if ($("prodRef") && !$("prodRef").value) $("prodRef").value = makeAutoRef();

    if (!ERP.prod.fgItems.length) loadFgItems().catch(() => {});
  }

  function closeProductionModal() {
    setProdError("");
    $("productionModal")?.classList.remove("active");
    $("productionForm")?.reset();
    if ($("fgSku")) $("fgSku").value = "";
    $("prodPreviewBox")?.classList.add("hidden");
    $("confirmProdBtn").disabled = true;
    $("fgSuggest")?.classList.add("hidden");
  }

  function bindFgSearch() {
    const input = $("fgSearch");
    const box = $("fgSuggest");
    if (!input || !box) return;

    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      if ($("fgSku")) $("fgSku").value = "";
      $("confirmProdBtn").disabled = true;

      if (!q || q.length < 2) { box.classList.add("hidden"); box.innerHTML = ""; return; }

      const matches = (ERP.prod.fgItems || [])
        .filter(it => {
          const sku = String(it.sku || "").toLowerCase();
          const name = String(it.item_name || "").toLowerCase();
          return sku.includes(q) || name.includes(q);
        })
        .slice(0, 10);

      if (!matches.length) { box.classList.add("hidden"); box.innerHTML = ""; return; }

      box.innerHTML = matches.map(it => `
        <div class="suggest-item" data-sku="${escapeHtml(it.sku)}" data-name="${escapeHtml(it.item_name)}">
          <div class="suggest-sku">${escapeHtml(it.sku)}</div>
          <div class="suggest-name">${escapeHtml(it.item_name)}</div>
        </div>
      `).join("");

      box.classList.remove("hidden");
    });

    box.addEventListener("click", (e) => {
      const item = e.target.closest(".suggest-item");
      if (!item) return;
      const sku = item.getAttribute("data-sku");
      const name = item.getAttribute("data-name");
      $("fgSku").value = sku;
      input.value = `${sku} — ${name}`;
      box.classList.add("hidden");
    });

    document.addEventListener("click", (e) => {
      if (!box.contains(e.target) && e.target !== input) box.classList.add("hidden");
    });
  }

  async function previewProduction() {
    setProdError("");

    const fg_sku = ($("fgSku")?.value || "").trim();
    const qty_produced = Number($("prodQty")?.value || 0);

    if (!fg_sku || qty_produced <= 0) {
      setProdError("Select FG and enter Qty.");
      return;
    }

    $("confirmProdBtn").disabled = true;
    $("prodPreviewBox")?.classList.remove("hidden");
    $("prodPreviewTbody").innerHTML = `<tr><td colspan="4">Checking BOM & stock...</td></tr>`;

    try {
      const data = await fetchJson("/api/production/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fg_sku, qty_produced }),
      });

      const bomMeta = data.bom
        ? `BOM: ${escapeHtml(data.bom.bom_id)} | Updated: ${escapeHtml(data.bom.bom_last_updated || "-")}`
        : `No BOM`;

      if ($("bomMetaLine")) $("bomMetaLine").textContent = bomMeta;

      const lines = data.lines || [];
      if (!lines.length) {
        $("prodPreviewTbody").innerHTML = `<tr><td colspan="4">No RM lines found in BOM.</td></tr>`;
        return;
      }

      $("prodPreviewTbody").innerHTML = lines.map(l => {
        const danger = Number(l.shortage || 0) > 0 ? "row-danger" : "";
        return `
          <tr class="${danger}">
            <td>${escapeHtml(l.rm_sku)}</td>
            <td>${escapeHtml(l.required_qty)}</td>
            <td>${escapeHtml(l.available)}</td>
            <td>${escapeHtml(l.shortage)}</td>
          </tr>
        `;
      }).join("");

      const anyShort = lines.some(l => Number(l.shortage || 0) > 0);
      if (anyShort) {
        setProdError("RM shortage detected. Please arrange RM / do stock IN before posting.");
        $("confirmProdBtn").disabled = true;
      } else {
        $("confirmProdBtn").disabled = false;
      }
    } catch (e) {
      setProdError(e.message || "Preview failed");
      $("prodPreviewTbody").innerHTML = "";
    }
  }

  async function confirmProduction() {
    setProdError("");

    const fg_sku = ($("fgSku")?.value || "").trim();
    const qty_produced = Number($("prodQty")?.value || 0);
    const warehouse = ($("prodWarehouse")?.value || "Warehouse").trim();
    const ref_no = ($("prodRef")?.value || "").trim();
    const shift = ($("prodShift")?.value || "").trim();
    const machine = ($("prodMachine")?.value || "").trim();
    const operator = ($("prodOperator")?.value || "").trim();

    if (!fg_sku || qty_produced <= 0) {
      setProdError("Select FG and enter Qty.");
      return;
    }

    try {
      const data = await fetchJson("/api/production/post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fg_sku, qty_produced, warehouse,
          ref_no, shift, machine, operator,
          created_by: "Web-User",
        }),
      });

      alert(`Posted! ProdID: ${data.prod_id}`);
      closeProductionModal();

      // refresh stock ui if available
      if (typeof window.loadStockMovementsFromBackend === "function") await window.loadStockMovementsFromBackend(50);
      if (typeof window.renderMovementsTable === "function") window.renderMovementsTable();
      if (typeof window.renderStockTable === "function") window.renderStockTable();
    } catch (e) {
      setProdError(e.message || "Posting failed");
    }
  }

  // expose
  window.openProductionModal = openProductionModal;
  window.closeProductionModal = closeProductionModal;
  window.previewProduction = previewProduction;
  window.confirmProduction = confirmProduction;

  document.addEventListener("DOMContentLoaded", () => {
    bindFgSearch();
  });
})();
