require("dotenv").config();

const path = require("path");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const { z } = require("zod");
const { createClient } = require("@supabase/supabase-js");
const { GoogleGenAI } = require("@google/genai");

const app = express();

// Railway sits behind a reverse proxy; trust proxy so rate-limiting & client IPs work accurately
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

// 2. Initialize Supabase (Admin/Service client for backend + Auth client for user sessions)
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
    contentSecurityPolicy: false, // Adjust if you serve inline scripts/styles on your frontend
  })
);

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 120,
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

// 6. Server-side Auth routes (avoids client-side ERR_CONNECTION_RESET issues)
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

// Helper: Verify Bearer token from Authorization header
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

// 7. AI Guide endpoint using gemini-3.8-flash with thinkingLevel: "LOW"
const aiGuideSchema = z.object({
  prompt: z.string().min(1, "Prompt is required").max(4000, "Prompt is too long"),
  context: z.string().max(4000).optional(),
});

app.post("/api/ai/guide", requireAuth, async (req, res) => {
  try {
    const parsed = aiGuideSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: parsed.error.issues[0]?.message || "Invalid AI request",
      });
    }

    const { prompt, context } = parsed.data;
    const combinedPrompt = context
      ? `Store/App Context:\n${context}\n\nUser Question:\n${prompt}`
      : prompt;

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

    return res.status(200).json({
      reply: response.text || "No response generated.",
    });
  } catch (err) {
    console.error("AI Guide error:", err);
    return res.status(500).json({ error: "Failed to generate AI response" });
  }
});

// 8. Fallback for frontend pages (e.g., index.html / login.html)
app.get("*", (req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "API route not found" });
  }
  return res.sendFile(path.join(__dirname, "public", "index.html"));
});

// 9. Global error handler
app.use((err, _req, res, _next) => {
  console.error("Unhandled server error:", err);
  res.status(500).json({ error: "Unexpected server error" });
});

// 10. Railway port & host binding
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