import { randomBytes } from "node:crypto";
import { sessions, users } from "../../../lib/data.js";

export async function POST(request) {
  const form = await request.formData();
  const user = users.find(({ email, password }) => email === form.get("email") && password === form.get("password"));
  if (!user) return new Response(null, { status: 303, headers: { location: "/login" } });
  const session = randomBytes(24).toString("hex");
  sessions.set(session, user.id);
  return new Response(null, { status: 303, headers: { location: "/", "set-cookie": `session=${session}; Path=/; HttpOnly; SameSite=Lax` } });
}
