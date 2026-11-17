// The slice of the Cloudflare D1 API this Worker uses, so no workers-types dependency is needed and
// tests can hand in a real local D1 (SPEC §7).
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}

export interface D1 {
  prepare(sql: string): D1Statement;
  /** One atomic transaction: any failing statement rolls back all of them. */
  batch(statements: D1Statement[]): Promise<unknown[]>;
}
