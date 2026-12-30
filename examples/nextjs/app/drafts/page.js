import { drafts } from "../../lib/data.js";
import { requireUser } from "../../lib/session.js";
import { ShowJson } from "../../lib/show-json.js";

export default async function Drafts() {
  const user = await requireUser();
  const mine = drafts.find((draft) => draft.userId === user.id);
  return <main><h1>Your draft</h1><ShowJson url={`/api/drafts/${mine.id}`} /></main>;
}
