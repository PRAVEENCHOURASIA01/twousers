import { findReceipt } from "../../../../lib/data.js";

export async function GET(request, { params }) {
  const receipt = findReceipt((await params).id);
  if (!receipt) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(receipt);
}
