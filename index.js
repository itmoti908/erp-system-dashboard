// Express server
require("dotenv").config();
const express = require("express");
const app = express();
app.use(express.json());
const path = require('path');
app.use(express.static(path.join(__dirname, 'public')));
const itemsService = require('./services/itemsService');
const OpenAI = require('openai');
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const PRODUCT_BRIEFS_SHEET = process.env.PRODUCT_BRIEFS_SHEET || 'PRODUCT_BRIEFS';
const INVENTORY_TXNS_SHEET = process.env.INVENTORY_TXNS_SHEET || 'INVENTORY_TXNS';

const { readRange, appendRow, appendRows, writeRange } = require("./googleSheetClient");
const { searchItems, validateSku } = require("./services/itemsService");
const { updateItemRoles } = require('./services/graphService');
const { createBomFromPayload } = require('./services/bomService');
const { buildDashboardMetrics } = require('./services/dashboardService');
const axios = require('axios');
const productBriefRoutes = require("./routes/productBriefRoutes");
app.use("/api/product-briefs", productBriefRoutes);
const dashboardRoutes = require('./routes/dashboardRoutes');
app.use("/api/dashboard", require("./routes/dashboardRoutes"));
app.use("/api/inventory", require("./routes/inventoryRoutes"));
const productionRoutes = require("./routes/productionRoutes");
app.use("/api/production", productionRoutes);
app.use("/api/boms", require("./routes/bomRoutes"));



const cron = require('node-cron');
const { autoProcessNewOrders } = require('./services/autoFlowService');

// every 10 minutes
cron.schedule('*/10 * * * *', async () => {
  console.log('Auto flow: checking new production orders...');
  try {
    await autoProcessNewOrders();
  } catch (e) {
    console.error('autoProcessNewOrders error', e);
  }
});


// WhatsApp config
const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const WHATSAPP_PHONE_ID = process.env.WHATSAPP_PHONE_ID;
const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || 'mpi-whatsapp-bot';

// --- Chat Assistant state & helpers -----------------------------

const assistantSessions = new Map(); // key = sessionId, value = { mode, step, bom }

function createEmptyBomDraft() {
  return {
    fg_sku: '',
    fg_desc: '',
    client: '',
    family_code: '',
    fg_role: 'FG',
    pack_size: '',
    carton: { exists: false, sku: '', desc: '', role: 'SFG' },
    components: []
  };
}

// Low-stock helper (simple logic: current_stock < std_pack_qty)
async function findLowStockItems(limit = 10) {
  const rows = await readRange('ITEMS_MASTER!A:N');
  const items = rowsToObjects(rows);

  const low = [];

  for (const it of items) {
    const sku = (it.sku || '').toString().trim();
    if (!sku) continue;

    const current = Number(it.current_stock || 0);
    const stdPack = Number(it.std_pack_qty || 0);

    if (!Number.isFinite(current) || !Number.isFinite(stdPack) || stdPack === 0) continue;
    if (current < stdPack) {
      low.push({
        sku,
        item_name: it.item_name || '',
        item_description: it.item_description || '',
        current_stock: current,
        std_pack_qty: stdPack,
        client_tag: it.client_tag || ''
      });
    }
  }

  low.sort((a, b) => a.current_stock - b.current_stock);
  return low.slice(0, limit);
}

// Read BOM summary from BOM_MASTER + BOM_LINES
async function getBomSummary({ fgSku, bomId } = {}) {
  const masterRows = await readRange('BOM_MASTER!A:N');
  const masters = rowsToObjects(masterRows);

  let bomRow = null;

  if (bomId) {
    bomRow = masters.find(r => (r.bom_id || '').toString().trim() === bomId.trim());
  }
  if (!bomRow && fgSku) {
    bomRow = masters.find(r => (r.fg_sku || '').toString().trim() === fgSku.trim());
  }
  if (!bomRow) return null;

  const linesRows = await readRange('BOM_LINES!A:L');
  const allLines = rowsToObjects(linesRows);

  const components = allLines
    .filter(r => (r.bom_id || '').toString().trim() === bomRow.bom_id && Number(r.line_no || 0) > 1)
    .map(r => ({
      line_no: Number(r.line_no || 0),
      sku: (r.component_sku || '').toString().trim(),
      desc: r.component_desc || '',
      qty_per_unit: Number(r.qty_per_unit || 0),
      uom: r.uom || ''
    }));

  return {
    bom_id: bomRow.bom_id,
    fg_sku: bomRow.fg_sku,
    fg_desc: bomRow.fg_desc,
    client: bomRow.client || '',
    family_code: bomRow.family_code || bomRow.category_code || '',
    pack_size: bomRow.pack_size || '',
    components
  };
}

