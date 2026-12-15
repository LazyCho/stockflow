const state = {
  token: localStorage.getItem("stockflow_token") || "",
  user: JSON.parse(localStorage.getItem("stockflow_user") || "null"),
  products: [],
  movements: [],
  clients: [],
  sales: [],
  payments: [],
  cart: [],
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
    z-index: 99999;
    padding: 12px 16px;
    border-radius: 8px;
    color: #fff;
    font-size: 14px;
    background: ${isError ? "#dc2626" : "#16a34a"};
    box-shadow: 0 6px 20px rgba(0,0,0,0.2);
  `;
  document.body.appendChild(div);
  setTimeout(() => div.remove(), 3500);
}

function setAuthMode(mode) {
  const isSignup = mode === "signup";
  const form = document.querySelector("#loginForm");
  const titleEl = document.querySelector("#authTitle");
  const tabSignIn = document.querySelector("#tabSignIn");
  const tabSignUp = document.querySelector("#tabSignUp");
  const confirmRow = document.querySelector("#confirmPasswordRow");
  const confirmInput = document.querySelector("#confirmPassword");
  const passwordInput = document.querySelector("#password");
  const submitBtn = document.querySelector("#authSubmitBtn");
  const switchPrompt = document.querySelector("#switchPrompt");
  const switchBtn = document.querySelector("#switchModeBtn");
  const msgBox = document.querySelector("#authMessage");

  if (!form) return;

  form.dataset.mode = isSignup ? "signup" : "login";
  if (titleEl) titleEl.textContent = isSignup ? "Create StockFlow Account" : "StockFlow Sign In";
  if (submitBtn) submitBtn.textContent = isSignup ? "Create Account" : "Sign In";
  if (passwordInput) passwordInput.autocomplete = isSignup ? "new-password" : "current-password";

  if (confirmRow) confirmRow.hidden = !isSignup;
  if (confirmInput) {
    confirmInput.required = isSignup;
    if (!isSignup) confirmInput.value = "";
  }

  if (tabSignIn) {
    tabSignIn.classList.toggle("active", !isSignup);
    tabSignIn.setAttribute("aria-selected", String(!isSignup));
  }
  if (tabSignUp) {
    tabSignUp.classList.toggle("active", isSignup);
    tabSignUp.setAttribute("aria-selected", String(isSignup));
  }

  if (switchPrompt) switchPrompt.textContent = isSignup ? "Already have an account?" : "Need an account?";
  if (switchBtn) switchBtn.textContent = isSignup ? "Sign in" : "Sign up with email";

  if (msgBox) {
    msgBox.hidden = true;
    msgBox.textContent = "";
    msgBox.className = "auth-message";
  }
}

function showAuthMessage(text, type = "info") {
  const msgBox = document.querySelector("#authMessage");
  if (!msgBox) return;
  msgBox.hidden = false;
  msgBox.textContent = text;
  msgBox.className = `auth-message ${type}`;
}

function bindAuthPageEvents() {
  const form = document.querySelector("#loginForm");
  if (!form || form.dataset.authBound) return;
  form.dataset.authBound = "true";

  document.querySelector("#tabSignIn")?.addEventListener("click", () => setAuthMode("login"));
  document.querySelector("#tabSignUp")?.addEventListener("click", () => setAuthMode("signup"));
  document.querySelector("#switchModeBtn")?.addEventListener("click", () => {
    const current = form.dataset.mode === "signup" ? "signup" : "login";
    setAuthMode(current === "signup" ? "login" : "signup");
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const isSignup = form.dataset.mode === "signup";
    const email = (document.querySelector("#email")?.value || "").trim();
    const password = document.querySelector("#password")?.value || "";
    const confirmPassword = document.querySelector("#confirmPassword")?.value || "";
    const submitBtn = document.querySelector("#authSubmitBtn");

    if (isSignup && password !== confirmPassword) {
      showAuthMessage("Passwords do not match.", "error");
      return;
    }

    const endpoint = isSignup ? "/api/auth/signup" : "/api/auth/login";
    if (submitBtn) submitBtn.disabled = true;

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();

      if (!res.ok) {
        showAuthMessage(data?.error || (isSignup ? "Sign up failed." : "Sign in failed."), "error");
        return;
      }

      const accessToken = data?.session?.access_token || data?.access_token || "";
      if (accessToken) {
        state.token = accessToken;
        state.user = data.user || null;
        localStorage.setItem("stockflow_token", accessToken);
        localStorage.setItem("stockflow_user", JSON.stringify(state.user));
        showAuthMessage(
          isSignup ? "Account created! Redirecting..." : "Signed in! Redirecting...",
          "success"
        );
        window.location.href = "index.html";
        return;
      }

      showAuthMessage(
        data?.message || "Account created. Check your email to confirm your account, then sign in.",
        "info"
      );
    } catch (err) {
      showAuthMessage(err.message || "Network error. Please try again.", "error");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

function openAuthModal(message = "Sign in to your StockFlow account") {
  if (document.querySelector("#sfAuthModal")) return;

  const modal = document.createElement("div");
  modal.id = "sfAuthModal";
  modal.style.cssText = `
    position: fixed;
    inset: 0;
    z-index: 99990;
    background: rgba(15, 23, 42, 0.65);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  `;

  modal.innerHTML = `
    <div style="background:#fff;color:#0f172a;width:100%;max-width:380px;border-radius:12px;padding:24px;box-shadow:0 20px 40px rgba(0,0,0,0.25);">
      <h3 style="margin:0 0 6px 0;font-size:18px;">StockFlow Sign In</h3>
      <p style="margin:0 0 16px 0;font-size:13px;color:#475569;">${escapeHtml(message)}</p>
      <form id="sfLoginForm" style="display:flex;flex-direction:column;gap:12px;">
        <input id="sfLoginEmail" type="email" required placeholder="Email address" style="padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;" />
        <input id="sfLoginPassword" type="password" required minlength="6" placeholder="Password" style="padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;" />
        <button type="submit" style="padding:10px 14px;border:none;border-radius:8px;background:#2563eb;color:#fff;font-weight:600;cursor:pointer;">Sign In</button>
      </form>
      <div style="margin-top:12px;text-align:center;font-size:13px;color:#475569;">
        Need an account? <a href="login.html" style="color:#2563eb;font-weight:600;text-decoration:underline;">Create account</a>
      </div>
      <div id="sfLoginError" style="margin-top:10px;font-size:13px;color:#dc2626;"></div>
    </div>
  `;

  document.body.appendChild(modal);

  const form = modal.querySelector("#sfLoginForm");
  const errBox = modal.querySelector("#sfLoginError");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errBox.textContent = "";
    const email = modal.querySelector("#sfLoginEmail").value.trim();
    const password = modal.querySelector("#sfLoginPassword").value;

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        errBox.textContent = data?.error || "Login failed";
        return;
      }

      const accessToken = data?.session?.access_token || data?.access_token || "";
      if (!accessToken) {
        errBox.textContent = "No session token returned from login";
        return;
      }

      state.token = accessToken;
      state.user = data.user || null;
      localStorage.setItem("stockflow_token", accessToken);
      localStorage.setItem("stockflow_user", JSON.stringify(state.user));

      modal.remove();
      showToast("Signed in");
      await loadAllData();
      renderAll();
    } catch (err) {
      errBox.textContent = err.message || "Network error during login";
    }
  });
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

  if (res.status === 401) {
    state.token = "";
    localStorage.removeItem("stockflow_token");
    openAuthModal(data?.error || "Your session expired. Please sign in again.");
    throw new Error(data?.error || "Unauthorized");
  }

  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data;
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

function findPosClientSelect() {
  const explicit =
    document.querySelector("#posClientSelect") ||
    document.querySelector("#clientSelect") ||
    document.querySelector("#posClient") ||
    document.querySelector("#pos-client") ||
    document.querySelector("select[name='client_id']") ||
    document.querySelector("select[name='client']");
  if (explicit) return explicit;

  const selects = [...document.querySelectorAll("select")];
  const walkInSelect = selects.find((s) =>
    [...s.options].some((o) => /walk-?in/i.test(o.textContent || ""))
  );
  if (walkInSelect) return walkInSelect;

  const paymentSelect = findPosPaymentSelect();
  if (selects.length > 1 && paymentSelect) {
    return selects.find((s) => s !== paymentSelect) || selects[0];
  }
  return selects[0] || null;
}

function findPosPaymentSelect() {
  const explicit =
    document.querySelector("#posPaymentSelect") ||
    document.querySelector("#paymentStatus") ||
    document.querySelector("#paymentSelect") ||
    document.querySelector("#posPayment") ||
    document.querySelector("select[name='payment_status']") ||
    document.querySelector("select[name='payment']");
  if (explicit) return explicit;

  const selects = [...document.querySelectorAll("select")];
  return (
    selects.find((s) =>
      [...s.options].some((o) =>
        /^(paid|partial|credit)$/i.test((o.value || o.textContent || "").trim())
      )
    ) || null
  );
}

function findPosPaidInput() {
  return (
    document.querySelector("#sfPartialPaidInput") ||
    document.querySelector("#posAmountPaid") ||
    document.querySelector("#amountPaid") ||
    document.querySelector("#paidAmount") ||
    document.querySelector("input[name='amount_paid']") ||
    document.querySelector("input[name='amountPaid']")
  );
}

function syncPartialPaymentField() {
  const paymentSelect = findPosPaymentSelect();
  if (!paymentSelect) return;

  const isPartial = (paymentSelect.value || "").toLowerCase() === "partial";
  let wrap = document.querySelector("#sfPartialWrap");

  if (!isPartial) {
    if (wrap) wrap.style.display = "none";
    return;
  }

  if (!wrap) {
    wrap = document.createElement("div");
    wrap.id = "sfPartialWrap";
    wrap.style.cssText = "margin-top:8px;display:flex;flex-direction:column;gap:4px;";
    wrap.innerHTML = `
      <label for="sfPartialPaidInput" style="font-size:12px;font-weight:600;color:#334155;">Amount Paid Now</label>
      <input id="sfPartialPaidInput" type="number" min="0" step="0.01" placeholder="Enter amount paid" style="padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;" />
    `;
    const targetParent = paymentSelect.closest("div")?.parentElement || paymentSelect.parentElement;
    if (targetParent) {
      targetParent.appendChild(wrap);
    }
  }

  wrap.style.display = "flex";
}

function populateClientDropdown() {
  const select = findPosClientSelect();
  if (!select) return;

  const currentVal = select.value;
  select.innerHTML =
    `<option value="">Walk-in Client</option>` +
    state.clients
      .map((c) => {
        const due = Number(c.balance_due || 0);
        return `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}${
          due > 0 ? ` (Due: ${money(due)})` : ""
        }</option>`;
      })
      .join("");

  if (currentVal && state.clients.some((c) => String(c.id) === String(currentVal))) {
    select.value = currentVal;
  }
}

function setCartTotals(subtotal) {
  const formatted = money(subtotal);
  const subEl =
    document.querySelector("#subtotalAmount") ||
    document.querySelector("#cartSubtotal") ||
    document.querySelector("[data-subtotal]");
  const grandEl =
    document.querySelector("#grandTotalAmount") ||
    document.querySelector("#cartTotal") ||
    document.querySelector("[data-grand-total]");

  if (subEl) subEl.textContent = formatted;
  if (grandEl) grandEl.textContent = formatted;

  const confirmBtn =
    document.querySelector("#confirmSaleBtn") ||
    document.querySelector("#confirm-sale-btn") ||
    document.querySelector("button[onclick*='confirmSale']") ||
    [...document.querySelectorAll("button")].find((b) =>
      /confirm sale/i.test(b.textContent || "")
    );

  const posCard = confirmBtn?.closest("div")?.parentElement || confirmBtn?.closest("div");
  if (posCard) {
    posCard.querySelectorAll("div, tr, p").forEach((el) => {
      const children = [...el.children];
      if (children.length === 2) {
        const leftText = (children[0].textContent || "").trim();
        if (/^subtotal$/i.test(leftText)) {
          children[1].textContent = formatted;
        } else if (/^grand total$/i.test(leftText)) {
          children[1].textContent = formatted;
        }
      }
    });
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

  if (available <= 0 || nextQty > available) {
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
  syncPartialPaymentField();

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

  const searchInput =
    document.querySelector("#inventorySearch") ||
    document.querySelector("input[placeholder*='Search SKU']");
  const q = (searchInput?.value || "").trim().toLowerCase();

  const items = state.products.filter(
    (p) =>
      !q ||
      p.name.toLowerCase().includes(q) ||
      (p.sku && p.sku.toLowerCase().includes(q))
  );

  if (!items.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:12px;">No inventory items</td></tr>`;
    return;
  }

  tbody.innerHTML = items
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

