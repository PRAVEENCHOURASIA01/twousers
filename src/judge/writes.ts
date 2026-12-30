import type { HttpResponse } from "../types.js";
import { isSuccess } from "./judge.js";

export type WriteVerdict =
  | { kind: "could-not-test"; reason: string }
  | { kind: "protected" }
  | { kind: "write-leak" };

export interface WriteEvidence {
  /** False when no answer of A's shows the field, so a change could not be seen. */
  canReadBack: boolean;
  /** A's own request with A's own value, sent as A. */
  ownWrite?: HttpResponse;
  /** The request as B, with the marker in one text field. */
  asB?: HttpResponse;
  /** Whether the marker was there when the record was read again as A. */
  markerFoundAfterB?: boolean;
  /** Only when B's request answered "ok" but changed nothing: does the same change work for A? */
  markerFoundAfterA?: boolean;
  problem?: string;
}

/** Section 6. Only reading the record again as A decides. A 200 on its own proves nothing. */
export function judgeWrite(evidence: WriteEvidence): WriteVerdict {
  const { canReadBack, ownWrite, asB, markerFoundAfterB, markerFoundAfterA, problem } = evidence;
  if (markerFoundAfterB) return { kind: "write-leak" };
  if (problem) return { kind: "could-not-test", reason: problem };
  if (!canReadBack) return { kind: "could-not-test", reason: "No answer shows this field, so a change could not be read back." };
  if (!ownWrite || !isSuccess(ownWrite)) return { kind: "could-not-test", reason: "User A could not repeat this change, so the test proves nothing." };
  if (!asB || asB.status === 0 || asB.status === 429 || (asB.status >= 502 && asB.status <= 504)) {
    return { kind: "could-not-test", reason: "The change as user B got no useful answer." };
  }
  // The app said "ok" to B but nothing changed. Make sure the change is visible at all when A makes it.
  if (isSuccess(asB) && !markerFoundAfterA) {
    return { kind: "could-not-test", reason: "The app answered \"ok\", but the change didn't show even when user A made it." };
  }
  return { kind: "protected" };
}
