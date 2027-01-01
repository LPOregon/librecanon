<script lang="ts">
  // The chair's next step on one proposal, between meetings (SPEC §5): open the vote, record its result, and put either right.
  // Drawn from the record alone, so a snapshot that moves the proposal redraws the step; an open form and what is typed in it are only here.
  import { tick, untrack } from "svelte";
  import {
    agreedBy,
    agreedLast,
    amendable,
    sharedOutcomes,
    misfitWords,
    recordLines,
    refitDecided,
    reopenedWhy,
    voteReopened,
    stepOf,
    voteOpening,
    type Step,
  } from "../core/chairStep";
  import { refusalText, saveWrite, type WriteRequest } from "../core/client";
  import { isDecided, mannerText, otherSide, RECOMMEND_A_REPORT, standingDecision } from "../core/decision";
  import { waitingForSigners } from "../core/minority";
  import { misfit, ownParent, wordedAt } from "../core/edit/draft";
  import { listed } from "../core/edit/inline";
  import { fmtDate } from "../core/format";
  import { IN_ERROR, standingGroup } from "../core/meeting";
  import { deriveState } from "../core/deriveState";
  import { ballotLabel, dropsOf, heldOver, newestOn, reopensAbove, type First } from "../core/proposalView";
  import { markOwnActivity } from "../core/proposalActivity";
  import { conflictMap, packageList } from "../core/report";
  import { hashFor } from "../core/route";
  import { sameWords } from "../core/sameWords";
  import { session } from "../core/session";
  import type { SetSnapshot, SnapProposal } from "../core/snapshot";
  import { refreshSnapshot, snapshot, writeRecovery } from "../core/state";
  import { countOk, countReason, dateProblem, holdProblem, lastFor, noVotes, voteCount, type LastResult } from "../core/voteForm";
  import { lastResult } from "./meeting";
  import RecoveryBar from "./RecoveryBar.svelte";
  import { typedTitle } from "./titleBox";

  let {
    set,
    p,
    role,
    toast,
    pageRecovers = false,
    meeting,
    otherItem = false,
    onAgree,
    group,
  }: {
    set: SetSnapshot;
    p: SnapProposal;
    role: string | undefined;
    toast: (text: string) => void;
    /** The page has its own notice and check for a write with no answer, so the step shows none. */
    pageRecovers?: boolean;
    /** In the meeting's bar: today is the date, an adopted amendment is folded when the chair goes on, and the bar decides what comes next. */
    meeting?: {
      /** Says why and answers true while something typed in the text is not sent. */
      blocked: () => boolean;
      /** What became of a result or a hold on `id`: the outcome's kind, or the refusal's code. `found` tells whether a record shows it. */
      done: (id: string, became: string, found: (set: SetSnapshot, p: SnapProposal) => boolean) => void;
      /** A write is in flight, from this step or from the item another tab moved on from. */
      busy: boolean;
      sending: (on: boolean) => void;
      go: (id: string) => void;
      /** A form opened in the bar, which made the bar taller. */
      opened?: () => void;
      /** Whether a form is open. */
      forming?: (on: boolean) => void;
    };
    /** A meeting is running and its bar is on another item. */
    otherItem?: boolean;
    /** Opens the page's own "Record as agreed wording". */
    onAgree?: () => void;
    /** In the meeting's bar: the proposals ticked for one result, `p` the first of them. Only their result is recorded here. */
    group?: SnapProposal[];
  } = $props();

  const uid = $props.id();
  // The person's own day, never the Worker's UTC day: that reads as tomorrow in the evening.
  const today = () => new Date().toLocaleDateString("en-CA");
  const tomorrow = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toLocaleDateString("en-CA");
  };

  /** A decision already made is being recorded: the results stand open with no vote opened here, as the meeting's bar has them. */
  let already = $state(false);
  // A minority report short of signers is not yet one, so nothing is put to the committee on it (SPEC §5). One already voted on keeps its steps.
  const unsigned = $derived(
    !!p.minorityReport && !p.locked && !isDecided(set, p) && !!$snapshot && waitingForSigners($snapshot, set).some((w) => w.p.id === p.id),
  );
  const step = $derived.by((): Step => {
    if (group) return { kind: "open", chair: true, outcomes: sharedOutcomes(set, group), reopens: [] };
    return unsigned ? { kind: "none" } : stepOf(set, p, role, !!meeting || already);
  });
  /** Nothing to offer without a result this set records for it. */
  const recordable = $derived.by(() => {
    const open = stepOf(set, p, role, true);
    return open.kind === "open" && open.outcomes.length > 0;
  });
  /** Why adopting is not offered; said in the step's place for it. */
  const wontFit = $derived(group ? "" : step.kind === "open" || step.kind === "closed" ? misfitWords(set, p) : "");
  let form = $state<"result" | "hold" | "close" | "reopen" | "correct" | null>(null);
  /** The outcome being recorded, by status id. */
  let chosen = $state("");
  const outcome = $derived(form === "result" && step.kind === "open" ? step.outcomes.find((s) => s.id === chosen) : undefined);
  const applies = $derived.by(() => {
    if (form === "result") return !!outcome;
    if (form === "hold") return step.kind === "closed" || (step.kind === "open" && step.chair);
    if (form === "close") return step.kind === "open" && step.chair;
    return step.kind === "decided" && (form === "reopen" || (form === "correct" && step.count !== null));
  });
  // A form the record no longer allows is dropped, not kept for when it does again.
  $effect(() => {
    if (form !== null && !applies) form = null;
  });
  $effect(() => {
    if (already && (p.locked || step.kind !== "open")) already = false;
  });
  /** What the open form is about: the wording, or the decision and what goes with it. */
  const stands = $derived.by(() => {
    if (group) return group.map((q) => `${q.id}:${wordedAt(q)}`).join();
    if (step.kind !== "decided") return String(wordedAt(p));
    const rest = form === "correct" ? [step.standing.corrections?.at(-1)?.id ?? 0] : reopensAbove(set, p).map((r) => r.decision);
    return [step.standing.id, ...rest].join();
  });
  /** `stands` as the form was opened on it: a change that arrives while it is open is shown before anything is sent for it. */
  let bound = $state("");
  /** The revision a hold, and the vote a close, was drawn on: the Worker refuses either once that has moved. */
  let heldRev = 0;
  let voteId = 0;
  const capture = () => {
    bound = stands;
    if (group) return; // its refusal may have left nothing ticked, and so no `p`
    heldRev = p.revision;
    voteId = voteOpening(p);
  };
  /** What the form opened with: not typed here, so leaving loses nothing. */
  let seed = { ballot: "", why: "" };

  let date = $state("");
  let ballot = $state("");
  let until = $state("");
  let why = $state("");
  let source = $state("");
  /** Why a proposal was turned down: optional, printed in the interim report. */
  let reason = $state("");
  const takesReason = $derived(!!outcome?.decided && !outcome.in_package && p.parentId === undefined);
  /** Send was pressed: empty fields say what they need. */
  let tried = $state(false);
  let count = $state({ yes: "", no: "", abs: "" });
  let countTouched = $state(false);
  /** The crossing-count warning is up: only the button it names sends the correction. */
  let confirming = $state(false);
  // A count changed after the warning, or a record that moved, asks again.
  $effect(() => {
    void [count.yes, count.no, count.abs, stands];
    untrack(() => {
      // The warning and its button go; focus on either must not fall to the page with them.
      const held = confirming && !!document.activeElement?.closest("[data-crosses], [data-anyway]");
      confirming = false;
      if (held) void show(".trio input").then(() => keepFocus());
    });
  });
  /** Several results are often copied from one sitting: how and where the last one was decided is one press away, on the day it was recorded. */
  const again = $derived(meeting ? null : lastFor($lastResult, $session?.activityOwner, set.id, today()));
  const MANNERS: Record<LastResult["manner"], string> = { consent: "without objection", consensus: "by consensus", tally: "a count" };
  const dateError = $derived(outcome ? dateProblem(date, today()) : null);
  const STALE_RESULT = $derived(
    group
      ? "What is ticked, or its wording, changed since this form was opened. Check it, then record the result."
      : "Its wording changed since this page was read. Read it again, then record the result.",
  );
  const REOPEN_AGAIN = "What this reopens has changed. Read it again, then reopen.";
  const REOPENS_CHANGED = "What opening this vote reopens has changed. Check it, then open the vote again.";
  const COUNTS = [
    ["yes", "Yes"],
    ["no", "No"],
    ["abs", "Abstain"],
  ] as const;

  const WHY = {
    hold: { label: "Why?", problem: "Say why it is being held over." },
    close: { label: "Why close the vote without a result?", problem: "Say why the vote is being closed." },
    reopen: { label: "Why reopen it?", problem: "Say why it is being reopened." },
    correct: { label: "Why?", problem: "Say why the count is being corrected." },
  } as const;
  const untilError = $derived(tried ? holdProblem(until, today()) : null);

  // Read only while the form is open, or for the meeting's one item: it merges pairs.
  const ancestorIds = (q: SnapProposal): string[] => {
    const up = ownParent(set, q);
    return up ? [up.id, ...ancestorIds(up)] : [];
  };
  /** What each of those ticked cannot be merged with, among themselves and the report: nothing else is asked, so nothing else is merged. */
  const against = $derived.by(() => {
    const out = new Map<string, string[]>();
    if (!group || !outcome?.in_package) return out;
    const wanted = new Set([...group, ...packageList(set)].flatMap((q) => [q.id, ...ancestorIds(q)]));
    // Each pair once: one ticked is not asked about those ticked before it.
    const before = new Set<string>();
    for (const q of group) {
      const few = { ...set, proposals: set.proposals.filter((x) => wanted.has(x.id) && !before.has(x.id)) };
      out.set(q.id, conflictMap(few, q.id).get(q.id) ?? []);
      before.add(q.id);
    }
    return out;
  });
  const rivals = $derived.by(() => {
    if (!(meeting ? step.kind === "open" && step.outcomes.some((s) => s.in_package) : outcome?.in_package)) return [];
    if (group && !outcome) return []; // ticking should not wait for the merges
    const inReport = packageList(set);
    return (group ?? [p]).flatMap((q) =>
      ((group ? against.get(q.id) : conflictMap(set, q.id).get(q.id)) ?? []).flatMap((id) => {
        const rival = inReport.find((x) => x.id === id);
        const label = set.config.statuses.find((s) => s.id === rival?.status)?.label;
        return rival && label ? [{ of: q.id, id, label, same: sameWords(set, q, rival) }] : [];
      }),
    );
  });
  /** Two of those ticked that change the same place, with the same words or with others. */
  const among = $derived.by(() => {
    if (!group || !outcome?.in_package) return [];
    return group.flatMap((a, i) => {
      return group
        .slice(i + 1)
        .flatMap((b) => (against.get(a.id)?.includes(b.id) ? [{ a: a.id, b: b.id, same: sameWords(set, a, b) }] : []));
    });
  });
  const clashes = $derived(rivals.filter((r) => !r.same));
  /** The form opened on a result that clashes with one in the report: the chair says to go on before it can be recorded. */
  let asking = $state(false);

  let section = $state<HTMLElement>();
  let busy = $state(false);
  let error = $state<string | null>(null);
  /** A write here has no answer, or its result is not on the page yet: the check stands beside it. */
  let unsure = $state(false);
  /** The note or zone this step is in, for focus when the step itself is gone. */
  let card: HTMLElement | null = null;
  $effect(() => {
    if ($writeRecovery === null && untrack(() => unsure)) {
      unsure = false;
      // A hold-over or a correction changes neither the step nor its form: found on the record, it is not offered to be sent again.
      untrack(() => {
        const held = form === "hold" && heldOver(set, p);
        if (held && held.to === until && held.note === why.trim()) form = null;
        const fixed = form === "correct" && step.kind === "decided" && step.standing.corrections?.at(-1);
        const sent = voteCount("tally", count, []).tally;
        const same = fixed && sent && fixed.tally.yes === sent.yes && fixed.tally.no === sent.no && fixed.tally.abstain === sent.abstain;
        if (same && bound !== stands && fixed.reason === why.trim() && fixed.source === source.trim()) form = null;
      });
      void keepFocus();
    }
  });
  // What went wrong belongs to the step it went wrong in, not to one that comes back later for someone else.
  $effect(() => {
    if (step.kind === "none") error = null;
  });
  /** For the page's own check of the record: whether the write it settles was sent from here, and focus back to the step. */
  export const awaitingRecord = () => unsure && step.kind !== "none";
  /** Something is typed in the open form, and would be lost. */
  export const typed = () => {
    if (form === null) return false;
    const was = form === "correct" && step.kind === "decided" ? step.count : null;
    const counted = was ? count.yes !== String(was.yes) || count.no !== String(was.no) || count.abs !== String(was.abstain) : false;
    const own = [ballot === seed.ballot ? "" : ballot, until, why === seed.why ? "" : why, source, reason];
    return counted || [...own, ...(was ? [] : [count.yes, count.no, count.abs])].some((x) => x.trim() !== "");
  };
  export const focus = () => {
    section?.focus();
    return !!section;
  };
  /** A decision can be taken here (the vote can be opened, or is open): the proposal's page then draws the chair's Comment quiet. */
  export const offered = () => step.kind === "closed" || step.kind === "open";
  const off = $derived(busy || !!meeting?.busy || $writeRecovery !== null);

  /** The button that was pressed may be gone, or the whole step; someone who went on to another field stays there. */
  async function keepFocus(pressed: Element | null = null) {
    await tick();
    const at = document.activeElement;
    if (!at || at === document.body || (at === pressed && at.matches("button")))
      (section ?? card?.querySelector<HTMLElement>(".note-head") ?? card)?.focus({ preventScroll: true });
  }

  /**
   * One write: `said` is the toast (null when the caller says it), `words` replace the usual words for the refusals this step explains itself.
   * Answers with what became of it: the outcome's kind, or the refusal's code.
   */
  async function send(
    request: WriteRequest,
    said: string | null,
    words: Record<string, string> = {},
    reopened: string[] = [],
    about: SnapProposal[] = group ?? [p],
  ): Promise<string> {
    if (meeting?.blocked()) return "blocked";
    const pressed = document.activeElement;
    let problem: string | null = null;
    card = section?.closest<HTMLElement>(".margin-card, .zone") ?? null;
    busy = true;
    meeting?.sending(true);
    error = null;
    unsure = false;
    // The statuses the reader had seen: their own record of a new one is not news to them.
    const seen = [...about.map((q) => q.number), ...reopened.map((id) => set.proposals.find((x) => x.id === id)?.number)].flatMap(
      (number) => set.proposals.find((x) => x.number === number) ?? [],
    );
    try {
      // Marked as soon as it is confirmed, before the record is read again and a page compares the two.
      const out = await saveWrite(request, (data) => {
        if (typeof data["status"] !== "string") return;
        for (const q of seen) {
          // One this write reopened goes back to the default status (SPEC §5).
          const now = !reopened.includes(q.id)
            ? data["status"]
            : deriveState([], set.config.statuses, q.parentId ? "amendment" : "proposal").status;
          void markOwnActivity(set.id, q.number, "status", now, q.status);
        }
      });
      if (out.kind === "saved" || out.kind === "saved-refresh-failed") {
        form = null;
        already = false;
        // A fold rewrites the parent: its new wording is this person's own act, not news to them.
        const parent = set.proposals.find((x) => x.id === out.data["parent"]);
        if (parent && typeof out.data["revision"] === "number")
          void markOwnActivity(set.id, parent.number, "wording", out.data["revision"]);
      }
      if (out.kind === "saved") {
        if (said !== null) toast(said);
      } else if (out.kind === "preflight-failed") problem = out.message;
      else if (out.kind !== "refused") unsure = true;
      else if (out.refusal.error === "signed-out") {
        problem = "You are signed out, so nothing was recorded. Sign in and try again.";
        session.set(null);
      } else {
        // The record moved, or this page is behind it: show what stands now under the words that say why.
        const why = words[out.refusal.error] ?? refusalText(out.refusal);
        problem = await refreshSnapshot().then(
          () => why,
          () => "The record could not be read again. Reload the page before trying again.",
        );
        if (
          ["stale-revision", "stale-correction", "not-standing", "reopen-changed", "not-considering", "group-changed"].includes(
            out.refusal.error,
          )
        )
          capture();
      }
      return out.kind === "refused" ? out.refusal.error : out.kind;
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
      return "failed";
    } finally {
      busy = false;
      meeting?.sending(false);
      await tick();
      // With the step gone there is nowhere here to say it.
      if (section) error = problem;
      else if (problem) toast(problem);
      await keepFocus(pressed);
    }
  }

  const openVote = (reopens: Array<{ id: string; decision: number }>) => {
    // Taken when pressed: the version check comes first, and wording that arrives during it was never read here.
    const body = {
      set: set.id,
      number: p.number,
      event: "consider",
      expectedRev: p.revision,
      date: today(),
      ...(reopens.length && { note: `To take up #${p.id}.` }),
      reopens: reopens.map((r) => r.decision),
    };
    return send(
      (post) => post("/api/status", body),
      [
        `The vote on #${p.id} is open. Its wording is frozen until you record the result.`,
        ...reopens.map((r) => `#${r.id} is open again too.`),
      ].join(" "),
      {
        locked: "Its vote is already open.",
        "stale-revision": "Its wording changed since this page was read. Read it again, then open the vote.",
        "parent-decided": REOPENS_CHANGED,
        "reopen-changed": REOPENS_CHANGED,
      },
      reopens.map((r) => r.id),
    );
  };

  const show = async (selector: string) => {
    await tick();
    section?.querySelector<HTMLElement>(selector)?.focus();
  };
  const start = (which: NonNullable<typeof form>, status = "") => {
    form = which;
    chosen = status;
    capture();
    asking = !!outcome?.in_package && clashes.length + among.filter((x) => !x.same).length > 0;
    error = null;
    date = today();
    until = source = reason = "";
    confirming = false;
    ballot = "";
    why = which === "close" ? reopenedWhy(p) : "";
    seed = { ballot, why };
    const was = which === "correct" && step.kind === "decided" ? step.count : null;
    count = was ? { yes: String(was.yes), no: String(was.no), abs: String(was.abstain) } : { yes: "", no: "", abs: "" };
    countTouched = tried = false;
    // The whole form, not only its first field, clear of the meeting's bar.
    // In the meeting the bar has just grown over the text: the paragraph under decision is brought back above it.
    void show(asking ? "[data-clash]" : "input, textarea").then(() => {
      // A reason carried over is there to keep, or to type over.
      if (seed.why) section?.querySelector<HTMLTextAreaElement>("[data-why]")?.select();
      if (meeting) meeting.opened?.();
      else section?.scrollIntoView({ block: "nearest" });
    });
  };
  const back = () => {
    const was = form === "result" ? `status:${chosen}` : form;
    form = null;
    error = null;
    void show(`[data-opens="${CSS.escape(was ?? "")}"]`);
  };
  /** What the form was opened on is no longer what stands: say so, and let the next press be about what is on the page now. */
  const moved = (words: string) => {
    if (bound === stands) return false;
    bound = stands;
    // Moved by the agreed wording this chair recorded, often from this very form: they know what it says.
    if (!group && step.kind !== "decided" && agreedBy(p, $session?.name)) return false;
    error = words;
    return true;
  };

  /** Puts an adopted amendment's words into its parent's; read from the store, where the adoption just recorded is. */
  export const foldIn = (said: string | null, q: SnapProposal = p) => {
    const now =
      snapshot
        .get()
        ?.sets.find((s) => s.id === set.id)
        ?.proposals.find((x) => x.number === q.number) ?? q;
    const body = { set: set.id, expectedRev: now.revision, date: today() };
    return send((post) => post(`/api/proposal/${q.number}/fold`, body), said, {
      folded: "It is already folded in.",
      "stale-revision": "Its wording changed since this page was read. Read it again, then fold it in.",
    });
  };

  const record = async (manner: "consent" | "consensus" | "tally") => {
    if (!outcome || off) return;
    countTouched = manner === "tally";
    if (dateError) return void show('input[type="date"]');
    if (manner === "tally" && (!countOk(count) || noVotes(manner, count, []))) return void show('.trio [aria-invalid="true"]');
    if (moved(STALE_RESULT)) return;
    const how = voteCount(manner, count, []);
    const { id: status, label } = outcome;
    if (group) {
      const all = group.map((q) => q.id);
      // Recorded, they can no longer be ticked, so this step is gone before the answer is: the bar is told all the same.
      const done = meeting?.done;
      const body = {
        set: set.id,
        items: group.map((q) => ({ number: q.number, expectedRev: q.revision, last: newestOn(q) })),
        status,
        date,
        ...(takesReason && reason.trim() && { note: reason.trim() }),
        ...how,
      };
      const became = await send(
        (post) => post("/api/status-group", body),
        `${all.map((id) => `#${id}`).join(", ")} recorded as ${label}, ${mannerText(how)}.`,
      );
      // Every one of them, as one result and as it was sent: another chair's result on some of them is not this one.
      return done?.(all[0]!, became, (now, q) => {
        const standing = standingDecision(now, q);
        return (
          standing?.status === status &&
          mannerText({ ...standing, asAmended: undefined }) === mannerText(how) &&
          standingGroup(now, standing)?.join() === all.join()
        );
      });
    }
    const body = {
      set: set.id,
      number: p.number,
      event: "status",
      status,
      expectedRev: p.revision,
      date,
      ...(ballot.trim() && { ballot: ballot.trim() }),
      ...(takesReason && reason.trim() && { note: reason.trim() }),
      ...how,
    };
    const { id, parentId } = p;
    const foldable = parentId !== undefined && outcome.enables_fold === true && !ownParent(set, p)?.minorityReport;
    const folds = foldable && role === "chair" && !meeting; // only the chair folds; in a meeting, on going on
    const later =
      !foldable || folds
        ? ""
        : meeting
          ? ` It is folded into #${parentId} when you go on.`
          : ` The chair still has to fold it into #${parentId}.`;
    // Taking the amendment up reopened the decision above it: until that is recorded again it is out of the report.
    const above = ownParent(set, p);
    const again = above && voteReopened(set, above) ? ` #${above.id} is open again: record its result.` : "";
    const said = `#${id} recorded as ${label}, ${mannerText(how)}.${later}`;
    // Taken now: offered as "Same as the last one" only if this result is saved.
    const owner = $session?.activityOwner;
    const last = owner ? { owner, set: set.id, day: today(), manner, ballot: ballot.trim() } : null;
    const recorded = await send((post) => post("/api/status", body), folds ? null : said + again, {
      decided: "A result is already recorded.",
      "stale-revision": STALE_RESULT,
    });
    if (!meeting && (recorded === "saved" || recorded === "saved-refresh-failed")) lastResult.set(last);
    meeting?.done(id, recorded, (now, q) => {
      const standing = standingDecision(now, q);
      // The Worker adds "as amended" itself, so it is not part of what was sent.
      return standing?.status === status && mannerText({ ...standing, asAmended: undefined }) === mannerText(how);
    });
    if (!folds || recorded !== "saved") return;
    const became = await foldIn(null);
    if (["saved", "saved-refresh-failed", "folded"].includes(became)) toast(`${said} #${parentId} now reads as amended.${again}`);
    // With no answer it may be folded: the check beside the step says which.
    else toast(became === "uncertain" ? said + again : `#${id} recorded as ${label}. It is not folded into #${parentId} yet.${again}`);
  };

  /** Hold over, close the vote, reopen or correct: each says why, and is refused on the field while something is missing. */
  const submit = (anyway = false) => {
    if (off || form === null || form === "result") return;
    tried = true;
    countTouched = form === "correct";
    const note = why.trim();
    const counted = form !== "correct" || (countOk(count) && !noVotes("tally", count, []));
    if ((form === "hold" && untilError) || !note || !counted || (form === "correct" && !source.trim()))
      return void show('[aria-invalid="true"]');
    // The chair's own agreed wording changed it while the form was open: they know what they are putting off or closing.
    const own = bound !== stands && agreedBy(p, $session?.name);
    if (own && (form === "hold" || (form === "close" && agreedLast(p)))) capture();
    const at = { set: set.id, date: today() };
    if (form === "hold") {
      const { id } = p;
      const body = { ...at, to: until, note, expectedRev: heldRev };
      return void send((post) => post(`/api/proposal/${p.number}/hold-over`, body), `#${p.id} held over until ${fmtDate(until)}.`, {
        decided: "A result is already recorded.",
        "stale-revision": "Its wording changed since this page was read. Read it again, then hold it over.",
      }).then((became) =>
        meeting?.done(id, became, (now, q) => {
          const held = heldOver(now, q);
          return held?.to === body.to && held.note === note;
        }),
      );
    }
    if (form === "close") {
      const body = { ...at, number: p.number, event: "return_to_drafting", note, ...(voteId && { opening: voteId }) };
      return void send((post) => post("/api/status", body), `The vote on #${p.id} is closed. Its wording can change again.`, {
        "not-considering": "Its vote changed since this page was read. Read it again, then close the vote if it is still open.",
      });
    }
    if (step.kind !== "decided") return;
    const { standing } = step;
    if (form === "reopen") {
      if (moved(REOPEN_AGAIN)) return;
      const above = reopensAbove(set, p);
      const reopens = above.map((r) => r.decision);
      const body = { ...at, number: p.number, event: "status", reconsidersEventId: Number(standing.id), note, reopens };
      return void send(
        (post) => post("/api/status", body),
        `#${p.id} reopened. Its vote is open again, and the earlier decision stays in its history.`,
        { "reopen-changed": REOPEN_AGAIN },
        above.map((r) => r.id),
      );
    }
    if (moved(refusalText({ status: 409, error: "stale-correction" }))) return;
    const fixed = voteCount("tally", count, []);
    if (otherSide(standing, fixed.tally!) && !anyway) {
      confirming = true;
      return void show("[data-crosses]");
    }
    const body = {
      ...at,
      corrects: Number(standing.id),
      expected: Number(standing.corrections?.at(-1)?.id ?? 0),
      reason: note,
      source: source.trim(),
      ...fixed,
    };
    const said = `Count on #${p.id} corrected. The decision is unchanged.`;
    void send((post) => post(`/api/proposal/${p.number}/correction`, body), said);
  };
  /** Takes back the decision or hold-over (`hold`, its event id) just recorded: it stays in the history. A decision that would reopen others is shown first. */
  export const undo = (hold?: string, together?: { id: string; items: string[] }) => {
    if (off) return;
    if (together) {
      const body = { set: set.id, group: Number(together.id), date: today() };
      const all = together.items.map((id) => `#${id}`).join(", ");
      return void send(
        (post) => post("/api/status-group/undo", body),
        `${all} are open again. Their history keeps the result as recorded in error.`,
        { "group-changed": "One of these is no longer as it was recorded, so nothing was taken back. Reopen each on its own page." },
        [],
        together.items.flatMap((id) => set.proposals.find((q) => q.id === id) ?? []),
      );
    }
    if (hold !== undefined) {
      const body = { set: set.id, date: today(), event: Number(hold) };
      return void send(
        (post) => post(`/api/proposal/${p.number}/hold-over/undo`, body),
        `#${p.id} is no longer held over. Its history keeps the hold.`,
      );
    }
    if (step.kind !== "decided") return;
    if (reopensAbove(set, p).length) {
      // Its reason goes on every decision it reopens, and only the one below is a slip.
      return start("reopen");
    }
    const reconsidersEventId = Number(step.standing.id);
    const body = { set: set.id, date: today(), number: p.number, event: "status", reconsidersEventId, note: IN_ERROR, reopens: [] };
    void send((post) => post("/api/status", body), `#${p.id} is open again. Its history keeps the result as recorded in error.`);
  };
  /** The amendment's own row is in this note; on its full record there is none, and the link goes there. */
  const toRow = (e: MouseEvent, id: string) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const row = section?.closest(".margin-card")?.querySelector<HTMLElement>(`[data-amendment="${CSS.escape(id)}"]`);
    if (!row) return;
    e.preventDefault();
    row.focus();
  };
  /** Those ticked whose wording still has a blank. */
  const blanked = $derived((group ?? []).filter((q) => Object.keys(q.blanks).length).map((q) => q.id));
  $effect(() => meeting?.forming?.(form !== null));
  const empty = $derived(countTouched && noVotes("tally", count, []));
