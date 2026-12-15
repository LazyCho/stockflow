const TOKEN_KEY = "stockflow_access_token";
const USER_KEY = "stockflow_user";

const state = {
  products: [],
  movements: [],
  clients: [],
  history: [],
  cart: [],
  selectedClientId: "",
  paymentStatus: "paid",
};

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

function getStockValue(product = {}) {
  if (product.id !== undefined && Array.isArray(state.movements) && state.movements.length > 0) {
    return state.movements
      .filter((m) => String(m.product_id) === String(product.id))
      .reduce((sum, m) => sum + Number(m.delta || 0), 0);
  }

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
  const raw = client.balance_due ?? client.balance ?? client.debt ?? client.amount_owed ?? 0;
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

function bindAuthUi() {
  const form = document.querySelector("#loginForm");
  if (!form) return;

  const titleEl = document.querySelector("#authTitle");
  const submitBtn = document.querySelector("#authSubmitBtn");
  const tabSignIn = document.querySelector("#tabSignIn");
  const tabSignUp = document.querySelector("#tabSignUp");
  const switchBtn = document.querySelector("#switchModeBtn");
  const switchPrompt = document.querySelector("#switchPrompt");
  const confirmRow = document.querySelector("#confirmPasswordRow");
  const confirmInput = document.querySelector("#confirmPassword");
  const msgEl = document.querySelector("#authMessage");

  let mode = form.dataset.mode === "signup" ? "signup" : "login";

  const showMessage = (text, type = "info") => {
    if (!msgEl) return;
    msgEl.hidden = false;
    msgEl.textContent = text;
    msgEl.className = `auth-message ${type}`;
  };

  const setMode = (nextMode) => {
    mode = nextMode === "signup" ? "signup" : "login";
    form.dataset.mode = mode;
    const isSignup = mode === "signup";
    if (titleEl) titleEl.textContent = isSignup ? "Create StockFlow Account" : "StockFlow Sign In";
    if (submitBtn) submitBtn.textContent = isSignup ? "Create Account" : "Sign In";
    if (tabSignIn) {
      tabSignIn.classList.toggle("active", !isSignup);
      tabSignIn.setAttribute("aria-selected", String(!isSignup));
    }
    if (tabSignUp) {
      tabSignUp.classList.toggle("active", isSignup);
      tabSignUp.setAttribute("aria-selected", String(isSignup));
    }
    if (confirmRow) confirmRow.hidden = !isSignup;
    if (confirmInput) confirmInput.required = isSignup;
    if (switchPrompt) switchPrompt.textContent = isSignup ? "Already have an account?" : "Need an account?";
    if (switchBtn) switchBtn.textContent = isSignup ? "Sign in" : "Sign up with email";
  };

  tabSignIn?.addEventListener("click", () => setMode("login"));
  tabSignUp?.addEventListener("click", () => setMode("signup"));
  switchBtn?.addEventListener("click", () => setMode(mode === "login" ? "signup" : "login"));

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.querySelector("#email")?.value?.trim() || "";
    const password = document.querySelector("#password")?.value || "";
    const confirmPassword = confirmInput?.value || "";

    if (mode === "signup" && password !== confirmPassword) {
      showMessage("Passwords do not match.", "error");
      return;
    }

    if (submitBtn) submitBtn.disabled = true;
    try {
      const res = await handleAuthSubmit(mode, email, password);
      if (res?.session?.access_token) {
        showMessage("Success! Redirecting...", "success");
        window.location.href = "index.html";
      } else {
        showMessage(res?.message || "Account created. Check your email or sign in.", "info");
      }
    } catch (err) {
      showMessage(err.message, "error");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

async function loadProducts() {
  const data = await api("/products", { method: "GET" });
  state.products = ensureArray(data, "products");
  return state.products;
}

async function loadMovements() {
  try {
    const data = await api("/stock-movements", { method: "GET" });
    state.movements = ensureArray(data, "movements");
  } catch {
    state.movements = [];
  }
  return state.movements;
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

function renderTable(products = state.products) {
  const list = Array.isArray(products) ? products : [];
  const tbody =
    document.querySelector("#inventoryBody") ||
    document.querySelector("#inventory-table-body") ||
    document.querySelector("#stock-table-body") ||
    document.querySelector("table tbody");

  if (!tbody) return;

  tbody.innerHTML = "";
  list.forEach((item) => {
    const stock = getStockValue(item);
    const price = Number(item.unit_price ?? item.price ?? 0);
    const threshold = Number(item.low_stock_threshold ?? 5);
    const statusLabel = stock <= 0 ? "Out of Stock" : stock <= threshold ? "Low Stock" : "In Stock";

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(item.sku || item.code || "-")}</td>
      <td>${escapeHtml(item.name || item.item_name || item.title || "Item")}</td>
      <td>${formatMoney(price)}</td>
      <td>${stock}</td>
      <td>${statusLabel}</td>
      <td>
        <button type="button" class="btn-sm btn-restock" data-id="${escapeHtml(item.id)}">+ Restock</button>
      </td>
    `;

    const restockBtn = tr.querySelector(".btn-restock");
    if (restockBtn && item.id !== undefined) {
      restockBtn.addEventListener("click", async () => {
        const input = window.prompt("Quantity to add:", "10");
        const addQty = Number(input);
        if (!Number.isFinite(addQty) || addQty <= 0) return;

        try {
          await api("/stock-movements", {
            method: "POST",
            body: JSON.stringify({
              product_id: item.id,
              delta: addQty,
              reason: "restock",
            }),
          });
          await Promise.all([loadProducts(), loadMovements()]);
          renderTable(state.products);
          renderPosCatalog(state.products);
        } catch (err) {
          alert(err.message);
        }
      });
    }

    tbody.appendChild(tr);
  });
}

async function createProduct(payload) {
  const body = {
    sku: String(payload.sku || "").trim(),
    name: String(payload.name || "").trim(),
    unit_price: Number(payload.unit_price ?? payload.price ?? 0),
    low_stock_threshold: Number(payload.low_stock_threshold ?? 5),
  };

  const created = await api("/products", {
    method: "POST",
    body: JSON.stringify(body),
  });

  const openingQty = Number(payload.opening_stock ?? 0);
  if (created?.id && Number.isFinite(openingQty) && openingQty > 0) {
    await api("/stock-movements", {
      method: "POST",
      body: JSON.stringify({
        product_id: created.id,
        delta: openingQty,
        reason: "opening",
      }),
    });
  }

  await Promise.all([loadProducts(), loadMovements()]);
  renderTable(state.products);
  renderPosCatalog(state.products);
  return created;
}

function bindProductForm() {
  const form = document.querySelector("#addProductForm");
  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nameInput = document.querySelector("#prodName");
    const skuInput = document.querySelector("#prodSku");
    const priceInput = document.querySelector("#prodPrice");
    const openingInput = document.querySelector("#prodOpening");
    const thresholdInput = document.querySelector("#prodThreshold");

    const name = nameInput?.value?.trim() || "";
    const sku = skuInput?.value?.trim() || "";
    const unit_price = Number(priceInput?.value ?? 0);
    const opening_stock = Number(openingInput?.value ?? 0);
    const low_stock_threshold = Number(thresholdInput?.value ?? 5);

    if (!name || !sku) {
      alert("Please enter both an item name and SKU.");
      return;
    }

    const submitBtn = form.querySelector("button[type='submit']");
    if (submitBtn) submitBtn.disabled = true;

    try {
      await createProduct({ name, sku, unit_price, opening_stock, low_stock_threshold });
      form.reset();
      if (openingInput) openingInput.value = "0";
      if (thresholdInput) thresholdInput.value = "5";
    } catch (err) {
      alert(err.message);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

async function createClient(payload) {
  const body = {
    name: String(payload.name || "").trim(),
    phone: payload.phone ? String(payload.phone).trim() : null,
    balance_due: Number(payload.balance_due ?? 0),
  };

  const created = await api("/clients", {
    method: "POST",
    body: JSON.stringify(body),
  });

  await loadClients();
  renderClients(state.clients);
  renderClientSelect(state.clients);
  return created;
}

function bindClientForm() {
  const form = document.querySelector("#addClientForm");
  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nameInput = document.querySelector("#clientName");
    const phoneInput = document.querySelector("#clientPhone");

    const name = nameInput?.value?.trim() || "";
    const phone = phoneInput?.value?.trim() || null;

    if (!name) {
      alert("Please enter the client's full name.");
      return;
    }

    const submitBtn = form.querySelector("button[type='submit']");
    if (submitBtn) submitBtn.disabled = true;

    try {
      await createClient({ name, phone, balance_due: 0 });
      form.reset();
    } catch (err) {
      alert(err.message);
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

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
  const containers = Array.from(
    document.querySelectorAll(
      "#clientsBody, #clients-list, #clients-table-body, [data-clients-container]"
    )
  );

  if (!containers.length) return;

  containers.forEach((container) => {
    const isTableBody = container.tagName === "TBODY";
    container.innerHTML = "";

    list.forEach((client) => {
      const balance = getClientBalance(client);
      const isSettled = client.settled === true || balance <= 0;

      const row = document.createElement(isTableBody ? "tr" : "div");
      row.className = "client-row";
      row.innerHTML = `
        <td>${escapeHtml(client.name || client.full_name || "Client")}</td>
        <td>${escapeHtml(client.phone || client.phone_number || "-")}</td>
        <td>${formatMoney(balance)}</td>
        <td>
          <button type="button" class="btn-sm btn-settled" data-id="${escapeHtml(client.id)}" ${isSettled ? "disabled" : ""}>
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
  });
}

function renderClientSelect(clients = state.clients) {
  const select =
    document.querySelector("#saleClient") ||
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

function renderPosCatalog(products = state.products) {
  const catalog =
    document.querySelector("#posCatalog") ||
    document.querySelector("#pos-catalog") ||
    document.querySelector("#catalog-items") ||
    document.querySelector("[data-pos-catalog]");

  if (!catalog) return;
  const list = Array.isArray(products) ? products : [];
  catalog.innerHTML = "";

  list.forEach((product) => {
    const stock = getStockValue(product);
    const price = Number(product.unit_price ?? product.price ?? 0);
    const card = document.createElement("button");
    card.type = "button";
    card.className = "item-tile";
    card.innerHTML = `
      <strong>${escapeHtml(product.name || "Item")}</strong>
      <span class="item-price">${formatMoney(price)}</span>
      <span class="item-stock">Stock: ${stock}</span>
    `;
    card.addEventListener("click", () => addToCart(product));
    catalog.appendChild(card);
  });
}

function addToCart(product) {
  const price = Number(product.unit_price ?? product.price ?? 0);
  const existing = state.cart.find((item) => item.id === product.id);
  if (existing) {
    existing.qty += 1;
  } else {
    state.cart.push({
      id: product.id,
      name: product.name || "Item",
      price,
      qty: 1,
    });
  }
  renderCart();
}

function renderCart() {
  const cartBody = document.querySelector("#cartBody");
  const cartContainer =
    cartBody ||
    document.querySelector("#pos-cart-items") ||
    document.querySelector("#cart-items") ||
    document.querySelector("[data-cart-items]");

  const totalEl =
    document.querySelector("#grandTotalVal") ||
    document.querySelector("#pos-grand-total") ||
    document.querySelector("#grand-total") ||
    document.querySelector("[data-grand-total]");

  const subtotalEl =
    document.querySelector("#subtotalVal") ||
    document.querySelector("#pos-subtotal") ||
    document.querySelector("#subtotal");

  const subtotal = state.cart.reduce((sum, item) => sum + item.price * item.qty, 0);

  if (cartContainer) {
    cartContainer.innerHTML = "";
    state.cart.forEach((item) => {
      if (cartBody) {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td>${escapeHtml(item.name)}</td>
          <td>${item.qty}</td>
          <td>${formatMoney(item.price)}</td>
          <td>${formatMoney(item.price * item.qty)}</td>
          <td></td>
        `;
        cartBody.appendChild(tr);
      } else {
        const el = document.createElement("div");
        el.className = "cart-row";
        el.textContent = `${item.name} x${item.qty} — ${formatMoney(item.price * item.qty)}`;
        cartContainer.appendChild(el);
      }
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
  const status = state.paymentStatus || "paid";
  const amountPaidInput = document.querySelector("#amountPaid");
  const amountPaid =
    status === "paid"
      ? total
      : status === "credit"
      ? 0
      : Math.max(0, Math.min(total, Number(amountPaidInput?.value || 0)));

  await api("/pos", {
    method: "POST",
    body: JSON.stringify({
      client_id: clientId,
      total_amount: total,
      amount_paid: amountPaid,
      payment_status: status,
    }),
  });

  state.cart = [];
  renderCart();
  await Promise.all([loadProducts(), loadMovements(), loadClients(), loadHistory()]);
  renderPosCatalog(state.products);
  renderTable(state.products);
  renderClients(state.clients);
  renderHistory(state.history);
}

function renderHistory(historyList = state.history) {
  const container =
    document.querySelector("#salesHistoryBody") ||
    document.querySelector("#history-list") ||
    document.querySelector("#history-table-body") ||
    document.querySelector("[data-history-container]");

  if (!container) return;
  const rows = Array.isArray(historyList) ? historyList : [];
  container.innerHTML = "";

  rows.forEach((entry) => {
    const clientName =
      state.clients.find((c) => String(c.id) === String(entry.client_id))?.name ||
      "Walk-in Client";
    const dateStr = entry.created_at ? new Date(entry.created_at).toLocaleString() : "";
    const el = document.createElement(container.tagName === "TBODY" ? "tr" : "div");
    el.className = "history-row";
    el.innerHTML = `
      <td>${escapeHtml(clientName)}</td>
      <td>${escapeHtml(entry.payment_status || entry.payment_method || "paid")}</td>
      <td>${formatMoney(entry.amount_paid ?? entry.total ?? 0)}</td>
      <td>${formatMoney(entry.total_amount ?? entry.total ?? 0)}</td>
      <td>${escapeHtml(dateStr)}</td>
    `;
    container.appendChild(el);
  });
}

async function askAssistant(promptText, contextText = "") {
  const data = await api("/assistant", {
    method: "POST",
    body: JSON.stringify({ prompt: promptText, context: contextText }),
  });
  return data?.reply || data?.message || "";
}

function bindAssistantUi() {
  const askBtn = document.querySelector("#ai-ask-btn") || document.querySelector("[data-ai-ask]");
  const input = document.querySelector("#ai-prompt-input") || document.querySelector("[data-ai-input]");
  const output = document.querySelector("#ai-response") || document.querySelector("[data-ai-output]");
  const tourBtn = document.querySelector("#first-time-tour-btn") || document.querySelector("[data-first-time-tour]");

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

async function init() {
  bindAuthUi();
  bindAssistantUi();
  bindClientForm();
  bindProductForm();

  const confirmSaleBtn =
    document.querySelector("#confirmSaleBtn") ||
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
    document.querySelector("#saleClient") ||
    document.querySelector("#pos-client-select") ||
    document.querySelector("select[name='client_id']");
  if (clientSelect) {
    clientSelect.addEventListener("change", (e) => {
      state.selectedClientId = e.target.value;
    });
  }

  const paymentSelect =
    document.querySelector("#paymentStatus") ||
    document.querySelector("#pos-payment-select") ||
    document.querySelector("select[name='payment_method']");
  const amountPaidRow = document.querySelector("#amountPaidRow");
  if (paymentSelect) {
    state.paymentStatus = paymentSelect.value || "paid";
    paymentSelect.addEventListener("change", (e) => {
      state.paymentStatus = e.target.value;
      if (amountPaidRow) {
        amountPaidRow.style.display = state.paymentStatus === "partial" ? "block" : "none";
      }
    });
  }

  if (!getToken()) {
    if (document.body?.dataset?.page !== "login") {
      window.location.href = "login.html";
    }
    return;
  }

  try {
    await Promise.all([loadProducts(), loadMovements(), loadClients(), loadHistory()]);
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
  loadMovements,
  createProduct,
  loadClients,
  createClient,
  settleClient,
  confirmSale,
  loadHistory,
  askAssistant,
};
