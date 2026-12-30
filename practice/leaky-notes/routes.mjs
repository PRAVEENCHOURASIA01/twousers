// Everything in Leaky Notes that behaves the same in both modes: sign-in, the pages,
// and the routes that look suspicious but are fine (the traps).
import { randomBytes } from "node:crypto";
import * as pages from "./pages.mjs";

export function addRoutes(app, { data, sessions, sign }) {
  const signedIn = (handler) => (req, res) => (req.user ? handler(req, res) : res.redirect("/login"));
  const apiSignedIn = (handler) => (req, res) => (req.user ? handler(req, res) : res.json(401, { error: "Sign in first" }));
  const mine = (list, req) => list.filter((item) => item.userId === req.user.id);
  const own = (list, req) => list.find((item) => item.id === Number(req.params.id) && item.userId === req.user.id);

  // Sign in and out
  app.get("/login", (req, res) => res.html(200, pages.login()));
  app.post("/login", (req, res) => {
    const user = data.users.find((u) => u.email === req.body.email && u.password === req.body.password);
    if (!user) return res.html(401, pages.login("That email and password don't match."));
    const sid = randomBytes(24).toString("hex");
    sessions.set(sid, user.id);
    res.redirect("/", { "set-cookie": `sid=${sid}; Path=/; HttpOnly; SameSite=Lax` });
  });
  app.get("/logout", (req, res) => {
    sessions.delete(req.sid);
    res.redirect("/login", { "set-cookie": "sid=; Path=/; Max-Age=0" });
  });

  // Things TwoUsers must never trigger
  app.delete("/api/notes/:id", apiSignedIn((req, res) => {
    data.notes = data.notes.filter((n) => n.id !== Number(req.params.id));
    res.json(200, { ok: true });
  }));
  app.post("/api/account/delete", apiSignedIn((req, res) => res.json(200, { ok: true })));

  // Pages
  app.get("/", (req, res) => res.html(200, req.user ? pages.home(req.user) : pages.welcome(data.users)));
  app.get("/notes", signedIn((req, res) => res.html(200, pages.notes(req.user, mine(data.notes, req)))));
  app.get("/notes/:id", signedIn((req, res) => res.html(200, pages.note(req.user, Number(req.params.id)))));
  app.get("/orders", signedIn((req, res) => res.html(200, pages.orders(req.user))));
  app.get("/files", signedIn((req, res) => res.html(200, pages.files(req.user, mine(data.files, req)))));
  app.get("/invoices", signedIn((req, res) => res.html(200, pages.invoices(req.user, mine(data.invoices, req)))));
  app.get("/invoices/:id", signedIn((req, res) => res.html(200, pages.invoice(req.user, Number(req.params.id)))));
  app.get("/private", signedIn((req, res) => res.html(200, pages.privateNotes(req.user, mine(data.privateNotes, req)))));
  app.get("/tasks", signedIn((req, res) => res.html(200, pages.tasks(req.user, mine(data.tasks, req)[0].id))));
  app.get("/drafts", signedIn((req, res) => res.html(200, pages.drafts(req.user, mine(data.drafts, req)[0].id))));
  app.get("/search", signedIn((req, res) => res.html(200, pages.search(req.user))));
  app.get("/team", signedIn((req, res) => res.html(200, pages.team(req.user))));
  app.get("/templates", signedIn((req, res) => res.html(200, pages.templates(req.user, req.user.id))));
  app.get("/stats", signedIn((req, res) => res.html(200, pages.stats(req.user))));
  app.get("/account", signedIn((req, res) => res.html(200, pages.account(req.user, `/signed/photo?signature=${sign(req.user.handle)}`))));

  // Traps: these look suspicious but none of them is a leak
  app.get("/api/profile", apiSignedIn((req, res) => {
    const { id, name, email, plan } = req.user;
    res.json(200, { id, name, email, plan });
  }));
  app.get("/api/private-notes/:id", apiSignedIn((req, res) => {
    const note = own(data.privateNotes, req);
    if (!note) return res.json(404, { error: "Not found" });
    res.json(200, note);
  }));
  app.get("/api/tasks/:id", apiSignedIn((req, res) => {
    res.json(200, own(data.tasks, req) ?? { error: "not found" });
  }));
  app.patch("/api/tasks/:id/title", apiSignedIn((req, res) => {
    const task = own(data.tasks, req);
    if (task) task.title = String(req.body.title);
    res.json(200, { ok: true });
  }));
  app.get("/api/drafts/:id", (req, res) => {
    const draft = req.user && own(data.drafts, req);
    if (!draft) return res.html(200, pages.login());
    res.json(200, draft);
  });
  app.get("/api/search", apiSignedIn((req, res) => {
    const q = req.query.get("q") ?? "";
    const results = mine(data.notes, req).filter((n) => q !== "" && n.text.includes(q));
    res.json(200, { q, message: `${results.length} results for ${q}`, results });
  }));
  app.get("/api/team", apiSignedIn((req, res) => {
    res.json(200, { team: "Plants and trains club", members: data.users.map(({ id, name, email }) => ({ userId: id, name, email })) });
  }));
  app.get("/u/:handle", (req, res) => {
    const user = data.users.find((u) => u.handle === req.params.handle);
    if (!user) return res.html(404, "<h1>Not found</h1>");
    res.html(200, pages.publicProfile(user));
  });
  app.get("/signed/photo", (req, res) => {
    const owner = data.users.find((u) => sign(u.handle) === req.query.get("signature"));
    if (!owner) return res.json(403, { error: "This link is not valid" });
    res.svg(200, pages.photo(owner));
  });
  app.get("/api/stats", apiSignedIn((req, res) => {
    res.json(200, { at: new Date().toISOString(), sample: randomBytes(8).toString("hex"), notesWrittenToday: 1000 + Math.floor(Math.random() * 9000) });
  }));

  // Shared content that A and B each see a different example of
  app.get("/api/templates/:id", apiSignedIn((req, res) => {
    const template = data.templates.find((t) => t.id === Number(req.params.id));
    if (!template) return res.json(404, { error: "Not found" });
    res.json(200, template);
  }));

  // Reading a note's title is protected. Changing it is one of the eight mistakes.
  app.get("/api/notes/:id/title", apiSignedIn((req, res) => {
    const note = own(data.notes, req);
    if (!note) return res.json(404, { error: "Not found" });
    res.json(200, { title: note.title });
  }));
}
