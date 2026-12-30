import type { PracticeUser } from "../leaky-notes/server.mjs";
export const PEOPLE: Record<"ananya" | "bilal", Omit<PracticeUser, "id"> & { id: string }>;
export const PUBLIC_KEY: string;
export interface TokenApp {
  url: string;
  apiUrl: string;
  log: { method: string; url: string; userId: string | null }[];
  /** Every token handed out, so a test can prove that none is written anywhere. */
  issued: string[];
  endSessions(userId: string): void;
  close(): Promise<unknown>;
}
export function startLeakyTokens(options?: { fixed?: boolean; tokenSeconds?: number; port?: number; apiPort?: number }): Promise<TokenApp>;
