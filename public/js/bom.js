// =============================
// BOM LIST + FILTERS + MODAL
// =============================

// NOTE: expects these globals from shared.js/main.js:
// - bomData (array)  -> we'll manage it here if not present
// - filters, currentPage, itemsPerPage
// - applyFilters(), renderPagination(), renderDashboardCards()
// - goToBOMs() etc.

window.bomData = window.bomData || [];
const bomDataRef = () => window.bomData;

function normalizeBomRow(r = {}) {
  return {
    id: r.bom_id || r.BOM_ID || r.id || "",
    fgSku: r.fg_sku || r.FG_SKU || r.fgSku || "",
    client: r.client || r.Client || "",
    category: r.category || r.Category || "",
    source: r.source || r.Source || "",
    status: r.status || r.Status || "",
    lastUpdated: r.last_updated || r.lastUpdated || r.Last_Updated || ""
  };
}

async function fetchBOMsFromBackend() {
  const res = await fetch("/api/boms", { headers: { "Accept": "application/json" } });
  const data = await res.json().catch(() => ({}));

  if (!res.ok || data.ok !== true) {
    throw new Error(data.error || `Failed to load BOMs (HTTP ${res.status})`);
  }

  const rows = Array.isArray(data.rows) ? data.rows : [];
  return rows.map(normalizeBomRow).filter(x => x.id);
}

