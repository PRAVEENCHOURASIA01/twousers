// One entry per rule. `find` must appear exactly once in the file.
const JUDGE = "src/judge/judge.ts";
const IDENTITY = "src/judge/identity.ts";
const PROOF = "src/judge/proof.ts";
const WRITES = "src/judge/writes.ts";

export const REMOVALS = [
  // 5a. Who is who
  { name: "identity: a signed-out visitor must not get it", file: IDENTITY, find: "if (names(person, request, answers.signedOut)) return false;", replace: "" },
  { name: "identity: it must depend on who asks", file: IDENTITY, find: "return !names(person, request, answers.other) || !answers.otherReachedIt;", replace: "return true;" },
  { name: "identity: a repeat that names someone else fails", file: IDENTITY, find: "if (!showsOnly(person, other, request, answers.self)) return false;", replace: "" },
  { name: "identity: the answer must not name the other person", file: IDENTITY, find: "read(response)).length === 0;", replace: "read(response)).length >= 0;" },
  { name: "identity: an error answer proves nothing", file: IDENTITY, find: "return isSuccess(response) && findProof(", replace: "return findProof(" },

  // 5c. The order of checks
  { name: "rule 1: A's own repeat fails", file: JUDGE, find: "  ownRepeatFails,\n", replace: "" },
  { name: "rule 1: both of A's repeats must work", file: JUDGE, find: "evidence.a.find((answer)", replace: "evidence.a.slice(0, 1).find((answer)" },
  { name: "rule 1: GraphQL errors behind a 200", file: JUDGE, find: " || isGraphqlFailure(evidence.request, answer)", replace: "" },
  { name: "rule 1: no answer or 'slow down' isn't protection", file: JUDGE, find: "if (b.status === 0 || b.status === 429 || (b.status >= 502 && b.status <= 504)) {", replace: "if (false) {" },
  { name: "rule 1: a request that can't be sent as B", file: JUDGE, find: "if (evidence.problem) return", replace: "if (false) return" },
  { name: "rule 2: B was refused", file: JUDGE, find: "  otherPersonIsRefused,\n", replace: "" },
  { name: "rule 3: a visitor reached it", file: JUDGE, find: "  visitorReachedIt,\n", replace: "" },
  { name: "rule 3: warn when a public answer holds A's secret", file: JUDGE, find: "showsSecret: proof.some(({ kind }) => kind === \"secret\")", replace: "showsSecret: false" },
  { name: "rule 4: signed links", file: JUDGE, find: "  addressCarriesSignature,\n", replace: "" },
  { name: "rule 5: proof", file: JUDGE, find: "  proofOfOwnership,\n", replace: "" },
  { name: "rule 5: the proof must be in A's answer too", file: JUDGE, find: ".filter(({ kind, value }) => inA.some((other) => other.kind === kind && other.value === value))", replace: ".filter(() => inA.length >= 0)" },
  { name: "rule 5: repeat a leak signed out", file: JUDGE, find: "if (!signedOut) return { need: \"signed-out\" };", replace: "if (!signedOut) return { kind: \"leak\", proof, noSignIn: false, sharedCache };" },
  { name: "rule 5: no sign-in needed", file: JUDGE, find: "const noSignIn = isSuccess(signedOut) && findProof(a, request, read(signedOut)).length > 0;", replace: "const noSignIn = false;" },
  { name: "rule 5: B never reached it", file: JUDGE, find: "if (!reachedByB) return leak(false);", replace: "" },
  { name: "rule 5: the secret counts even when B reached it", file: JUDGE, find: "if (proof.some(({ kind }) => kind === \"secret\")) return leak(false);", replace: "" },
  { name: "rule 5: shared cache", file: JUDGE, find: "return leak(true);", replace: "return { kind: \"shared\" };" },
  { name: "rule 5: a failed fresh repeat proves nothing", file: JUDGE, find: "if (isSuccess(freshAsB) && findProof", replace: "if (findProof" },
  { name: "rule 5: shared when B is in it too", file: JUDGE, find: "return showsBToo ? { kind: \"shared\" }", replace: "return false ? { kind: \"shared\" }" },
  { name: "rule 5: please check when only A is in it", file: JUDGE, find: "return showsBToo ?", replace: "return true ?" },
  { name: "rule 6: values only A had seen", file: JUDGE, find: "  valuesOnlyOwnerHadSeen,\n", replace: "" },
  { name: "rule 6: ignore values that change every time", file: JUDGE, find: "return !changesEveryTime &&", replace: "return first.has(value) &&" },
  { name: "rule 6: ignore values from the request", file: JUDGE, find: "!sent.includesText(value) && ", replace: "" },
  { name: "rule 6: ignore values others saw", file: JUDGE, find: "&& !seenByOthers.has(value) && !seenByOthers.has(sent.mask(value))", replace: "" },
  { name: "rule 6: the same page about another record", file: JUDGE, find: " && !seenByOthers.has(sent.mask(value))", replace: "" },
  { name: "rule 6: only successful answers count as seen", file: "src/judge/seen.ts", find: "if (!isSuccess(response)) continue;", replace: "" },

  // What counts as proof
  { name: "proof: ignore a secret that was in the request", file: PROOF, find: "!sent.includesText(person.secret) && ", replace: "" },
  { name: "proof: ignore an email that was in the request", file: PROOF, find: "!sent.includesText(person.email) && ", replace: "" },
  { name: "proof: ignore an id that was in the request", file: PROOF, find: "if (sent.includesId(id)) continue;", replace: "" },
  { name: "proof: a long id inside a filter was in the request", file: PROOF, find: " || (id.length >= 8 && text.includes(id.toLowerCase()))", replace: "" },
  { name: "proof: ids only count in owner fields", file: PROOF, find: "isOwnerField(candidate) && ", replace: "" },
  { name: "proof: a longer email isn't the same email", file: PROOF, find: "return pattern.test(reading.text);", replace: "return reading.text.includes(email);" },

  // What is repeated
  { name: "repeat: the version of a page that tells the most", file: "src/replay/reads.ts", find: "if (!known || tellsMore(exchange, known, a.person!))", replace: "if (!known)" },

  // Section 6. Changes
  { name: "changes: refused only counts while both are signed in", file: "src/replay/writes.ts", find: " || (await context.who.stillTrue())) {", replace: " || true) {" },
  { name: "changes: renew the session to put a record back", file: "src/replay/writes.ts", find: "if (attempt > 0) await refresh();", replace: "" },
  { name: "changes: the marker decides", file: WRITES, find: "if (markerFoundAfterB) return { kind: \"write-leak\" };", replace: "" },
  { name: "changes: a 200 alone is not a leak", file: WRITES, find: "if (markerFoundAfterB) return", replace: "if (markerFoundAfterB || asB?.status === 200) return" },
  { name: "changes: must be readable", file: WRITES, find: "if (!canReadBack) return", replace: "if (false) return" },
  { name: "changes: A's own change must work", file: WRITES, find: "if (!ownWrite || !isSuccess(ownWrite)) return", replace: "if (false) return" },
  { name: "changes: the change must show for A", file: WRITES, find: "if (isSuccess(asB) && !markerFoundAfterA) {", replace: "if (false) {" },
];
