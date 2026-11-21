# RONR compliance audit (2026-11-21)

Scope: `SPEC.md` (§5, §8–§11, §13, §15, §17–§19), the open and closed GitHub issues, `docs/superpowers/plans/`, and the
flows built so far (`app/worker/status.ts`, `lifecycle.ts`, `propose.ts`, `fold.ts`, `rebase.ts`, `app/src/core/deriveState.ts`,
`decision.ts`, `Proposal.svelte`, `Editor.svelte`, `Combine.svelte` Notice). Authority: RONR 12th ed., read from the book
(`/Users/mls/Downloads/ronr.pdf`), not from summaries. Paragraph numbers are the book's (`37:35` = §37, paragraph 35).

Rule used: where the book speaks, the app follows it. Where the organization's own rules differ, they win by configuration
(`basis`). Where the book is silent, the app rule stays **Provisional** and says so. Nothing is presented as RONR that is not.

## Corrected in this pass

| # | Where | What was wrong | RONR | Correction |
|---|---|---|---|---|
| R1 | `deriveState.ts`, SPEC §5/§8/§13, Reconsider sheet | A reconsideration returned the item to **Draft**: the author could freely edit or withdraw a motion the committee had already put to a vote. | 37:7, 37:19: adopting Reconsider puts the question before the body again "in the exact position it occupied the moment before it was voted on". 33:13: a stated motion belongs to the body. | Reconsider returns the item to **Under consideration** on the same bound wording, status back to the kind's default. Release to Draft is Return to drafting (committee permission, 33:13–19). |
| R2 | SPEC §5, Reconsider sheet | The committee's Reconsider conditions were not stated, so a chair could not tell what authorization to record. | 37:35: no time limit, any number of times; movable by any member who did not vote on the losing side (including an absentee); two-thirds to adopt unless every member who voted with the prevailing side is present or has had reasonable notice, else a majority. | Stated in SPEC §5 and on the sheet. Recorded in the note; the app still does not run the vote. |
| R3 | SPEC §5 table, `Editor.svelte`, `propose.ts` | A third-degree amendment was only warned about and the Worker allowed it (to depth 10). | 12:12: "An amendment of the third degree is not permitted." | The Worker refuses (`400 third-degree`); Amend is not offered on a secondary amendment; the editor says why. |
| R4 | `status.ts`, SPEC §5 | Two sibling amendments could be Under consideration at once, and a proposal could be decided while an amendment to it was Under consideration. | 12:13: one primary and one secondary pending at a time, any number in succession. 12:7: an amendment takes precedence over the motion it amends. | `409 sibling-considering` and `409 amendment-pending`, both guarded inside the transaction. |
| R5 | `lifecycle.ts`, SPEC §5/§10, Withdraw sheet | The chair could withdraw or restore another member's draft with no record of why. | 33:12: before the chair states the question the motion is its maker's property; 33:13: after, the body's. | Someone other than the author must give a note that the author asked; `400 note-required`. Provisional: the book gives no one but the maker power over an unstated motion (Opus review). |
| R6 | `decision.ts`, SPEC §5/§13/§15 | "Rule not configured": the app refused to show any quorum or vote default. The engine's authority is RONR, and RONR has defaults. | 40:5 and 50:21: committee quorum is a majority of its members unless the bylaws, the parent body or the establishing motion say otherwise; 50:16: the president, when ex officio, is not counted. 44:1: a majority vote is more than half the votes cast, abstentions and blanks excluded. 40:6: business without a quorum is null and void. 57:1(1) and 35:2(7): bylaw amendment without a rule needs notice and two-thirds, or a majority of the entire membership. | Guidance shows the RONR default labelled "RONR … (default)" until the organization configures its own (config wins). Still never computed from a tally. |
| R7 | SPEC §5, §17, §18 | "Majority proposal"; the minority report printed as part of the Committee Report; the Provisional note said "confirm against the book". | 51:64: the adopted report is "the committee report", never "the majority report". 51:2: a report contains only what the committee agreed. 51:65: a minority report is a privilege the assembly may accord, not a right. 51:66: its form ("The undersigned, a minority of the committee…"). 51:70: it is for information; it is acted on only by a motion to substitute it. | Wording fixed. The Report prints it in its own section headed as the signers' own views, "not a report of the committee", presented by leave of the convention. Provisional note now says the book was read and is silent (51:64–71). |
| R8 | SPEC §8/§18, #13, #26 | The Notice shows current and proposed text and a redline but no formal statement of the amendment. | 57:14: the notice is "formally worded" ("To amend Article IV, Section 2, by striking out…"); a parallel-column layout is acceptable only if the exact amendment is set out formally at the top. | Made an acceptance criterion of #26 (which rebuilds the Notice) and #13; SPEC §18 states it. Not built in this pass. |
| R9 | SPEC §5, §9, §17 | "Authorized email ballot" with no basis, and the national email-ballot practice listed without the RONR condition. | 9:30: business is validly transacted only at a properly called meeting with a quorum, except as the bylaws authorize. 9:34: deliberation in writing by e-mail is not a deliberative assembly. 9:35: a committee can meet electronically only if the bylaws (or, for a committee they do not establish, the parent's rule or motion) authorize it. 51:2: if a meeting is impractical, a report may contain what **every** member agreed to. | SPEC states the condition; the decision sheet reminds the recorder; the `ballot` field is a reference, never proof (as before). |
| R10 | SPEC §17 (v1.1) | Seating an alternate to vote presented as a feature. | 45:70: proxies are not allowed unless the bylaws provide; 45:56: absentee and e-mail voting likewise. | v1.1 item is conditional on an organization rule recorded with its `basis`; no engine default. |
| R11 | SPEC §5 | The tally's orientation for a negative outcome ("Not recommended 3–9–1") was undefined. | 10:12, 51:41: a question is put in the affirmative; a "yes" is a vote for the motion as put. | SPEC states it: the tally is the vote on the motion as put, so a lost motion to recommend reads yes < no. |

## Provisional (the book is silent or ambiguous), kept and labelled

- **Withdrawing a signature, a signer who leaves the committee, what a reconsidered decision does to a prepared minority report**: 51:64–71 read in full; silent. App rules stay as decided 2026-11-20.
- **`min_signers` default 1.** 51:64 speaks of "a group of committee members"; 51:66 is written in the plural ("The undersigned … their views"). The book sets no number. One signer is the app's reading. **Operator decision wanted:** keep 1, or default to 2.
- **Chair's Update (rebase) of another member's draft.** A mechanical re-basing onto moved adopted text, never a change of wording; the book has no counterpart because its texts do not move. Kept.
- **Division on demand** (27:10–11, 12:14): a series of amendments offered in one motion, or independent items in one proposal, can be separated by one member's demand. The app has no Divide action; the committee can reach the same result with Return to drafting, then Withdraw and new amendments. Not a rule the app contradicts. Tracked in a new issue.
- **Amend Something Previously Adopted** (35) after a decision is not modelled as such. The supported route is Reconsider, then amend and decide again, which is stricter than 35 (35:2(7): in a committee two-thirds, or a majority when every member who voted for the decision is present or notified) but reaches the same text. SPEC §5 now names it.

## Checked and compliant (citations added to SPEC)

- No seconding (49:21(2), applied to committees by 50:25; a parent can instruct a large committee otherwise, 50:26).
- Chair votes and speaks (49:21(7), 44:12). No limit on debate; motions to close debate not used in committees (50:25).
- Friendly amendment is not a concept; every amendment is voted (12:91). Amendment takes effect only by the body (12:5, 33:19).
- Author revises or withdraws freely before the question is stated; after it is, release needs the body's leave, unanimous consent first (33:12–19). Return to drafting follows this.
- Withdrawing a main motion takes its adhering amendments with it (33:16). The cascade follows this.
- Series of related bylaw changes in one motion, indivisible when interdependent (57:3, 27:5); several noticed, conflicting amendments are all entitled to be considered, least inclusive first, last adopted prevails (57:1(4), 57:6–8): alternatives and `report_order`.
- Scope of notice (57:10–13, 35:4): the Notice header and the "put every wanted alternative in the notice" rule.
- Unanimous consent / without objection (4:58–60); roll call records how each member voted (45:45).
- Reconsideration of an amendment only while the motion it amends is pending (37:30–31): a folded amendment is closed (`409 closed`).
- Decisions bind exact wording; a later vote never transfers to new wording (consistent with 51:19: what is recorded must show what was actually reported).
- Non-members have no right to attend a committee's deliberations (50:27): the instance default is `private`; opening it is the organization's choice.

## Opus review (2026-11-21)

Agreed and applied: `409 parent-decided` (reconsidering an amendment after its proposal is decided, 37:30–31), `409 parent-not-pending` (a secondary amendment needs its primary under consideration, 12:13), citation fixes (37:30–31, 45:70, 45:56, 50:16 ex officio is the president only), `max_amendment_depth` marked not built, DESIGN.md and UI nits. R5 kept as Provisional. R8's 57:14 quote could not be checked by the reviewer; the paragraph was read directly in this audit.
