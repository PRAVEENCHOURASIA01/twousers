// Made-up people and data, kept in memory.
export const users = [
  { id: 1, name: "Ananya Rao", email: "ananya@test.local", password: "practice-ananya" },
  { id: 2, name: "Bilal Khan", email: "bilal@test.local", password: "practice-bilal" },
];

// Pages and route handlers are bundled separately, so shared state lives on globalThis.
const state = (globalThis.exampleState ??= {
  sessions: new Map(),
  notes: [
    { id: 101, userId: 1, title: "House sitting", text: "If you get locked out, the spare key is under the blue pot." },
    { id: 201, userId: 2, title: "Career", text: "Nobody at work knows: my interview at Meridian is on Friday." },
  ],
  receipts: [
    { id: 501, userId: 1, email: "ananya@test.local", item: "Curtains, 2 panels", total: 2480 },
    { id: 601, userId: 2, email: "bilal@test.local", item: "Desk lamp", total: 1150 },
  ],
  drafts: [
    { id: 801, userId: 1, text: "Dear landlord, about the leaking tap" },
    { id: 802, userId: 2, text: "Dear team, I have some news" },
  ],
});

export const { sessions, notes, receipts, drafts } = state;
export const findNote = (id) => notes.find((note) => note.id === Number(id));
export const findReceipt = (id) => receipts.find((receipt) => receipt.id === Number(id));
export const findDraft = (id) => drafts.find((draft) => draft.id === Number(id));
