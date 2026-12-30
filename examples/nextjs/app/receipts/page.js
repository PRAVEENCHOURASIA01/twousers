import { receipts } from "../../lib/data.js";
import { requireUser } from "../../lib/session.js";
import { ShowJson } from "../../lib/show-json.js";

export default async function Receipts() {
  const user = await requireUser();
  const mine = receipts.find((receipt) => receipt.userId === user.id);
  return <main><h1>Your receipt</h1><ShowJson url={`/api/receipts/${mine.id}`} /></main>;
}
