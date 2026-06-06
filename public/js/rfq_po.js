// public/js/rfq_po.js

// Already existing functions (keep yours, this is just a sample):
async function createRfqFromPlan(shortages, context) {
  const res = await fetch('/api/rfq-from-plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fgSku: context.fgSku,
      quantity: context.quantity,
      requiredDate: context.requiredDate,
      shortages,
      requestedBy: context.requestedBy || 'Web-User',
    }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'rfq-from-plan failed');
  return data; // { rfqId, vendorMap }
}

// Called when user wants to generate PO from an RFQ
async function createPoFromRfq(rfqId, createdBy = 'Web-User') {
  const res = await fetch('/api/po-from-rfq', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rfqId, createdBy }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'po-from-rfq failed');
  return data; // { poId, bestLines }
}

// === NEW: dashboard buttons need these ===

// Load RFQ list (stub for now)
async function loadRFQList() {
  try {
    const res = await fetch('/api/dashboard/rfqs');
    if (!res.ok) throw new Error('Failed to load RFQs');
    const data = await res.json();
    console.log('RFQs:', data);
    alert(`Loaded ${data.rfqs?.length || 0} RFQs (UI pending).`);
  } catch (err) {
    console.error('loadRFQList error', err);
    alert('Failed to load RFQ list (check console).');
  }
}

// Load PO list (stub for now)
async function loadPOList() {
  try {
    const res = await fetch('/api/dashboard/pos');
    if (!res.ok) throw new Error('Failed to load POs');
    const data = await res.json();
    console.log('POs:', data);
    alert(`Loaded ${data.pos?.length || 0} POs (UI pending).`);
  } catch (err) {
    console.error('loadPOList error', err);
    alert('Failed to load PO list (check console).');
  }
}

// Make all RFQ/PO helpers global for dashboard.js & buttons
window.createRfqFromPlan = createRfqFromPlan;
window.createPoFromRfq = createPoFromRfq;
window.loadRFQList = loadRFQList;
window.loadPOList = loadPOList;