</script>

{#snippet reopensLine(reopens: Array<{ id: string }>, own: string[] = [])}
  {#if reopens.length}
    <p class="meta">
      Taking this up reopens {listed(reopens.map((r) => r.id))}, which {reopens.length === 1 ? "is" : "are"} decided.
    </p>
  {/if}
  {#each dropsOf(set, [...own, ...reopens.map((r) => r.id)]) as d (d.id)}
    <p class="meta">
      Reopening #{d.id} drops {d.drops.join(", ")}. Record what still applies again after the new decision.
    </p>
  {/each}
  {#if own.includes(p.id)}{@render noRecommendation()}{/if}
{/snippet}

<!-- A declared report is offered no recommendation, so say why where the chair looks for it (SPEC §5). -->
{#snippet noRecommendation()}
  {#if p.minorityReport}<p class="meta">{RECOMMEND_A_REPORT}</p>{/if}
{/snippet}

{#snippet trio()}
  <div class="trio" role="group" aria-labelledby="{uid}-counted">
    {#each COUNTS as [key, label] (key)}
      {@const why = countReason(count[key], key !== "abs", countTouched)}
      <label class="field">
        <span>{label}</span>
        <input
          type="text"
          inputmode="numeric"
          autocomplete="off"
          bind:value={count[key]}
          aria-invalid={!!why || empty}
          aria-describedby={why ? `${uid}-${key}` : empty ? `${uid}-empty` : undefined}
        />
        {#if why}<span class="error" id="{uid}-{key}" aria-hidden="true">{why}</span>{/if}
      </label>
    {/each}
  </div>
  {#if empty}<p class="field"><span class="error" id="{uid}-empty">No votes are counted.</span></p>{/if}
{/snippet}

{#snippet reasonForm(which: "hold" | "close" | "reopen" | "correct", verb: string)}
  {@const whyError = tried && !why.trim() ? WHY[which].problem : null}
  <form
    class="fields"
    novalidate
    onsubmit={(e) => {
      e.preventDefault();
      submit();
    }}
  >
    {#if which === "hold"}
      <label class="field">
        <span>Hold over until</span>
        <input
          type="date"
          min={tomorrow()}
          bind:value={until}
          aria-invalid={!!untilError}
          aria-describedby={untilError ? `${uid}-until` : undefined}
        />
        {#if untilError}<span class="error" id="{uid}-until" aria-hidden="true">{untilError}</span>{/if}
      </label>
    {:else if which === "reopen"}
      {@render reopensLine(reopensAbove(set, p), [p.id])}
    {:else if which === "correct"}
      <p id="{uid}-counted">Correct the count:</p>
      {@render trio()}
    {/if}
    <label class="field">
      <span>{WHY[which].label}</span>
      <!-- It grows with its words: a reason carried from Reopen was cut off in one line. Enter sends, as in a field. -->
      <textarea
        class="is-title"
        data-why
        rows="1"
        maxlength="500"
        autocomplete="off"
        bind:value={why}
        aria-invalid={!!whyError}
        aria-describedby={whyError ? `${uid}-why` : undefined}
        onkeydown={(e) => {
          if (e.key !== "Enter" || e.isComposing) return;
          e.preventDefault();
          e.currentTarget.form?.requestSubmit();
        }}
        oninput={(e) => (why = typedTitle(e.currentTarget))}></textarea>
      {#if whyError}<span class="error" id="{uid}-why" aria-hidden="true">{whyError}</span>{/if}
    </label>
    {#if which === "correct"}
      {@const sourceError = tried && !source.trim() ? "Say where the right count is recorded." : null}
      <label class="field">
        <span>Where the right count is recorded</span>
        <input
          type="text"
          maxlength="200"
          autocomplete="off"
          bind:value={source}
          aria-invalid={!!sourceError}
          aria-describedby={sourceError ? `${uid}-source` : undefined}
          title="The minutes or a ballot sheet, for example."
        />
        {#if sourceError}<span class="error" id="{uid}-source" aria-hidden="true">{sourceError}</span>{/if}
      </label>
    {/if}
    {#if which === "correct" && confirming}
      <p class="notice" role="alert" tabindex="-1" data-crosses>
        This count gives the opposite result to the one recorded. Correcting the count leaves the decision as it is. If the decision is
        wrong, reopen it.
      </p>
    {/if}
    <div class="toolbar">
      {#if which === "correct" && confirming}
        <!-- Not a submit button, so Enter in a field cannot send it; a double click's second press has not read the warning. -->
        <button type="button" class="btn" data-anyway disabled={off} onclick={(e) => e.detail < 2 && submit(true)}>
          Correct the count anyway
        </button>
      {:else}
        <button type="submit" class="btn" disabled={off}>{verb}</button>
      {/if}
      <button type="button" class="btn is-plain" disabled={busy} onclick={back}>Back</button>
      {#if which === "correct" && confirming}{@render opens("reopen", "Reopen", why)}{/if}
    </div>
  </form>
{/snippet}

{#snippet rivalLine(r: { of: string; id: string; label: string; same: boolean }, warn = false)}
  {#if r.same}<p class="meta">#{r.id} ({r.label}) makes the same change {group ? `as #${r.of}` : "here"}.</p>
  {:else}<p class={warn ? "notice" : "meta"}>
      {group ? `#${r.of} conflicts` : "Conflicts"} with #{r.id} ({r.label}): both change the same place in the text.
    </p>{/if}
{/snippet}
{#snippet rivalLines()}
  {#each rivals as r (`${r.of} ${r.id}`)}{@render rivalLine(r, true)}{/each}
  {#each among as { a, b, same } (`${a} ${b}`)}
    <p class={same ? "meta" : "notice"}>#{a} and #{b} {same ? "make the same change." : "change the same words."}</p>
  {/each}
{/snippet}

{#snippet opens(which: "hold" | "close" | "reopen" | "correct", label: string, carried = "")}
  <button
    type="button"
    class="btn"
    class:is-plain={which !== "hold"}
    title={{
      reopen: "Cancels the decision. The item leaves the report until a result is recorded again.",
      correct: "Fix a count that was copied wrongly. It decides nothing.",
      hold: "Put it off to a later day without deciding it.",
      close: "Let the author change the wording again, without a decision.",
    }[which]}
    data-opens={which}
    disabled={off}
    onclick={() => {
      const text = carried; // read before start() empties the field it reads from
      start(which);
      if (text) why = text;
    }}
  >
    {label}
  </button>
{/snippet}

{#snippet itemLink(child: SnapProposal)}
  <a class="id" href={hashFor({ kind: "proposal", set: set.id, id: child.id })} onclick={(e) => toRow(e, child.id)}>#{child.id}</a>
{/snippet}

{#snippet firstLine(first: First)}
  {@const child = first.child}
  {@const parent = ownParent(set, child)}
  <!-- Nothing folds into decided wording: it is reopened first. -->
  {@const sealed = first.why === "fold" && !!parent && isDecided(set, parent)}
  <p>
    {#if first.why === "misfit"}
      {@render itemLink(child)} is adopted but no longer fits #{child.parentId} as #{child.parentId} now reads. Reopen it first.
    {:else if sealed}
      Reopen #{child.parentId} first: {@render itemLink(child)} is adopted and not yet part of its wording.
    {:else}
      {{ fold: "Fold", empty: "Withdraw", decide: "Decide" }[first.why]}
      {@render itemLink(child)}
      {#if first.why === "fold"}
        in first: it is adopted and not yet part of {child.parentId === p.id ? "this" : `#${child.parentId}’s`} wording.
      {:else if first.why === "empty"}
        first: #{child.parentId} already has this wording.
      {:else}
        first: it changes {child.parentId === p.id ? "this proposal" : `#${child.parentId}`}.
      {/if}
    {/if}
  </p>
  {#if meeting}
    {@const to = sealed ? parent! : child}
    <div class="toolbar">
      {#if first.why === "fold" && !sealed}
        <button type="button" class="btn" disabled={off} onclick={() => void foldIn(`#${child.id} folded into #${child.parentId}.`, child)}>
          Fold in
        </button>
      {:else if first.why === "empty"}
        <!-- The bar has no step for it: it is withdrawn on its page. -->
        <a href={hashFor({ kind: "proposal", set: set.id, id: child.id })}>Open #{child.id}</a>
      {:else if to.id !== p.id}
        <button type="button" class="btn" disabled={off} onclick={() => meeting.go(to.id)}>Go to #{to.id}</button>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet misfitLine(words: string)}
  <p class="meta">
    {words}
    {#if meeting}<a href={hashFor({ kind: "proposal", set: set.id, id: p.id })}>Open #{p.id}</a>{/if}
  </p>
{/snippet}

{#if step.kind !== "none"}
  <div
    class="step"
    class:is-bar={!!meeting}
    role="group"
    aria-label={group ? "Decision on the ticked items" : `Decision on #${p.id}`}
    tabindex="-1"
    data-step={p.id}
    bind:this={section}
  >
    {#if role === "chair" && !meeting}<p class="meta">Chair</p>{/if}
    {#if meeting && !group && form === null}
      {#each recordLines(set, p, true).lines as line, i (i)}<p class="meta">{line}</p>{/each}
      {#each rivals as r (r.id)}{@render rivalLine(r)}{/each}
    {/if}
    {#if step.kind === "first"}
      {@render firstLine(step)}
    {:else if form === "hold" && applies}
      {@render reasonForm("hold", "Hold over")}
    {:else if form === "close" && applies}
      {@render reasonForm("close", "Close the vote")}
    {:else if form === "reopen" && applies}
      {@render reasonForm("reopen", "Reopen")}
    {:else if form === "correct" && applies}
      {@render reasonForm("correct", "Save the correction")}
    {:else if step.kind === "closed"}
      {@const reopens = step.reopens}
      {@render reopensLine(reopens)}
      {#if wontFit}{@render misfitLine(wontFit)}{/if}
      <div class="toolbar choices">
        <button type="button" class="btn" disabled={off} onclick={() => void openVote(reopens)}>Open the vote</button>
        {@render opens("hold", "Hold over")}
        {#if !meeting && !reopens.length && recordable}
          <button
            type="button"
            class="btn"
            data-opens="already"
            disabled={off}
            onclick={() => {
              already = true;
              void show("[data-opens^='status:']");
            }}
          >
            Record the result
          </button>
        {/if}
      </div>
      {#if !meeting}
        <p class="help">Opening the vote freezes the wording until you record the result. Members see it here; nobody is emailed.</p>
      {/if}
    {:else if step.kind === "open"}
      {#if otherItem && step.outcomes.length}<p class="meta">This is #{p.id}, not the item in the bar.</p>{/if}
      {#if outcome && asking}
        <div class="fields">
          <div class="fields" id="{uid}-clash">{@render rivalLines()}</div>
          <div class="toolbar">
            <button
              type="button"
              class="btn"
              data-clash
              aria-describedby="{uid}-clash"
              onclick={() => {
                asking = false;
                void show("input");
              }}
            >
              Record anyway
            </button>
            {#each group ? [] : clashes as r (r.id)}
              {#if meeting}
                <button type="button" class="btn" disabled={off} onclick={() => meeting.go(r.id)}>Open #{r.id}</button>
              {:else}
                <a class="btn" href={hashFor({ kind: "proposal", set: set.id, id: r.id })}>Open #{r.id}</a>
              {/if}
            {/each}
            <button type="button" class="btn is-plain" onclick={back}>Back</button>
          </div>
        </div>
      {:else if outcome}
        <div class="fields">
          {#if again}
            <!-- The manner is a button that records, so the press goes to it and does not record; the date and the reason are never copied. -->
            <button
              type="button"
              class="btn is-plain is-wrap"
              onclick={() => {
                ballot = again.ballot;
                void show(again.manner === "tally" ? ".trio input" : `[data-manner="${again.manner}"]`);
              }}
            >
              Same as the last one: {MANNERS[again.manner]}{again.ballot ? `, ${ballotLabel(again.ballot)}` : ""}
            </button>
          {/if}
          {#if !meeting}
            <label class="field">
              <span>Decided on</span>
              <input
                type="date"
                min="2000-01-01"
                max={today()}
                bind:value={date}
                aria-invalid={!!dateError}
                aria-describedby={dateError ? `${uid}-date` : undefined}
              />
              {#if dateError}<span class="error" id="{uid}-date" aria-hidden="true">Decided on {dateError}.</span>{/if}
            </label>
            <label class="field">
              <span>Decided at or by</span>
              <input type="text" maxlength="200" placeholder="optional, e.g. email, 3 Dec meeting" autocomplete="off" bind:value={ballot} />
            </label>
          {/if}
          {#if !meeting || outcome.in_package}{@render rivalLines()}{/if}
          {#if takesReason}
            <label class="field">
              <span>Reason</span>
              <input type="text" maxlength="500" placeholder="optional" autocomplete="off" bind:value={reason} />
            </label>
          {/if}
          {#if group && outcome.in_package && blanked.length}
            <p class="notice">Fill the blanks in {listed(blanked)} first.</p>
          {:else if !group && (outcome.in_package || outcome.enables_fold) && Object.keys(p.blanks).length}
            {@const labels = Object.values(p.blanks).map((b) => b.label)}
            <p class="notice">
              This wording still has {labels.length > 1 ? "blanks" : "a blank"}: {labels.join(", ")}. If the committee chose {labels.length >
              1
                ? "values, record them"
                : "a value, record it"} first:
              {#if onAgree}<button type="button" class="btn is-plain" disabled={off} onclick={onAgree}>
                  Record as agreed wording
                </button>{:else}Record as agreed wording.{/if}
            </p>
          {/if}
          <p id="{uid}-how">
            {#if group}{group.map((q) => `#${q.id}`).join(", ")}:{" "}{/if}<b>{outcome.label}.</b> How did the committee decide?
          </p>
          <div class="toolbar" role="group" aria-labelledby="{uid}-how">
            <button type="button" class="btn" data-manner="consent" disabled={off} onclick={() => void record("consent")}>
              Without objection
            </button>
            <button type="button" class="btn" data-manner="consensus" disabled={off} onclick={() => void record("consensus")}>
              By consensus
            </button>
          </div>
          <form
            class="fields"
            novalidate
            onsubmit={(e) => {
              e.preventDefault();
              void record("tally");
            }}
          >
            <p class="meta" id="{uid}-counted">or counted:</p>
            {@render trio()}
            <div class="toolbar">
              <button type="submit" class="btn" disabled={off}>Record count</button>
              <button type="button" class="btn is-plain" disabled={busy} onclick={back}>Back</button>
            </div>
          </form>
        </div>
      {:else}
        {@render reopensLine(step.reopens)}
        {@render noRecommendation()}
        {#if wontFit}{@render misfitLine(wontFit)}{/if}
        {#if group && step.outcomes.length}<p>Record for {group.length} items:</p>{/if}
        {#if step.outcomes.length}
          <div class="toolbar choices">
            {#each step.outcomes as s (s.id)}
              <button type="button" class="btn" data-opens="status:{s.id}" disabled={off} onclick={() => start("result", s.id)}>
                {s.label}
              </button>
            {/each}
          </div>
        {:else if !wontFit}
          <p class="meta">
            {group ? "These items have no result in common." : "This set has no result to record for this kind of proposal."}
          </p>
        {/if}
        {#if already}
          <div class="toolbar">
            <button
              type="button"
              class="btn is-plain"
              onclick={() => {
                already = false;
                void show("[data-opens='already']");
              }}
            >
              Back
            </button>
          </div>
        {:else if step.chair && !group}
          <div class="toolbar choices">
            {@render opens("hold", "Hold over")}
            {#if !meeting}{@render opens("close", "Close the vote")}{/if}
          </div>
        {/if}
      {/if}
    {:else}
      {#if step.first}{@render firstLine(step.first)}{/if}
      {#if misfit(set, p) && set.config.statuses.find((s) => s.id === p.status)?.enables_fold}
        {@render misfitLine(
          meeting
            ? refitDecided(p)
            : `It no longer fits #${p.parentId} as #${p.parentId} now reads, so it can’t be folded in. Reopen it first.`,
        )}
      {/if}
      <div class="toolbar">
        {#if step.count}{@render opens("correct", "Correct the record")}{/if}
        <span class:far={step.fold}>
          {#if step.fold}
            <button type="button" class="btn" disabled={off} onclick={() => void foldIn(`#${p.id} folded into #${p.parentId}.`)}>
              Fold in
            </button>
          {/if}
          {@render opens("reopen", "Reopen")}
        </span>
      </div>
    {/if}
    {#if meeting && !group && form === null && amendable(set, p)}
      <a
        class="btn is-plain"
        aria-label="Propose another version"
        title="Go to the proposal's page to offer other wording for the same passage."
        href={hashFor({ kind: "proposal", set: set.id, id: p.id })}
      >
        Another version
      </a>
    {/if}
    {#if error}<p class="notice" role="alert">{error}</p>{/if}
    {#if unsure && !pageRecovers}<RecoveryBar />{/if}
  </div>
{/if}

<style>
  .step {
    display: grid;
    grid-template-columns: minmax(0, 1fr); /* a long line in it wraps instead of widening a narrow column */
    gap: var(--s-2);
    padding-block: var(--s-2);
    border-block: 1px solid var(--line);
  }
  .step .fields {
    grid-template-columns: minmax(0, 1fr);
  }
  /* In the bar the buttons run along one line; an open form has the lines below to itself. */
  .step.is-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2) var(--s-3);
    padding-block: 0;
    border-block: 0;
  }
  /* Its button groups run on as one line of buttons: each group on a line of its own took half a phone's screen. */
  .step.is-bar > .toolbar {
    display: contents;
  }
  .step.is-bar:has(form),
  .is-bar form {
    flex: 1 0 100%;
  }
  /* The reason takes the room left on its line: a fixed width cut a short reason off. */
  .is-bar form :global(.field:has(input[type="text"], textarea)) {
    flex: 1 1 calc(var(--s-8) * 4);
    max-width: var(--measure);
  }
  .is-bar form {
    display: flex;
    flex-wrap: wrap;
    align-items: start; /* an error under one field must not push the others down */
    gap: var(--s-2) var(--s-3);
  }
  /* Beside labelled fields, the buttons and words stand level with the inputs, not the labels. */
  @media (width >= 48rem) {
    .is-bar form > :global(:is(.toolbar, p.meta)) {
      padding-top: calc(1.4em + var(--s-1));
    }
  }
  /* Fold in writes at one press, so it and Reopen stand together at the far end, also when they wrap: never under a pointer that was
     on "Open the vote" when the result arrived. Without it the rest only open forms, and stand at the start. */
  .toolbar:has(> .far) {
    justify-content: flex-end;
  }
  .far {
    display: flex;
    gap: var(--s-2) var(--s-3);
  }
  /* At the usual padding "Open the vote" and "Hold over" miss one line of a 15rem note. The choices keep their own width and
     start at the left: one stretched to the far end would stand where Fold in and Reopen appear when a result arrives. */
  .step:not(.is-bar) > .choices {
    column-gap: var(--s-2);
  }
  .step:not(.is-bar) > .choices > .btn:not(.is-plain) {
    padding-inline: var(--s-2);
  }
  /* The grid's gap spaces the lines; on the full record a paragraph would add its own margin. */
  .step p {
    margin: 0;
  }
</style>
