// public/js/productBriefs.js

// Load list of product briefs for dashboard view
async function loadProductBriefs() {
  try {
  
const res = await fetch('/api/product-briefs');

    if (!res.ok) throw new Error('Failed to load product briefs');

    const data = await res.json();
    console.log('Product briefs:', data);

    // For now, just show a simple alert (later you can render into a table/card)
    alert(`Loaded ${data.briefs?.length || 0} product briefs (UI pending).`);
  } catch (err) {
    console.error('loadProductBriefs error', err);
    alert('Failed to load product briefs (check console).');
  }
}

// This you already had – I’m just keeping it and wiring it to window.
function startNewRequirementFromBrief(briefId) {
  alert(
    'New Requirement flow abhi implement nahi hua.\nBrief ID: ' + briefId
  );
}

// Make functions available globally so dashboard.js can use them
window.loadProductBriefs = loadProductBriefs;
window.startNewRequirementFromBrief = startNewRequirementFromBrief;
