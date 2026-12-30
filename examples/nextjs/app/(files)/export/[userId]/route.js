import { notes } from "../../../../lib/data.js";
import { getUser } from "../../../../lib/session.js";

export async function GET(request, { params }) {
  if (!(await getUser())) return new Response("Sign in first", { status: 401 });
  const userId = Number((await params).userId);
  const rows = notes.filter((note) => note.userId === userId).map((note) => `"${note.title}","${note.text}"`);
  return new Response(["title,text", ...rows].join("\n"), { headers: { "content-type": "text/csv; charset=utf-8" } });
}
