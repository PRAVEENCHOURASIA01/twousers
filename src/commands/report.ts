import { newestReport } from "../store.js";
import { openFile, say, type Context } from "./shared.js";

/** Opens the last report. */
export async function report(context: Context): Promise<number> {
  const path = await newestReport(context.project);
  say(context, `Report: ${path}`);
  if (context.flags.open) openFile(path);
  return 0;
}
