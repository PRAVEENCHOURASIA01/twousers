import { requireUser } from "../../lib/session.js";
import { ShowJson } from "../../lib/show-json.js";

export default async function Account() {
  const user = await requireUser();
  return (
    <main>
      <h1>Account</h1>
      <ShowJson url="/api/profile" />
      <p><a href={`/export/${user.id}`}>Export my notes</a></p>
    </main>
  );
}
