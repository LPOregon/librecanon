const DAY = { day: "numeric", month: "short", year: "numeric" } as const;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** The instance's time zone as an `Intl` option (SPEC §5 Dates); empty while none is set, which is the reader's own. Days follow it; times of day never do. */
let inZone: { timeZone?: string } = {};

export function knownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Set from each snapshot held (`state.ts`). A zone this browser does not know counts as none: every page must still draw. */
export function setZone(zone?: string): void {
  inZone = zone && knownZone(zone) ? { timeZone: zone } : {};
}

/** The calendar day (YYYY-MM-DD) a moment falls on in the instance's zone; a calendar date is its own day. */
export function dayOf(at: string | Date): string {
  if (typeof at === "string" && DATE_ONLY.test(at)) return at;
  const part = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { year: "numeric", month: "2-digit", day: "2-digit", ...inZone })
      .formatToParts(new Date(at))
      .map((p) => [p.type, p.value]),
  );
  return `${part["year"]}-${part["month"]}-${part["day"]}`;
}

/** The day every "today" on a screen and every date written on a record means. */
export const today = (): string => dayOf(new Date());

/** `n` days after a calendar day. Counted in UTC, so a clock change cannot skip one. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** A time of day on the reader's own clock, "19:42". */
export const fmtTime = (iso: string): string =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

/** Print an ISO date as day, short month, year; a calendar date stays as recorded, a timestamp shows its day in the instance's zone; anything else passes through. */
export function fmtDate(iso: string): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return iso;
  return new Intl.DateTimeFormat("en-GB", { ...DAY, ...(DATE_ONLY.test(iso) ? { timeZone: "UTC" } : inZone) }).format(new Date(iso));
}

/** Keep calendar dates as recorded; a timestamp shows its day in the instance's zone, or with `time` its day and time on the reader's clock. */
export function fmtLocalDate(iso: string, time = false): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return iso;
  if (DATE_ONLY.test(iso)) return iso;
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", ...(time ? { timeStyle: "short" } : inZone) }).format(new Date(iso));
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
    .replace(/\b(Art|Sec|SEC)\. /g, "$1.\u00a0")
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

/** The set's convention while it is still ahead (today counts, unless another day is given); null when none is set or it has passed. */
export function upcomingConvention(config: Record<string, unknown>, day = today()): { name: string; date: string } | null {
  const conv = config["convention"] as { name?: string; date?: string } | undefined;
  if (!conv?.name || !conv.date || conv.date < day) return null;
  return { name: conv.name, date: conv.date };
}

/** A meeting's name inside a sentence: "the Annual Members' Meeting", "the 2099 convention". */
const theMeeting = (name: string): string => (/^(?:the|an?|our)\s/i.test(name) ? name : `the ${name}`);

/** Where the committee's recommendations go, above the list; "" with no convention ahead. */
export function goToLine(config: Record<string, unknown>, day?: string): string {
  const conv = upcomingConvention(config, day);
  return conv ? `The committee’s recommendations go to ${theMeeting(conv.name)} on ${fmtDate(conv.date)}.` : "";
}

/** What comes next for a proposal the committee has not decided; "" with no convention ahead. */
export function nextStepLine(config: Record<string, unknown>, day?: string): string {
  const conv = upcomingConvention(config, day);
  return conv ? `Next: the committee decides, then it can go to ${theMeeting(conv.name)} on ${fmtDate(conv.date)}.` : "";
}

/** Whose record a printed page or download is: organization, set name and the convention it goes to, each only when known and not repeated. */
export function recordHeader(organization: string | undefined, config: { name: string } & Record<string, unknown>): string {
  const conv = upcomingConvention(config);
  return [...new Set([organization, config.name, conv && `${conv.name}, ${fmtDate(conv.date)}`].filter(Boolean))].join(" · ");
}

/** The first `max` characters, never half of a pair. */
export const cutText = (text: string, max: number): string => text.slice(0, max).replace(/[\ud800-\udbff]$/, "");
