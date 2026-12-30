import type { Exchange } from "../types.js";
import { isSuccess } from "./judge.js";
import { sentInRequest } from "./proof.js";
import { read } from "./read.js";

/** Remembers every value B and the signed-out visitor saw in normal use, so it can't be called "only A's". */
export function valuesSeen(recorded: Exchange[]): Set<string> {
  const seen = new Set<string>();
  for (const { request, response } of recorded) {
    if (!isSuccess(response)) continue;
    const sent = sentInRequest(request);
    for (const value of read(response).values) {
      seen.add(value);
      seen.add(sent.mask(value));
    }
  }
  return seen;
}
