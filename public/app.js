const state = {
  items: [],
  clients: [],
  cart: [],
  token: localStorage.getItem("sb_access_token") || "",
  userEmail: localStorage.getItem("sb_user_email") || "Owner"
};

function esc(str = "") {
  return String(str).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {})
    }
  });

  if (res.status === 401 && document.body.dataset.page !== "login") {
    localStorage.removeItem("sb_access_token");
    localStorage.removeItem("sb_user_email");
    state.token = "";
    window.location.href = "login.html";
    throw new Error("Unauthorized");
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Request failed" }));
    throw new Error(err.error || "Request failed");
  }

  return res.json();
}

function money(n) {
  return Number(n || 0).toFixed(2);
}

function mountAssistant(page) {
  if (page === "login") return;

  const fab = document.createElement("button");
  fab.type = "button";
  fab.className = "ai-fab";
  fab.innerHTML = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
    </svg>
    <span>AI Guide</span>
  `;

  const panel = document.createElement("div");
  panel.className = "ai-panel";
  panel.innerHTML = `
    <div class="ai-head">
      <span>StockFlow Assistant</span>
      <button type="button" id="aiTourBtn" class="btn-sm">First-Time Tour</button>
    </div>
    <div class="ai-messages" id="aiMessages"></div>
    <form class="ai-form" id="aiForm">
      <input id="aiInput" type="text" placeholder="Ask how this page or stock works..." required />
      <button class="btn-sm" type="submit">Ask</button>
    </form>
  `;

  document.body.append(fab, panel);

  const msgBox = document.getElementById("aiMessages");
  const appendMsg = (role, text) => {
    const div = document.createElement("div");
    div.className = `ai-msg ${role}`;
    div.textContent = text;
    msgBox.appendChild(div);
    msgBox.scrollTop = msgBox.scrollHeight;
  };

  const runTour = async () => {
    appendMsg("assistant", "Loading first-time walkthrough...");
    try {
      const { reply } = await api("/api/assistant", {
        method: "POST",
        body: JSON.stringify({ mode: "tour", page })
      });
      msgBox.lastChild.textContent = reply;
      localStorage.setItem("stockflow_seen_tour", "1");
    } catch (err) {
      msgBox.lastChild.textContent = err.message || "Assistant unavailable.";
    }
  };

  fab.addEventListener("click", async () => {
    panel.classList.toggle("open");
    if (panel.classList.contains("open") && !localStorage.getItem("stockflow_seen_tour")) {
      await runTour();
    } else if (panel.classList.contains("open") && msgBox.children.length === 0) {
      appendMsg(
        "assistant",
        `You're on ${page.toUpperCase()}. Ask me how to record sales, restock items, track credit, or check history.`
      );
    }
  });

  document.getElementById("aiTourBtn").addEventListener("click", runTour);

  document.getElementById("aiForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("aiInput");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    appendMsg("user", text);
    appendMsg("assistant", "Thinking...");
    try {
      const { reply } = await api("/api/assistant", {
        method: "POST",
        body: JSON.stringify({ mode: "chat", page, message: text })
      });
      msgBox.lastChild.textContent = reply;
    } catch (err) {
      msgBox.lastChild.textContent = err.message || "Assistant unavailable.";
    }
  });
}