async function loadBOMListFromBackend() {
  const tbody = document.getElementById("bomTableBody");
  if (tbody) tbody.innerHTML = `<tr><td colspan="8">Loading...</td></tr>`;

  try {
    const rows = await fetchBOMsFromBackend();
    window.bomData = rows;

    // Optional: keep local copy for offline fallback
    localStorage.setItem("bomData", JSON.stringify(rows));

    renderBOMTable();
    if (typeof renderDashboardCards === "function") renderDashboardCards();
  } catch (e) {
    console.error("loadBOMListFromBackend:", e);

    // fallback to localStorage if backend fails
    const cached = JSON.parse(localStorage.getItem("bomData") || "[]");
    window.bomData = Array.isArray(cached) ? cached : [];

    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="8">Error: ${e.message}</td></tr>`;
    }

    // still try render cached
    renderBOMTable();
  }
}

// Renders the BOM table using bomData + current filters
function renderBOMTable() {
  const tbody = document.getElementById("bomTableBody");
  if (!tbody) return;

  const filtered = applyFilters(bomDataRef(), filters.boms);
  const start = (currentPage.boms - 1) * itemsPerPage;
  const end = start + itemsPerPage;
  const pageData = filtered.slice(start, end);

  if (!pageData.length) {
    tbody.innerHTML = `<tr><td colspan="8">No BOMs found.</td></tr>`;
    renderPagination("bom", filtered.length);
    return;
  }

  tbody.innerHTML = pageData.map(bom => `
    <tr onclick="viewBOMDetail('${bom.id}')">
      <td>${bom.id}</td>
      <td>${bom.fgSku}</td>
      <td>${bom.client}</td>
      <td>${bom.category}</td>
      <td>${bom.source}</td>
      <td>
        <span class="status-badge status-${(bom.status || "").toLowerCase()}">
          ${bom.status || ""}
        </span>
      </td>
      <td>${bom.lastUpdated || ""}</td>
      <td>
        <div class="action-buttons">
          <button class="action-btn"
            onclick="event.stopPropagation(); editBOM('${bom.id}')">
            Edit
          </button>
          <button class="action-btn"
            onclick="event.stopPropagation(); deleteBOM('${bom.id}')">
            Delete
          </button>
        </div>
      </td>
    </tr>
  `).join("");

  renderPagination("bom", filtered.length);
}

// Called by "Apply Filters" button
function applyBOMFilters() {
  filters.boms = {
    category: document.getElementById("bomCategoryFilter").value,
    status: document.getElementById("bomStatusFilter").value,
    search: (document.getElementById("bomSearchInput").value || "").toLowerCase()
  };
  currentPage.boms = 1;
  renderBOMTable();
}

// Open / close modal
function openBOMModal() {
  document.getElementById("bomModal").classList.add("active");
}

function closeBOMModal() {
  document.getElementById("bomModal").classList.remove("active");
  document.getElementById("bomForm").reset();
}

// Save BOM from modal
// If you DON'T have backend POST endpoint yet, this will fallback to local only.
async function saveBOM(event) {
  event.preventDefault();

  const newBOM = {
    id: document.getElementById("bomId").value.trim(),
    fgSku: document.getElementById("fgSku").value.trim(),
    client: document.getElementById("client").value.trim(),
    category: document.getElementById("category").value.trim(),
    source: document.getElementById("source").value.trim(),
    status: document.getElementById("status").value.trim(),
    lastUpdated: new Date().toISOString().split("T")[0]
  };

  if (!newBOM.id || !newBOM.fgSku) {
    alert("BOM ID and FG SKU are required.");
    return;
  }

  // Try backend (only if endpoint exists in your server)
  try {
    const res = await fetch("/api/boms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        bom_id: newBOM.id,
        fg_sku: newBOM.fgSku,
        client: newBOM.client,
        category: newBOM.category,
        source: newBOM.source,
        status: newBOM.status
      })
    });

    if (res.ok) {
      closeBOMModal();
      await loadBOMListFromBackend();
      alert("BOM saved successfully!");
      return;
    }
  } catch (_) {
    // ignore, fallback local
  }

  // Local fallback
  window.bomData.push(newBOM);
  localStorage.setItem("bomData", JSON.stringify(window.bomData));

  closeBOMModal();
  renderBOMTable();
  if (typeof renderDashboardCards === "function") renderDashboardCards();
  alert("BOM saved locally (backend POST not configured yet).");
}

// Delete (local only; backend delete can be added later)
function deleteBOM(id) {
  if (!confirm("Are you sure you want to delete this BOM?")) return;

  // local delete
  window.bomData = bomDataRef().filter(b => b.id !== id);
  localStorage.setItem("bomData", JSON.stringify(window.bomData));

  renderBOMTable();
  if (typeof renderDashboardCards === "function") renderDashboardCards();
}

// Placeholder for future edit
function editBOM(id) {
  alert("Edit BOM " + id + " (UI coming soon – via assistant or modal).");
}

// =============================
// BOM DETAIL VIEW
// =============================

async function viewBOMDetail(id) {
  const local = bomDataRef().find(b => b.id === id);

  // Change screen to BOM detail
  document.getElementById("pageTitle").textContent = `BOM Detail - ${id}`;
  document.querySelectorAll(".page-section").forEach(s => s.classList.remove("active"));
  document.getElementById("bom-detail").classList.add("active");

  try {
    const res = await fetch(`/api/boms/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error("HTTP " + res.status);

    const data = await res.json();
    const bom = data.bom || {};
    const lines = data.lines || [];

    // ----- Header info -----
    const headerEl = document.getElementById("bomDetailInfo");
    headerEl.innerHTML = `
      <div class="detail-row">
        <span class="detail-label">BOM ID</span>
        <span class="detail-value">${bom.bom_id || (local && local.id) || id}</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">FG SKU Number</span>
        <span class="detail-value">${bom.fg_sku || (local && local.fgSku) || ""}</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">Client Name</span>
        <span class="detail-value">${bom.client || (local && local.client) || ""}</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">Category</span>
        <span class="detail-value">${bom.category || (local && local.category) || ""}</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">Source</span>
        <span class="detail-value">${bom.source || (local && local.source) || ""}</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">Status</span>
        <span class="detail-value">${bom.status || (local && local.status) || ""}</span>
      </div>
    `;

    // ----- Tree view -----
    const treeDiv = document.getElementById("bomTreeView");
    treeDiv.innerHTML = "";
    const rootLines = lines.filter(l => (l.parent_line_no || 0) === 0);

    rootLines.forEach(root => {
      const rootNode = document.createElement("div");
      rootNode.className = "tree-node";
      rootNode.textContent = `📦 ${root.component_sku} – ${root.component_desc || ""}`;
      treeDiv.appendChild(rootNode);

      const children = lines.filter(l => l.parent_line_no === root.line_no);
      children.forEach(ch => {
        const childNode = document.createElement("div");
        childNode.className = "tree-node level-1";
        childNode.textContent = `🔧 ${ch.component_sku} – ${ch.component_desc || ""}`;
        treeDiv.appendChild(childNode);

        const grand = lines.filter(g => g.parent_line_no === ch.line_no);
        grand.forEach(g => {
          const gNode = document.createElement("div");
          gNode.className = "tree-node level-2";
          gNode.textContent = `📄 ${g.component_sku} – ${g.component_desc || ""}`;
          treeDiv.appendChild(gNode);
        });
      });
    });

    // ----- Lines table -----
    const bodyEl = document.getElementById("bomLinesBody");
    bodyEl.innerHTML = lines.map(l => `
      <tr>
        <td>${l.component_sku}</td>
        <td>${l.component_desc || ""}</td>
        <td>${l.component_desc || ""}</td>
        <td>${l.qty_per_unit || 0}</td>
        <td>${l.uom || ""}</td>
        <td>${l.wastage_percent || 0}%</td>
        <td>${l.source || ""}</td>
        <td>${l.level || ""}</td>
      </tr>
    `).join("");

  } catch (err) {
    console.error("viewBOMDetail error:", err);

    document.getElementById("bomDetailInfo").innerHTML =
      `<div class="detail-row">
        <span class="detail-label">Error</span>
        <span class="detail-value">Failed to load BOM detail</span>
      </div>`;

    document.getElementById("bomTreeView").textContent = "Error loading tree.";
    document.getElementById("bomLinesBody").innerHTML = "";
  }
}

// =============================
// Auto-load when BOM page opens
// =============================
document.addEventListener("DOMContentLoaded", () => {
  // load once
  loadBOMListFromBackend();

  // reload when clicking BOMs in sidebar
  document.querySelectorAll('.nav-item[data-page="boms"]').forEach(btn => {
    btn.addEventListener("click", () => loadBOMListFromBackend());
  });
});
