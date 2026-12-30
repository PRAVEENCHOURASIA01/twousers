import { USERS, type PracticeUser } from "../../practice/leaky-notes/server.mjs";

/** A plain HTTP client for one person, used to check the practice app without TwoUsers. */
export async function person(url: string, user?: PracticeUser) {
  let cookie = "";
  if (user) {
    const answer = await fetch(`${url}/login`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email: user.email, password: user.password }),
    });
    cookie = answer.headers.get("set-cookie")!.split(";")[0]!;
  }
  const send = async (method: string, path: string, body?: unknown) => {
    const answer = await fetch(url + path, {
      method,
      redirect: "manual",
      headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: answer.status, type: answer.headers.get("content-type") ?? "", text: Buffer.from(await answer.arrayBuffer()).toString("latin1") };
  };
  return {
    cookie,
    get: (path: string) => send("GET", path),
    patch: (path: string, body: unknown) => send("PATCH", path, body),
    history: (id: string) => send("POST", "/graphql", { query: "query($id: ID!) { history(id: $id) { version text } }", variables: { id } }),
  };
}

export const { ananya, bilal } = USERS;
