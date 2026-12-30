export interface PracticeUser { id: number; name: string; email: string; password: string; secret: string }
export const USERS: { ananya: PracticeUser; bilal: PracticeUser };
export interface LoggedRequest { method: string; url: string; userId: number | null; body: Record<string, unknown> }
export interface PracticeApp {
  url: string;
  data: { notes: { id: number; userId: number; title: string; text: string }[]; tasks: { id: number; userId: number; title: string }[] };
  log: LoggedRequest[];
  sessions: Map<string, number>;
  endSessions(userId: number): void;
  close(): Promise<void>;
}
export function startLeakyNotes(options?: { port?: number; fixed?: boolean; holes?: { addRoutes: unknown } }): Promise<PracticeApp>;
