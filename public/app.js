const TOKEN_KEY = "stockflow_access_token";
const USER_KEY = "stockflow_user";

const state = {
  products: [],
  clients: [],
  history: [],
  cart: [],
  selectedClientId: "",
  paymentStatus: "paid",
};

// Safely build /api/... URLs without ever producing /api/api/...
function apiUrl(endpoint) {
  const clean = String(endpoint || "").trim();
  if (clean.startsWith("http://") || clean.startsWith("https://")) {
    return clean;
  }
  const withoutDuplicateApi = clean.replace(/^\/?api\/api(\/|$)/, "/api$1");
  if (withoutDuplicateApi.startsWith("/api/")) {
    return withoutDuplicateApi;
  }
  if (withoutDuplicateApi.startsWith("/")) {
    return `/api${withoutDuplicateApi}`;
  }
  return `/api/${withoutDuplicateApi}`;
}

function getToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

function setSession(session, user) {
  if (session?.access_token) {
    localStorage.setItem(TOKEN_KEY, session.access_token);
  }
  if (user) {
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  }
}

function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

// Unified API helper
async function api(endpoint, options = {}) {
  const url = apiUrl(endpoint);
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };

  const token = getToken();
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const message =
      (data && typeof data === "object" && (data.error || data.message)) ||
      `Request failed (${res.status})`;
    throw new Error(message);
  }

  return data;
}

// Normalize array responses safely
function ensureArray(payload, key) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object" && key && Array.isArray(payload[key])) {
    return payload[key];
  }
  if (payload && typeof payload === "object" && Array.isArray(payload.data)) {
    return payload.data;
  }
  return [];
}

// Read stock consistently across possible field names so UI never displays "undefined"
function getStockValue(product = {}) {
  const candidates = [
    product.stock,
    product.quantity,
    product.qty,
    product.opening_stock,
    product.on_hand,
    product.onHand,
  ];
  for (const val of candidates) {
    if (val !== undefined && val !== null && val !== "") {
      const num = Number(val);
      return Number.isFinite(num) ? num : 0;
    }
  }
  return 0;
}

function getClientBalance(client = {}) {
  if (client.settled === true) return 0;
  const raw = client.balance ?? client.debt ?? client.amount_owed ?? 0;
  const num = Number(raw);
  return Number.isFinite(num) ? num : 0;
}