// BOM creation flow used by Chat Assistant
async function handleBomCreateSession(session, textRaw) {
  const text = textRaw.trim();
  const lower = text.toLowerCase();
  const bom = session.bom;

  // allow cancel
  if (lower === 'cancel' || lower === 'exit') {
    session.mode = 'normal';
    session.step = null;
    session.bom = null;
    return {
      reply: 'BOM creation cancelled. You are back in normal chat mode.',
      mode: 'normal'
    };
  }

  switch (session.step) {
    case 'ASK_FG_SKU': {
      const item = await validateSku(text);
      if (!item) {
        return {
          reply: 'FG SKU not found in ITEMS_MASTER. Please send a valid FG SKU (e.g. 0400001).',
          mode: 'bom_create',
          bomDraft: bom
        };
      }
      bom.fg_sku = item.sku;
      bom.fg_desc = item.item_description || '';
      bom.fg_role = item.derived_role || 'FG';

      session.step = 'ASK_CLIENT';
      return {
        reply:
          `FG found: ${bom.fg_sku} – ${bom.fg_desc}\n` +
          `Now send the CLIENT name (e.g. DEFENCE / DOMESTIC / EXPORT).`,
        mode: 'bom_create',
        bomDraft: bom
      };
    }

    case 'ASK_CLIENT': {
      bom.client = text;
      session.step = 'ASK_FAMILY';
      return {
        reply: 'Got it. Now send PRODUCT FAMILY / CATEGORY (e.g. DEFENCE / 9_SILICON / MAKAHANA).',
        mode: 'bom_create',
        bomDraft: bom
      };
    }

    case 'ASK_FAMILY': {
      bom.family_code = text;
      session.step = 'ASK_PACK';
      return {
        reply: 'Now send PACK SIZE (e.g. "4 PCS", "300 ML", "1 KIT").',
        mode: 'bom_create',
        bomDraft: bom
      };
    }

    case 'ASK_PACK': {
      bom.pack_size = text;
      session.step = 'ASK_CARTON_EXISTS';
      return {
        reply: 'Is there an OUTER CARTON? Reply "yes" or "no".',
        mode: 'bom_create',
        bomDraft: bom
      };
    }

    case 'ASK_CARTON_EXISTS': {
      if (/^y(es)?$/i.test(text)) {
        bom.carton.exists = true;
        session.step = 'ASK_CARTON_SKU';
        return {
          reply: 'Send carton SKU (e.g. 0700005).',
          mode: 'bom_create',
          bomDraft: bom
        };
      } else {
        bom.carton.exists = false;
        session.step = 'ADD_COMPONENTS';
        return {
          reply:
            'Okay, no carton.\n' +
            'Now start adding components.\n' +
            'Format:\n' +
            'SKU, DESC, QTY, UOM\n' +
            'Example:\n' +
            '0300010, Foam Sheet 2mm, 0.012, KG\n' +
            'Type "DONE" when finished.',
          mode: 'bom_create',
          bomDraft: bom
        };
      }
    }

    case 'ASK_CARTON_SKU': {
      bom.carton.sku = text;
      session.step = 'ASK_CARTON_DESC';
      return {
        reply: 'Send carton description (e.g. "Outer Carton 4 pc Defence").',
        mode: 'bom_create',
        bomDraft: bom
      };
    }

    case 'ASK_CARTON_DESC': {
      bom.carton.desc = text;
      session.step = 'ADD_COMPONENTS';
      return {
        reply:
          'Carton captured.\n' +
          'Now add components.\n' +
          'Format:\n' +
          'SKU, DESC, QTY, UOM\n' +
          'Example:\n' +
          '0300010, Foam Sheet 2mm, 0.012, KG\n' +
          'Type "DONE" when finished.',
        mode: 'bom_create',
        bomDraft: bom
      };
    }
    case 'ADD_COMPONENTS': {
      // 1) Flexible finish commands
      const normalized = lower.replace(/[^a-z ]/g, ' ').trim(); // remove numbers, punctuation
      const finishWords = ['done', 'finish', 'complete', 'save', 'save bom'];

      const wantsFinish = finishWords.some(
        w => normalized === w || normalized.startsWith(w + ' ')
      );

      if (wantsFinish) {
        const result = await createBomFromPayload(bom);
        session.mode = 'normal';
        session.step = null;
        session.bom = null;

        return {
          reply:
            `BOM created ✅\n` +
            `BOM ID: ${result.bom_id}\n` +
            `FG: ${result.fg_sku}\n` +
            `Total lines: ${result.total_lines}\n\n` +
            `You are back in normal chat mode.`,
          mode: 'normal',
          bomId: result.bom_id
        };
      }

      // 2) If user tries to talk about low stock / validate etc *inside* BOM flow
      if (/low stock|shortage|validate bom|check sku/i.test(text)) {
        return {
          reply:
            'You are currently in BOM creation mode.\n' +
            '👉 Type **"done"** or **"finish"** when you are finished adding components,\n' +
            'or type **"cancel"** to cancel this BOM.\n\n' +
            'After that you can ask me about low stock, validate BOM, check SKU, etc.',
          mode: 'bom_create',
          bomDraft: bom
        };
      }

      // 3) Normal component line parsing
      const parts = text.split(',').map(p => p.trim());
      if (parts.length < 4) {
        return {
          reply:
            'Please send component in format:\n' +
            'SKU, DESC, QTY, UOM\n' +
            'Example:\n' +
            '0300010, Foam Sheet 2mm, 0.012, KG\n' +
            'Or type "DONE" / "FINISH" when finished.',
          mode: 'bom_create',
          bomDraft: bom
        };
      }

      const [sku, desc, qtyStr, uom] = parts;

      bom.components.push({
        sku,
        desc,
        role: 'RM', // later we can auto-derive from BOM graph
        qty_per_unit: Number(qtyStr) || 0,
        uom
      });

      return {
        reply:
          `Component added:\n` +
          `${sku} – ${desc}\n` +
          `Qty: ${qtyStr} ${uom}\n\n` +
          `Add next component or type "DONE" / "FINISH" when finished.`,
        mode: 'bom_create',
        bomDraft: bom
      };
    }
        function startBomViaAssistant() {
            // Jump to chat tab and trigger the BOM wizard
            navigateToPage('chat');
            sendQuickAction('create bom');
        }

    default: {
      // safety – reset state
      session.mode = 'normal';
      session.step = null;
      session.bom = null;
      return {
        reply:
          'Something went wrong in BOM flow, so I reset the wizard. ' +
          'Type "create bom" to start again.',
        mode: 'normal'
      };
    }
  }
}


