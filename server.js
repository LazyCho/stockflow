require("dotenv").config();
const path = require("path");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { z } = require("zod");
const { createClient } = require("@supabase/supabase-js");
const { GoogleGenAI } = require("@google/genai");

const app = express();
const PORT = process.env.PORT || 3000;

const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const supabasePublic = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'", process.env.SUPABASE_URL || "'self'"]
      }
    }
  })
);

app.use(express.json({ limit: "100kb" }));
app.use("/api", rateLimit({ windowMs: 60_000, max: 120 }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/config", (req, res) => {
  res.json({
    supabaseUrl: process.env.SUPABASE_URL,
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY
  });
});

const authSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(6)
});

app.post("/api/auth/login", async (req, res) => {
  const parsed = authSchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "Enter a valid email and a password of at least 6 characters." });
  }

  const { email, password } = parsed.data;
  const { data, error } = await supabasePublic.auth.signInWithPassword({ email, password });

  if (error || !data?.session) {
    return res.status(401).json({ error: error?.message || "Invalid email or password." });
  }

  res.json({
    access_token: data.session.access_token,
    user: { id: data.user.id, email: data.user.email }
  });
});

app.post("/api/auth/signup", async (req, res) => {
  const parsed = authSchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "Enter a valid email and a password of at least 6 characters." });
  }

  const { email, password } = parsed.data;

  const { error: createErr } = await supabaseAdmin.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });

  if (createErr) {
    return res.status(400).json({ error: createErr.message });
  }

  const { data, error: signInErr } = await supabasePublic.auth.signInWithPassword({
    email,
    password
  });

  if (signInErr || !data?.session) {
    return res
      .status(400)
      .json({ error: signInErr?.message || "Account created, please sign in." });
  }

  res.status(201).json({
    access_token: data.session.access_token,
    user: { id: data.user.id, email: data.user.email }
  });
});

async function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;

  if (!token) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) {
    return res.status(401).json({ error: "Invalid or expired session" });
  }

  req.user = data.user;
  next();
}

app.get("/api/products", requireAuth, async (req, res) => {
  const { data: products, error: pErr } = await supabaseAdmin
    .from("products")
    .select("*")
    .eq("owner_id", req.user.id)
    .order("name");

  if (pErr) return res.status(500).json({ error: pErr.message });

  const { data: moves, error: mErr } = await supabaseAdmin
    .from("stock_movements")
    .select("product_id, delta")
    .eq("owner_id", req.user.id);

  if (mErr) return res.status(500).json({ error: mErr.message });

  const totals = {};
  for (const m of moves || []) {
    totals[m.product_id] = (totals[m.product_id] || 0) + Number(m.delta);
  }

  res.json(
    (products || []).map((p) => ({
      ...p,
      stock_on_hand: totals[p.id] || 0
    }))
  );
});

const productSchema = z.object({
  name: z.string().trim().min(1).max(120),
  sku: z.string().trim().min(1).max(60),
  unit_price: z.number().min(0),
  opening_stock: z.number().int().min(0).optional().default(0),
  low_stock_threshold: z.number().int().min(0).optional().default(5)
});

app.post("/api/products", requireAuth, async (req, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid product input" });

  const { name, sku, unit_price, opening_stock, low_stock_threshold } = parsed.data;
  const { data: product, error } = await supabaseAdmin
    .from("products")
    .insert({ owner_id: req.user.id, name, sku, unit_price, low_stock_threshold })
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });

  if (opening_stock > 0) {
    await supabaseAdmin.from("stock_movements").insert({
      owner_id: req.user.id,
      product_id: product.id,
      delta: opening_stock,
      reason: "opening"
    });
  }

  res.status(201).json(product);
});

const movementSchema = z.object({
  delta: z.number().int().refine((n) => n !== 0, "Delta cannot be zero"),
  reason: z.enum(["restock", "return", "damage", "adjustment"])
});

app.post("/api/products/:id/movements", requireAuth, async (req, res) => {
  const parsed = movementSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid stock movement" });

  const { data: prod } = await supabaseAdmin
    .from("products")
    .select("id")
    .eq("id", req.params.id)
    .eq("owner_id", req.user.id)
    .single();

  if (!prod) return res.status(404).json({ error: "Product not found" });

  const { data, error } = await supabaseAdmin
    .from("stock_movements")
    .insert({
      owner_id: req.user.id,
      product_id: req.params.id,
      delta: parsed.data.delta,
      reason: parsed.data.reason
    })
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });
  res.status(201).json(data);
});

app.get("/api/clients", requireAuth, async (req, res) => {
  const { data, error } = await supabaseAdmin
    .from("clients")
    .select("*")
    .eq("owner_id", req.user.id)
    .order("name");

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

const clientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(40).optional().nullable()
});

app.post("/api/clients", requireAuth, async (req, res) => {
  const parsed = clientSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid client data" });

  const { data, error } = await supabaseAdmin
    .from("clients")
    .insert({
      owner_id: req.user.id,
      name: parsed.data.name,
      phone: parsed.data.phone || null
    })
    .select()
    .single();

  if (error) return res.status(400).json({ error: error.message });
  res.status(201).json(data);
});

