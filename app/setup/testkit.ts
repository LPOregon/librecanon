import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { cf, type Cf } from "./cf";
import type { Pkg } from "./database";
import { fakeCloudflare } from "./fake";

// Shared fixtures of the setup tests.

export const STEPS = [
  { id: "0001-first", sql: ["CREATE TABLE a (x TEXT)", "ALTER TABLE a ADD COLUMN y TEXT"] },
  { id: "0002-second", sql: ["CREATE TABLE b (x TEXT)"] },
];
export const BASE = "base-0123456789abcdef";
export const RELEASES = "https://example.org/releases/latest/download/";
export const EMAIL = "ADMIN@EXAMPLE.ORG";
export const TEAM = "https://team.cloudflareaccess.com";

const SCHEMA = readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8");

export const pkg = (version = "v1.2.3", steps: unknown = STEPS): Pkg => ({
  engine: {
    version,
    compatibility_date: "2030-01-02",
    compatibility_flags: [],
    run_worker_first: ["/api/*"],
    releases: RELEASES,
    base: BASE,
    steps: STEPS.map((s) => s.id),
  },
  schema: SCHEMA,
  steps: JSON.stringify(steps),
});

export function world(opts: Parameters<typeof fakeCloudflare>[0] = {}): ReturnType<typeof fakeCloudflare> & { c: Cf } {
  const fake = fakeCloudflare(opts);
  return { ...fake, c: cf("acct", fake.state.token, fake.fetch) };
}

/** Awaits `action` and expects an Error whose message holds `words`; answers the message. */
export async function refused(action: Promise<unknown>, words: string): Promise<string> {
  const error = await action.then(
    () => null,
    (e: Error) => e,
  );
  expect(error, `must refuse: ${words}`).not.toBeNull();
  expect(error!.message).toContain(words);
  return error!.message;
}

/** Every request that is not a read (a SELECT through D1's query endpoint is one), in order. */
export const writes = (fake: ReturnType<typeof fakeCloudflare>) =>
  fake.state.requests.filter(
    (r) => r.method !== "GET" && !/^\s*SELECT\b/i.test(String((r.body as { sql?: string } | undefined)?.sql ?? "")),
  );
