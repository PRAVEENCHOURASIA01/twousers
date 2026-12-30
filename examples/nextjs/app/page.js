import Link from "next/link";
import { getUser } from "../lib/session.js";

export default async function Home() {
  const user = await getUser();
  return (
    <main>
      <h1>{user ? `Hello, ${user.name}` : "Field notes"}</h1>
      {!user && <Link href="/login">Sign in</Link>}
    </main>
  );
}
