import type { HttpRequest } from "./types.js";

export interface GraphqlOperation {
  type: "query" | "mutation" | "subscription";
  name: string | null;
  /** The fields asked for at the top level, such as `history`. */
  fields: string[];
}

const ALLOWED_KEYS = new Set(["query", "variables", "operationName", "extensions", "id"]);

/**
 * Lists every GraphQL operation in a request, or returns null when it isn't clearly GraphQL.
 * It looks at the address as well as the body, because many servers let `?query=` in the address win.
 */
export function graphqlOperations(request: HttpRequest): GraphqlOperation[] | null {
  const documents: string[] = [];
  const inAddress = new URL(request.url).searchParams.getAll("query").filter((text) => parseGraphql(text) !== null);
  documents.push(...inAddress);

  if (request.method === "POST") {
    const fromBody = documentsInBody(request);
    if (fromBody === null) return null;
    documents.push(...fromBody);
  }
  if (documents.length === 0) return null;

  const operations: GraphqlOperation[] = [];
  for (const text of documents) {
    const parsed = parseGraphql(text);
    if (parsed === null) return null;
    operations.push(...parsed);
  }
  return operations;
}

function documentsInBody(request: HttpRequest): string[] | null {
  const type = request.headers["content-type"] ?? "";
  const text = request.body?.toString("utf8") ?? "";
  if (type.includes("application/graphql") && !type.includes("json")) return [text];
  if (type.includes("application/x-www-form-urlencoded")) return new URLSearchParams(text).getAll("query");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const items = Array.isArray(value) ? value : [value];
  if (items.length === 0) return null;
  const documents: string[] = [];
  for (const item of items) {
    if (item === null || typeof item !== "object") return null;
    if (typeof item.query !== "string" || !Object.keys(item).every((key) => ALLOWED_KEYS.has(key))) return null;
    documents.push(item.query);
  }
  return documents;
}

/** Reads the operations of a GraphQL document. Returns null for anything that isn't valid enough to be sure about. */
export function parseGraphql(document: string): GraphqlOperation[] | null {
  const tokens = tokenize(document);
  if (tokens === null) return null;
  const operations: GraphqlOperation[] = [];
  let i = 0;
  while (i < tokens.length) {
    const start = tokens[i]!;
    let type: GraphqlOperation["type"] | "fragment" = "query";
    let name: string | null = null;
    if (start !== "{") {
      if (start !== "query" && start !== "mutation" && start !== "subscription" && start !== "fragment") return null;
      type = start;
      i++;
      if (/^\w+$/.test(tokens[i] ?? "")) name = tokens[i++]!;
      while (i < tokens.length && tokens[i] !== "{") {
        // Skip variables, `on Type` and directives. Object defaults inside ( ) may contain braces.
        if (tokens[i] === "(") {
          const end = closing(tokens, i);
          if (end === -1) return null;
          i = end;
        }
        i++;
      }
    }
    if (tokens[i] !== "{") return null;
    const end = closing(tokens, i);
    if (end === -1) return null;
    if (type !== "fragment") operations.push({ type, name, fields: topLevelFields(tokens.slice(i + 1, end)) });
    i = end + 1;
  }
  return operations.length ? operations : null;
}

function topLevelFields(tokens: string[]): string[] {
  const fields: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token === "{" || token === "(" || token === "[") i = closing(tokens, i);
    else if (token === "...") i++;
    else if (token === "@") i++;
    else if (/^\w+$/.test(token)) {
      if (tokens[i + 1] === ":") i += 2; // alias: field
      fields.push(tokens[i] ?? token);
    }
  }
  return fields;
}

function closing(tokens: string[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (/^[{([]$/.test(tokens[i]!)) depth++;
    if (/^[})\]]$/.test(tokens[i]!) && --depth === 0) return i;
  }
  return -1;
}

function tokenize(text: string): string[] | null {
  const pattern = /\s+|,|\uFEFF|#[^\n\r]*|"""(?:\\"""|[^])*?"""|"(?:\\.|[^"\\\n])*"|\.\.\.|[\w]+|[{}()[\]:=!|&$@]|-?\d[\d.eE+-]*/y;
  const tokens: string[] = [];
  while (pattern.lastIndex < text.length) {
    const match = pattern.exec(text);
    if (!match) return null;
    const token = match[0];
    if (/^(\s|,|\uFEFF|#)/.test(token)) continue;
    tokens.push(token.startsWith('"') ? '""' : token);
  }
  return tokens;
}