// In-memory conversation store for BOM flows
const bomSessions = new Map(); // key = phone number, value = { step, bomDraft }

// Send message via WhatsApp Cloud API
async function sendWhatsAppMessage(to, text) {
  const url = `https://graph.facebook.com/v20.0/${WHATSAPP_PHONE_ID}/messages`;

  await axios.post(
    url,
    {
      messaging_product: 'whatsapp',
      to,
      text: { body: text }
    },
    {
      headers: {
        Authorization: `Bearer ${WHATSAPP_TOKEN}`,
        'Content-Type': 'application/json'
      }
    }
  );
}

async function handleWhatsAppMessage(from, textRaw) {
  const text = (textRaw || '').trim();
  const clean = text.toLowerCase();

  console.log('WA incoming =>', { from, text: clean });

  let session = bomSessions.get(from);

  // What messages should start a BOM flow?
  const wantsNewBom =
    clean === 'new bom' ||
    clean === 'create bom' ||
    clean === 'create a bom' ||
    clean.includes('create bom') ||      // e.g. "can you create bom"
    clean.includes('new bom') ||         // e.g. "start new bom"
    clean.includes('start bom');         // e.g. "start bom flow"

  // 1) If there is NO active session yet
  if (!session) {
    if (!wantsNewBom) {
      await sendWhatsAppMessage(
        from,
        'Hi! To start BOM creation type "new bom" or "create bom".'
      );
      return;
    }

    // start new session
    session = {
      step: 'ASK_FG_SKU',
      bom: {
        fg_sku: '',
        fg_desc: '',
        client: '',
        family_code: '',
        fg_role: 'FG',
        pack_size: '',
        carton: { exists: false, sku: '', desc: '', role: 'SFG' },
        components: []
      }
    };
    bomSessions.set(from, session);

    await sendWhatsAppMessage(
      from,
      'New BOM creation started.\nPlease send FG SKU (e.g. 0400001).'
    );
    return;
  }

  // 2) If session already exists and user again says "new/create bom" → reset
  if (wantsNewBom) {
    session = {
      step: 'ASK_FG_SKU',
      bom: {
        fg_sku: '',
        fg_desc: '',
        client: '',
        family_code: '',
        fg_role: 'FG',
        pack_size: '',
        carton: { exists: false, sku: '', desc: '', role: 'SFG' },
        components: []
      }
    };
    bomSessions.set(from, session);
    await sendWhatsAppMessage(
      from,
      'Previous BOM cancelled. Starting a fresh BOM.\nPlease send FG SKU (e.g. 0400001).'
    );
    return;
  }

  // 3) Continue existing flow
  const bom = session.bom;

  switch (session.step) {
    case 'ASK_FG_SKU': {
      bom.fg_sku = text;
      const item = await validateSku(text);
      if (!item) {
        await sendWhatsAppMessage(
          from,
          'SKU not found in IMS. Please send a valid FG SKU.'
        );
        return;
      }
      bom.fg_desc = item.item_description || '';
      bom.fg_role = item.derived_role || 'FG';
      session.step = 'ASK_CLIENT';
      await sendWhatsAppMessage(
        from,
        `FG found: ${bom.fg_desc}\nNow send client name (e.g. DEFENCE).`
      );
      break;
    }

    case 'ASK_CLIENT': {
      bom.client = text;
      session.step = 'ASK_FAMILY';
      await sendWhatsAppMessage(
        from,
        'Send family code (e.g. DEFENCE / 9_SILICON / etc.).'
      );
      break;
    }

    case 'ASK_FAMILY': {
      bom.family_code = text;
      session.step = 'ASK_PACK';
      await sendWhatsAppMessage(
        from,
        'Send pack size (e.g. 4 PCS / 300 ML).'
      );
      break;
    }

    case 'ASK_PACK': {
      bom.pack_size = text;
      session.step = 'ASK_CARTON_EXISTS';
      await sendWhatsAppMessage(from, 'Is there a carton? (yes/no)');
      break;
    }

    case 'ASK_CARTON_EXISTS': {
      if (/^y(es)?$/i.test(text)) {
        bom.carton.exists = true;
        session.step = 'ASK_CARTON_SKU';
        await sendWhatsAppMessage(from, 'Send carton SKU.');
      } else {
        bom.carton.exists = false;
        session.step = 'ADD_COMPONENTS';
        await sendWhatsAppMessage(
          from,
          'Now add components.\nFormat: SKU, DESC, QTY, UOM\nExample: 0300010, Foam Sheet 2mm, 0.012, KG\nType DONE when finished.'
        );
      }
      break;
    }

    case 'ASK_CARTON_SKU': {
      bom.carton.sku = text;
      session.step = 'ASK_CARTON_DESC';
      await sendWhatsAppMessage(from, 'Send carton description.');
      break;
    }

    case 'ASK_CARTON_DESC': {
      bom.carton.desc = text;
      session.step = 'ADD_COMPONENTS';
      await sendWhatsAppMessage(
        from,
        'Now add components.\nFormat: SKU, DESC, QTY, UOM\nExample: 0300010, Foam Sheet 2mm, 0.012, KG\nType DONE when finished.'
      );
      break;
    }

    case 'ADD_COMPONENTS': {
      if (/^done$/i.test(text)) {
        const result = await createBomFromPayload(bom);
        bomSessions.delete(from);
        await sendWhatsAppMessage(
          from,
          `BOM created ✅\nID: ${result.bom_id}\nFG: ${result.fg_sku}\nLines: ${result.total_lines}`
        );
        break;
      }

      const parts = text.split(',').map(p => p.trim());
      if (parts.length < 4) {
        await sendWhatsAppMessage(
          from,
          'Please send in format: SKU, DESC, QTY, UOM\nExample: 0300010, Foam Sheet 2mm, 0.012, KG\nOr type DONE to finish.'
        );
        break;
      }

      const [sku, desc, qtyStr, uom] = parts;
      bom.components.push({
        sku,
        desc,
        role: 'RM',
        qty_per_unit: Number(qtyStr) || 0,
        uom
      });

      await sendWhatsAppMessage(
        from,
        `Component added: ${sku} (${desc}) x ${qtyStr} ${uom}\nAdd next component or type DONE.`
      );
      break;
    }
  }
}





