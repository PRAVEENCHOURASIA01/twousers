"use server";
import { findNote } from "../../../lib/data.js";
import { requireUser } from "../../../lib/session.js";

export async function renameNote(id, title) {
  const user = await requireUser();
  const note = findNote(id);
  if (note?.userId === user.id) note.title = String(title);
}
