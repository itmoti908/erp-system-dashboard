// // backend/services/dashboardService.js

// const { readRange } = require("../googleSheetClient");
// const ORDER_MONITORING_SHEET_ID = process.env.ORDER_MONITORING_SHEET_ID;

// // Small helper: convert sheet rows into array of objects using headers in row 1
// function rowsToObjects(rows) {
//   if (!rows || rows.length < 2) return [];
//   const headers = rows[0].map(h => String(h || "").trim());

//   return rows
//     .slice(1)
//     .filter(row => row.some(v => v !== "" && v != null))
//     .map(row => {
//       const obj = {};
//       headers.forEach((h, i) => {
//         if (h) obj[h] = row[i];
//       });
//       return obj;
//     });
// }

// // Safely parse date from different formats
// function parseDate(value) {
//   if (!value) return null;

//   // If it is already a Date
//   if (value instanceof Date) return value;

//   // Google Sheets date as number (serial)
//   if (typeof value === "number") {
//     const base = new Date(1899, 11, 30);
//     const ms = value * 24 * 60 * 60 * 1000;
//     return new Date(base.getTime() + ms);
//   }

//   // As string (like "28/11/2025" or "2025-11-28")
//   const str = String(value).trim();
//   if (!str) return null;

//   // Try native parse
//   const d = new Date(str);
//   if (!isNaN(d)) return d;

//   // Try dd/MM/yyyy
//   const parts = str.split("/");
//   if (parts.length === 3) {
//     const [dd, mm, yyyy] = parts.map(Number);
//     if (!isNaN(dd) && !isNaN(mm) && !isNaN(yyyy)) {
//       return new Date(yyyy, mm - 1, dd);
//     }
//   }

//   return null;
// }

// // ----- MAIN FUNCTION USED BY /api/dashboard -----

// async function buildDashboardMetrics() {
//   // 1) Read data from Google Sheets
//   // Spreadsheet ID is inside googleSheetClient, so only range is needed
//   const [bomRows, itemsRows, orderRows] = await Promise.all([
//     readRange("BOM_MASTER!A1:Z"),
//     readRange("ITEMS_MASTER!A1:Z"),
//     readRange("'Order Sheet FMS'!A1:Q", ORDER_MONITORING_SHEET_ID),
//   ]);

//   const bomList = rowsToObjects(bomRows);
//   const itemsList = rowsToObjects(itemsRows);
//   const orders = rowsToObjects(orderRows);
//   const prodHealth = getProductionPlanHealth(orders);

//   const now = new Date();
//   const thisMonth = now.getMonth();
//   const thisYear = now.getFullYear();

//   // 2) Total BOMs
//   const totalBoms = bomList.length;

//   // 3) BOMs created/updated this month
//   const bomsThisMonth = bomList.filter(b => {
//     const d =
//       parseDate(b.last_updated) ||
//       parseDate(b.last_sync) ||
//       parseDate(b.created_at);

//     if (!d) return false;
//     return d.getMonth() === thisMonth && d.getFullYear() === thisYear;
//   }).length;

//   // 4) Low-stock SKUs
//   // We assume sheet has headers: current_stock, min_level OR min_stock (if not, count = 0)
//   const lowStockSkus = itemsList.filter(item => {
//     const current = Number(item.current_stock || 0);
//     const min =
//       Number(item.min_level || item.min_stock || 0);

//     // If no min defined, ignore
//     if (!min) return false;
//     return current < min;
//   }).length;

//   // 5) Open production plans from Order Sheet FMS
//   // We assume there is some status column: Status / status / PLAN_STATUS
//   const openProductionPlans = orders.filter(o => {
//     const status =
//       (o.Status ||
//         o.status ||
//         o.PLAN_STATUS ||
//         "").toString().toLowerCase();

//     if (!status) return false;
//     // Treat as open if not closed / completed / cancelled
//     return !["closed", "completed", "cancelled", "rejected"].includes(status);
//   }).length;