// helper: convert header row + rows → array of objects
function rowsToObjects(rows) {
  if (!rows || rows.length === 0) return [];
  const headers = rows[0];
  return rows.slice(1).map((row) => {
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = row[idx] ?? "";
    });
    return obj;
  });
}




// Generate next BOM ID (BOM-0001, BOM-0002...)
async function generateNewBomId() {
  const rows = await readRange("BOM_MASTER!A:A");
  const count = Math.max(0, rows.length - 1); // minus header
  const next = count + 1;
  return `BOM-${String(next).padStart(4, "0")}`;
}

const PORT = process.env.PORT || 3000;

// Health check route
app.get("/health", (req, res) => {
  res.json({ status: "ok", message: "MPI ERP backend running" });
});

app.get("/api/items", async (req, res) => {
  try {
    const rows = await readRange("ITEMS_MASTER!A:N");
    const items = rowsToObjects(rows);
    res.json({ items });
  } catch (err) {
    console.error("Error reading ITEMS_MASTER", err);
    res.status(500).json({ error: "Failed to fetch items" });
  }
});

// Real-time BOM list from BOM_MASTER for dashboard & BOMs page
app.get('/api/boms', async (req, res) => {
  try {
    const rows = await readRange('BOM_MASTER!A:N');
    const all = rowsToObjects(rows);

    const boms = all.map(r => ({
      bom_id: r.bom_id,
      fg_sku: r.fg_sku,
      client: r.client || '',
      category: r.family_code || r.category_code || '',
      source: r.source || r.category_type || '',
      status: r.status || '',
      lastUpdated: r.last_updated || r.created_at || ''
    }));

    res.json({ boms });
  } catch (err) {
    console.error('Error in /api/boms', err);
    res.status(500).json({ error: 'Failed to fetch BOMs' });
  }
});


// Single BOM detail (header + components)
app.get('/api/boms/:bomId', async (req, res) => {
  try {
    const bomId = req.params.bomId;
    const summary = await getBomSummary({ bomId });  // you already defined this above

    if (!summary) {
      return res.status(404).json({ error: 'BOM not found' });
    }

    res.json(summary);
  } catch (err) {
    console.error('Error in /api/boms/:bomId', err);
    res.status(500).json({ error: 'Failed to fetch BOM detail' });
  }
});


// 1) Verification (GET)
app.get('/webhooks/whatsapp', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  res.sendStatus(403);
});
// RFQ list for RFQ tab
app.get('/api/dashboard/rfqs', async (req, res) => {
  try {
    // TODO: later read from Google Sheet / RFQ_MASTER
    // Right now we return an empty list so UI works without error
    res.json({ rfqs: [] });
  } catch (err) {
    console.error('Error in /api/dashboard/rfqs', err);
    res.status(500).json({ error: 'Failed to fetch RFQs' });
  }
});

// PO list for PO tab
app.get('/api/dashboard/pos', async (req, res) => {
  try {
    // TODO: later read from Google Sheet / PO_MASTER
    res.json({ pos: [] });
  } catch (err) {
    console.error('Error in /api/dashboard/pos', err);
    res.status(500).json({ error: 'Failed to fetch POs' });
  }
});




// Test: search items
app.get("/api/items/search", async (req, res) => {
  try {
    const { q, client, category_type, limit } = req.query;
    const items = await searchItems({
      text: q || "",
      client,
      category_type,
      limit: limit ? Number(limit) : 10,
    });
    res.json({ items });
  } catch (err) {
    console.error("Error in /api/items/search", err);
    res.status(500).json({ error: "Internal error" });
  }
});

