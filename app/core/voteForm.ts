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

/** One manner per decision: a reported consensus, a count, a roll call or unanimous consent, never two (SPEC §5). */
export const voteCount = <R>(manner: VoteManner, c: Counts, roll: R[]) =>
  manner === "consensus"
    ? { consensus: true }
    : manner === "consent"
      ? { withoutObjection: true }
      : manner === "roll"
        ? { roll }
        : { tally: { yes: Number(c.yes), no: Number(c.no), abstain: c.abs.trim() === "" ? 0 : Number(c.abs) } };
