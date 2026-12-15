const state = {
  token: localStorage.getItem("stockflow_token") || "",
  user: JSON.parse(localStorage.getItem("stockflow_user") || "null"),
  products: [],
  movements: [],
  clients: [],
  sales: [],
  payments: [],
  cart: [],
  activeView: "pos",
};

function money(val) {
  return Number(val || 0).toFixed(2);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function getProductStock(productId) {
  return state.movements
    .filter((m) => m.product_id === productId)
    .reduce((sum, m) => sum + Number(m.delta || 0), 0);
}

async function api(url, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (state.token) {
    headers.Authorization = `Bearer ${state.token}`;
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { error: text || "Invalid server response" };
  }

  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
}

function showToast(msg, isError = false) {
  const existing = document.querySelector("#sfToast");
  if (existing) existing.remove();

  const div = document.createElement("div");
  div.id = "sfToast";
  div.textContent = msg;
  div.style.cssText = `
    position: fixed;
    bottom: 20px;
    right: 20px;
    z-index: 9999;
    padding: 12px 16px;
    border-radius: 8px;
    color: #fff;
    font-size: 14px;
    background: ${isError ? "#dc2626" : "#16a34a"};
    box-shadow: 0 6px 20px rgba(0,0,0,0.2);
  `;
  document.body.appendChild(div);
  setTimeout(() => div.remove(), 3000);
}

function findCartContainer() {
  return (
    document.querySelector("#cartBody") ||
    document.querySelector("#cart-body") ||
    document.querySelector("#posCartBody") ||
    document.querySelector("#pos-cart-body") ||
    document.querySelector("[data-cart-body]")
  );
}

function findInventoryContainer() {
  return (
    document.querySelector("#inventoryBody") ||
    document.querySelector("#inventory-body") ||
    document.querySelector("#stockBody") ||
    document.querySelector("#stock-body") ||
    document.querySelector("[data-inventory-body]")
  );
}

function setCartTotals(subtotal) {
  const subEl =
    document.querySelector("#subtotalAmount") ||
    document.querySelector("#cartSubtotal") ||
    document.querySelector("[data-subtotal]");
  const grandEl =
    document.querySelector("#grandTotalAmount") ||
    document.querySelector("#cartTotal") ||
    document.querySelector("[data-grand-total]");

  if (subEl) subEl.textContent = money(subtotal);
  if (grandEl) grandEl.textContent = money(subtotal);

  // Also update summary rows inside Current Sale card if no explicit IDs exist
  if (!subEl || !grandEl) {
    const posCard =
      document.querySelector("#posCart")?.closest("div") ||
      document.querySelector("button[onclick*='confirmSale']")?.closest("div");
    if (posCard) {
      posCard.querySelectorAll("div, tr, p").forEach((el) => {
        const txt = (el.textContent || "").trim();
        if (txt.startsWith("Subtotal") && el.children.length <= 2) {
          const last = el.lastElementChild;
          if (last && last !== el) last.textContent = money(subtotal);
        }
        if (txt.startsWith("Grand Total") && el.children.length <= 2) {
          const last = el.lastElementChild;
          if (last && last !== el) last.textContent = money(subtotal);
        }
      });
    }
  }
}

function renderCatalog() {
  const catalogEl =
    document.querySelector("#catalogItems") ||
    document.querySelector("#catalog-items") ||
    document.querySelector("#posCatalog") ||
    document.querySelector("[data-catalog]");
  if (!catalogEl) return;

  const searchInput =
    document.querySelector("#posSearch") ||
    document.querySelector("#catalogSearch") ||
    document.querySelector("input[placeholder*='Search items']");
  const q = (searchInput?.value || "").trim().toLowerCase();

  const filtered = state.products.filter(
    (p) =>
      !q ||
      p.name.toLowerCase().includes(q) ||
      (p.sku && p.sku.toLowerCase().includes(q))
  );

  if (!filtered.length) {
    catalogEl.innerHTML = `<p style="color:#64748b;margin:8px 0;">No products found.</p>`;
    return;
  }

  catalogEl.innerHTML = filtered
    .map((p) => {
      const stock = getProductStock(p.id);
      return `
        <div class="catalog-card" data-product-id="${escapeHtml(p.id)}" style="cursor:pointer;border:1px solid #e2e8f0;border-radius:10px;padding:12px;min-width:140px;background:#f8fafc;">
          <div style="font-weight:700;">${escapeHtml(p.name)}</div>
          <div style="color:#2563eb;font-weight:600;margin:4px 0;">${money(p.unit_price)}</div>
          <div style="font-size:12px;color:${stock <= 0 ? "#dc2626" : "#475569"};">Stock: ${stock}</div>
        </div>
      `;
    })
    .join("");

  catalogEl.querySelectorAll(".catalog-card").forEach((card) => {
    card.addEventListener("click", () => addToCart(card.dataset.productId));
  });
}

function addToCart(productId) {
  const prod = state.products.find((p) => p.id === productId);
  if (!prod) return;

  const available = getProductStock(prod.id);
  const existing = state.cart.find((c) => c.product_id === prod.id);
  const nextQty = (existing ? existing.qty : 0) + 1;

  if (nextQty > available) {
    showToast(`Only ${available} in stock for ${prod.name}`, true);
    return;
  }

  if (existing) {
    existing.qty += 1;
  } else {
    state.cart.push({
      product_id: prod.id,
      name: prod.name,
      unit_price: Number(prod.unit_price || 0),
      qty: 1,
    });
  }
  renderCart();
}

function updateCartQty(productId, delta) {
  const idx = state.cart.findIndex((c) => c.product_id === productId);
  if (idx === -1) return;

  const item = state.cart[idx];
  const nextQty = item.qty + delta;
  if (nextQty <= 0) {
    state.cart.splice(idx, 1);
  } else {
    const available = getProductStock(productId);
    if (nextQty > available) {
      showToast(`Only ${available} in stock for ${item.name}`, true);
      return;
    }
    item.qty = nextQty;
  }
  renderCart();
}

function renderCart() {
  const cartBody = findCartContainer();
  const subtotal = state.cart.reduce(
    (sum, item) => sum + Number(item.unit_price) * Number(item.qty),
    0
  );
  setCartTotals(subtotal);

  if (!cartBody) return;

  if (!state.cart.length) {
    cartBody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#64748b;padding:12px;">Cart is empty</td></tr>`;
    return;
  }

  cartBody.innerHTML = state.cart
    .map((item) => {
      const lineTotal = Number(item.unit_price) * Number(item.qty);
      return `
        <tr>
          <td>${escapeHtml(item.name)}</td>
          <td>
            <button type="button" class="cart-dec" data-id="${escapeHtml(item.product_id)}" style="padding:2px 7px;">-</button>
            <span style="margin:0 6px;">${item.qty}</span>
            <button type="button" class="cart-inc" data-id="${escapeHtml(item.product_id)}" style="padding:2px 7px;">+</button>
          </td>
          <td>${money(item.unit_price)}</td>
          <td>${money(lineTotal)}</td>
          <td>
            <button type="button" class="cart-rm" data-id="${escapeHtml(item.product_id)}" style="padding:2px 7px;color:#dc2626;">x</button>
          </td>
        </tr>
      `;
    })
    .join("");

  cartBody.querySelectorAll(".cart-dec").forEach((btn) =>
    btn.addEventListener("click", () => updateCartQty(btn.dataset.id, -1))
  );
  cartBody.querySelectorAll(".cart-inc").forEach((btn) =>
    btn.addEventListener("click", () => updateCartQty(btn.dataset.id, 1))
  );
  cartBody.querySelectorAll(".cart-rm").forEach((btn) =>
    btn.addEventListener("click", () => {
      state.cart = state.cart.filter((c) => c.product_id !== btn.dataset.id);
      renderCart();
    })
  );
}

function renderInventoryTable() {
  const tbody = findInventoryContainer();
  if (!tbody) return;

  if (!state.products.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:12px;">No inventory items</td></tr>`;
    return;
  }

  tbody.innerHTML = state.products
    .map((p) => {
      const stock = getProductStock(p.id);
      const status =
        stock <= 0 ? "Out of Stock" : stock <= p.low_stock_threshold ? "Low Stock" : "In Stock";
      return `
        <tr>
          <td>${escapeHtml(p.sku)}</td>
          <td>${escapeHtml(p.name)}</td>
          <td>${money(p.unit_price)}</td>
          <td>${stock}</td>
          <td>${escapeHtml(status)}</td>
          <td>
            <button type="button" class="restock-btn" data-id="${escapeHtml(p.id)}" style="padding:4px 10px;border-radius:6px;border:1px solid #cbd5e1;background:#eff6ff;color:#1d4ed8;cursor:pointer;">+ Restock</button>
          </td>
        </tr>
      `;
    })
    .join("");

  tbody.querySelectorAll(".restock-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const raw = prompt("Enter restock quantity:", "10");
      const qty = Number(raw);
      if (!raw || !Number.isInteger(qty) || qty <= 0) return;
      try {
        await api("/api/stock-movements", {
          method: "POST",
          body: JSON.stringify({
            product_id: btn.dataset.id,
            delta: qty,
            reason: "restock",
          }),
        });
        showToast(`Added +${qty} stock`);
        await Promise.all([loadProducts(), loadMovements()]);
        renderAll();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });
}

function populateClientDropdown() {
  const select =
    document.querySelector("#posClientSelect") ||
    document.querySelector("#clientSelect") ||
    document.querySelector("select[name='client_id']");
  if (!select) return;

  const currentVal = select.value;
  select.innerHTML =
    `<option value="">Walk-in Client</option>` +
    state.clients
      .map(
        (c) =>
          `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}${
            Number(c.balance_due) > 0 ? ` (Due: ${money(c.balance_due)})` : ""
          }</option>`
      )
      .join("");

  if (currentVal && state.clients.some((c) => c.id === currentVal)) {
    select.value = currentVal;
  }
}

function renderClients() {
  const container =
    document.querySelector("#clientsList") ||
    document.querySelector("#clientsBody") ||
    document.querySelector("#clients-table-body") ||
    document.querySelector("[data-clients-list]");
  if (!container) return;

  if (!state.clients.length) {
    container.innerHTML = `<p style="color:#64748b;">No clients yet.</p>`;
    return;
  }

  const isTable = container.tagName === "TBODY";

  container.innerHTML = state.clients
    .map((c) => {
      const due = Number(c.balance_due || 0);
      const actionsHtml =
        due > 0
          ? `
            <input type="number" min="0.01" step="0.01" max="${due}" placeholder="Pay amt" class="pay-amt-input" data-id="${escapeHtml(c.id)}" style="width:90px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;" />
            <button type="button" class="pay-btn" data-id="${escapeHtml(c.id)}" style="padding:5px 10px;border-radius:6px;border:none;background:#2563eb;color:#fff;cursor:pointer;">Pay</button>
            <button type="button" class="settle-btn" data-id="${escapeHtml(c.id)}" style="padding:5px 10px;border-radius:6px;border:none;background:#16a34a;color:#fff;cursor:pointer;">Settle All</button>
          `
          : `<span style="color:#16a34a;font-size:13px;font-weight:600;">Cleared</span>`;

      if (isTable) {
        return `
          <tr>
            <td>${escapeHtml(c.name)}</td>
            <td>${escapeHtml(c.phone || "-")}</td>
            <td style="color:${due > 0 ? "#dc2626" : "#16a34a"};font-weight:600;">${money(due)}</td>
            <td><div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">${actionsHtml}</div></td>
          </tr>
        `;
      }

      return `
        <div style="border:1px solid #e2e8f0;border-radius:10px;padding:12px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;background:#fff;">
          <div>
            <div style="font-weight:700;">${escapeHtml(c.name)}</div>
            <div style="font-size:13px;color:#64748b;">${escapeHtml(c.phone || "No phone")}</div>
            <div style="margin-top:4px;font-weight:600;color:${due > 0 ? "#dc2626" : "#16a34a"};">Balance Due: ${money(due)}</div>
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">${actionsHtml}</div>
        </div>
      `;
    })
    .join("");

  container.querySelectorAll(".pay-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const clientId = btn.dataset.id;
      const input = container.querySelector(`.pay-amt-input[data-id="${clientId}"]`);
      const amount = Number(input?.value);
      if (!amount || amount <= 0) {
        showToast("Enter a valid payment amount", true);
        return;
      }

      try {
        await api(`/api/clients/${clientId}/payments`, {
          method: "POST",
          body: JSON.stringify({ amount, note: "Client repayment" }),
        });
        showToast(`Recorded payment of ${money(amount)}`);
        await Promise.all([loadClients(), loadPayments()]);
        renderClients();
        renderHistory();
        populateClientDropdown();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });

  container.querySelectorAll(".settle-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const clientId = btn.dataset.id;
      try {
        await api(`/api/clients/${clientId}/settle`, { method: "POST" });
        showToast("Client balance settled");
        await Promise.all([loadClients(), loadPayments()]);
        renderClients();
        renderHistory();
        populateClientDropdown();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });
}

function renderHistory() {
  const clientMap = Object.fromEntries(state.clients.map((c) => [c.id, c.name]));
  const productMap = Object.fromEntries(state.products.map((p) => [p.id, p.name]));

  const salesBody =
    document.querySelector("#salesHistoryBody") ||
    document.querySelector("#historyBody") ||
    document.querySelector("#sales-history-body");
  if (salesBody) {
    salesBody.innerHTML = state.sales.length
      ? state.sales
          .map(
            (s) => `
          <tr>
            <td>${escapeHtml(s.client_id ? clientMap[s.client_id] || "Client" : "Walk-in Client")}</td>
            <td>${escapeHtml(s.payment_status)}</td>
            <td>${money(s.amount_paid)}</td>
            <td>${money(s.total_amount)}</td>
            <td>${new Date(s.created_at).toLocaleString()}</td>
          </tr>
        `
          )
          .join("")
      : `<tr><td colspan="5" style="text-align:center;color:#64748b;">No sales yet</td></tr>`;
  }

  const movementsBody =
    document.querySelector("#movementsBody") ||
    document.querySelector("#stockMovementsBody") ||
    document.querySelector("#movements-table-body");
  if (movementsBody) {
    movementsBody.innerHTML = state.movements.length
      ? state.movements
          .map((m) => {
            const delta = Number(m.delta || 0);
            return `
              <tr>
                <td>${escapeHtml(productMap[m.product_id] || m.product_id)}</td>
                <td style="color:${delta < 0 ? "#dc2626" : "#16a34a"};font-weight:600;">${delta > 0 ? `+${delta}` : delta}</td>
                <td>${escapeHtml(m.reason)}</td>
                <td>${new Date(m.created_at).toLocaleString()}</td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="4" style="text-align:center;color:#64748b;">No stock movements yet</td></tr>`;
  }

  const paymentsBody =
    document.querySelector("#debtPaymentsBody") ||
    document.querySelector("#paymentsBody") ||
    document.querySelector("#payments-table-body");
  if (paymentsBody) {
    paymentsBody.innerHTML = state.payments.length
      ? state.payments
          .map(
            (p) => `
          <tr>
            <td>${escapeHtml(clientMap[p.client_id] || "Client")}</td>
            <td>${money(p.amount)}</td>
            <td>${escapeHtml(p.note || "-")}</td>
            <td>${new Date(p.created_at).toLocaleString()}</td>
          </tr>
        `
          )
          .join("")
      : `<tr><td colspan="4" style="text-align:center;color:#64748b;">No debt payments yet</td></tr>`;
  }
}

async function confirmSale() {
  if (!state.cart.length) {
    showToast("Add at least one item to the cart first", true);
    return;
  }

  const clientSelect =
    document.querySelector("#posClientSelect") ||
    document.querySelector("#clientSelect") ||
    document.querySelector("select[name='client_id']");
  const paymentSelect =
    document.querySelector("#posPaymentSelect") ||
    document.querySelector("#paymentStatus") ||
    document.querySelector("select[name='payment_status']");
  const paidInput =
    document.querySelector("#posAmountPaid") ||
    document.querySelector("#amountPaid") ||
    document.querySelector("input[name='amount_paid']");

  const clientId = clientSelect?.value || null;
  const paymentStatus = (paymentSelect?.value || "paid").toLowerCase();
  const subtotal = state.cart.reduce(
    (sum, item) => sum + Number(item.unit_price) * Number(item.qty),
    0
  );

  let amountPaid = subtotal;
  if (paymentStatus === "credit") {
    amountPaid = 0;
  } else if (paymentStatus === "partial") {
    amountPaid = Number(paidInput?.value ?? 0);
  }

  if ((paymentStatus === "credit" || paymentStatus === "partial") && !clientId) {
    showToast("Select a client for credit or partial sales", true);
    return;
  }

  try {
    await api("/api/pos", {
      method: "POST",
      body: JSON.stringify({
        client_id: clientId,
        payment_status: paymentStatus,
        amount_paid: amountPaid,
        items: state.cart.map((item) => ({
          product_id: item.product_id,
          qty: item.qty,
        })),
      }),
    });

    state.cart = [];
    if (paidInput) paidInput.value = "";
    renderCart();

    await Promise.all([
      loadProducts(),
      loadMovements(),
      loadClients(),
      loadHistory(),
      loadPayments(),
    ]);
    renderAll();
    showToast("Sale confirmed and stock updated");
  } catch (err) {
    showToast(err.message, true);
  }
}

window.confirmSale = confirmSale;

async function loadProducts() {
  state.products = await api("/api/products");
}

async function loadMovements() {
  state.movements = await api("/api/stock-movements");
}

async function loadClients() {
  state.clients = await api("/api/clients");
}

async function loadHistory() {
  state.sales = await api("/api/history");
}

async function loadPayments() {
  state.payments = await api("/api/client-payments");
}

function renderAll() {
  renderCatalog();
  renderCart();
  renderInventoryTable();
  populateClientDropdown();
  renderClients();
  renderHistory();
}

function bindEvents() {
  const confirmBtn =
    document.querySelector("#confirmSaleBtn") ||
    document.querySelector("#confirm-sale-btn") ||
    document.querySelector("button[onclick*='confirmSale']");
  if (confirmBtn && !confirmBtn.dataset.bound) {
    confirmBtn.dataset.bound = "true";
    confirmBtn.addEventListener("click", (e) => {
      e.preventDefault();
      confirmSale();
    });
  }

  const searchInput =
    document.querySelector("#posSearch") ||
    document.querySelector("#catalogSearch") ||
    document.querySelector("input[placeholder*='Search items']");
  if (searchInput && !searchInput.dataset.bound) {
    searchInput.dataset.bound = "true";
    searchInput.addEventListener("input", renderCatalog);
  }

  const clientForm =
    document.querySelector("#addClientForm") ||
    document.querySelector("#clientForm");
  if (clientForm && !clientForm.dataset.bound) {
    clientForm.dataset.bound = "true";
    clientForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(clientForm);
      const name = (fd.get("name") || "").toString().trim();
      const phone = (fd.get("phone") || "").toString().trim() || null;
      if (!name) return;

      try {
        await api("/api/clients", {
          method: "POST",
          body: JSON.stringify({ name, phone, balance_due: 0 }),
        });
        clientForm.reset();
        showToast("Client added");
        await loadClients();
        populateClientDropdown();
        renderClients();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  const productForm =
    document.querySelector("#addProductForm") ||
    document.querySelector("#productForm");
  if (productForm && !productForm.dataset.bound) {
    productForm.dataset.bound = "true";
    productForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(productForm);
      const sku = (fd.get("sku") || "").toString().trim();
      const name = (fd.get("name") || "").toString().trim();
      const unit_price = Number(fd.get("unit_price") || 0);
      const openingQty = Number(fd.get("opening_stock") || fd.get("stock") || 0);

      try {
        const created = await api("/api/products", {
          method: "POST",
          body: JSON.stringify({ sku, name, unit_price }),
        });
        if (openingQty > 0 && created?.id) {
          await api("/api/stock-movements", {
            method: "POST",
            body: JSON.stringify({
              product_id: created.id,
              delta: openingQty,
              reason: "opening",
            }),
          });
        }
        productForm.reset();
        showToast("Product saved");
        await Promise.all([loadProducts(), loadMovements()]);
        renderAll();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  bindEvents();
  renderCart();

  if (!state.token) return;

  try {
    await Promise.all([
      loadProducts(),
      loadMovements(),
      loadClients(),
      loadHistory(),
      loadPayments(),
    ]);
    renderAll();
  } catch (err) {
    console.error("Initialization error:", err);
  }
});