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

// 4. Security, duplicate /api/api guard, rate limiting, and body parsing
app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);

// Rewrite accidental /api/api/... calls to /api/... before routing
app.use((req, _res, next) => {
  if (req.url.startsWith("/api/api/")) {
    req.url = req.url.replace(/^\/api\/api/, "/api");
  } else if (req.url === "/api/api") {
    req.url = "/api";
  }
  return next();
});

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

// Helper: Insert into Supabase while automatically stripping any column not in schema cache
async function insertAdaptive(table, initialPayload) {
  const payload = { ...initialPayload };
  let lastError = null;

  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .insert(payload)
      .select()
      .single();

    if (!error) {
      return { data, error: null };
    }

    lastError = error;
    const match = error.message?.match(/Could not find the '([^']+)' column of '/i);
    if (match && match[1] && match[1] in payload) {
      delete payload[match[1]];
      continue;
    }

    break;
  }

  return { data: null, error: lastError };
}

// Helper: Update a row by ID while automatically stripping any column not in schema cache
async function updateAdaptiveById(table, id, initialUpdates) {
  const updates = { ...initialUpdates };
  delete updates.id;
  let lastError = null;

  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, error } = await supabaseAdmin
      .from(table)
      .update(updates)
      .eq("id", id)
      .select()
      .single();

    if (!error) {
      return { data, error: null };
    }

    lastError = error;
    const match = error.message?.match(/Could not find the '([^']+)' column of '/i);
    if (match && match[1] && match[1] in updates) {
      delete updates[match[1]];
      continue;
    }

    break;
  }

  return { data: null, error: lastError };
}

// Helper: Normalize product stock fields so frontend never sees undefined
function normalizeProduct(row = {}) {
  const rawStock =
    row.stock ??
    row.quantity ??
    row.qty ??
    row.opening_stock ??
    row.on_hand ??
    row.onHand ??
    row.stock_qty ??
    row.stock_quantity ??
    0;

  const numericStock = Number(rawStock);
  const safeStock = Number.isFinite(numericStock) ? numericStock : 0;

  return {
    ...row,
    stock: safeStock,
    quantity: safeStock,
    qty: safeStock,
    opening_stock: safeStock,
    on_hand: safeStock,
    onHand: safeStock,
    stock_qty: safeStock,
    stock_quantity: safeStock,
  };
}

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

// 7. Products routes
app.get("/api/products", requireAuth, async (_req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("products")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("GET /api/products error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json((data || []).map(normalizeProduct));
  } catch (err) {
    console.error("Unexpected GET /api/products error:", err);
    return res.status(500).json({ error: "Failed to load products" });
  }
});