const saleSchema = z.object({
  client_id: z.string().uuid().nullable().optional(),
  payment_status: z.enum(["paid", "partial", "credit"]),
  amount_paid: z.number().min(0).nullable().optional(),
  items: z
    .array(
      z.object({
        product_id: z.string().uuid(),
        qty: z.number().int().min(1)
      })
    )
    .min(1)
});

const paymentSchema = z.object({
  amount: z.number().positive(),
  note: z.string().trim().max(200).optional().nullable()
});

app.post("/api/clients/:id/payments", requireAuth, async (req, res) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid payment amount" });
  }

  const { data: newBalance, error } = await supabaseAdmin.rpc("record_client_payment", {
    p_owner_id: req.user.id,
    p_client_id: req.params.id,
    p_amount: parsed.data.amount,
    p_note: parsed.data.note || null
  });

  if (error) return res.status(400).json({ error: error.message });
  res.status(201).json({ balance_due: newBalance });
});

app.post("/api/sales", requireAuth, async (req, res) => {
  const parsed = saleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid sale payload" });

  const { client_id = null, payment_status, amount_paid = 0, items } = parsed.data;
  const { data: saleId, error } = await supabaseAdmin.rpc("confirm_sale", {
    p_owner_id: req.user.id,
    p_client_id: client_id,
    p_payment_status: payment_status,
    p_amount_paid: amount_paid,
    p_items: items
  });

  if (error) return res.status(400).json({ error: error.message });
  res.status(201).json({ sale_id: saleId });
});

app.get("/api/history", requireAuth, async (req, res) => {
  const [salesRes, movesRes, paymentsRes] = await Promise.all([
    supabaseAdmin
      .from("sales")
      .select(`
        id,
        client_id,
        total_amount,
        amount_paid,
        payment_status,
        created_at,
        clients(name),
        sale_items(
          qty,
          sold_price,
          products(name, sku)
        )
      `)
      .eq("owner_id", req.user.id)
      .order("created_at", { ascending: false })
      .limit(50),
    supabaseAdmin
      .from("stock_movements")
      .select("id, delta, reason, created_at, products(name, sku)")
      .eq("owner_id", req.user.id)
      .order("created_at", { ascending: false })
      .limit(100),
    supabaseAdmin
      .from("client_payments")
      .select("id, amount, note, created_at, clients(name)")
      .eq("owner_id", req.user.id)
      .order("created_at", { ascending: false })
      .limit(50)
  ]);

  if (salesRes.error) return res.status(500).json({ error: salesRes.error.message });
  if (movesRes.error) return res.status(500).json({ error: movesRes.error.message });
  if (paymentsRes.error) return res.status(500).json({ error: paymentsRes.error.message });

  res.json({
    sales: salesRes.data,
    movements: movesRes.data,
    payments: paymentsRes.data
  });
});

const assistantSchema = z.object({
  mode: z.enum(["tour", "chat"]).optional().default("chat"),
  page: z.string().max(40).optional().default("pos"),
  message: z.string().trim().max(1500).optional().default("")
});

const SITE_GUIDE_CONTEXT = `
You are the built-in helper for StockFlow, a shop inventory & sales app for a store owner.
Pages & navigation:
- POS (index.html): Pick a client (or Walk-in), choose Paid / Partial / Credit, tap items to add them, adjust quantities, review totals, and click "Confirm Sale". Confirming records the sale, deducts stock via negative movements, and updates client balance_due if unpaid/partial.
- Inventory (inventory.html): Add new products (name, SKU, unit price, opening stock, low-stock threshold), view live stock counts and status badges, click "+ Restock" for incoming stock, or log adjustments/damage.
- Clients (clients.html): Add buyers (name, phone) and view how much balance they still owe on credit/partial sales.
- History (history.html): Inspect confirmed sales and append-only stock movement entries (+ / - with reason).
Key rules to explain clearly:
- Stock is calculated from movement rows (+/-), not overwritten manually.
- Prices and totals are calculated and snapshotted on the backend when a sale is confirmed.
Keep answers concise, practical, and tailored to the user's current page.
`.trim();

app.post("/api/assistant", requireAuth, async (req, res) => {
  const parsed = assistantSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid assistant request" });

  const { mode, page, message } = parsed.data;
  const prompt =
    mode === "tour"
      ? `The user is opening StockFlow for the first time on the "${page}" page. Give a clear, step-by-step first-time walkthrough (5 short steps) of how to set up items, add a client, make a sale on POS, and check History, plus one tip for their current page.`
      : `Current page: "${page}". User question: ${message || "How do I use this page?"}`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: prompt,
      config: {
        systemInstruction: SITE_GUIDE_CONTEXT
      }
    });
    res.json({ reply: response.text });
  } catch (err) {
    console.error("POST /api/assistant failed:", err);
    res.status(500).json({ error: "AI assistant unavailable right now" });
  }
});

app.listen(PORT, () => {
  console.log(`StockFlow running at http://localhost:${PORT}`);
});