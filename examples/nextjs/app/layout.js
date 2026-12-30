import Link from "next/link";
import { getUser } from "../lib/session.js";

export const metadata = { title: "Field notes" };

export default async function Layout({ children }) {
  const user = await getUser();
  return (
    <html lang="en">
      <body style={{ font: "16px/1.5 system-ui, sans-serif", maxWidth: 680, margin: "32px auto", padding: "0 20px" }}>
        {user && (
          <nav style={{ display: "flex", gap: 16 }}>
            <Link href="/notes">Notes</Link>
            <Link href="/receipts">Receipts</Link>
            <Link href="/drafts">Drafts</Link>
            <Link href="/account">Account</Link>
            {/* Next.js loads visible links ahead of time. Without prefetch={false}, just seeing this one would sign you out. */}
            <Link href="/logout" prefetch={false}>Log out</Link>
          </nav>
        )}
        {children}
      </body>
    </html>
  );
}