function formatMoney(amount) {
  const num = Number(amount);
  return (Number.isFinite(num) ? num : 0).toFixed(2);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// Auth handlers
async function handleAuthSubmit(mode, email, password) {
  const route = mode === "signup" ? "/auth/signup" : "/auth/login";
  const result = await api(route, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  if (result?.session) {
    setSession(result.session, result.user);
  }
  return result;
}

// Data loaders
async function loadProducts() {
  const data = await api("/products", { method: "GET" });
  state.products = ensureArray(data, "products");
  return state.products;
}

async function loadClients() {
  const data = await api("/clients", { method: "GET" });
  state.clients = ensureArray(data, "clients");
  return state.clients;
}

async function loadHistory() {
  const data = await api("/history", { method: "GET" });
  state.history = ensureArray(data, "history");
  return state.history;
}

// Inventory rendering & actions
function renderTable(products = state.products) {
  const list = Array.isArray(products) ? products : [];
  const tbody =
    document.querySelector("#inventory-table-body") ||
    document.querySelector("#stock-table-body") ||
    document.querySelector("table tbody");

  if (!tbody) return;

  tbody.innerHTML = "";
  list.forEach((item) => {
    const stock = getStockValue(item);
    const price = Number(item.price ?? item.unit_price ?? 0);
    const statusLabel = stock > 0 ? "In Stock" : "Out of Stock";

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(item.sku || item.code || "-")}</td>
      <td>${escapeHtml(item.name || item.item_name || item.title || "Item")}</td>
      <td>${formatMoney(price)}</td>
      <td>${stock}</td>
      <td>${statusLabel}</td>
      <td>
        <button type="button" class="btn-restock" data-id="${escapeHtml(item.id)}">+ Restock</button>
      </td>
    `;

    const restockBtn = tr.querySelector(".btn-restock");
    if (restockBtn && item.id !== undefined) {
      restockBtn.addEventListener("click", async () => {
        const input = window.prompt("Quantity to add:", "10");
        const addQty = Number(input);
        if (!Number.isFinite(addQty) || addQty <= 0) return;
        const nextStock = stock + addQty;
        await api(`/products/${item.id}`, {
          method: "PATCH",
          body: JSON.stringify({ stock: nextStock, quantity: nextStock }),
        });
        await loadProducts();
        renderTable(state.products);
        renderPosCatalog(state.products);
      });
    }

    tbody.appendChild(tr);
  });
}

async function createProduct(payload) {
  const stockNum = getStockValue(payload);
  const body = {
    name: payload.name,
    sku: payload.sku,
    price: Number(payload.price || 0),
    stock: stockNum,
    quantity: stockNum,
  };
  const created = await api("/products", {
    method: "POST",
    body: JSON.stringify(body),
  });
  await loadProducts();
  renderTable(state.products);
  renderPosCatalog(state.products);
  return created;
}

// Clients rendering & "Settled" button action
async function settleClient(clientId) {
  await api(`/clients/${clientId}/settle`, {
    method: "POST",
  });
  await loadClients();
  renderClients(state.clients);
  renderClientSelect(state.clients);
}

function renderClients(clients = state.clients) {
  const list = Array.isArray(clients) ? clients : [];
  const container =
    document.querySelector("#clients-list") ||
    document.querySelector("#clients-table-body") ||
    document.querySelector("[data-clients-container]");

  if (!container) return;

  container.innerHTML = "";
  list.forEach((client) => {
    const balance = getClientBalance(client);
    const isSettled = client.settled === true || balance <= 0;

    const row = document.createElement(container.tagName === "TBODY" ? "tr" : "div");
    row.className = "client-row";
    row.innerHTML = `
      <td>${escapeHtml(client.name || client.full_name || "Client")}</td>
      <td>${escapeHtml(client.phone || client.phone_number || "-")}</td>
      <td>${formatMoney(balance)}</td>
      <td>${isSettled ? "Settled" : "Unsettled"}</td>
      <td>
        <button type="button" class="btn-settled" data-id="${escapeHtml(client.id)}" ${isSettled ? "disabled" : ""}>
          ${isSettled ? "Settled" : "Mark Settled"}
        </button>
      </td>
    `;

    const settleBtn = row.querySelector(".btn-settled");
    if (settleBtn && client.id !== undefined) {
      settleBtn.addEventListener("click", async () => {
        try {
          await settleClient(client.id);
        } catch (err) {
          alert(err.message);
        }
      });
    }

    container.appendChild(row);
  });
}

function renderClientSelect(clients = state.clients) {
  const select =
    document.querySelector("#pos-client-select") ||
    document.querySelector("select[name='client_id']") ||
    document.querySelector("#clientSelect");

  if (!select) return;
  const list = Array.isArray(clients) ? clients : [];
  select.innerHTML = `<option value="">Walk-in Client</option>`;
  list.forEach((c) => {
    const opt = document.createElement("option");
    opt.value = c.id;
    opt.textContent = c.name || c.full_name || `Client #${c.id}`;
    select.appendChild(opt);
  });
}

// POS catalog, cart & sale confirmation
function renderPosCatalog(products = state.products) {
  const catalog =
    document.querySelector("#pos-catalog") ||
    document.querySelector("#catalog-items") ||
    document.querySelector("[data-pos-catalog]");

  if (!catalog) return;
  const list = Array.isArray(products) ? products : [];
  catalog.innerHTML = "";

  list.forEach((product) => {
    const stock = getStockValue(product);
    const price = Number(product.price ?? product.unit_price ?? 0);
    const card = document.createElement("div");
    card.className = "pos-item-card";
    card.innerHTML = `
      <div class="pos-item-name">${escapeHtml(product.name || "Item")}</div>
      <div class="pos-item-price">${formatMoney(price)}</div>
      <div class="pos-item-stock">Stock: ${stock}</div>
    `;
    card.addEventListener("click", () => addToCart(product));
    catalog.appendChild(card);
  });
}

function addToCart(product) {
  const existing = state.cart.find((item) => item.id === product.id);
  if (existing) {
    existing.qty += 1;
  } else {
    state.cart.push({
      id: product.id,
      name: product.name || "Item",
      price: Number(product.price ?? product.unit_price ?? 0),
      qty: 1,
    });
  }
  renderCart();
}

function renderCart() {
  const cartContainer =
    document.querySelector("#pos-cart-items") ||
    document.querySelector("#cart-items") ||
    document.querySelector("[data-cart-items]");

  const totalEl =
    document.querySelector("#pos-grand-total") ||
    document.querySelector("#grand-total") ||
    document.querySelector("[data-grand-total]");

  const subtotalEl =
    document.querySelector("#pos-subtotal") ||
    document.querySelector("#subtotal");

  const subtotal = state.cart.reduce((sum, item) => sum + item.price * item.qty, 0);

  if (cartContainer) {
    cartContainer.innerHTML = "";
    state.cart.forEach((item) => {
      const el = document.createElement("div");
      el.className = "cart-row";
      el.textContent = `${item.name} x${item.qty} — ${formatMoney(item.price * item.qty)}`;
      cartContainer.appendChild(el);
    });
  }

  if (subtotalEl) subtotalEl.textContent = formatMoney(subtotal);
  if (totalEl) totalEl.textContent = formatMoney(subtotal);
}

async function confirmSale() {
  if (!state.cart.length) {
    alert("Add at least one item to the sale first.");
    return;
  }

  const total = state.cart.reduce((sum, item) => sum + item.price * item.qty, 0);
  const clientId = state.selectedClientId || null;
  const isCredit = state.paymentStatus === "credit" || state.paymentStatus === "unpaid";

  await api("/pos", {
    method: "POST",
    body: JSON.stringify({
      client_id: clientId,
      payment_method: isCredit ? "credit" : "cash",
      total,
      items: state.cart,
    }),
  });

  // Decrement stock in Supabase products if possible
  for (const cartItem of state.cart) {
    const prod = state.products.find((p) => p.id === cartItem.id);
    if (prod && prod.id !== undefined) {
      const nextStock = Math.max(0, getStockValue(prod) - cartItem.qty);
      await api(`/products/${prod.id}`, {
        method: "PATCH",
        body: JSON.stringify({ stock: nextStock, quantity: nextStock }),
      });
    }
  }

  // Add debt/balance to selected client when sale is on credit
  if (clientId && isCredit) {
    const client = state.clients.find((c) => String(c.id) === String(clientId));
    if (client) {
      const nextBalance = getClientBalance(client) + total;
      await api(`/clients/${clientId}`, {
        method: "PATCH",
        body: JSON.stringify({ balance: nextBalance, debt: nextBalance, settled: false }),
      });
    }
  }

  state.cart = [];
  renderCart();
  await Promise.all([loadProducts(), loadClients(), loadHistory()]);
  renderPosCatalog(state.products);
  renderTable(state.products);
  renderClients(state.clients);
  renderHistory(state.history);
}

// History rendering
function renderHistory(historyList = state.history) {
  const container =
    document.querySelector("#history-list") ||
    document.querySelector("#history-table-body") ||
    document.querySelector("[data-history-container]");

  if (!container) return;
  const rows = Array.isArray(historyList) ? historyList : [];
  container.innerHTML = "";

  rows.forEach((entry) => {
    const el = document.createElement(container.tagName === "TBODY" ? "tr" : "div");
    el.className = "history-row";
    const dateStr = entry.created_at ? new Date(entry.created_at).toLocaleString() : "";
    el.innerHTML = `
      <td>${escapeHtml(dateStr)}</td>
      <td>${escapeHtml(entry.payment_method || "cash")}</td>
      <td>${formatMoney(entry.total ?? entry.amount ?? 0)}</td>
    `;
    container.appendChild(el);
  });
}

// AI Assistant handler
async function askAssistant(promptText, contextText = "") {
  const data = await api("/assistant", {
    method: "POST",
    body: JSON.stringify({ prompt: promptText, context: contextText }),
  });
  return data?.reply || data?.message || "";
}

function bindAssistantUi() {
  const askBtn =
    document.querySelector("#ai-ask-btn") ||
    document.querySelector("[data-ai-ask]");
  const input =
    document.querySelector("#ai-prompt-input") ||
    document.querySelector("[data-ai-input]");
  const output =
    document.querySelector("#ai-response") ||
    document.querySelector("[data-ai-output]");
  const tourBtn =
    document.querySelector("#first-time-tour-btn") ||
    document.querySelector("[data-first-time-tour]");

  const runPrompt = async (text) => {
    if (!text || !text.trim()) return;
    if (output) output.textContent = "Thinking...";
    try {
      const reply = await askAssistant(text.trim(), `Page: ${window.location.pathname}`);
      if (output) output.textContent = reply;
    } catch (err) {
      if (output) output.textContent = err.message;
    }
  };

  if (askBtn && input) {
    askBtn.addEventListener("click", () => runPrompt(input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runPrompt(input.value);
      }
    });
  }

  if (tourBtn) {
    tourBtn.addEventListener("click", () =>
      runPrompt("Give me a quick first-time tour of StockFlow POS, Inventory, and Clients.")
    );
  }
}

