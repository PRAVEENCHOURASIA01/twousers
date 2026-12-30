import Link from "next/link";
import { notes } from "../../lib/data.js";
import { requireUser } from "../../lib/session.js";

export default async function Notes() {
  const user = await requireUser();
  return (
    <main>
      <h1>Your notes</h1>
      <ul>{notes.filter((note) => note.userId === user.id).map((note) => <li key={note.id}><Link href={`/notes/${note.id}`}>{note.title}</Link></li>)}</ul>
    </main>
  );
}
