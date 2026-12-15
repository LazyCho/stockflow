require("dotenv").config();

const path = require("path");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { z } = require("zod");
const { createClient } = require("@supabase/supabase-js");
const { GoogleGenAI } = require("@google/genai");

const app = express();
app.set("trust proxy", 1);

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

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

app.use(helmet({ contentSecurityPolicy: false }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests. Please try again in a few minutes." },
});

app.use("/api", apiLimiter);
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", service: "stockflow" });
});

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
    if (error) return res.status(400).json({ error: error.message });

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
    const { data, error } = await supabaseAuth.auth.signInWithPassword({ email, password });
    if (error) return res.status(401).json({ error: error.message });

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

async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
    if (!token) return res.status(401).json({ error: "Missing authorization token" });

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

app.get("/api/products", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("products")
      .select("*")
      .eq("owner_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) return res.status(400).json({ error: error.message });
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

    const { data, error } = await supabaseAdmin
      .from("products")
      .insert({ ...parsed.data, owner_id: req.user.id })
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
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

    if (error) return res.status(400).json({ error: error.message });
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

    if (error) return res.status(400).json({ error: error.message });
    return res.status(200).json(data);
  } catch (err) {
    console.error("POST /api/products/:id error:", err);
    return res.status(500).json({ error: "Failed to update product" });
  }
});

app.get("/api/stock-movements", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("stock_movements")
      .select("*")
      .eq("owner_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) return res.status(400).json({ error: error.message });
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

    const { data, error } = await supabaseAdmin
      .from("stock_movements")
      .insert({
        ...parsed.data,
        reference_id: parsed.data.reference_id || null,
        owner_id: req.user.id,
      })
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
    return res.status(201).json(data);
  } catch (err) {
    console.error("POST /api/stock-movements error:", err);
    return res.status(500).json({ error: "Failed to record stock movement" });
  }
});

app.get("/api/clients", requireAuth, async (req, res) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("clients")
      .select("*")
      .eq("owner_id", req.user.id)
      .order("created_at", { ascending: false });

    if (error) return res.status(400).json({ error: error.message });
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

    const { data, error } = await supabaseAdmin
      .from("clients")
      .insert({ ...parsed.data, owner_id: req.user.id })
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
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

    if (error) return res.status(400).json({ error: error.message });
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

    if (error) return res.status(400).json({ error: error.message });
    return res.status(200).json(data);
  } catch (err) {
    console.error("POST /api/clients/:id/settle error:", err);
    return res.status(500).json({ error: "Failed to settle client" });
  }
});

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

      if (rpcError) return res.status(400).json({ error: rpcError.message });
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

    if (error) return res.status(400).json({ error: error.message });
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

    if (error) return res.status(400).json({ error: error.message });
    return res.status(200).json(data || []);
  } catch (err) {
    console.error("GET /api/history error:", err);
    return res.status(500).json({ error: "Failed to load history" });
  }
});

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

app.use((req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "API route not found" });
  }
  return res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use((err, _req, res, _next) => {
  console.error("Unhandled server error:", err);
  res.status(500).json({ error: "Unexpected server error" });
});

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";

const server = app.listen(PORT, HOST, () => {
  console.log(`StockFlow server listening on http://${HOST}:${PORT}`);
});

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});