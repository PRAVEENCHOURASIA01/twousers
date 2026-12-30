export interface Edit {
  file: string;
  before: string;
  after: string;
}

export interface Suggestion {
  explanation: string;
  edits: Edit[];
}

/** The form the AI must answer in. Finding and replacing exact text is far more reliable than a diff written by an AI. */
export const SUGGESTION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["explanation", "edits"],
  properties: {
    explanation: { type: "string", description: "What is wrong and what the change does, in plain English, at most 120 words." },
    edits: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["file", "before", "after"],
        properties: {
          file: { type: "string", description: "The file name exactly as given." },
          before: { type: "string", description: "Text copied exactly from that file, long enough to appear only once." },
          after: { type: "string", description: "What replaces it." },
        },
      },
    },
  },
} as const;

/** Reads the AI's answer. It is untrusted, so everything that doesn't have the agreed form is refused. */
export function parseSuggestion(answer: string): Suggestion | null {
  const start = answer.indexOf("{");
  const end = answer.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  let value: unknown;
  try {
    value = JSON.parse(answer.slice(start, end + 1));
  } catch {
    return null;
  }
  const { explanation, edits } = (value ?? {}) as Partial<Suggestion>;
  if (typeof explanation !== "string" || !Array.isArray(edits)) return null;
  const good = edits.every((edit) => edit !== null && typeof edit === "object" && typeof edit.file === "string" && typeof edit.before === "string" && typeof edit.after === "string");
  return good ? { explanation, edits: edits.map(({ file, before, after }) => ({ file, before, after })) } : null;
}

export interface Patched {
  /** New contents of the files that change. */
  files: Map<string, string>;
  /** Edits that don't fit the code, with the reason. */
  refused: string[];
}

/** Works out the new contents. Only files that were sent may change, and every edit must match exactly one place. */
export function applyEdits(edits: Edit[], sent: ReadonlyMap<string, string>): Patched {
  const files = new Map<string, string>();
  const refused: string[] = [];
  for (const { file, before, after } of edits) {
    const text = files.get(file) ?? sent.get(file);
    if (text === undefined) refused.push(`${file}: this file wasn't part of the question.`);
    else if (before === "" || text.split(before).length !== 2) refused.push(`${file}: the text to replace ${text.includes(before) && before !== "" ? "appears more than once" : "isn't in the file"}.`);
    else if (before !== after) files.set(file, text.replace(before, () => after));
  }
  return { files, refused };
}

/** A normal diff that `git apply` understands. */
export function unifiedDiff(file: string, before: string, after: string, context = 3): string {
  const [old, now] = [lines(before), lines(after)];
  const changes = compare(old, now);
  const hunks: string[] = [];
  for (let i = 0; i < changes.length; ) {
    if (changes[i]!.kind === " ") {
      i++;
      continue;
    }
    // A hunk runs until there are more unchanged lines than the context on both sides needs.
    let end = i;
    for (let j = i; j < changes.length && j - end <= context * 2; j++) if (changes[j]!.kind !== " ") end = j;
    const part = changes.slice(Math.max(0, i - context), end + context + 1);
    const first = part[0]!;
    const count = (kinds: string) => part.filter(({ kind }) => kinds.includes(kind)).length;
    const [removed, added] = [count(" -"), count(" +")];
    hunks.push(`@@ -${removed === 0 ? first.old : first.old + 1},${removed} +${added === 0 ? first.now : first.now + 1},${added} @@\n${part.map(({ kind, text }) => `${kind}${text.endsWith("\n") ? text : `${text}\n\\ No newline at end of file\n`}`).join("")}`);
    i = end + context + 1;
  }
  return hunks.length ? `--- a/${file}\n+++ b/${file}\n${hunks.join("")}` : "";
}

const lines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

interface Change {
  kind: " " | "-" | "+";
  text: string;
  /** Line numbers before this line, counted from 0. */
  old: number;
  now: number;
}

/** The shortest list of removed and added lines, found with a longest common subsequence. */
function compare(old: string[], now: string[]): Change[] {
  let start = 0;
  while (start < old.length && start < now.length && old[start] === now[start]) start++;
  let endOld = old.length;
  let endNow = now.length;
  while (endOld > start && endNow > start && old[endOld - 1] === now[endNow - 1]) endOld--, endNow--;

  const [rows, columns] = [endOld - start, endNow - start];
  const table = Array.from({ length: rows + 1 }, () => new Uint32Array(columns + 1));
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = columns - 1; j >= 0; j--) table[i]![j] = old[start + i] === now[start + j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  }
  const changes: Change[] = [];
  let [i, j] = [0, 0];
  const add = (kind: Change["kind"], text: string) => void changes.push({ kind, text, old: i, now: j });
  while (i < old.length || j < now.length) {
    const [row, column] = [i - start, j - start];
    const [oldLeft, nowLeft] = [i < endOld, j < endNow];
    // A line from the middle must never be paired with one from the equal end, or the two sides stop lining up.
    if (oldLeft === nowLeft && old[i] === now[j]) add(" ", old[i]!), i++, j++;
    else if (oldLeft && (!nowLeft || table[row + 1]![column]! >= table[row]![column + 1]!)) add("-", old[i]!), i++;
    else add("+", now[j]!), j++;
  }
  return changes;
}
