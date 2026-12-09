// The Access sign-in list's operational row (SPEC §10): a lease so only one request at a time reads and rewrites the policy (Cloudflare's
// policy PUT has no version check), and a marker that the list may be out of step with the members tables. Neither holds an address or a
// fingerprint, and neither is backed up.
import type { D1, D1Statement } from "./d1";

/** Four Access calls at 10 s each, plus D1. D1 calls have no timeout, so a hung D1 can outlive it (accepted, SPEC §10). */
export const LEASE_MS = 60_000;
export type DriftStep = "remove" | "tidy" | "held" | "missing" | "restore";
const STEPS: readonly string[] = ["remove", "tidy", "held", "missing", "restore"];

/** Every stored time has the same shape (milliseconds and `Z`), so string order is time order. */
const iso = (t: string | number) => new Date(t).toISOString();

/** True when `holder` now holds the lease: it was free or its time ran out. */
export async function acquireLease(db: D1, holder: string, now: string): Promise<boolean> {
  const at = iso(now);
  const got = await db
    .prepare(
      "UPDATE sign_in_state SET lease_holder = ?, lease_until = ? WHERE id = 1 AND (lease_holder IS NULL OR lease_until <= ?) RETURNING id",
    )
    .bind(holder, iso(Date.parse(at) + LEASE_MS), at)
    .first();
  return got !== null;
}

export async function releaseLease(db: D1, holder: string): Promise<void> {
  await db.prepare("UPDATE sign_in_state SET lease_holder = NULL, lease_until = NULL WHERE id = 1 AND lease_holder = ?").bind(holder).run();
}

/**
 * Runs `work` holding the lease (`clock` is read when it is taken), or answers "busy" without running it. The lease is let go however `work` ends; a release that fails is
 * logged with a fixed line and never turns a finished change into a failure (the time running out frees it).
 */
export async function withLease<T>(db: D1, clock: () => string, work: () => Promise<T>): Promise<T | "busy"> {
  const holder = crypto.randomUUID();
  if (!(await acquireLease(db, holder, clock()))) return "busy"; // timed from here, not from the start of the request
  try {
    return await work();
  } finally {
    await releaseLease(db, holder).catch(() => console.error("sign-in lease not released"));
  }
}

/** The marker as a statement, for a batch that changes the members tables (a restore). Keeps the first `since`. */
export function markDriftStatement(db: D1, step: DriftStep, now: string): D1Statement {
  return db.prepare("UPDATE sign_in_state SET drift_step = ?, drift_since = coalesce(drift_since, ?) WHERE id = 1").bind(step, iso(now));
}

export async function markDrift(db: D1, step: DriftStep, now: string): Promise<void> {
  await markDriftStatement(db, step, now).run();
}

export async function clearDrift(db: D1): Promise<void> {
  await db.prepare("UPDATE sign_in_state SET drift_step = NULL, drift_since = NULL WHERE id = 1").run();
}

/** The marker's row, for a read batch; `driftOf` turns its first result into the marker. */
export const driftStatement = (db: D1): D1Statement =>
  db.prepare("SELECT drift_since AS since, drift_step AS step FROM sign_in_state WHERE id = 1");
export const driftOf = (r: Record<string, unknown> | null | undefined): { since: string; step: DriftStep } | null =>
  typeof r?.["since"] === "string" && typeof r["step"] === "string" && STEPS.includes(r["step"])
    ? { since: r["since"], step: r["step"] as DriftStep }
    : null;

export async function readDrift(db: D1): Promise<{ since: string; step: DriftStep } | null> {
  return driftOf(await driftStatement(db).first());
}
