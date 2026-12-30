/** The words used everywhere: A is the person whose data must stay private, B is the other person, N is a signed-out visitor. */
export type Who = "a" | "b" | "n";

export interface HttpRequest {
  method: string;
  url: string;
  /** Header names are lower case. Cookies are never kept here, they live in the session. */
  headers: Record<string, string>;
  body: Buffer | null;
}

export interface HttpResponse {
  /** 0 means the request never got an answer. */
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  /** True when the body was longer than the limit and only the start was kept. */
  truncated?: boolean;
}

export interface Exchange {
  request: HttpRequest;
  response: HttpResponse;
  /** The page that was open when the request was sent. */
  page?: string;
  /** What the browser wanted it for: document, xhr, fetch, image and so on. */
  resourceType?: string;
}

export interface Person {
  email: string;
  /** Known user ids. Found in the profile answer or session token, or set in the config. */
  ids: string[];
  /** A short text that only this person has saved in the app. */
  secret?: string;
}