async function initLoginPage() {
  const form = document.getElementById("loginForm");
  const emailInput = document.getElementById("email");
  const passwordInput = document.getElementById("password");
  const confirmPasswordRow = document.getElementById("confirmPasswordRow");
  const confirmPasswordInput = document.getElementById("confirmPassword");
  const submitBtn = document.getElementById("authSubmitBtn");
  const titleEl = document.getElementById("authTitle");
  const tabSignIn = document.getElementById("tabSignIn");
  const tabSignUp = document.getElementById("tabSignUp");
  const switchPrompt = document.getElementById("switchPrompt");
  const switchModeBtn = document.getElementById("switchModeBtn");
  const messageEl = document.getElementById("authMessage");

  let mode = "login"; // "login" | "signup"

  function showMessage(text, type = "error") {
    if (!messageEl) {
      alert(text);
      return;
    }
    messageEl.textContent = text;
    messageEl.className = `auth-message ${type}`;
    messageEl.style.display = "block";
    messageEl.hidden = false;
  }

  function clearMessage() {
    if (!messageEl) return;
    messageEl.textContent = "";
    messageEl.className = "auth-message";
    messageEl.style.display = "none";
    messageEl.hidden = true;
  }

  function setMode(nextMode) {
    mode = nextMode === "signup" ? "signup" : "login";
    const isSignup = mode === "signup";

    clearMessage();
    if (form) form.dataset.mode = mode;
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

    if (confirmPasswordRow) {
      confirmPasswordRow.style.display = isSignup ? "flex" : "none";
      confirmPasswordRow.hidden = !isSignup;
    }
    if (confirmPasswordInput) {
      confirmPasswordInput.required = isSignup;
      confirmPasswordInput.autocomplete = isSignup ? "new-password" : "current-password";
      if (!isSignup) confirmPasswordInput.value = "";
    }
    if (passwordInput) {
      passwordInput.autocomplete = isSignup ? "new-password" : "current-password";
    }
    if (switchPrompt) {
      switchPrompt.textContent = isSignup ? "Already have an account?" : "Need an account?";
    }
    if (switchModeBtn) {
      switchModeBtn.textContent = isSignup ? "Sign in with email" : "Sign up with email";
    }
  }

  setMode("login");

  tabSignIn?.addEventListener("click", () => setMode("login"));
  tabSignUp?.addEventListener("click", () => setMode("signup"));
  switchModeBtn?.addEventListener("click", () => {
    setMode(mode === "login" ? "signup" : "login");
  });

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearMessage();

    const email = emailInput?.value.trim() || "";
    const password = passwordInput?.value || "";
    const confirmPassword = confirmPasswordInput?.value || "";

    if (!email || !password) {
      showMessage("Please enter both email and password.", "error");
      return;
    }

    if (mode === "signup") {
      if (password.length < 6) {
        showMessage("Password must be at least 6 characters.", "error");
        return;
      }
      if (password !== confirmPassword) {
        showMessage("Passwords do not match.", "error");
        return;
      }
    }

    const endpoint = mode === "signup" ? "/api/auth/signup" : "/api/auth/login";
    const originalBtnText = submitBtn?.textContent || (mode === "signup" ? "Create Account" : "Sign In");

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = mode === "signup" ? "Creating account..." : "Signing in...";
    }

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        showMessage(
          data.error || (mode === "signup" ? "Could not create account." : "Invalid email or password."),
          "error"
        );
        return;
      }

      const token = data.access_token || data.session?.access_token;
      if (token) {
        const savedEmail = data.user?.email || data.session?.user?.email || email;
        localStorage.setItem("sb_access_token", token);
        localStorage.setItem("sb_user_email", savedEmail);
        state.token = token;
        state.userEmail = savedEmail;
        window.location.href = "index.html";
        return;
      }

      showMessage(
        "Account created! Check your email inbox (and spam folder) to confirm your address, then sign in.",
        "success"
      );
      setMode("login");
      if (emailInput) emailInput.value = email;
      if (passwordInput) passwordInput.value = "";
    } catch (err) {
      showMessage("Could not reach the server. Please check your connection and try again.", "error");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = originalBtnText;
      }
    }
  });
}

