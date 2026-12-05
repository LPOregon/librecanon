/** Print an ISO date or date-time as day, short month, year; pass anything else through. */
export function fmtDate(iso: string): string {
  if (!iso) return iso;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
}

/** Keep calendar dates as recorded, and show timestamps in the reader's timezone. */
export function fmtLocalDate(iso: string, time = false): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return iso;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", ...(time && { timeStyle: "short" }) }).format(new Date(iso));
}

/** Full UTC date and time for a `title` tooltip; anything unparseable passes through. */
export function fmtDateTime(iso: string): string {
  const t = Date.parse(iso);
  if (!iso || Number.isNaN(t)) return iso;
  return `${fmtDate(iso)}, ${new Date(t).toISOString().slice(11, 16)} UTC`;
}

const SKEW_MS = 5 * 60_000; // the server stamps `createdAt`; a client clock a little behind must not push a fresh comment to a date

/**
 * Relative text for the last week only (DESIGN §10); older, far-future or unparseable times print the date.
 * shortcut: computed at render and never ticks, so a page left open keeps "just now"; upgrade with a minute clock store if that matters.
 */
export function fmtRelative(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (!iso || Number.isNaN(t) || t > now + SKEW_MS) return fmtDate(iso);
  const mins = Math.max(0, Math.floor((now - t) / 60000));
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"} ago`;
  if (mins < 1) return "just now";
  if (mins < 60) return unit(mins, "minute");
  if (mins < 1440) return unit(Math.floor(mins / 60), "hour");
  if (mins < 10080) return unit(Math.floor(mins / 1440), "day");
  return fmtDate(iso);
}
