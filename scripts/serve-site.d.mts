export function serveSite(port?: number): Promise<{ url: string; close(): void }>;
