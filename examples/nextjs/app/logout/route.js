import { cookies } from "next/headers";
import { sessions } from "../../lib/data.js";

export async function GET() {
  sessions.delete((await cookies()).get("session")?.value);
  return new Response(null, { status: 303, headers: { location: "/login", "set-cookie": "session=; Path=/; Max-Age=0" } });
}
