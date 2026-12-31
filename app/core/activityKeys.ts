// The browser's activity entries (SPEC §20): their key prefix, and what sign-out leaves of one. Apart from proposalActivity, which reads the session.
export const ACTIVITY_PREFIX = "librecanon:activity:";

/** What sign-out leaves of one activity entry, or a line already answered comes back at the next sign-in: what was pressed Done or left, the withdrawals already told, what each proposal looked like at the last look, and what was known of the set: the first visit's highest number, the role, the close and the texts told (without those the updated list is wrong afterwards). No names or wording, under the hashed owner. */
export function keptAtSignOut(key: string, value: string | null): string | null {
  if (key.endsWith(":ideas") || key.endsWith(":newest")) return value;
  try {
    const { mentions, left, gone, visit } = JSON.parse(value ?? "{}") as Record<string, unknown[] | undefined>;
    const kept = Object.fromEntries(Object.entries({ mentions, left, gone, visit }).filter(([, ids]) => ids?.length));
    return Object.keys(kept).length ? JSON.stringify(kept) : null;
  } catch {
    return null;
  }
}
