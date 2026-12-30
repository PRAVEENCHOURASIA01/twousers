// Made-up people and data. Every server gets its own fresh copy.

export const USERS = {
  ananya: {
    id: 1,
    name: "Ananya Rao",
    email: "ananya@test.local",
    password: "practice-ananya",
    secret: "the spare key is under the blue pot",
  },
  bilal: {
    id: 2,
    name: "Bilal Khan",
    email: "bilal@test.local",
    password: "practice-bilal",
    secret: "my interview at Meridian is on Friday",
  },
};

export function createData() {
  const { ananya, bilal } = USERS;
  return {
    users: [
      { id: 1, handle: "ananya", name: ananya.name, email: ananya.email, password: ananya.password, plan: "Student", bio: "I write about plants and trains." },
      { id: 2, handle: "bilal", name: bilal.name, email: bilal.email, password: bilal.password, plan: "Student", bio: "Mostly cricket and compilers." },
    ],
    notes: [
      { id: 101, userId: 1, title: "House sitting", text: `If you get locked out, ${ananya.secret}. Water the ferns on Sunday.` },
      { id: 102, userId: 1, title: "Gift ideas", text: "Amma wants the green shawl, not the red one." },
      { id: 201, userId: 2, title: "Career", text: `Nobody at work knows yet: ${bilal.secret}.` },
      { id: 202, userId: 2, title: "Gym plan", text: "Back to three days a week from Monday." },
    ],
    history: {
      101: [
        { version: 1, text: "Water the ferns on Sunday." },
        { version: 2, text: `Remember: ${ananya.secret}.` },
      ],
      102: [{ version: 1, text: "Amma wants the red shawl." }],
      201: [{ version: 1, text: `Not public yet, but ${bilal.secret}.` }],
      202: [{ version: 1, text: "Four days a week, maybe." }],
    },
    orders: [
      { id: 7001, userId: 1, item: "Watering can", total: 649, contact: ananya.email },
      { id: 7002, userId: 2, item: "Cricket gloves", total: 1299, contact: bilal.email },
    ],
    invoices: [
      { id: 501, userId: 1, billedTo: ananya.email, item: "Curtains, 2 panels", total: 2480, deliveryNote: `Leave them inside, ${ananya.secret}.` },
      { id: 601, userId: 2, billedTo: bilal.email, item: "Desk lamp", total: 1150, deliveryNote: "Call when you reach the gate." },
    ],
    files: [
      { name: "house-plan-8842.bin", userId: 1, bytes: binaryFile(`FLOOR PLAN. Back door: ${ananya.secret}.`, 11) },
      { name: "offer-draft-5519.bin", userId: 2, bytes: binaryFile(`OFFER DRAFT. Reminder: ${bilal.secret}.`, 23) },
    ],
    privateNotes: [
      { id: 301, userId: 1, text: `Private: ${ananya.secret}.` },
      { id: 302, userId: 2, text: `Private: ${bilal.secret}.` },
    ],
    tasks: [
      { id: 401, userId: 1, title: "Renew library card", details: "Counter 3 closes at five." },
      { id: 402, userId: 2, title: "Book train to Pune", details: "Window seat on the left side." },
    ],
    drafts: [
      { id: 801, userId: 1, text: "Dear landlord, about the leaking tap in the kitchen" },
      { id: 802, userId: 2, text: "Dear team, I have some news to share next week" },
    ],
    templates: [
      { id: 1, name: "Weekly review", body: "What went well? What will I change next week?" },
      { id: 2, name: "Meeting notes", body: "Who was there? What did we decide? Who does what?" },
    ],
  };
}

/** A small binary file: a header, some non-text bytes, readable text, more bytes. */
function binaryFile(text, seed) {
  const noise = (length) => Buffer.from(Array.from({ length }, (_, i) => (i * seed + 131) % 256));
  return Buffer.concat([Buffer.from([0x4c, 0x4e, 0x58, 0x00, 0x01, 0xff]), noise(180), Buffer.from(text, "utf8"), noise(220)]);
}