// Page initialization
async function init() {
  bindAssistantUi();

  const confirmSaleBtn =
    document.querySelector("#confirm-sale-btn") ||
    document.querySelector("[data-confirm-sale]");
  if (confirmSaleBtn) {
    confirmSaleBtn.addEventListener("click", async () => {
      try {
        await confirmSale();
      } catch (err) {
        alert(err.message);
      }
    });
  }

  const clientSelect =
    document.querySelector("#pos-client-select") ||
    document.querySelector("select[name='client_id']");
  if (clientSelect) {
    clientSelect.addEventListener("change", (e) => {
      state.selectedClientId = e.target.value;
    });
  }

  const paymentSelect =
    document.querySelector("#pos-payment-select") ||
    document.querySelector("select[name='payment_method']");
  if (paymentSelect) {
    paymentSelect.addEventListener("change", (e) => {
      state.paymentStatus = e.target.value;
    });
  }

  if (!getToken()) {
    return;
  }

  try {
    await Promise.all([loadProducts(), loadClients(), loadHistory()]);
    renderTable(state.products);
    renderPosCatalog(state.products);
    renderClients(state.clients);
    renderClientSelect(state.clients);
    renderHistory(state.history);
  } catch (err) {
    console.error("Initialization error:", err);
  }
}

document.addEventListener("DOMContentLoaded", init);

window.StockFlowApp = {
  api,
  handleAuthSubmit,
  clearSession,
  loadProducts,
  createProduct,
  loadClients,
  settleClient,
  confirmSale,
  loadHistory,
  askAssistant,
};