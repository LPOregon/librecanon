const DAY = { day: "numeric", month: "short", year: "numeric" } as const;

/** Print an ISO date as day, short month, year; a calendar date stays as recorded, a timestamp shows in the reader's timezone; anything else passes through. */
export function fmtDate(iso: string): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return iso;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return new Intl.DateTimeFormat("en-GB", { ...DAY, ...(dateOnly && { timeZone: "UTC" }) }).format(new Date(iso));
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
  return `${new Intl.DateTimeFormat("en-GB", { ...DAY, timeZone: "UTC" }).format(new Date(t))}, ${new Date(t).toISOString().slice(11, 16)} UTC`;
}

/** A dot between two facts, holding both, so no line of a screen starts with it (DESIGN §10). */
export const DOT = "\u00a0·\u00a0";

/** Words as a screen breaks them: a dot holds both sides, a date stays whole, "Art.", "§" and a heading word stay with their numbers. Not
 *  for files. */
export const unbroken = (text: string): string =>
  text
    .replaceAll(" · ", DOT)
    .replace(/(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec) (\d{4})/g, "$1\u00a0$2\u00a0$3")
    .replace(/\b(Art|Sec)\. /g, "$1.\u00a0")
    .replaceAll(" §", "\u00a0§")
    .replace(/\b([A-Z][a-z]+) (?=\d+\.\d)/g, "$1\u00a0") // "Policy 5.3"
    .replace(/(\d+) yes, (\d+) no, (\d+) abstain/g, "$1\u00a0yes,\u00a0$2\u00a0no,\u00a0$3\u00a0abstain");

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

/** The set's convention while it is still ahead (today counts; the reader's calendar unless a day is given); null when none is set or it has passed. */
export function upcomingConvention(
  config: Record<string, unknown>,
  today = new Date().toLocaleDateString("en-CA"),
): { name: string; date: string } | null {
  const conv = config["convention"] as { name?: string; date?: string } | undefined;
  if (!conv?.name || !conv.date || conv.date < today) return null;
  return { name: conv.name, date: conv.date };
}

/** A meeting's name inside a sentence: "the Annual Members' Meeting", "the 2099 convention". */
const theMeeting = (name: string): string => (/^(?:the|an?|our)\s/i.test(name) ? name : `the ${name}`);

/** Where the committee's recommendations go, above the list; "" with no convention ahead. */
export function goToLine(config: Record<string, unknown>, today?: string): string {
  const conv = upcomingConvention(config, today);
  return conv ? `The committee’s recommendations go to ${theMeeting(conv.name)} on ${fmtDate(conv.date)}.` : "";
}

/** What comes next for a proposal the committee has not decided; "" with no convention ahead. */
export function nextStepLine(config: Record<string, unknown>, today?: string): string {
  const conv = upcomingConvention(config, today);
  return conv ? `Next: the committee decides, then it can go to ${theMeeting(conv.name)} on ${fmtDate(conv.date)}.` : "";
}

/** Whose record a printed page or download is: organization, set name and the convention it goes to, each only when known and not repeated. */
export function recordHeader(organization: string | undefined, config: { name: string } & Record<string, unknown>): string {
  const conv = upcomingConvention(config);
  return [...new Set([organization, config.name, conv && `${conv.name}, ${fmtDate(conv.date)}`].filter(Boolean))].join(" · ");
}

/** The first `max` characters, never half of a pair. */
export const cutText = (text: string, max: number): string => text.slice(0, max).replace(/[\ud800-\udbff]$/, "");