//   // 6) Placeholder charts (will fill later with INVENTORY_TXNS logic)
//   const rmConsumptionByCategory = {
//     labels: [],
//     values: [],
//   };

//   const stockValueByLevel = {
//     FG: 0,
//     SFG: 0,
//     RM: 0,
//   };

//   function getProductionPlanHealth(orders) {
//   const today = new Date();
//   let openPlans = 0;
//   let onTrack = 0;
//   let delayed = 0;

//   orders.forEach(o => {
//     const status = (o.Status || o.status || "").toString().toLowerCase();
//     if (!status || ["closed","completed","cancelled","rejected"].includes(status)) {
//       return;
//     }

//     openPlans++;

//     const promiseDate = parseDate(o.Promise_Date || o.promise_date);
//     if (!promiseDate) return;

//     if (promiseDate >= today) onTrack++;
//     else delayed++;
//   });

//   return { openPlans, onTrack, delayed };
// }


//   return {
//     totalBoms,
//     bomsThisMonth,
//     lowStockSkus,
//   productionPlanHealth: prodHealth,
//     rmConsumptionByCategory,
//     stockValueByLevel,
//     openProductionPlans: prodHealth.openPlans,
//   };
// }

// module.exports = {
//   buildDashboardMetrics,
// };


// backend/services/dashboardService.js
const { readRange } = require('../googleSheetClient');
const { loadItems } = require('./itemsService');

const BOM_MASTER_SHEET = process.env.BOM_MASTER_SHEET || 'BOM_MASTER';

function rowsToObjects(rows) {
  if (!rows || !rows.length) return [];
  const headers = rows[0].map(h => String(h || '').trim());
  return rows.slice(1).map(r => {
    const obj = {};
    headers.forEach((h, i) => (obj[h] = r[i] ?? ''));
    return obj;
  });
}

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

async function getDashboardMetrics() {
  // ITEMS
  const itemsCache = await loadItems();
  const items = itemsCache?.list || [];

  // BOM MASTER
  const bomRows = await readRange(`${BOM_MASTER_SHEET}!A1:O`);
  const boms = rowsToObjects(bomRows);

  const totalItems = items.length;
  const totalBoms = boms.length;

  // boms this month
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const bomsThisMonth = boms.filter(b => {
    const d = new Date(b.created_at || b.createdAt || '');
    return d.toString() !== 'Invalid Date' && d >= monthStart;
  }).length;

  // Alerts (simple defaults)
  const lowStockCount = items.filter(it => toNum(it.current_stock) <= 0).length;
  const pendingBomCount = boms.filter(b => String(b.ims_sync_status || '').toUpperCase() === 'PENDING').length;
  const missingBomCount = 0; // future: product briefs vs bom mapping

  const systemAlerts = { lowStockCount, pendingBomCount, missingBomCount };

  // Stock by Level (sum of current_stock by derived_role)
  const stockByLevel = items.reduce(
    (acc, it) => {
      const role = String(it.derived_role || '').toUpperCase();
      if (role === 'FG') acc.FG += toNum(it.current_stock);
      else if (role === 'SFG') acc.SFG += toNum(it.current_stock);
      else if (role === 'RM') acc.RM += toNum(it.current_stock);
      return acc;
    },
    { FG: 0, SFG: 0, RM: 0 }
  );

  // RM Consumption (placeholder — chart will still render)
  const rmConsumption = { labels: [], values: [] };

  // Production plan health (placeholder)
  const productionPlanHealth = { onTrack: 0, delayed: 0 };

  return {
    overview: {
      totalItems,
      totalBoms,
      bomsThisMonth,
      openProductionPlans: 0,
    },
    systemAlerts,
    rmConsumption,
    stockByLevel,
    productionPlanHealth,
  };
}

// keep your existing getDashboardMetrics() as-is above

async function buildDashboardMetrics() {
  return await getDashboardMetrics();
}

module.exports = { getDashboardMetrics, buildDashboardMetrics };