function renderClients() {
  const container =
    document.querySelector("#clientsList") ||
    document.querySelector("#clientsBody") ||
    document.querySelector("#clients-table-body") ||
    document.querySelector("[data-clients-list]");
  if (!container) return;

  const searchInput =
    document.querySelector("#clientSearch") ||
    document.querySelector("input[placeholder*='Buyer Name']");
  const q = (searchInput?.value || "").trim().toLowerCase();

  const filteredClients = state.clients.filter(
    (c) =>
      !q ||
      c.name.toLowerCase().includes(q) ||
      (c.phone && c.phone.toLowerCase().includes(q))
  );

  if (!filteredClients.length) {
    container.innerHTML =
      container.tagName === "TBODY"
        ? `<tr><td colspan="4" style="text-align:center;color:#64748b;padding:12px;">No clients found</td></tr>`
        : `<p style="color:#64748b;">No clients found.</p>`;
    return;
  }

  const isTable = container.tagName === "TBODY";

  container.innerHTML = filteredClients
    .map((c) => {
      const due = Number(c.balance_due || 0);
      const actionsHtml =
        due > 0
          ? `
            <input type="number" min="0.01" step="0.01" max="${due}" placeholder="Amount" class="pay-amt-input" data-id="${escapeHtml(c.id)}" style="width:92px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;" />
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

function ensureAiGuideWidget() {
  if (document.querySelector("#sfAiToggleBtn")) return;

  const tourSteps = [
    {
      title: "1. Point of Sale (POS)",
      text: "Click catalog items to add them to Current Sale, verify Subtotal and Grand Total, choose a client if needed, and pick Paid, Partial (enter Amount Paid Now), or Credit before clicking Confirm Sale.",
      targetSelector: "#confirmSaleBtn, #confirm-sale-btn, button[onclick*='confirmSale']",
      pageHref: "index.html",
    },
    {
      title: "2. Inventory & Stock Movements",
      text: "Add new products with SKU, price, and opening stock, or click + Restock to add stock. Stock quantities calculate automatically from stock_movements.",
      targetSelector: "#inventoryBody, #inventory-body, #stockBody",
      pageHref: "inventory.html",
    },
    {
      title: "3. Clients & Debt Repayments",
      text: "Any unpaid portion from Partial or Credit sales adds to a client's Balance Due. On Clients, enter an amount and click Pay for a partial repayment, or click Settle All to clear the balance.",
      targetSelector: "#clientsList, #clientsBody, #clients-table-body",
      pageHref: "clients.html",
    },
    {
      title: "4. History Logs",
      text: "Check Recent Sales History for payment statuses and amounts paid, Stock Movements Log for positive/negative deltas, and Debt Payments Log for client repayments.",
      targetSelector: "#salesHistoryBody, #historyBody, #debtPaymentsBody",
      pageHref: "history.html",
    },
  ];

  let tourIndex = -1;

  function clearTourHighlight() {
    document.querySelectorAll(".sf-tour-highlight").forEach((el) => {
      el.classList.remove("sf-tour-highlight");
      el.style.outline = "";
      el.style.outlineOffset = "";
    });
  }

  function renderTourStep(msgBox, stepIdx) {
    clearTourHighlight();
    if (stepIdx < 0 || stepIdx >= tourSteps.length) {
      tourIndex = -1;
      return;
    }

    tourIndex = stepIdx;
    const step = tourSteps[tourIndex];
    const target = step.targetSelector ? document.querySelector(step.targetSelector) : null;

    if (target) {
      target.classList.add("sf-tour-highlight");
      target.style.outline = "3px solid #7c3aed";
      target.style.outlineOffset = "3px";
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }

    const isLast = tourIndex === tourSteps.length - 1;
    const currentPath = (window.location.pathname || "").toLowerCase();
    const onTargetPage = !step.pageHref || currentPath.endsWith(`/${step.pageHref}`) || (step.pageHref === "index.html" && (currentPath === "/" || currentPath === ""));

    msgBox.innerHTML += `
      <div class="sf-tour-card" style="margin-bottom:10px;background:linear-gradient(135deg, #eef2ff 0%, #f5f3ff 100%);border:1px solid #c4b5fd;color:#1e1b4b;padding:11px 12px;border-radius:12px;">
        <div style="font-weight:700;font-size:13.5px;margin-bottom:4px;color:#4c1d95;">${escapeHtml(step.title)}</div>
        <div style="font-size:13px;line-height:1.45;">${escapeHtml(step.text)}</div>
        <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="sf-tour-next" style="padding:5px 11px;border:none;border-radius:8px;background:linear-gradient(135deg, #2563eb 0%, #7c3aed 100%);color:#fff;font-size:12px;font-weight:700;cursor:pointer;">
            ${isLast ? "Finish Tour" : "Next Step"}
          </button>
          ${
            !onTargetPage && step.pageHref
              ? `<a href="${escapeHtml(step.pageHref)}" style="font-size:12px;font-weight:600;color:#2563eb;text-decoration:underline;">Open ${escapeHtml(step.pageHref)}</a>`
              : ""
          }
          <button type="button" class="sf-tour-stop" style="padding:5px 9px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;color:#475569;font-size:12px;cursor:pointer;">Exit</button>
        </div>
      </div>
    `;
    msgBox.scrollTop = msgBox.scrollHeight;

    const latestCard = msgBox.querySelector(".sf-tour-card:last-child");
    latestCard?.querySelector(".sf-tour-next")?.addEventListener("click", () => {
      if (isLast) {
        clearTourHighlight();
        tourIndex = -1;
        msgBox.innerHTML += `
          <div style="margin-bottom:10px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;padding:8px 12px;border-radius:10px;font-size:12.5px;">
            Tour complete! Ask any question anytime or click <strong>Take a Tour</strong> to replay.
          </div>
        `;
        msgBox.scrollTop = msgBox.scrollHeight;
      } else {
        renderTourStep(msgBox, tourIndex + 1);
      }
    });

    latestCard?.querySelector(".sf-tour-stop")?.addEventListener("click", () => {
      clearTourHighlight();
      tourIndex = -1;
    });
  }

  const btn = document.createElement("button");
  btn.id = "sfAiToggleBtn";
  btn.type = "button";
  btn.innerHTML = `<span style="font-size:16px;line-height:1;">✨</span><span>AI Guide</span>`;
  btn.style.cssText = `
    position: fixed;
    bottom: 22px;
    right: 22px;
    z-index: 99980;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 12px 18px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.25);
    background: linear-gradient(135deg, #2563eb 0%, #7c3aed 100%);
    color: #ffffff;
    font-size: 14px;
    font-weight: 700;
    letter-spacing: 0.2px;
    cursor: pointer;
    box-shadow: 0 10px 25px rgba(79, 70, 229, 0.38);
    transition: transform 0.15s ease, box-shadow 0.15s ease;
  `;

  btn.addEventListener("mouseenter", () => {
    btn.style.transform = "translateY(-2px) scale(1.02)";
    btn.style.boxShadow = "0 14px 30px rgba(79, 70, 229, 0.48)";
  });
  btn.addEventListener("mouseleave", () => {
    btn.style.transform = "translateY(0) scale(1)";
    btn.style.boxShadow = "0 10px 25px rgba(79, 70, 229, 0.38)";
  });

  const panel = document.createElement("div");
  panel.id = "sfAiPanel";
  panel.style.cssText = `
    display: none;
    position: fixed;
    bottom: 78px;
    right: 22px;
    z-index: 99985;
    width: 380px;
    max-width: calc(100vw - 32px);
    background: #ffffff;
    color: #0f172a;
    border: 1px solid #c7d2fe;
    border-radius: 16px;
    box-shadow: 0 20px 44px rgba(30, 27, 75, 0.26);
    overflow: hidden;
  `;

  panel.innerHTML = `
    <div style="background:linear-gradient(135deg, #1d4ed8 0%, #6d28d9 100%);color:#ffffff;padding:13px 16px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
      <div style="display:flex;align-items:center;gap:8px;">
        <span style="font-size:16px;">✨</span>
        <strong style="font-size:15px;">StockFlow AI Guide</strong>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <button id="sfStartTourBtn" type="button" style="background:rgba(255,255,255,0.2);border:1px solid rgba(255,255,255,0.35);color:#ffffff;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;">Take a Tour</button>
        <button id="sfAiCloseBtn" type="button" aria-label="Close AI Guide" style="background:rgba(255,255,255,0.16);border:none;color:#ffffff;width:26px;height:26px;border-radius:999px;font-size:15px;line-height:1;cursor:pointer;">✕</button>
      </div>
    </div>
    <div id="sfAiMessages" style="padding:14px;max-height:270px;overflow-y:auto;font-size:13.5px;line-height:1.5;color:#1e293b;background:linear-gradient(180deg, #f8faff 0%, #ffffff 100%);">
      <div style="background:#eef2ff;border:1px solid #c7d2fe;color:#312e81;padding:10px 12px;border-radius:10px;margin-bottom:8px;">
        Click <strong>Take a Tour</strong> above for a guided walkthrough, or ask about partial/credit sales, repayments, restocking, or POS checkout.
      </div>
    </div>
    <form id="sfAiForm" style="display:flex;gap:8px;padding:12px;border-top:1px solid #e2e8f0;background:#ffffff;">
      <input id="sfAiInput" type="text" placeholder="Ask StockFlow AI or type 'tour'..." style="flex:1;padding:9px 12px;border:1px solid #cbd5e1;border-radius:10px;font-size:13.5px;outline:none;" />
      <button type="submit" style="padding:9px 14px;border:none;border-radius:10px;background:linear-gradient(135deg, #2563eb 0%, #7c3aed 100%);color:#ffffff;font-weight:700;font-size:13px;cursor:pointer;">Send</button>
    </form>
  `;

  document.body.appendChild(panel);
  document.body.appendChild(btn);

  const msgBox = panel.querySelector("#sfAiMessages");

  btn.addEventListener("click", () => {
    panel.style.display = panel.style.display === "none" ? "block" : "none";
    if (panel.style.display === "block") {
      panel.querySelector("#sfAiInput")?.focus();
    }
  });

  panel.querySelector("#sfAiCloseBtn").addEventListener("click", () => {
    panel.style.display = "none";
    clearTourHighlight();
  });

  panel.querySelector("#sfStartTourBtn").addEventListener("click", () => {
    renderTourStep(msgBox, 0);
  });

  panel.querySelector("#sfAiForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = panel.querySelector("#sfAiInput");
    const prompt = (input.value || "").trim();
    if (!prompt) return;

    input.value = "";
    msgBox.innerHTML += `
      <div style="margin-bottom:10px;text-align:right;">
        <span style="display:inline-block;background:#2563eb;color:#ffffff;padding:8px 12px;border-radius:12px 12px 2px 12px;max-width:85%;text-align:left;">
          ${escapeHtml(prompt)}
        </span>
      </div>
    `;
    msgBox.scrollTop = msgBox.scrollHeight;

    if (/^(take a )?tour$/i.test(prompt) || /give me a tour/i.test(prompt)) {
      renderTourStep(msgBox, 0);
      return;
    }

    try {
      const data = await api("/api/assistant", {
        method: "POST",
        body: JSON.stringify({
          prompt,
          context: `Products: ${state.products.length}, Clients: ${state.clients.length}, Cart items: ${state.cart.length}`,
        }),
      });
      const reply = data?.reply || data?.message || "No response";
      msgBox.innerHTML += `
        <div style="margin-bottom:10px;">
          <div style="display:inline-block;background:#f3e8ff;border:1px solid #e9d5ff;color:#3b0764;padding:9px 12px;border-radius:12px 12px 12px 2px;max-width:90%;">
            <strong>AI:</strong> ${escapeHtml(reply)}
          </div>
        </div>
      `;
      msgBox.scrollTop = msgBox.scrollHeight;
    } catch (err) {
      msgBox.innerHTML += `
        <div style="margin-bottom:10px;color:#dc2626;background:#fef2f2;border:1px solid #fecaca;padding:8px 10px;border-radius:8px;">
          <strong>Error:</strong> ${escapeHtml(err.message)}
        </div>
      `;
      msgBox.scrollTop = msgBox.scrollHeight;
    }
  });
}

async function confirmSale() {
  if (!state.cart.length) {
    showToast("Add at least one item to the cart first", true);
    return;
  }

  const clientSelect = findPosClientSelect();
  const paymentSelect = findPosPaymentSelect();
  const paidInput = findPosPaidInput();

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

    await loadAllData();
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

async function loadAllData() {
  await Promise.all([
    loadProducts(),
    loadMovements(),
    loadClients(),
    loadHistory(),
    loadPayments(),
  ]);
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
  const paymentSelect = findPosPaymentSelect();
  if (paymentSelect && !paymentSelect.dataset.partialBound) {
    paymentSelect.dataset.partialBound = "true";
    paymentSelect.addEventListener("change", syncPartialPaymentField);
  }
  syncPartialPaymentField();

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

  const invSearch =
    document.querySelector("#inventorySearch") ||
    document.querySelector("input[placeholder*='Search SKU']");
  if (invSearch && !invSearch.dataset.bound) {
    invSearch.dataset.bound = "true";
    invSearch.addEventListener("input", renderInventoryTable);
  }

  const clientSearch =
    document.querySelector("#clientSearch") ||
    document.querySelector("input[placeholder*='Buyer Name']");
  if (clientSearch && !clientSearch.dataset.bound) {
    clientSearch.dataset.bound = "true";
    clientSearch.addEventListener("input", renderClients);
  }

  const clientForm =
    document.querySelector("#addClientForm") ||
    document.querySelector("#clientForm") ||
    document.querySelector("input[name='phone']")?.closest("form") ||
    document.querySelector("input[placeholder*='Phone']")?.closest("form");
  if (clientForm && !clientForm.dataset.bound) {
    clientForm.dataset.bound = "true";
    clientForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(clientForm);
      const nameInput = clientForm.querySelector("input[name='name'], input[type='text']");
      const phoneInput = clientForm.querySelector(
        "input[name='phone'], input[type='tel'], input[type='number']"
      );
      const name = (fd.get("name") || nameInput?.value || "").toString().trim();
      const phone = (fd.get("phone") || phoneInput?.value || "").toString().trim() || null;
      if (!name) {
        showToast("Enter a client name", true);
        return;
      }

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
    document.querySelector("#productForm") ||
    document.querySelector("input[name='sku']")?.closest("form") ||
    document.querySelector("input[placeholder*='SKU']")?.closest("form");
  if (productForm && !productForm.dataset.bound) {
    productForm.dataset.bound = "true";
    productForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(productForm);
      const inputs = [...productForm.querySelectorAll("input")];
      const name = (fd.get("name") || inputs[0]?.value || "").toString().trim();
      const sku = (fd.get("sku") || inputs[1]?.value || "").toString().trim();
      const unit_price = Number(fd.get("unit_price") ?? inputs[2]?.value ?? 0);
      const openingQty = Number(
        fd.get("opening_stock") ?? fd.get("stock") ?? inputs[3]?.value ?? 0
      );
      const low_stock_threshold = Number(
        fd.get("low_stock_threshold") ?? inputs[4]?.value ?? 5
      );

      if (!name || !sku) {
        showToast("Item name and SKU are required", true);
        return;
      }

      try {
        const created = await api("/api/products", {
          method: "POST",
          body: JSON.stringify({ sku, name, unit_price, low_stock_threshold }),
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
  bindAuthPageEvents();
  ensureAiGuideWidget();
  renderCart();

  const isLoginPage =
    document.body?.dataset?.page === "login" ||
    window.location.pathname.toLowerCase().endsWith("/login.html");

  if (!state.token) {
    if (!isLoginPage) {
      openAuthModal("Sign in to load your StockFlow inventory, sales, and clients.");
    }
    return;
  }

  try {
    await loadAllData();
    renderAll();
  } catch (err) {
    console.error("Initialization error:", err);
  }
});