app.post("/api/products", requireAuth, async (req, res) => {
  try {
    const stockVal = Number(
      req.body.stock ??
        req.body.opening_stock ??
        req.body.quantity ??
        req.body.qty ??
        0
    );
    const safeStock = Number.isFinite(stockVal) ? stockVal : 0;

    const payload = {
      ...req.body,
      stock: req.body.stock ?? safeStock,
      opening_stock: req.body.opening_stock ?? safeStock,
      quantity: req.body.quantity ?? safeStock,
      user_id: req.user.id,
    };

    const { data, error } = await insertAdaptive("products", payload);

    if (error) {
      console.error("POST /api/products error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(201).json(normalizeProduct(data));
  } catch (err) {
    console.error("Unexpected POST /api/products error:", err);
    return res.status(500).json({ error: "Failed to create product" });
  }
});

async function handleUpdateProduct(req, res) {
  try {
    const { id } = req.params;
    const { data, error } = await updateAdaptiveById("products", id, req.body || {});

    if (error) {
      console.error("Update product error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(normalizeProduct(data));
  } catch (err) {
    console.error("Unexpected update product error:", err);
    return res.status(500).json({ error: "Failed to update product" });
  }
}

app.post("/api/products/:id", requireAuth, handleUpdateProduct);
app.patch("/api/products/:id", requireAuth, handleUpdateProduct);
app.put("/api/products/:id", requireAuth, handleUpdateProduct);

// 8. Clients routes (including Settled button action)
app.get("/api/clients", requireAuth, async (_req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("clients")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("GET /api/clients error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data || []);
  } catch (err) {
    console.error("Unexpected GET /api/clients error:", err);
    return res.status(500).json({ error: "Failed to load clients" });
  }
});

app.post("/api/clients", requireAuth, async (req, res) => {
  try {
    const payload = {
      ...req.body,
      user_id: req.user.id,
    };

    const { data, error } = await insertAdaptive("clients", payload);

    if (error) {
      console.error("POST /api/clients error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(201).json(data);
  } catch (err) {
    console.error("Unexpected POST /api/clients error:", err);
    return res.status(500).json({ error: "Failed to create client" });
  }
});

async function handleSettleClient(req, res) {
  try {
    const { id } = req.params;

    const { data: existing, error: fetchError } = await supabaseAdmin
      .from("clients")
      .select("*")
      .eq("id", id)
      .single();

    if (fetchError || !existing) {
      return res.status(404).json({ error: fetchError?.message || "Client not found" });
    }

    const updates = { settled: true, status: "settled" };
    if ("balance" in existing) updates.balance = 0;
    if ("debt" in existing) updates.debt = 0;
    if ("amount_owed" in existing) updates.amount_owed = 0;

    const { data, error } = await updateAdaptiveById("clients", id, updates);

    if (error) {
      console.error("Settle client error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json({
      message: "Client balance marked as settled",
      client: data,
      data,
    });
  } catch (err) {
    console.error("Unexpected settle client error:", err);
    return res.status(500).json({ error: "Failed to settle client balance" });
  }
}

app.post("/api/clients/:id/settle", requireAuth, handleSettleClient);
app.patch("/api/clients/:id/settle", requireAuth, handleSettleClient);
app.put("/api/clients/:id/settle", requireAuth, handleSettleClient);
app.post("/api/clients/settle/:id", requireAuth, handleSettleClient);

async function handleUpdateClient(req, res) {
  try {
    const { id } = req.params;
    const { data, error } = await updateAdaptiveById("clients", id, req.body || {});

    if (error) {
      console.error("Update client error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data);
  } catch (err) {
    console.error("Unexpected update client error:", err);
    return res.status(500).json({ error: "Failed to update client" });
  }
}

app.post("/api/clients/:id", requireAuth, handleUpdateClient);
app.patch("/api/clients/:id", requireAuth, handleUpdateClient);
app.put("/api/clients/:id", requireAuth, handleUpdateClient);

// 9. POS & History routes
const posItemSchema = z.object({
  product_id: z.union([z.string(), z.number()]).optional(),
  id: z.union([z.string(), z.number()]).optional(),
  name: z.string().optional(),
  quantity: z.coerce.number().positive().default(1),
  qty: z.coerce.number().positive().optional(),
  price: z.coerce.number().nonnegative().optional(),
});

const posSaleSchema = z.object({
  items: z.array(posItemSchema).optional(),
  client_id: z.union([z.string(), z.number(), z.null()]).optional(),
  client_name: z.string().nullable().optional(),
  payment_method: z.string().optional(),
  is_credit: z.boolean().optional(),
  total: z.coerce.number().nonnegative().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

async function handleCreatePosSale(req, res) {
  try {
    const parsed = posSaleSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid POS sale payload",
      });
    }

    const body = parsed.data;
    const items = (body.items || []).map((item) => ({
      ...item,
      quantity: item.qty ?? item.quantity ?? 1,
    }));

    const computedTotal =
      typeof body.total === "number"
        ? body.total
        : items.reduce(
            (sum, item) => sum + (Number(item.price) || 0) * (Number(item.quantity) || 1),
            0
          );

    // Decrement product stock if matching product ID exists
    for (const item of items) {
      const productId = item.product_id ?? item.id;
      const qtySold = Number(item.quantity) || 0;
      if (!productId || qtySold <= 0) continue;

      const { data: product } = await supabaseAdmin
        .from("products")
        .select("*")
        .eq("id", productId)
        .single();

      if (product) {
        const stockUpdates = {};
        if (typeof product.stock === "number") {
          stockUpdates.stock = Math.max(0, product.stock - qtySold);
        }
        if (typeof product.quantity === "number") {
          stockUpdates.quantity = Math.max(0, product.quantity - qtySold);
        }
        if (Object.keys(stockUpdates).length > 0) {
          await updateAdaptiveById("products", productId, stockUpdates);
        }
      }
    }

    const isCreditSale =
      Boolean(body.is_credit) ||
      (typeof body.payment_method === "string" &&
        body.payment_method.toLowerCase().includes("credit"));

    // Update client balance/debt if linked on credit
    if (body.client_id && isCreditSale && computedTotal > 0) {
      const { data: client } = await supabaseAdmin
        .from("clients")
        .select("*")
        .eq("id", body.client_id)
        .single();

      if (client) {
        const clientUpdates = {};
        if (typeof client.balance === "number") {
          clientUpdates.balance = Number(client.balance) + computedTotal;
        }
        if (typeof client.debt === "number") {
          clientUpdates.debt = Number(client.debt) + computedTotal;
        }
        if (Object.keys(clientUpdates).length > 0) {
          clientUpdates.settled = false;
          await updateAdaptiveById("clients", body.client_id, clientUpdates);
        }
      }
    }

    const saleRecord = {
      ...req.body,
      user_id: req.user.id,
      client_id: body.client_id ?? null,
      client_name: body.client_name ?? null,
      payment_method: body.payment_method ?? (isCreditSale ? "credit" : "cash"),
      total: computedTotal,
      items,
      notes: body.notes ?? null,
    };

    const { data: createdSale, error: saleError } = await insertAdaptive("sales", saleRecord);

    if (saleError) {
      console.error("POS sale insert error:", saleError);
      return res.status(400).json({ error: saleError.message });
    }

    return res.status(201).json({
      message: "Sale recorded successfully",
      sale: createdSale,
      data: createdSale,
    });
  } catch (err) {
    console.error("Unexpected POS sale error:", err);
    return res.status(500).json({ error: "Failed to process POS sale" });
  }
}

async function handleGetHistory(_req, res) {
  try {
    const { data, error } = await supabaseAdmin
      .from("sales")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      console.error("GET /api/history error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data || []);
  } catch (err) {
    console.error("Unexpected GET /api/history error:", err);
    return res.status(500).json({ error: "Failed to load history" });
  }
}

app.post(
  ["/api/pos", "/api/pos/sale", "/api/pos/checkout", "/api/sales"],
  requireAuth,
  handleCreatePosSale
);
app.get(
  ["/api/history", "/api/sales", "/api/pos/history"],
  requireAuth,
  handleGetHistory
);

// 10. AI Assistant & AI Guide routes using gemini-3.8-flash with thinkingLevel: "LOW"
const aiGuideSchema = z.object({
  prompt: z.string().max(4000).optional(),
  message: z.string().max(4000).optional(),
  question: z.string().max(4000).optional(),
  context: z.string().max(4000).optional(),
});

async function handleAiGuide(req, res) {
  try {
    const parsed = aiGuideSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid AI request",
      });
    }

    const rawPrompt =
      parsed.data.prompt ||
      parsed.data.message ||
      parsed.data.question ||
      "Give a brief first-time tour of StockFlow POS, inventory, and client credit tracking.";

    if (!rawPrompt.trim()) {
      return res.status(400).json({ error: "Prompt is required" });
    }

    const combinedPrompt = parsed.data.context
      ? `Store/App Context:\n${parsed.data.context}\n\nUser Question:\n${rawPrompt}`
      : rawPrompt;

    const response = await ai.models.generateContent({
      model: "gemini-3.8-flash",
      contents: combinedPrompt,
      config: {
        systemInstruction:
          "You are the StockFlow AI Guide helping shop owners and operators manage inventory, POS sales, client credit/debts, and onboarding clearly and concisely.",
        thinkingConfig: {
          thinkingLevel: "LOW",
        },
      },
    });

    const replyText = response.text || "No response generated.";
    return res.status(200).json({
      reply: replyText,
      message: replyText,
      response: replyText,
    });
  } catch (err) {
    console.error("AI Guide error:", err);
    return res.status(500).json({ error: "Failed to generate AI response" });
  }
}

app.post(
  ["/api/assistant", "/api/ai/assistant", "/api/ai/guide", "/api/guide"],
  requireAuth,
  handleAiGuide
);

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

// Graceful shutdown for container stops/redeploys on Railway
process.on("SIGTERM", () => {
  console.log("SIGTERM received. Shutting down gracefully...");
  server.close(() => {
    process.exit(0);
  });
});