// Test: validate single SKU
app.get("/api/items/:sku", async (req, res) => {
  try {
    const item = await validateSku(req.params.sku);
    if (!item) return res.status(404).json({ error: "SKU not found" });
    res.json(item);
  } catch (err) {
    console.error("Error in /api/items/:sku", err);
    res.status(500).json({ error: "Internal error" });
  }
});


// // Read latest product briefs (for UI list)
// app.get('/api/product-briefs', async (req, res) => {
//   try {
//     const rows = await readRange(`${PRODUCT_BRIEFS_SHEET}!A:Z`);
//     const briefs = rowsToObjects(rows);
//     res.json({ briefs });
//   } catch (err) {
//     console.error('Error in /api/product-briefs (GET)', err);
//     res.status(500).json({ error: 'Failed to fetch briefs' });
//   }
// });

// in index.js or separate route
const { calculateRequirement } = require("./services/planningService");

app.post("/api/plan-requirement", async (req, res) => {
  try {
    const { fgSku, quantity, requiredDate, requestedBy } = req.body;

    // 1) Save entry in PRODUCTION_ORDERS (optional, next phase)
    // 2) Calculate requirement:
    const requirements = await calculateRequirement(fgSku, Number(quantity));

    res.json({
      fgSku,
      quantity,
      requiredDate,
      requirements
    });
  } catch (err) {
    console.error("plan requirement error", err);
    res.status(500).json({ error: "Failed to calculate requirement" });
  }
});
const { createRFQFromShortages } = require("./services/rfqService");

async function sendRFQEmails(rfqId, shortages, vendorMap) {
  // stub for now – later integrate with Gmail / n8n / AiSensy etc.
  console.log('sendRFQEmails() stub called – RFQ:', rfqId);
}

app.post("/api/rfq-from-plan", async (req, res) => {
  try {
    const { fgSku, quantity, requiredDate, shortages, requestedBy } = req.body;

    const { rfqId, vendorMap } = await createRFQFromShortages(
      shortages,
      requestedBy,
      requiredDate
    );

    await sendRFQEmails(rfqId, shortages, vendorMap);

    res.json({ rfqId, vendorMap });
  } catch (err) {
    console.error("rfq-from-plan error", err);
    res.status(500).json({ error: "Failed to create RFQ" });
  }
});



const { pickBestVendorForRFQ } = require("./services/poSuggestionService");
const { createPODraft } = require("./services/poService");

app.post("/api/po-from-rfq", async (req, res) => {
  try {
    const { rfqId, createdBy } = req.body;
    const bestLines = await pickBestVendorForRFQ(rfqId);
    const poId = await createPODraft(rfqId, bestLines, createdBy);

    res.json({ poId, bestLines });
  } catch (err) {
    console.error("po-from-rfq error", err);
    res.status(500).json({ error: "Failed to create PO draft" });
  }
});



app.get('/api/stock-movements', async (req, res) => {
  try {
    const rows = await readRange(`${INVENTORY_TXNS_SHEET}!A:H`);
    const txns = rowsToObjects(rows);
    res.json({ movements: txns });
  } catch (err) {
    console.error('Error in /api/stock-movements', err);
    res.status(500).json({ error: 'Failed to fetch movements' });
  }
});

// Create a product brief (can be used by assistant / other UI)
app.post('/api/product-briefs', async (req, res) => {
  try {
    const {
      client,
      product_name,
      pack_size,
      volume,
      //segment,
      channel = 'WEB_API',
      created_by = 'Web',
      notes = '',
    } = req.body || {};

    const row = [
      new Date().toISOString(), // created_at
      client || '',
      product_name || '',
      pack_size || '',
      volume || '',
      //segment || '',
      channel || '',
      created_by,
      notes
    ];

    await appendRow(PRODUCT_BRIEFS_SHEET, row);
    res.json({ ok: true });
  } catch (err) {
    console.error('Error in POST /api/product-briefs', err);
    res.status(500).json({ error: 'Failed to create product brief' });
  }
});


/**
 * Create BOM from WhatsApp payload
 * Expected body:
 * {
 *   fg_sku,
 *   fg_desc,
 *   client,
 *   category_code,
 *   pack_size,
 *   carton_exists,
 *   carton_sku,
 *   created_by,
 *   components: [
 *     { sku, desc, qty_per_unit, uom }
 *   ]
 * }
 */

