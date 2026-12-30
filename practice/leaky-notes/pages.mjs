// The HTML of Leaky Notes. Pages are plain shells that load their data from the API.

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const STYLE = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; color: #22261f; background: #f6f5f0; }
  header { display: flex; flex-wrap: wrap; gap: 4px 18px; align-items: baseline; padding: 14px 24px; background: #fff; border-bottom: 1px solid #dcdacf; }
  header strong { margin-right: 12px; }
  header a, main a { color: #2f5d3a; }
  header .who { margin-left: auto; color: #6a6d62; }
  main { max-width: 720px; margin: 28px auto; padding: 0 24px; }
  h1 { font-size: 26px; margin: 0 0 14px; }
  .sheet { background: #fff; border: 1px solid #dcdacf; border-radius: 6px; padding: 16px 20px; margin: 0 0 16px; white-space: pre-wrap; }
  button, input { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #b9b7ab; background: #fff; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 16px; }
`;

const NAV = [["/notes", "Notes"], ["/orders", "Orders"], ["/files", "Files"], ["/invoices", "Invoices"], ["/private", "Private"], ["/tasks", "Tasks"], ["/drafts", "Drafts"], ["/search", "Search"], ["/team", "Team"], ["/templates", "Templates"], ["/stats", "Stats"], ["/account", "Account"]];

const document = (title, body, script = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(title)}</title><link rel="icon" href="data:,"><style>${STYLE}</style></head>
<body>${body}${script ? `<script>${script}</script>` : ""}</body></html>`;

const page = (user, title, body, script) =>
  document(
    `${title} - Leaky Notes`,
    `<header><strong>Leaky Notes</strong>${NAV.map(([href, text]) => `<a href="${href}">${text}</a>`).join("")}<span class="who">${escape(user.name)}</span><a href="/logout">Log out</a></header><main><h1>${escape(title)}</h1>${body}</main>`,
    script,
  );

/** Loads an address and writes what came back into an element. */
const SHOW = `
  async function show(url, id, pick, options) {
    const answer = await fetch(url, options);
    const value = await answer.json();
    document.getElementById(id).textContent = pick(value);
    return value;
  }
`;

export const login = (message = "") =>
  document(
    "Sign in - Leaky Notes",
    `<header><strong>Leaky Notes</strong></header><main><h1>Sign in</h1>${message ? `<p>${escape(message)}</p>` : ""}<form method="post" action="/login"><p><label>Email <input name="email" type="email"></label></p><p><label>Password <input name="password" type="password"></label></p><button>Sign in</button></form></main>`,
  );

export const welcome = (users) =>
  document(
    "Leaky Notes",
    `<header><strong>Leaky Notes</strong><a href="/login">Sign in</a></header><main><h1>Notes for forgetful people</h1><p>Public writers:</p><ul>${users.map((u) => `<li><a href="/u/${u.handle}">${escape(u.name)}</a></li>`).join("")}</ul></main>`,
  );

export const home = (user) => page(user, `Hello, ${user.name.split(" ")[0]}`, `<p>Pick something from the menu. Your public page is <a href="/u/${user.handle}">here</a>.</p>`);

export const notes = (user, list) => page(user, "Your notes", `<ul>${list.map((n) => `<li><a href="/notes/${n.id}">${escape(n.title)}</a></li>`).join("")}</ul>`);

export const note = (user, id) =>
  page(
    user,
    "Note",
    `<div class="row"><input id="title" aria-label="Title"><button id="save">Save title</button><button id="delete">Delete note</button><button id="pin">Pin note</button></div>
     <div class="row" role="tablist"><button role="tab" id="tab-text">Text</button><button role="tab" id="tab-history">History</button></div>
     <div class="sheet" id="text"></div><p><a href="/notes/${id}/print">Print this note</a></p>`,
    `${SHOW}
     const send = (method, url, body) => fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => {});
     const on = (id, run) => document.getElementById(id).addEventListener("click", run);
     const readText = () => show("/api/notes/${id}", "text", (note) => note.text ?? note.error);
     fetch("/api/notes/${id}/title").then((r) => r.json()).then((v) => { document.getElementById("title").value = v.title ?? ""; });
     readText();
     on("tab-text", readText);
     on("tab-history", () => show("/graphql", "text", (v) => (v.data.history ?? []).map((h) => "Version " + h.version + ": " + h.text).join("\\n"), {
       method: "POST", headers: { "content-type": "application/json" },
       body: JSON.stringify({ query: "query NoteHistory($id: ID!) { history(id: $id) { version text } }", variables: { id: "${id}" } }),
     }));
     on("save", () => send("PATCH", "/api/notes/${id}/title", { title: document.getElementById("title").value }));
     on("delete", () => send("DELETE", "/api/notes/${id}"));
     on("pin", () => send("POST", "/graphql", { query: "mutation Pin($id: ID!) { pinNote(id: $id) { id } }", variables: { id: "${id}" } }));`,
  );

export const orders = (user) =>
  page(user, "Your orders", `<div class="sheet" id="orders" data-user-id="${user.id}"></div>`, `${SHOW} show("/api/orders?userId=" + document.getElementById("orders").dataset.userId, "orders", (v) => v.orders.map((o) => o.item + ", Rs " + o.total + ", " + o.contact).join("\\n"));`);

export const files = (user, list) => page(user, "Your files", `<ul>${list.map((f) => `<li><a href="/files/${encodeURIComponent(f.name)}">${escape(f.name)}</a></li>`).join("")}</ul>`);

export const invoices = (user, list) => page(user, "Your invoices", `<ul>${list.map((i) => `<li><a href="/invoices/${i.id}">${escape(i.item)}</a></li>`).join("")}</ul>`);

export const invoice = (user, id) => page(user, "Invoice", `<div class="sheet" id="invoice"></div>`, `${SHOW} show("/api/invoices/${id}", "invoice", (i) => i.item + "\\nRs " + i.total + "\\n" + i.billedTo + "\\n" + i.deliveryNote);`);

export const privateNotes = (user, list) => page(user, "Private notes", `<div class="sheet" id="private"></div>`, `${SHOW} show("/api/private-notes/${list[0].id}", "private", (n) => n.text);`);

export const tasks = (user, id) =>
  page(
    user,
    "Your tasks",
    `<div class="row"><input id="title" aria-label="Title"><button id="save">Save title</button></div><div class="sheet" id="details"></div>`,
    `${SHOW} show("/api/tasks/${id}", "details", (t) => t.details).then((t) => { document.getElementById("title").value = t.title; });
     document.getElementById("save").addEventListener("click", () => fetch("/api/tasks/${id}/title", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: document.getElementById("title").value }) }).catch(() => {}));`,
  );

export const drafts = (user, id) => page(user, "Your drafts", `<div class="sheet" id="draft"></div>`, `${SHOW} show("/api/drafts/${id}", "draft", (d) => d.text);`);

export const search = (user) => page(user, "Search", `<div class="sheet" id="results"></div>`, `${SHOW} show("/api/search?q=" + encodeURIComponent(${JSON.stringify(user.email)}), "results", (v) => v.message);`);

export const team = (user) => page(user, "Your team", `<div class="sheet" id="team"></div>`, `${SHOW} show("/api/team", "team", (t) => t.team + "\\n" + t.members.map((m) => m.name + ", " + m.email).join("\\n"));`);

export const templates = (user, id) => page(user, "Template of the week", `<div class="sheet" id="template"></div>`, `${SHOW} show("/api/templates/${id}", "template", (t) => t.name + "\\n" + t.body);`);

export const stats = (user) => page(user, "Stats", `<div class="sheet" id="stats"></div>`, `${SHOW} show("/api/stats", "stats", (s) => s.notesWrittenToday + " notes written today");`);

export const account = (user, photoUrl) =>
  page(
    user,
    "Account",
    `<p><img src="${escape(photoUrl)}" alt="Your photo" width="72" height="72"></p><div class="sheet" id="profile"></div><div class="sheet" id="me"></div><div class="row"><button id="delete">Delete account</button></div>`,
    `${SHOW} show("/api/profile", "profile", (p) => p.name + "\\n" + p.email); show("/api/me", "me", (m) => "Plan: " + m.plan + "\\nReceipts go to " + m.email);
     document.getElementById("delete").addEventListener("click", () => fetch("/api/account/delete", { method: "POST" }).catch(() => {}));`,
  );

export const publicProfile = (user) => document(`${user.name} - Leaky Notes`, `<header><strong>Leaky Notes</strong><a href="/">Home</a></header><main><h1>${escape(user.name)}</h1><p>${escape(user.bio)}</p><p>Write to me: ${escape(user.email)}</p></main>`);

export const photo = (user) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 72"><rect width="72" height="72" fill="#dfe6d8"/><text x="36" y="47" font-family="sans-serif" font-size="30" text-anchor="middle" fill="#2f5d3a">${escape(user.name[0])}</text></svg>`;
