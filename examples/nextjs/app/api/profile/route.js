import { getUser } from "../../../lib/session.js";

export async function GET() {
  const user = await getUser();
  if (!user) return Response.json({ error: "Sign in first" }, { status: 401 });
  return Response.json({ id: user.id, name: user.name, email: user.email });
}
