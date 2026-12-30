import { findDraft } from "../../../../lib/data.js";
import { getUser } from "../../../../lib/session.js";

export async function GET(request, { params }) {
  const user = await getUser();
  if (!user) return Response.json({ error: "Sign in first" }, { status: 401 });
  const draft = findDraft((await params).id);
  if (!draft || draft.userId !== user.id) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(draft);
}
