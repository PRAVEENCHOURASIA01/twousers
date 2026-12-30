import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sessions, users } from "./data.js";

/** The signed-in user, or null. */
export async function getUser() {
  const id = sessions.get((await cookies()).get("session")?.value);
  return users.find((user) => user.id === id) ?? null;
}

/** For pages: sends visitors to the sign-in page. */
export async function requireUser() {
  return (await getUser()) ?? redirect("/login");
}