async function init() {
  const page = document.body.dataset.page;

  if (page === "login") {
    await initLoginPage();
    return;
  }

  if (!state.token) {
    window.location.href = "login.html";
    return;
  }

  const ownerLabel = document.getElementById("ownerLabel");
  if (ownerLabel) ownerLabel.textContent = state.userEmail;

  mountAssistant(page);
  const searchInput = document.getElementById("globalSearch");

  if (page === "pos") {
    const [items, clients] = await Promise.all([api("/api/products"), api("/api/clients")]);
    state.items = items;
    state.clients = clients;

    const clientSelect = document.getElementById("saleClient");
    clients.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = `${c.name} (${money(c.balance_due)} due)`;
      clientSelect.appendChild(opt);
    });

    const paySelect = document.getElementById("paymentStatus");
    const paidRow = document.getElementById("amountPaidRow");
    paySelect.addEventListener("change", () => {
      paidRow.style.display = paySelect.value === "partial" ? "flex" : "none";
    });

    const renderCart = () => {
      const body = document.getElementById("cartBody");
      body.innerHTML = "";
      let subtotal = 0;

      state.cart.forEach((row, idx) => {
        const lineTotal = row.qty * row.unit_price;
        subtotal += lineTotal;
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td>${esc(row.name)}</td>
          <td><input type="number" min="1" value="${row.qty}" data-idx="${idx}" class="qty-input" style="width: 64px" /></td>
          <td>${money(row.unit_price)}</td>
          <td>${money(lineTotal)}</td>
          <td><button type="button" class="btn-sm" data-remove="${idx}">x</button></td>
        `;
        body.appendChild(tr);
      });

      const subEl = document.getElementById("subtotalVal") || document.getElementById("subtotalval");
      const grandEl = document.getElementById("grandTotalVal") || document.getElementById("grandTotalval");
      if (subEl) subEl.textContent = money(subtotal);
      if (grandEl) grandEl.textContent = money(subtotal);

      body.querySelectorAll(".qty-input").forEach((inp) => {
        inp.addEventListener("change", (e) => {
          state.cart[Number(e.target.dataset.idx)].qty = Math.max(1, parseInt(e.target.value, 10) || 1);
          renderCart();
        });
      });

      body.querySelectorAll("[data-remove]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          state.cart.splice(Number(e.target.dataset.remove), 1);
          renderCart();
        });
      });
    };

    const drawCatalog = (filter = "") => {
      const grid = document.getElementById("posCatalog");
      grid.innerHTML = "";
      const q = filter.trim().toLowerCase();

      state.items
        .filter((i) => !q || i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q))
        .forEach((item) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "item-tile";
          btn.innerHTML = `
            <strong>${esc(item.name)}</strong>
            <span class="item-price">${money(item.unit_price)}</span>
            <span class="item-stock">Stock: ${item.stock_on_hand}</span>
          `;
          btn.addEventListener("click", () => {
            const found = state.cart.find((c) => c.product_id === item.id);
            if (found) found.qty += 1;
            else {
              state.cart.push({
                product_id: item.id,
                name: item.name,
                unit_price: Number(item.unit_price),
                qty: 1
              });
            }
            renderCart();
          });
          grid.appendChild(btn);
        });
    };

    drawCatalog();
    searchInput?.addEventListener("input", (e) => drawCatalog(e.target.value));

    document.getElementById("confirmSaleBtn").addEventListener("click", async () => {
      if (!state.cart.length) return alert("Add at least one item.");
      const payment_status = document.getElementById("paymentStatus").value;
      const amount_paid =
        payment_status === "paid"
          ? null
          : payment_status === "credit"
          ? 0
          : Number(document.getElementById("amountPaid").value || 0);

      try {
        await api("/api/sales", {
          method: "POST",
          body: JSON.stringify({
            client_id: document.getElementById("saleClient").value || null,
            payment_status,
            amount_paid,
            items: state.cart.map((c) => ({ product_id: c.product_id, qty: c.qty }))
          })
        });

        state.cart = [];
        renderCart();
        state.items = await api("/api/products");
        drawCatalog(searchInput?.value || "");
        alert("Sale confirmed.");
      } catch (err) {
        alert(err.message || "Could not confirm sale");
      }
    });
  }

  if (page === "inventory") {
    const renderTable = async (filter = "") => {
      const items = await api("/api/products");
      const tbody = document.getElementById("inventoryBody");
      tbody.innerHTML = "";
      const q = filter.trim().toLowerCase();

      items
        .filter((i) => !q || i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q))
        .forEach((item) => {
          const badgeClass =
            item.stock_on_hand <= 0
              ? "badge-out"
              : item.stock_on_hand <= item.low_stock_threshold
              ? "badge-low"
              : "badge-ok";
          const badgeText =
            item.stock_on_hand <= 0
              ? "Out"
              : item.stock_on_hand <= item.low_stock_threshold
              ? "Low"
              : "In Stock";

          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td>${esc(item.sku)}</td>
            <td>${esc(item.name)}</td>
            <td>${money(item.unit_price)}</td>
            <td><strong>${item.stock_on_hand}</strong></td>
            <td><span class="badge ${badgeClass}">${badgeText}</span></td>
            <td><button type="button" class="btn-sm" data-restock="${item.id}">+ Restock</button></td>
          `;
          tbody.appendChild(tr);
        });

      tbody.querySelectorAll("[data-restock]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const qty = Number(prompt("Quantity received:"));
          if (!qty || qty <= 0) return;
          try {
            await api(`/api/products/${btn.dataset.restock}/movements`, {
              method: "POST",
              body: JSON.stringify({ delta: qty, reason: "restock" })
            });
            await renderTable(searchInput?.value || "");
          } catch (err) {
            alert(err.message || "Restock failed");
          }
        });
      });
    };

    await renderTable();
    searchInput?.addEventListener("input", (e) => renderTable(e.target.value));

    document.getElementById("addProductForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/products", {
          method: "POST",
          body: JSON.stringify({
            name: document.getElementById("prodName").value.trim(),
            sku: document.getElementById("prodSku").value.trim(),
            unit_price: Number(document.getElementById("prodPrice").value),
            opening_stock: Number(document.getElementById("prodOpening").value || 0),
            low_stock_threshold: Number(document.getElementById("prodThreshold").value || 5)
          })
        });
        e.target.reset();
        await renderTable(searchInput?.value || "");
      } catch (err) {
        alert(err.message || "Could not save item");
      }
    });
  }

  if (page === "clients") {
    const renderClients = async (filter = "") => {
      const clients = await api("/api/clients");
      const tbody = document.getElementById("clientsBody");
      tbody.innerHTML = "";
      const q = filter.trim().toLowerCase();

      clients
        .filter(
          (c) =>
            !q ||
            c.name.toLowerCase().includes(q) ||
            (c.phone || "").toLowerCase().includes(q)
        )
        .forEach((c) => {
          const due = Number(c.balance_due || 0);
          const tr = document.createElement("tr");
          tr.innerHTML = `
            <td>${esc(c.name)}</td>
            <td>${esc(c.phone || "-")}</td>
            <td><strong>${money(due)}</strong></td>
            <td>
              ${
                due > 0
                  ? `<button type="button" class="btn-sm" data-pay="${c.id}" data-name="${esc(c.name)}" data-due="${due}">Pay Debt</button>`
                  : `<span class="badge badge-ok">Settled</span>`
              }
            </td>
          `;
          tbody.appendChild(tr);
        });

      tbody.querySelectorAll("[data-pay]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const due = Number(btn.dataset.due || 0);
          const raw = prompt(`Enter payment from ${btn.dataset.name} (Balance due: ${money(due)}):`, due);
          if (raw === null) return;
          const amount = Number(raw);
          if (!amount || amount <= 0) {
            return alert("Enter a valid positive amount.");
          }
          try {
            await api(`/api/clients/${btn.dataset.pay}/payments`, {
              method: "POST",
              body: JSON.stringify({ amount })
            });
            await renderClients(searchInput?.value || "");
            alert("Payment recorded.");
          } catch (err) {
            alert(err.message || "Could not record payment");
          }
        });
      });
    };

    await renderClients();
    searchInput?.addEventListener("input", (e) => renderClients(e.target.value));

    document.getElementById("addClientForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await api("/api/clients", {
          method: "POST",
          body: JSON.stringify({
            name: document.getElementById("clientName").value.trim(),
            phone: document.getElementById("clientPhone").value.trim() || null
          })
        });
        e.target.reset();
        await renderClients(searchInput?.value || "");
      } catch (err) {
        alert(err.message || "Could not add client");
      }
    });
  }

  if (page === "history") {
    const { sales, movements, payments = [] } = await api("/api/history");
    const salesBody = document.getElementById("salesHistoryBody");
    const movesBody = document.getElementById("movementsBody");
    const paymentsBody = document.getElementById("paymentsBody");

    sales.forEach((s) => {
      const boughtItems = (s.sale_items || [])
        .map((si) => `${esc(si.products?.name || "Item")} ×${si.qty}`)
        .join(", ");
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${esc(s.clients?.name || "Walk-in")}</td>
        <td>${boughtItems || "-"}</td>
        <td>${esc(s.payment_status)}</td>
        <td>${money(s.amount_paid)}</td>
        <td><strong>${money(s.total_amount)}</strong></td>
        <td>${new Date(s.created_at).toLocaleDateString()}</td>
      `;
      salesBody.appendChild(tr);
    });

    movements.forEach((m) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${esc(m.products?.name || "-")}</td>
        <td><strong>${m.delta > 0 ? `+${m.delta}` : m.delta}</strong></td>
        <td>${esc(m.reason)}</td>
        <td>${new Date(m.created_at).toLocaleDateString()}</td>
      `;
      movesBody.appendChild(tr);
    });

    if (paymentsBody) {
      payments.forEach((p) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td>${esc(p.clients?.name || "Client")}</td>
          <td><strong>${money(p.amount)}</strong></td>
          <td>${esc(p.note || "-")}</td>
          <td>${new Date(p.created_at).toLocaleDateString()}</td>
        `;
        paymentsBody.appendChild(tr);
      });
    }
  }
}

init().catch((err) => console.error(err));