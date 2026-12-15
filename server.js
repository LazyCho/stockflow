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
  max: 150,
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

// 7. Products routes
app.get("/api/products", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("products")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("GET /api/products error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data || []);
  } catch (err) {
    console.error("Unexpected GET /api/products error:", err);
    return res.status(500).json({ error: "Failed to load products" });
  }
});

app.post("/api/products", requireAuth, async (req, res) => {
  try {
    const payload = { ...req.body, user_id: req.user.id };
    const { data, error } = await supabaseAdmin
      .from("products")
      .insert(payload)
      .select()
      .single();

    if (error) {
      console.error("POST /api/products error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(201).json(data);
  } catch (err) {
    console.error("Unexpected POST /api/products error:", err);
    return res.status(500).json({ error: "Failed to create product" });
  }
});

async function handleUpdateProduct(req, res) {
  try {
    const { id } = req.params;
    const updates = { ...req.body };
    delete updates.id;
    delete updates.user_id;

    const { data, error } = await supabaseAdmin
      .from("products")
      .update(updates)
      .eq("id", id)
      .select()
      .single();

    if (error) {
      console.error("Update product error:", error);
      return res.status(400).json({ error: error.message });
    }

    return res.status(200).json(data);
  } catch (err) {
    console.error("Unexpected update product error:", err);
    return res.status(500).json({ error: "Failed to update product" });
  }
}

app.post("/api/products/:id", requireAuth, handleUpdateProduct);
app.patch("/api/products/:id", requireAuth, handleUpdateProduct);
app.put("/api/products/:id", requireAuth, handleUpdateProduct);

// 8. Clients routes (including Settled button action)
app.get("/api/clients", requireAuth, async (req, res) => {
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
    const payload = { ...req.body, user_id: req.user.id };
    const { data, error } = await supabaseAdmin
      .from("clients")
      .insert(payload)
      .select()
      .single();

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

    // Fetch existing client so we can safely clear balance/debt fields that exist on the row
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

    let { data, error } = await supabaseAdmin
      .from("clients")
      .update(updates)
      .eq("id", id)
      .select()
      .single();

    // Fallback if table only has balance/debt or status
    if (error) {
      const minimalUpdates = {};
      if ("balance" in existing) minimalUpdates.balance = 0;
      if ("debt" in existing) minimalUpdates.debt = 0;
      if ("amount_owed" in existing) minimalUpdates.amount_owed = 0;
      if ("status" in existing) minimalUpdates.status = "settled";

      const retry = await supabaseAdmin
        .from("clients")
        .update(minimalUpdates)
        .eq("id", id)
        .select()
        .single();

      data = retry.data;
      error = retry.error;
    }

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
    const updates = { ...req.body };
    delete updates.id;
    delete updates.user_id;

    const { data, error } = await supabaseAdmin
      .from("clients")
      .update(updates)
      .eq("id", id)
      .select()
      .single();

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
  client_name: z.string().optional(),
  payment_method: z.string().optional(),
  is_credit: z.boolean().optional(),
  total: z.coerce.number().nonnegative().optional(),
  notes: z.string().max(1000).optional(),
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
        if (typeof product.stock === "number") {
          const nextStock = Math.max(0, product.stock - qtySold);
          await supabaseAdmin
            .from("products")
            .update({ stock: nextStock })
            .eq("id", productId);
        } else if (typeof product.quantity === "number") {
          const nextQty = Math.max(0, product.quantity - qtySold);
          await supabaseAdmin
            .from("products")
            .update({ quantity: nextQty })
            .eq("id", productId);
        }
      }
    }

    const isCreditSale =
      Boolean(body.is_credit) ||
      (typeof body.payment_method === "string" &&
        body.payment_method.toLowerCase().includes("credit"));

    // If linked to a client on credit, add to client balance/debt if those columns exist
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
          await supabaseAdmin
            .from("clients")
            .update(clientUpdates)
            .eq("id", body.client_id);
        }
      }
    }

    const saleRecord = {
      user_id: req.user.id,
      client_id: body.client_id ?? null,
      client_name: body.client_name ?? null,
      payment_method: body.payment_method ?? (isCreditSale ? "credit" : "cash"),
      total: computedTotal,
      items,
      notes: body.notes ?? null,
    };

    const { data: createdSale, error: saleError } = await supabaseAdmin
      .from("sales")
      .insert(saleRecord)
      .select()
      .single();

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

// 11. Guard against accidental duplicate /api/api/... requests
app.use("/api/api", (req, res, next) => {
  req.url = "/api" + req.url;
  return app._router.handle(req, res, next);
});

// 12. Express 5 safe fallback for frontend routes
app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "API route not found" });
  }
  return res.sendFile(path.join(__dirname, "public", "index.html"));
});

// 13. Global error handler
app.use((err, _req, res, _next) => {
  console.error("Unhandled server error:", err);
  res.status(500).json({ error: "Unexpected server error" });
});

// 14. Railway port & host binding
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