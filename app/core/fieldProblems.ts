// Which form field a Worker refusal is about, and why, in plain words (DESIGN §7 field rules). The Worker's `problems` are strings
// that name a key (`organization.url is not valid`, `cycle must be …`); each form's mapper turns them into `{ field id: reason }` so a
// screen can mark the field and put the reason beside it. A problem that names no field is simply not in the result: the screen still
// lists it. Pure: no Svelte, no DOM.

export type FieldErrors = Record<string, string>;

const ONE_LINE = (max: number) => `Use one line of 1 to ${max} characters, without < or >.`;

/** The instance settings form: the field ids are the ones Admin gives its inputs. */
const SETTINGS: Record<string, [id: string, reason: string]> = {
  "organization.name": ["org-name", ONE_LINE(100)],
  "organization.short": ["org-short", ONE_LINE(20)],
  "organization.url": ["org-url", "Use a full web address starting with https:// (or http://), with no username or password."],
  "organization.timeZone": ["org-zone", "Choose a time zone from the list."],
  "branding.title": ["brand-title", ONE_LINE(100)],
  "branding.accent": ["brand-accent", "Use a colour written as # and six digits, such as #fed000."],
  "branding.logo": ["brand-logo", "Use a path on this site, such as /logo.svg (not under /api/)."],
  "minorityReport.minSigners": ["min-signers", "Use a whole number from 1 to 100."],
  "minorityReport.basis": ["min-basis", ONE_LINE(200)],
};

export function settingsFieldErrors(problems: readonly string[]): FieldErrors {
  const out: FieldErrors = {};
  for (const p of problems) {
    const hit = SETTINGS[p.replace(/ is not valid$/, "")];
    if (hit && !(hit[0] in out)) out[hit[0]] = hit[1];
  }
  return out;
}

const RULE_REASON: Record<string, string> = {
  label: "Say what the rule is, in one line.",
  detail: "Use one line of text, at most 1000 characters.",
  basis: "Use one line of text, at most 1000 characters.",
};

/** The committee settings form (cycle, convention, the two guidance rules). The convention's two fields are told apart by what was typed. */
export function committeeFieldErrors(problems: readonly string[], typed: { convName: string; convDate: string }): FieldErrors {
  const out: FieldErrors = {};
  const put = (id: string, reason: string) => void (id in out || (out[id] = reason));
  for (const p of problems) {
    if (/^cycle must/.test(p)) put("committee-cycle", 'Enter the cycle on one line, such as "2027".');
    else if (/^convention must/.test(p)) {
      if (!typed.convName.trim()) put("committee-conv-name", "Give the meeting a name, or clear the date as well.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(typed.convDate)) put("committee-conv-date", "Choose the meeting's date, or clear the name as well.");
      if (typed.convName.trim() && /^\d{4}-\d{2}-\d{2}$/.test(typed.convDate)) put("committee-conv-date", "Choose a valid date.");
    } else {
      const m = /^committee_rules\.(quorum|recommendation)\.(label|detail|basis)( is required)?/.exec(p);
      if (m)
        put(
          `rule-${m[1]}-${m[2]}`,
          m[3] ? "Say where the rule comes from: the bylaws or the parliamentary authority." : RULE_REASON[m[2]!]!,
        );
    }
  }
  return out;
}
