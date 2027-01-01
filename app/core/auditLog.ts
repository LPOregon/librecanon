// The admin log's fixed words (SPEC §7, §10, §20): the actions it records and what each reads as. Shared by the Worker and Admin.
import { fmtLocalDate } from "./format";
import { roleWords } from "./members";

/** Each action the log records, and what it reads as between who did it and who it was done to. */
export const AUDIT_ACTIONS = {
  add: "added",
  remove: "removed",
  "set-role": "changed the role of",
  "set-admin": "changed the admin right of",
  rename: "renamed",
  "re-address": "changed the address of",
  reveal: "looked up the address of",
  "clear-set": "removed every committee role",
  settings: "changed the instance settings",
  "committee-settings": "changed the committee settings",
  "report-order": "changed the report order",
  "meeting-order": "changed the meeting order",
  "review-settings": "changed the machine review settings",
  "import-set": "imported a set",
  "import-document": "imported an adopted text",
  "delete-set": "deleted a set",
  "new-term": "started a new term",
  restore: "restored a backup",
} as const;
export type AuditAction = keyof typeof AUDIT_ACTIONS;
/** A row as Admin reads it (`GET /api/admin/log`): names, never ids or anything taken from an address. */
export type AuditRow = { uid: string; at: string; actor: string; action: AuditAction; target?: string; set?: string; detail?: string };

/** Days the log is kept when the site sets no period of its own, and the fewest and most it may set (SPEC §10). */
const KEEP_DAYS = 180;
const FEWEST_DAYS = 30;
const MOST_DAYS = 3650;

/** The period the site's `AUDIT_LOG_DAYS` names, in whole days, if it names one. It is a number when the variable was added as JSON. */
export function namedDays(raw: unknown): number | undefined {
  const text = String(raw ?? "").trim();
  const days = /^\d+$/.test(text) ? Number(text) : 0;
  return days >= FEWEST_DAYS && days <= MOST_DAYS ? days : undefined;
}

/** The period in force: anything that names none reads as the default, never as keep nothing. */
export const retentionDays = (raw: unknown): number => namedDays(raw) ?? KEEP_DAYS;

/** The time of the oldest row still kept, written as the log writes a time. */
export const keptSince = (now: number, days: number): string => new Date(now - days * 86_400_000).toISOString();

/** In UTF-16 units. A rename's detail is the longest: `to ` and 100 characters that may each take two. */
export const MAX_DETAIL = 210;

/** `parts` as one detail that fits: those that do not are counted, never cut mid-name. */
export function listed(parts: readonly string[]): string {
  let text = parts.join(", ");
  for (let kept = parts.length - 1; text.length > MAX_DETAIL && kept > 0; kept--)
    text = [...parts.slice(0, kept), `and ${parts.length - kept} more`].join(", ");
  return text.length > MAX_DETAIL && parts.length > 1 ? parts[0]! : text;
}

/** What a setting's name in a stored detail is called on screen. */
const FIELD_WORDS: Record<string, string> = {
  visibility: "visibility",
  easterEggs: "Easter eggs",
  organization: "organization",
  branding: "branding",
  minorityReport: "minority reports",
  cycle: "cycle",
  convention: "adopting meeting",
  committee_rules: "committee rules",
  model: "model",
  instructions: "instructions",
  mode: "mode",
  hourlyLimit: "hourly limit",
  personHourlyLimit: "hourly limit per person",
};
const role = (token: string) => roleWords(token)?.label ?? token;

/**
 * A row's stored detail in words for a person (DESIGN §10): no role tokens, field names or document ids. `title` gives a document's title, when
 * the set still has it.
 */
export function detailWords(action: AuditAction, detail: string, title: (doc: string) => string | undefined): string {
  const parts = detail.split(", ");
  const each = (word: (part: string) => string) => parts.map(word).join(", ");
  switch (action) {
    case "add":
      return each((p) => (p.startsWith("role ") ? role(p.slice(5)) : p === "founding" ? "may import a set" : p));
    case "remove":
      return each((p) => (p === "whole instance" ? "from the whole site" : role(p.replace(/^role /, ""))));
    case "set-role": {
      const [from, to] = detail.split(" to ");
      return to === undefined ? `first role: ${role(detail.replace(/^first role /, ""))}` : `${role(from!)} to ${role(to)}`;
    }
    case "settings":
    case "committee-settings":
    case "review-settings":
      return each((p) => {
        if (p === "enabled on" || p === "enabled off") return `turned ${p.slice(8)}`;
        const [name = "", ...rest] = p.split(" ");
        return Object.hasOwn(FIELD_WORDS, name) ? [FIELD_WORDS[name], ...rest].join(" ") : p;
      });
    // The words that are not document ids hold a space, so no id reads as one of them.
    case "import-set":
      return each((p) =>
        p === "the configuration"
          ? "configuration"
          : p === "no change"
            ? "nothing changed"
            : p === "founding chair"
              ? "became its chair"
              : (title(p) ?? p),
      );
    case "import-document":
      return title(detail) ?? detail;
    // The years, then what else the close changed.
    case "new-term":
      return each((p) => (p === "convention" || p === "committee_rules" ? FIELD_WORDS[p]! : p));
    case "restore":
      return `backup of ${fmtLocalDate(detail, true)}`;
    default:
      return detail;
  }
}