// Inline edit: update a single field in ITEMS_MASTER
app.post('/api/items/update-field', async (req, res) => {
  try {
    const { sku, field, value } = req.body || {};

    if (!sku || !field) {
      return res.status(400).json({
        ok: false,
        error: 'Missing "sku" or "field" in body'
      });
    }

    const result = await itemsService.updateItemField(sku, field, value);
    res.json({ ok: true, result });
  } catch (err) {
    console.error('[API] /api/items/update-field error', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 2) Incoming messages (POST)
app.post('/webhooks/whatsapp', async (req, res) => {
  try {
    const body = req.body;

    const entry = body.entry?.[0];
    const change = entry?.changes?.[0];
    const msgObj = change?.value?.messages?.[0];

    if (!msgObj) {
      return res.sendStatus(200);
    }

    const from = msgObj.from;           // phone number
    const text = msgObj.text?.body || '';

    await handleWhatsAppMessage(from, text);

    res.sendStatus(200);
  } catch (err) {
    console.error('WA webhook error', err);
    res.sendStatus(500);
  }
});

// Create PO suggestions from low-stock items (IMS frontend button)
app.post('/api/po/from-low-stock', async (req, res) => {
  try {
    const { items } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        ok: false,
        error: 'Body must contain "items" array'
      });
    }

    const result = await itemsService.recordLowStockPO(items);
    res.json({ ok: true, result });
  } catch (err) {
    console.error('[API] /api/po/from-low-stock error', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// WhatsApp alert for top 10 low SKUs
app.post('/api/alerts/whatsapp-low-stock', async (req, res) => {
  try {
    const { message, top_items } = req.body || {};

    if (!message) {
      return res.status(400).json({
        ok: false,
        error: 'Body must contain "message"'
      });
    }

    const result = await itemsService.recordWhatsAppAlert({
      message,
      top_items: Array.isArray(top_items) ? top_items : []
    });

    // 👉 Later: integrate with WhatsApp provider here as well
    // e.g. call n8n webhook / AiSensy API, etc.

    res.json({ ok: true, result });
  } catch (err) {
    console.error('[API] /api/alerts/whatsapp-low-stock error', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// index.js me existing /api/bom/whatsapp ko REPLACE karo:

app.post('/api/bom/whatsapp', async (req, res) => {
  try {
    const result = await createBomFromPayload(req.body);
    res.json(result);
  } catch (err) {
    console.error('BOM error', err);
    res.status(500).json({ error: 'Failed to create BOM' });
  }
});



// Recompute derived_role (FG / SFG / RM) for all items based on BOM_LINES
app.post('/api/admin/recompute-roles', async (req, res) => {
  try {
    const updatedCount = await updateItemRoles();
    res.json({
      success: true,
      updated_items: updatedCount,
      message: `derived_role updated for ${updatedCount} items`,
    });
  } catch (err) {
    console.error('Error in /api/admin/recompute-roles', err);
    res.status(500).json({ error: 'Failed to recompute roles' });
  }
});


// New requirement / enquiry flow:
// 1) Save brief → PRODUCT_BRIEFS
// 2) Check if FG exists in ITEMS_MASTER
// 3) If not, auto create FG SKU in IMS
// app.post('/api/flow/new-requirement', async (req, res) => {
//   try {
//     const {
//       client,
//       product_name,
//       pack_size,
//       volume,
//       segment,
//       channel,
//     } = req.body || {};

//     // 1) Save brief
//     const briefRow = [
//       new Date().toISOString(),
//       client || '',
//       product_name || '',
//       pack_size || '',
//       volume || '',
//       segment || '',
//       channel || 'api',
//     ];
//     await appendRow(PRODUCT_BRIEFS_SHEET, briefRow);

//     // 2) Try to find FG
//     const brief = { client, product_name, pack_size, segment };
//     const existingFg = await itemsService.findFgByBrief(brief);

//     if (existingFg) {
//       return res.json({
//         stage: 'FG_EXISTS',
//         fg_sku: existingFg.sku,
//         item: existingFg,
//       });
//     }

//     // 3) Create new FG SKU in IMS
//     const newSku = await itemsService.generateNextSkuForRole('FG');
//     const description =
//       `${product_name || ''} ${pack_size || ''} ${segment || ''}`.trim();

//     const newItem = await itemsService.createItemInIMS({
//       sku: newSku,
//       item_name: product_name || `FG for ${client || ''}`.trim(),
//       item_description: description,
//       item_category: 'FINISHED GOODS',
//       uom: 'PCS',
//       item_status: 'ACTIVE',
//       std_pack_qty: null,
//       lead_time_days: null,
//       ims_active: true,
//       category_type: 'Manufactured',
//       client_tag: segment || client || '',
//       derived_role: 'FG',
//       current_stock: 0,
//     });

//     res.json({
//       stage: 'FG_CREATED',
//       fg_sku: newSku,
//       item: newItem,
//     });
//   } catch (err) {
//     console.error('Error in /api/flow/new-requirement', err);
//     res.status(500).json({ error: 'Failed to process new requirement' });
//   }
// });


app.post("/api/assistant", async (req, res) => {
  try {
    const { sessionId, message } = req.body;

    const messages = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: message },
    ];

    // 1st call: let model decide if it needs tools
    const first = await openai.chat.completions.create({
      model: "gpt-4.1-mini",
      messages,
      tools,
      tool_choice: "auto",
    });

    const firstMsg = first.choices[0].message;

    // If no tool calls, just answer
    if (!firstMsg.tool_calls || firstMsg.tool_calls.length === 0) {
      return res.json({
        reply: firstMsg.content || "I don't have a reply.",
        // no workspace payload
      });
    }

    // Handle tool calls
    const toolMessages = [];
    let workspacePayload = {}; // what we send to right-side panel

    for (const toolCall of firstMsg.tool_calls) {
      const toolName = toolCall.function.name;
      const args = JSON.parse(toolCall.function.arguments || "{}");

      const result = await handleToolCall(toolName, args);

      // For workspace: capture some known responses
      if (toolName === "getLowStockItems") {
        workspacePayload.lowStockItems = result.lowStockItems || [];
      }
      if (toolName === "validateBomAgainstStock") {
        workspacePayload.bomSummary = result.bomSummary || null;
      }

      toolMessages.push({
        role: "tool",
        tool_call_id: toolCall.id,
        name: toolName,
        content: JSON.stringify(result),
      });
    }

    // 2nd call: ask model to respond using tool results
    const second = await openai.chat.completions.create({
      model: "gpt-4.1-mini",
      messages: [...messages, firstMsg, ...toolMessages],
    });

    const finalMsg = second.choices[0].message;

    res.json({
      reply: finalMsg.content || "I don't have a reply.",
      ...workspacePayload,
    });
  } catch (err) {
    console.error("Assistant error", err);
    res.status(500).json({ reply: "Error talking to assistant API." });
  }
});


//     // --- Intent routing when in normal mode ----------------------

//     // 1) Create BOM intent
//     if (/create\s+bom/i.test(text) || /new\s+bom/i.test(text)) {
//       session.mode = 'bom_create';
//       session.step = 'ASK_FG_SKU';
//       session.bom = createEmptyBomDraft();

//       return res.json({
//         reply:
//           'Okay, let\'s create a new BOM.\n' +
//           'Step 1: Please send FG SKU (e.g. 0400001).',
//         mode: 'bom_create',
//         bomDraft: session.bom
//       });
//     }

//     // 2) Validate BOM intent
//     if (/validate\s+bom/i.test(text) || /check\s+bom/i.test(text)) {
//       // If user already typed a SKU in same message, try directly
//       const match = text.match(/(\d{5,})/); // any 5+ digit number
//       if (match) {
//         const sku = match[1];
//         const summary = await getBomSummary({ fgSku: sku });
//         if (!summary) {
//           return res.json({
//             reply:
//               `I couldn’t find any BOM for FG SKU ${sku}.\n` +
//               `Please confirm FG SKU in BOM_MASTER.`
//           });
//         }
//         const lines = summary.components
//           .map(
//             c =>
//               `• ${c.sku} – ${c.desc} | ${c.qty_per_unit} ${c.uom}`
//           )
//           .join('\n');

//         return res.json({
//           reply:
//             `BOM validation result:\n` +
//             `BOM ID: ${summary.bom_id}\n` +
//             `FG: ${summary.fg_sku} – ${summary.fg_desc}\n\n` +
//             `Components:\n${lines || '(no components found)'}`,
//           bomSummary: summary
//         });
//       }

//       // Else ask for FG SKU / BOM ID
//       session.mode = 'bom_validate_wait_fg';
//       session.step = null;

//       return res.json({
//         reply:
//           'To validate a BOM, please send either:\n' +
//           '• FG SKU (e.g. 0400001)\n' +
//           '• or BOM ID (e.g. BOM-0002).'
//       });
//     }

//     // 3) Low stock / shortage intent
//     if (/low stock|shortage|shortages/i.test(text)) {
//       const low = await findLowStockItems(10);

//       if (!low.length) {
//         return res.json({
//           reply:
//             'Right now I did not find any items where current_stock < std_pack_qty.\n' +
//             'You can still check IMS dashboard for detailed stock.'
//         });
//       }

//       const lines = low
//         .map(
//           it =>
//             `• ${it.sku} – ${it.item_description || it.item_name}\n` +
//             `  Stock: ${it.current_stock}, Std: ${it.std_pack_qty}` +
//             (it.client_tag ? `, Client: ${it.client_tag}` : '')
//         )
//         .join('\n');

//       return res.json({
//         reply:
//           'Here are some low-stock items (current_stock < std_pack_qty):\n\n' +
//           lines,
//         lowStockItems: low
//       });
//     }

//     // 4) Validate SKU intent
//     if (/check\s+sku|validate\s+sku/i.test(text)) {
//       const match = text.match(/(\d{3,})/);
//       if (!match) {
//         return res.json({
//           reply: 'Please send the SKU number you want to validate, e.g. "check sku 0400001".'
//         });
//       }

//       const sku = match[1];
//       const item = await validateSku(sku);
//       if (!item) {
//         return res.json({ reply: `SKU ${sku} not found in ITEMS_MASTER.` });
//       }

//       return res.json({
//         reply:
//           `SKU ${item.sku}\n` +
//           `Name: ${item.item_name}\n` +
//           `Desc: ${item.item_description}\n` +
//           `Role: ${item.derived_role}\n` +
//           `UoM: ${item.uom}\n` +
//           `Current stock: ${item.current_stock ?? '-'}`
//       });
//     }

//     // 5) Greetings / general
//     if (/^(hi|hello|hey)\b/i.test(text)) {
//       return res.json({
//         reply:
//           'Hello! How can I assist you with IMS, BOM, or stock planning today?\n\n' +
//           'You can try:\n' +
//           '• "create bom"\n' +
//           '• "validate bom 0400001"\n' +
//           '• "show low stock"\n' +
//           '• "check sku 0400001"'
//       });
//     }

//     // 6) Default fallback (later you can plug LLM here)
//     return res.json({
//       reply:
//         `I got your message: "${text}".\n` +
//         `Right now I can help with:\n` +
//         `• create bom\n` +
//         `• validate bom\n` +
//         `• low stock / shortages\n` +
//         `• check sku`
//     });
//   } catch (err) {
//     console.error('Assistant error', err);
//     res.status(500).json({ error: 'assistant_failed' });
//   }
// });



const SYSTEM_PROMPT = `
You are the internal ERP Assistant for Moti Packaging Industries.

You know:
- BOMs (FG / SFG / RM)
- IMS / current stock / std pack / min-max
- RFQs, POs and production plans.

You must:
- Use tools to fetch real data before answering numbers or quantities.
- Explain clearly and briefly, usually in bullet points.
- If information is missing (e.g. no FG SKU), ask follow-up questions.

Important:
- "Plan Production" means: use BOM + current stock to compute RM requirement and shortage.
- "Show Shortages" means: list SKUs whose current_stock < std_pack_qty or below min level.
- "Create BOM" means: ask user for FG SKU, client, pack size, etc. and draft a BOM structure.
- "Validate BOM" means: compare BOM against IMS stock and show shortages.
- "Update Stock" means: ask user for IN/OUT lines (SKU + qty) and return a summary.
- "Generate Report" means: give a textual summary of today's key KPIs (stock, BOMs, movements).
`;

const tools = [
  {
    type: "function",
    function: {
      name: "getLowStockItems",
      description: "Get low stock items from IMS (below min level or std pack).",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "planRequirement",
      description:
        "Calculate RM requirement and shortages for an FG SKU and quantity.",
      parameters: {
        type: "object",
        properties: {
          fgSku: { type: "string" },
          quantity: { type: "number" },
          requiredDate: {
            type: "string",
            description: "Optional. YYYY-MM-DD",
          },
        },
        required: ["fgSku", "quantity"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getBomDetail",
      description: "Get BOM header and lines for a given BOM ID or FG SKU.",
      parameters: {
        type: "object",
        properties: {
          bomIdOrSku: { type: "string" },
        },
        required: ["bomIdOrSku"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "validateBomAgainstStock",
      description:
        "Validate BOM vs current stock and show shortages for a FG SKU or BOM ID.",
      parameters: {
        type: "object",
        properties: {
          bomIdOrSku: { type: "string" },
          quantity: {
            type: "number",
            description: "FG quantity to produce for validation.",
          },
        },
        required: ["bomIdOrSku", "quantity"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "getTodaySummary",
      description:
        "Get today's summary report (stock movements, new BOMs, low stock count).",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "updateStockVirtual",
      description:
        "Simulate stock IN/OUT movements and return the new balances. Does NOT actually write to DB.",
      parameters: {
        type: "object",
        properties: {
          movements: {
            type: "array",
            items: {
              type: "object",
              properties: {
                sku: { type: "string" },
                type: { type: "string", enum: ["IN", "OUT"] },
                qty: { type: "number" },
              },
              required: ["sku", "type", "qty"],
            },
          },
        },
        required: ["movements"],
      },
    },
  },
];

async function handleToolCall(toolName, args) {
  switch (toolName) {
    case "getLowStockItems": {
      const res = await globalThis.fetch("http://localhost:3000/api/dashboard");
      const data = await res.json();
      return { lowStockItems: data.lowStockItems || [] };
    }

    case "planRequirement": {
      const { fgSku, quantity, requiredDate } = args;
      const res = await globalThis.fetch("http://localhost:3000/api/plan-requirement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fgSku, quantity, requiredDate }),
      });
      const data = await res.json();
      return data;
    }

    case "getBomDetail": {
      const { bomIdOrSku } = args;
      const res = await globalThis.fetch(
        `http://localhost:3000/api/boms/${encodeURIComponent(bomIdOrSku)}`
      );
      const data = await res.json();
      return data;
    }

    case "validateBomAgainstStock": {
      const { bomIdOrSku, quantity } = args;
      const res = await globalThis.fetch(
        `http://localhost:3000/api/validate-bom?bomOrSku=${encodeURIComponent(
          bomIdOrSku
        )}&qty=${quantity}`
      );
      const data = await res.json();
      return data;
    }

    case "getTodaySummary": {
      const res = await globalThis.fetch("http://localhost:3000/api/summary-today");
      return await res.json();
    }

    case "updateStockVirtual": {
      const { movements } = args;
      const res = await globalThis.fetch("http://localhost:3000/api/virtual-stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ movements }),
      });
      return await res.json();
    }

    default:
      return { error: `Unknown tool: ${toolName}` };
  }
}
// PUT THESE NEAR OTHER app.get/app.post routes

app.get("/api/validate-bom", async (req, res) => {
  const { bomOrSku, qty } = req.query;
  res.json({
    bomOrSku,
    qty: Number(qty) || 0,
    shortages: [],
    bomSummary: null,
    note: "validate-bom stub: logic not implemented yet",
  });
});

app.get("/api/summary-today", (req, res) => {
  res.json({
    date: new Date().toISOString().slice(0, 10),
    lowStockCount: 0,
    newBoms: 0,
    stockMovements: 0,
    note: "summary-today stub",
  });
});

app.post("/api/virtual-stock", (req, res) => {
  const { movements = [] } = req.body || {};
  res.json({
    movements,
    note: "virtual-stock stub – no DB writes",
  });
});

const inventoryRoutes = require("./routes/inventoryRoutes");
app.use("/api/inventory", inventoryRoutes);



const HOST = process.env.HOST || "http://localhost";

app.listen(PORT, () => {
  console.log(`🚀 Server running at: ${HOST}:${PORT}`);
});
;
