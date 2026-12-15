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
    const payload = {
      product_id: req.body.product_id,
      delta: Number(req.body.delta),
      reason: req.body.reason || "restock",
      reference_id: req.body.reference_id || null,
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