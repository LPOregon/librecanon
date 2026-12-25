// The browser's activity entries (SPEC §20): their key prefix, and what sign-out leaves of one. Apart from proposalActivity, which reads the session.
export const ACTIVITY_PREFIX = "librecanon:activity:";

/** What sign-out leaves of one activity entry: the mentions someone pressed Done on, which would otherwise wait again at the next sign-in. Ids (and, for adopted text, the time of the mention), under the hashed owner. */
export function keptAtSignOut(key: string, value: string | null): string | null {
  if (key.endsWith(":ideas")) return value;
  try {
    const { mentions } = JSON.parse(value ?? "{}") as { mentions?: unknown[] };
    return mentions?.length ? JSON.stringify({ mentions }) : null;
  } catch {
    return null;
  }
}
