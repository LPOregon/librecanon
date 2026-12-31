// The arithmetic of recording a decision's vote: what a typed count may be and what the Worker is sent (SPEC §5). Pure.
export type VoteManner = "" | "consensus" | "tally" | "roll" | "consent";

export type Counts = { yes: string; no: string; abs: string };

const whole = (v: string) => /^\d+$/.test(v.trim());

/** Why a typed count is not acceptable, or null: blank is fine unless a count is needed and the person has touched the form. */
export const countReason = (v: string, needed: boolean, touched: boolean): string | null =>
  v.trim() === "" ? (needed && touched ? "Enter a whole number." : null) : whole(v) ? null : "Use a whole number, such as 7.";

/** A count needs yes and no as whole numbers; abstain left blank is 0. */
export const countOk = (c: Counts) => whole(c.yes) && whole(c.no) && (c.abs.trim() === "" || whole(c.abs));

/** A vote with no votes cast is not a vote: a count of zeros, or a roll of only "absent", states no manner. The Worker refuses it too. */
export const noVotes = (manner: VoteManner, c: Counts, roll: Array<{ vote: string }>): boolean =>
  manner === "tally"
    ? countOk(c) && Number(c.yes) + Number(c.no) + (c.abs.trim() === "" ? 0 : Number(c.abs)) === 0
    : manner === "roll" && roll.every((r) => r.vote === "absent");

/** Why a recorded date is not acceptable, or null. A form where the date is optional checks for empty itself. */
export const dateProblem = (date: string, today: string): string | null =>
  date < "2000-01-01" || date > today || date.length !== 10 ? "must be between 2000-01-01 and today" : null;

/** Why a hold-over's day is not acceptable, or null. The agenda takes every open item, so holding one over to the same day would only say it was put off. */
export const holdProblem = (until: string, today: string): string | null =>
  !until ? "Say until when." : until <= today ? "Hold over to a later day. Every open item is already on the next meeting's list." : null;

/** The last result recorded here, in memory only: whose browser session it was, and the day it was recorded, which its own date need not be. */
export type LastResult = { owner: string; set: string; day: string; manner: "consent" | "consensus" | "tally"; ballot: string };
/** The last result as an offer for the next: its manner and where it was decided, only to the same person, in the same set, on the same day. */
export const lastFor = (last: LastResult | null, owner: string | undefined, set: string, today: string): LastResult | null =>
  last && last.owner === owner && last.set === set && last.day === today ? last : null;

/** One manner per decision: a reported consensus, a count, a roll call or unanimous consent, never two (SPEC §5). */
export const voteCount = <R>(manner: VoteManner, c: Counts, roll: R[]) =>
  manner === "consensus"
    ? { consensus: true }
    : manner === "consent"
      ? { withoutObjection: true }
      : manner === "roll"
        ? { roll }
        : { tally: { yes: Number(c.yes), no: Number(c.no), abstain: c.abs.trim() === "" ? 0 : Number(c.abs) } };
