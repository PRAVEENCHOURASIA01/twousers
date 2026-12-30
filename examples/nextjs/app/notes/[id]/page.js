import { notFound } from "next/navigation";
import { findNote } from "../../../lib/data.js";
import { requireUser } from "../../../lib/session.js";
import { SaveTitle } from "./save-title.js";

export default async function Note({ params }) {
  await requireUser();
  const note = findNote((await params).id);
  if (!note) notFound();
  return (
    <main>
      <h1>{note.title}</h1>
      <p>{note.text}</p>
      <SaveTitle id={note.id} title={note.title} />
    </main>
  );
}
