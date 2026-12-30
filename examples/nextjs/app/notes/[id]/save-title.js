"use client";
import { renameNote } from "./actions.js";

export function SaveTitle({ id, title }) {
  return <button type="button" onClick={() => renameNote(id, title)}>Save title</button>;
}
