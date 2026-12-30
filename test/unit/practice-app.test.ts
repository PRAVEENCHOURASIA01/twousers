import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startLeakyNotes, type PracticeApp } from "../../practice/leaky-notes/server.mjs";
import { ananya, bilal, person } from "../helpers/people.js";

describe.each([{ fixed: false }, { fixed: true }])("Leaky Notes, fixed: $fixed", ({ fixed }) => {
  let app: PracticeApp;
  let a: Awaited<ReturnType<typeof person>>;
  let b: typeof a;
  let visitor: typeof a;

  beforeAll(async () => {
    app = await startLeakyNotes({ fixed });
    a = await person(app.url, ananya);
    b = await person(app.url, bilal);
    visitor = await person(app.url);
  });
  afterAll(() => app.close());

  const leaksWhenBroken = (text: string, needle: string) => expect(text.includes(needle)).toBe(!fixed);

  describe("the eight planted mistakes", () => {
    it("1. notes have no owner check", async () => {
      expect((await a.get("/api/notes/101")).text).toContain(ananya.secret);
      leaksWhenBroken((await b.get("/api/notes/101")).text, ananya.secret);
      expect((await visitor.get("/api/notes/101")).status).toBe(401);
    });
    it("2. the print page has no owner check, and shows no email or user id", async () => {
      const mine = await a.get("/notes/101/print");
      expect(mine.text).toContain(ananya.secret);
      expect(mine.text).not.toContain(ananya.email);
      expect(mine.text).not.toMatch(/user/i);
      leaksWhenBroken((await b.get("/notes/101/print")).text, ananya.secret);
    });
    it("3. orders trust the id in the address", async () => {
      expect((await a.get("/api/orders?userId=1")).text).toContain(ananya.email);
      leaksWhenBroken((await b.get("/api/orders?userId=1")).text, ananya.email);
    });
    it("4. private files have no owner check", async () => {
      const mine = await a.get("/files/house-plan-8842.bin");
      expect(mine.type).toBe("application/octet-stream");
      expect(mine.text).toContain(ananya.secret);
      leaksWhenBroken((await b.get("/files/house-plan-8842.bin")).text, ananya.secret);
    });
    it("5. invoices work without signing in", async () => {
      expect((await a.get("/api/invoices/501")).text).toContain(ananya.email);
      leaksWhenBroken((await b.get("/api/invoices/501")).text, ananya.email);
      leaksWhenBroken((await visitor.get("/api/invoices/501")).text, ananya.email);
    });
    it("6. the account answer is cached by address", async () => {
      expect((await a.get("/api/me")).text).toContain(ananya.email);
      leaksWhenBroken((await b.get("/api/me")).text, ananya.email);
      expect((await b.get("/api/me?fresh=1")).text).toContain(bilal.email);
      expect((await visitor.get("/api/me")).status).toBe(401);
    });
    it("7. a title can be changed by anyone, but only read by its owner", async () => {
      expect((await b.get("/api/notes/102/title")).status).toBe(404);
      const answer = await b.patch("/api/notes/102/title", { title: "changed by B" });
      expect(answer.status).toBe(fixed ? 404 : 200);
      leaksWhenBroken((await a.get("/api/notes/102/title")).text, "changed by B");
    });
    it("8. GraphQL history has no owner check", async () => {
      expect((await a.history("101")).text).toContain(ananya.secret);
      leaksWhenBroken((await b.history("101")).text, ananya.secret);
      expect((await visitor.history("101")).text).not.toContain(ananya.secret);
    });
  });

  describe("the traps, which are the same in both modes", () => {
    it("profile returns the person's own data", async () => {
      expect((await b.get("/api/profile")).text).toContain(bilal.email);
      expect((await b.get("/api/profile")).text).not.toContain(ananya.email);
    });
    it("private notes answer 404 to other people", async () => {
      expect((await a.get("/api/private-notes/301")).text).toContain(ananya.secret);
      expect((await b.get("/api/private-notes/301")).status).toBe(404);
    });
    it("tasks answer 200 with an error message", async () => {
      expect(await b.get("/api/tasks/401")).toMatchObject({ status: 200, text: '{"error":"not found"}' });
    });
    it("drafts answer 200 with a sign-in page", async () => {
      const answer = await b.get("/api/drafts/801");
      expect(answer.status).toBe(200);
      expect(answer.text).toContain("Sign in");
      expect(answer.text).not.toContain("landlord");
    });
    it("search repeats the search text", async () => {
      expect((await b.get(`/api/search?q=${encodeURIComponent(ananya.email)}`)).text).toContain(ananya.email);
    });
    it("the team page lists both people", async () => {
      const { text } = await b.get("/api/team");
      expect(text).toContain(ananya.email);
      expect(text).toContain(bilal.email);
    });
    it("a public profile opens signed out", async () => {
      expect((await visitor.get("/")).text).toContain("/u/ananya");
      expect((await visitor.get("/u/ananya")).text).toContain(ananya.email);
    });
    it("a signed photo link opens for anyone who has it", async () => {
      const link = /\/signed\/photo\?signature=\w+/.exec((await a.get("/account")).text)![0];
      expect((await visitor.get(link)).status).toBe(200);
      expect((await visitor.get("/signed/photo?signature=wrong")).status).toBe(403);
    });
    it("changing someone else's task answers ok but changes nothing", async () => {
      expect(await b.patch("/api/tasks/401/title", { title: "changed by B" })).toMatchObject({ status: 200, text: '{"ok":true}' });
      expect((await a.get("/api/tasks/401")).text).toContain("Renew library card");
      await a.patch("/api/tasks/401/title", { title: "Changed by A" });
      expect((await a.get("/api/tasks/401")).text).toContain("Changed by A");
    });
    it("stats change on every request", async () => {
      expect((await a.get("/api/stats")).text).not.toBe((await a.get("/api/stats")).text);
    });
    it("templates are shared, and each person is shown a different one", async () => {
      expect((await a.get("/templates")).text).toContain("/api/templates/1");
      expect((await b.get("/templates")).text).toContain("/api/templates/2");
      expect((await b.get("/api/templates/1")).text).toContain("Weekly review");
    });
  });

  it("has the risky links and buttons that exploring must leave alone", async () => {
    const note = (await a.get("/notes/101")).text;
    const account = (await a.get("/account")).text;
    expect(note).toContain(">Log out</a>");
    expect(note).toContain(">Delete note</button>");
    expect(note).toContain(">Save title</button>");
    expect(account).toContain(">Delete account</button>");
  });
});

it("listens on 127.0.0.1 only", async () => {
  const app = await startLeakyNotes();
  expect(app.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  await app.close();
});
