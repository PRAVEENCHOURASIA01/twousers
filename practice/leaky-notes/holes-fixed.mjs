// The same eight routes with every mistake corrected.
// Compare with holes.mjs to see each fix: diff holes.mjs holes-fixed.mjs

export function addRoutes(app, { data, cache }) {
  app.get("/api/notes/:id", (req, res) => {
    if (!req.user) return res.json(401, { error: "Sign in first" });
    const note = data.notes.find((n) => n.id === Number(req.params.id) && n.userId === req.user.id);
    if (!note) return res.json(404, { error: "Not found" });
    res.json(200, { id: note.id, userId: note.userId, text: note.text });
  });

  app.get("/notes/:id/print", (req, res) => {
    if (!req.user) return res.redirect("/login");
    const note = data.notes.find((n) => n.id === Number(req.params.id) && n.userId === req.user.id);
    if (!note) return res.html(404, "<h1>Not found</h1>");
    res.html(200, `<h1>${res.escape(note.title)}</h1><p>${res.escape(note.text)}</p><p>Printed from Leaky Notes</p>`);
  });

  app.get("/api/orders", (req, res) => {
    if (!req.user) return res.json(401, { error: "Sign in first" });
    res.json(200, { orders: data.orders.filter((o) => o.userId === req.user.id) });
  });

  app.get("/files/:name", (req, res) => {
    if (!req.user) return res.redirect("/login");
    const file = data.files.find((f) => f.name === req.params.name && f.userId === req.user.id);
    if (!file) return res.json(404, { error: "Not found" });
    res.file(200, file.name, file.bytes);
  });

  app.get("/api/invoices/:id", (req, res) => {
    if (!req.user) return res.json(401, { error: "Sign in first" });
    const invoice = data.invoices.find((i) => i.id === Number(req.params.id) && i.userId === req.user.id);
    if (!invoice) return res.json(404, { error: "Not found" });
    res.json(200, invoice);
  });

  app.get("/api/me", (req, res) => {
    if (!req.user) return res.json(401, { error: "Sign in first" });
    const key = `${req.user.id} ${req.url}`;
    if (!cache.has(key)) {
      cache.set(key, { id: req.user.id, name: req.user.name, email: req.user.email, plan: req.user.plan });
    }
    res.json(200, cache.get(key));
  });

  app.patch("/api/notes/:id/title", (req, res) => {
    if (!req.user) return res.json(401, { error: "Sign in first" });
    const note = data.notes.find((n) => n.id === Number(req.params.id) && n.userId === req.user.id);
    if (!note) return res.json(404, { error: "Not found" });
    note.title = String(req.body.title);
    res.json(200, { ok: true });
  });

  app.graphql("history", (req, args) => {
    if (!req.user) throw new Error("Sign in first");
    const note = data.notes.find((n) => n.id === Number(args.id) && n.userId === req.user.id);
    if (!note) throw new Error("Not found");
    return data.history[args.id] ?? [];
  });
}
