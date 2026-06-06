// ----- GLOBAL STATE (shared with other modules) -----
let bomData = [];
let imsData = [];
let stockMovements = [];
window.itemsPerPage = 10; 
// Simple static session id for now
const assistantSessionId = "web-1";

// ----- CHAT UI HELPERS -----

function appendChatBubble(role, text) {
  const container = document.getElementById("chatMainMessages");
  if (!container) return;

  const bubble = document.createElement("div");
  bubble.style.marginBottom = "8px";
  bubble.style.padding = "10px 14px";
  bubble.style.borderRadius = "12px";
  bubble.style.maxWidth = "80%";
  bubble.style.whiteSpace = "pre-wrap";
  bubble.style.fontSize = "14px";

  if (role === "user") {
    bubble.style.background = "#e0f2fe";
    bubble.style.marginLeft = "auto";
  } else {
    bubble.style.background = "#ffffff";
    bubble.style.marginRight = "auto";
  }

  bubble.textContent = text;
  container.appendChild(bubble);
  container.scrollTop = container.scrollHeight;
}

// ----- WORKSPACE (right side) -----

function updateAssistantWorkspace(data) {
  const body = document.getElementById("chatWorkspaceBody");
  if (!body) return;

  // 1) Low stock view
  if (data.lowStockItems && data.lowStockItems.length) {
    body.innerHTML =
      '<div class="workspace-header">Low-stock SKUs</div>' +
      '<ul style="margin-top:8px;padding-left:18px;font-size:13px;">' +
      data.lowStockItems
        .map(
          (it) =>
            `<li><strong>${it.sku}</strong> – ${
              it.item_description || it.item_name || ""
            } (Stock: ${it.current_stock}, Std: ${it.std_pack_qty})</li>`
        )
        .join("") +
      "</ul>";
    return;
  }

  // 2) BOM summary view
  if (data.bomSummary) {
    const b = data.bomSummary;
    body.innerHTML = `
      <div class="workspace-header">BOM Summary</div>
      <div style="font-size:13px;margin-top:8px;">
        <strong>BOM ID:</strong> ${b.bom_id}<br/>
        <strong>FG:</strong> ${b.fg_sku} – ${b.fg_desc || ""}<br/>
        <strong>Client:</strong> ${b.client || "-"}<br/>
        <strong>Family:</strong> ${b.family_code || "-"}<br/>
        <strong>Pack:</strong> ${b.pack_size || "-"}
        <hr/>
        <strong>Components:</strong>
        <ul style="margin-top:4px;padding-left:18px;">
          ${
            (b.components || [])
              .map(
                (c) =>
                  `<li>${c.sku} – ${c.desc || ""} (${c.qty_per_unit} ${
                    c.uom || ""
                  })</li>`
              )
              .join("") || "<li>No components</li>"
          }
        </ul>
      </div>
    `;
    return;
  }

  // 3) Default debug view
  body.innerHTML =
    '<div class="workspace-header">Assistant Output</div>' +
    `<pre style="font-size:12px;margin-top:8px;background:#0f172a0a;padding:8px;border-radius:8px;">${
      JSON.stringify(data, null, 2)
    }</pre>`;
}

// ----- CALL BACKEND ASSISTANT API -----

async function callAssistantApi(message) {
  const res = await fetch("/api/assistant", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionId: assistantSessionId,
      message,
    }),
  });

  if (!res.ok) {
    throw new Error("HTTP " + res.status);
  }

  const data = await res.json();
  return data; // { reply, lowStockItems?, bomSummary?, ... }
}

// ----- CHAT SEND FUNCTIONS -----

async function sendMainMessage() {
  const input = document.getElementById("chatMainInput");
  if (!input) return;

  const text = input.value.trim();
  if (!text) return;

  appendChatBubble("user", text);
  input.value = "";

  // Optional: tiny "typing..." bubble
  appendChatBubble("bot", "...");
  try {
    const data = await callAssistantApi(text);

    // Replace last bubble text with real reply
    const container = document.getElementById("chatMainMessages");
    if (container && container.lastChild) {
      container.lastChild.textContent = data.reply || "[No reply]";
    }

    updateAssistantWorkspace(data);
  } catch (err) {
    console.error("Assistant call failed", err);
    const container = document.getElementById("chatMainMessages");
    if (container && container.lastChild) {
      container.lastChild.textContent =
        "Sorry, I could not reach the assistant API.";
    }
  }
}

async function sendQuickAction(promptText) {
  // Make sure the Chat page is visible when clicking quick actions
  if (typeof navigateToPage === "function") {
    navigateToPage("chat");
  }

  appendChatBubble("user", promptText);
  appendChatBubble("bot", "...");

  try {
    const data = await callAssistantApi(promptText);

    const container = document.getElementById("chatMainMessages");
    if (container && container.lastChild) {
      container.lastChild.textContent = data.reply || "[No reply]";
    }

    updateAssistantWorkspace(data);
  } catch (err) {
    console.error("Assistant call failed", err);
    const container = document.getElementById("chatMainMessages");
    if (container && container.lastChild) {
      container.lastChild.textContent =
        "Sorry, I could not reach the assistant API.";
    }
  }
}

// Expose functions for inline onclick handlers in index.html
window.sendMainMessage = sendMainMessage;
window.sendQuickAction = sendQuickAction;
