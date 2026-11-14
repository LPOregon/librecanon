/** Print an ISO date or date-time as day, short month, year; pass anything else through. */
export function fmtDate(iso: string): string {
  if (!iso) return iso;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
}
