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
    document.querySelector("#stock-table-body");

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

function removeFromCart(productId) {
  state.cart = state.cart.filter((item) => String(item.id) !== String(productId));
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
          <td><button type="button" class="btn-sm btn-remove" data-id="${escapeHtml(item.id)}">x</button></td>
        `;
        tr.querySelector(".btn-remove")?.addEventListener("click", () => removeFromCart(item.id));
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
      items: state.cart.map((item) => ({
        product_id: item.id,
        qty: item.qty,
      })),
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
```[cite: 6, 13]

Here is the matching complete **`server.js`** including `/api/stock-movements` and `confirm_sale` RPC execution in `POST /api/pos`[cite: 6, 11]:

```javascript
require("dotenv").config();

const path = require("path");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { z } = require("zod");
const { createClient } = require("@supabase/supabase-js");
const { GoogleGenAI } = require("@google/genai");

const app = express();

// Trust Railway reverse proxy so client IPs and rate limits work accurately
app.set("trust proxy", 1);

// 1. Validate required environment variables
const requiredEnv = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_ANON_KEY",
  "GEMINI_API_KEY",
];

const missingEnv = requiredEnv.filter((key) => !process.env[key]);
if (missingEnv.length > 0) {
  console.error("Missing required environment variables:", missingEnv.join(", "));
  process.exit(1);
}

// 2. Initialize Supabase clients
const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

const supabaseAuth = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

// 3. Initialize Gemini client
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// 4. Security, rate limiting, and body parsing middleware
app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again in a few minutes." },
});

app.use("/api", apiLimiter);
app.use(express.json({ limit: "1mb" }));

// Serve static frontend files from ./public
app.use(express.static(path.join(__dirname, "public")));

// 5. Health check endpoint for Railway
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", service: "stockflow" });
});

// 6. Auth routes
const authSchema = z.object({
  email: z.string().email("Please enter a valid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

app.post("/api/auth/signup", async (req, res) => {
  try {
    const parsed = authSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid signup details",
      });
    }

    const { email, password } = parsed.data;
    const { data, error } = await supabaseAuth.auth.signUp({ email, password });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(201).json({
      message: "Account created successfully",
      user: data.user,
      session: data.session,
    });
  } catch (err) {
    console.error("Signup error:", err);
    return res.status(500).json({ error: "Internal server error during signup" });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const parsed = authSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid login details",
      });
    }

    const { email, password } = parsed.data;
    const { data, error } = await supabaseAuth.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      return res.status(401).json({ error: error.message });
    }

    return res.status(200).json({
      message: "Logged in successfully",
      user: data.user,
      session: data.session,
    });
  } catch (err) {
    console.error("Login error:", err);
    return res.status(500).json({ error: "Internal server error during login" });
  }
});

// Middleware: Verify Bearer token
async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;

    if (!token) {
      return res.status(401).json({ error: "Missing authorization token" });
    }

    const { data, error } = await supabaseAuth.auth.getUser(token);
    if (error || !data?.user) {
      return res.status(401).json({ error: "Invalid or expired session token" });
    }

    req.user = data.user;
    return next();
  } catch (err) {
    console.error("Auth check failed:", err);
    return res.status(401).json({ error: "Authentication failed" });
  }
}

// Validation schemas for create routes
const productCreateSchema = z.object({
  sku: z.string().trim().min(1, "SKU is required"),
  name: z.string().trim().min(1, "Product name is required"),
  unit_price: z.coerce.number().min(0, "Unit price must be 0 or greater"),
  low_stock_threshold: z.coerce.number().int().min(0).optional().default(5),
});

const clientCreateSchema = z.object({
  name: z.string().trim().min(1, "Client name is required"),
  phone: z.string().trim().nullable().optional(),
  balance_due: z.coerce.number().optional().default(0),
});

const movementCreateSchema = z.object({
  product_id: z.string().uuid("Valid product_id is required"),
  delta: z.coerce.number().int().refine((n) => n !== 0, "Delta cannot be 0"),
  reason: z
    .enum(["opening", "restock", "sale", "return", "damage", "adjustment"])
    .optional()
    .default("restock"),
  reference_id: z.string().uuid().nullable().optional(),
});

// 7. Products routes
app.get("/api/products", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("products")
      .select("*")
      .eq("owner_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data || []);
  } catch (err) {
    console.error("GET /api/products error:", err);
    return res.status(500).json({ error: "Failed to load products" });
  }
});

app.post("/api/products", requireAuth, async (req, res) => {
  try {
    const parsed = productCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid product details",
      });
    }

    const payload = {
      ...parsed.data,
      owner_id: req.user.id,
    };

    const { data, error } = await supabaseAdmin
      .from("products")
      .insert(payload)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(201).json(data);
  } catch (err) {
    console.error("POST /api/products error:", err);
    return res.status(500).json({ error: "Failed to create product" });
  }
});

app.patch("/api/products/:id", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const updates = { ...req.body };
    delete updates.id;
    delete updates.owner_id;

    const { data, error } = await supabaseAdmin
      .from("products")
      .update(updates)
      .eq("id", id)
      .eq("owner_id", req.user.id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data);
  } catch (err) {
    console.error("PATCH /api/products/:id error:", err);
    return res.status(500).json({ error: "Failed to update product" });
  }
});

app.post("/api/products/:id", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const updates = { ...req.body };
    delete updates.id;
    delete updates.owner_id;

    const { data, error } = await supabaseAdmin
      .from("products")
      .update(updates)
      .eq("id", id)
      .eq("owner_id", req.user.id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data);
  } catch (err) {
    console.error("POST /api/products/:id error:", err);
    return res.status(500).json({ error: "Failed to update product" });
  }
});

// Stock movements routes
app.get("/api/stock-movements", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("stock_movements")
      .select("*")
      .eq("owner_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data || []);
  } catch (err) {
    console.error("GET /api/stock-movements error:", err);
    return res.status(500).json({ error: "Failed to load stock movements" });
  }
});

app.post("/api/stock-movements", requireAuth, async (req, res) => {
  try {
    const parsed = movementCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid stock movement",
      });
    }

    const payload = {
      ...parsed.data,
      reference_id: parsed.data.reference_id || null,
      owner_id: req.user.id,
    };

    const { data, error } = await supabaseAdmin
      .from("stock_movements")
      .insert(payload)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(201).json(data);
  } catch (err) {
    console.error("POST /api/stock-movements error:", err);
    return res.status(500).json({ error: "Failed to record stock movement" });
  }
});

// 8. Clients routes (including Settled action)
app.get("/api/clients", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("clients")
      .select("*")
      .eq("owner_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data || []);
  } catch (err) {
    console.error("GET /api/clients error:", err);
    return res.status(500).json({ error: "Failed to load clients" });
  }
});

app.post("/api/clients", requireAuth, async (req, res) => {
  try {
    const parsed = clientCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid client details",
      });
    }

    const payload = {
      ...parsed.data,
      owner_id: req.user.id,
    };

    const { data, error } = await supabaseAdmin
      .from("clients")
      .insert(payload)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(201).json(data);
  } catch (err) {
    console.error("POST /api/clients error:", err);
    return res.status(500).json({ error: "Failed to create client" });
  }
});

app.patch("/api/clients/:id", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const updates = { ...req.body };
    delete updates.id;
    delete updates.owner_id;

    const { data, error } = await supabaseAdmin
      .from("clients")
      .update(updates)
      .eq("id", id)
      .eq("owner_id", req.user.id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data);
  } catch (err) {
    console.error("PATCH /api/clients/:id error:", err);
    return res.status(500).json({ error: "Failed to update client" });
  }
});

app.post("/api/clients/:id/settle", requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { data, error } = await supabaseAdmin
      .from("clients")
      .update({ balance_due: 0 })
      .eq("id", id)
      .eq("owner_id", req.user.id)
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data);
  } catch (err) {
    console.error("POST /api/clients/:id/settle error:", err);
    return res.status(500).json({ error: "Failed to settle client" });
  }
});

// 9. POS & History routes
app.post("/api/pos", requireAuth, async (req, res) => {
  try {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const paymentStatus = req.body.payment_status || "paid";
    const clientId = req.body.client_id || null;
    const rawPaid = Number(req.body.amount_paid ?? 0);

    if (items.length > 0) {
      const normalizedItems = items.map((item) => ({
        product_id: item.product_id || item.id,
        qty: Number(item.qty || 1),
      }));

      const { data: saleId, error: rpcError } = await supabaseAdmin.rpc(
        "confirm_sale",
        {
          p_owner_id: req.user.id,
          p_client_id: clientId,
          p_payment_status: paymentStatus,
          p_amount_paid: rawPaid,
          p_items: normalizedItems,
        }
      );

      if (rpcError) {
        return res.status(400).json({ error: rpcError.message });
      }

      return res.status(201).json({ id: saleId, status: "confirmed" });
    }

    const totalAmount = Number(req.body.total_amount ?? req.body.total ?? 0);
    const amountPaid =
      paymentStatus === "paid"
        ? totalAmount
        : paymentStatus === "credit"
        ? 0
        : Math.max(0, Math.min(totalAmount, rawPaid));

    const { data, error } = await supabaseAdmin
      .from("sales")
      .insert({
        owner_id: req.user.id,
        client_id: clientId,
        total_amount: totalAmount,
        amount_paid: amountPaid,
        payment_status: paymentStatus,
      })
      .select()
      .single();

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(201).json(data);
  } catch (err) {
    console.error("POST /api/pos error:", err);
    return res.status(500).json({ error: "Failed to record POS sale" });
  }
});

app.get("/api/history", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("sales")
      .select("*")
      .eq("owner_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) {
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data || []);
  } catch (err) {
    console.error("GET /api/history error:", err);
    return res.status(500).json({ error: "Failed to load history" });
  }
});

// 10. AI Assistant route using gemini-3.8-flash with thinkingLevel: "LOW"
const aiSchema = z.object({
  prompt: z.string().min(1).max(4000).optional(),
  message: z.string().min(1).max(4000).optional(),
  context: z.string().max(4000).optional(),
});

app.post("/api/assistant", requireAuth, async (req, res) => {
  try {
    const parsed = aiSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid AI request" });
    }

    const userText = parsed.data.prompt || parsed.data.message || "Give a short overview of StockFlow.";
    const prompt = parsed.data.context
      ? `Context:\n${parsed.data.context}\n\nQuestion:\n${userText}`
      : userText;

    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: prompt,
      config: {
        systemInstruction:
          "You are the StockFlow AI Assistant helping shop owners with POS sales, inventory stock, client credit/debts, and app guidance.",
        thinkingConfig: {
          thinkingLevel: "LOW",
        },
      },
    });

    const reply = response.text || "No response generated.";
    return res.status(200).json({ reply, message: reply });
  } catch (err) {
    console.error("POST /api/assistant error:", err);
    return res.status(500).json({ error: "Failed to generate AI response" });
  }
});

// 11. Express 5 safe fallback for frontend routes
app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "API route not found" });
  }
  return res.sendFile(path.join(__dirname, "public", "index.html"));
});

// 12. Global error handler
app.use((err, _req, res, _next) => {
  console.error("Unhandled server error:", err);
  res.status(500).json({ error: "Unexpected server error" });
});

// 13. Railway port & host binding
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const server = app.listen(PORT, HOST, () => {
  console.log(`StockFlow server listening on http://${HOST}:${PORT}`);
});

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});