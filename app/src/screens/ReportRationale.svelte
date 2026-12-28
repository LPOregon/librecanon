<script lang="ts">
  // The report explanation of a standing recommendation (SPEC §5 Rationales after passage). Everyone sees the text the Report uses and,
  // when it was accepted after the vote, who accepted it. Committee members also see what has been proposed, can propose text, and the
  // chair can accept one as written. The voted wording never changes here; a change of substance goes through the decision path.
  import Markdown from "../Markdown.svelte";
  import { acceptRationale, loadRationales, refusalText, saveWrite, submitRationale, type WriteRequest } from "../../core/client";
  import { fmtDateTime, fmtLocalDate } from "../../core/format";
  import { appliedRationales, reportBody } from "../../core/report";
  import { mayComment, session } from "../../core/session";
  import type { RationaleRecord, RationaleState, RationaleView, SetSnapshot, SnapProposal } from "../../core/snapshot";
  import { snapshot, writeRecovery } from "../../core/state";
  import { watchPassage } from "../../core/passageUpdates";

  /** `toast`: the page's one toast, for a finished write (DESIGN §8); a failure stays here as a notice. `land`: opened from the Reports
   *  publication blocker, so the heading takes focus when the section first appears (it waits on the committee read). `isAuthor`: the
   *  page's own reading of who filed this (names repeat and a redacted instance hides them); only the chair and the author are offered the box. */
  let {
    set,
    proposal,
    toast,
    land = false,
    isAuthor,
  }: { set: SetSnapshot; proposal: SnapProposal; toast: (text: string) => void; land?: boolean; isAuthor: boolean } = $props();
  let landed = false;
  const redacted = $derived($snapshot?.visibility === "redacted");
  /** The section can appear well after the page (it waits on the committee read): never take focus from someone already working. */
  const userMoved = () => {
    const a = document.activeElement;
    return !!a && a !== document.body && a.id !== "content";
  };

  const STATE: Record<RationaleState, string> = {
    pending: "Waiting for the chair",
    accepted: "In the Report",
    superseded: "No longer in the Report: replaced, or the decision changed",
    stale: "Out of date: the decision or the accepted text changed since it was written",
  };

  let view = $state.raw<RationaleView | null>(null);
  let readFailed = $state(false);
  let drafts = $state<Record<string, string>>({});
  let busy = $state(false);
  let message = $state<string | null>(null);
  const blocked = $derived($writeRecovery !== null);

  const setId = $derived(set.id);
  const number = $derived(proposal.number);
  const topLevel = $derived(proposal.parentId === undefined);
  let issued = 0;
  /** `alive`: false once the screen or the session it was started for has gone, so a late answer never restores private text. */
  const read = async (alive: () => boolean = () => true) => {
    const seq = ++issued;
    const who = session.get();
    try {
      const next = await loadRationales(setId, number);
      if (seq !== issued || !alive() || session.get() !== who) return;
      readFailed = false;
      if (!next || (view && next.dataVersion < view.dataVersion)) {
        if (!next) view = null;
        return;
      }
      view = next;
    } catch (e) {
      if (seq === issued && alive()) readFailed = true;
      throw e;
    }
  };
  $effect(() => {
    const who = $session;
    // Runs again whenever the page hands in a new proposal (every snapshot read), the set, number or session changes.
    void [setId, number, proposal];
    issued++; // a read still in flight belongs to the record or session before this one
    readFailed = false;
    if (!topLevel || !mayComment(who, setId)) {
      view = null;
      return;
    }
    let mounted = true;
    void read(() => mounted).catch(() => {});
    // Others' submissions change nothing in the snapshot: check for them the way the passage discussion does (SPEC §9).
    const stop = watchPassage((alive) => read(() => mounted && alive()));
    return () => {
      mounted = false;
      stop();
    };
  });

  const applied = $derived(appliedRationales(set, proposal));
  const body = $derived(reportBody(set, proposal));
  const headings = $derived(view?.decision ? view.headings : applied.map((r) => r.heading));
  const textFor = (heading: string) => body.find((s) => s.heading === heading)?.text.trim() ?? "";
  const required = (heading: string) => set.config.template.some((t) => t.heading === heading && t.required);
  const byHeading = (heading: string): RationaleRecord[] => (view?.rationales ?? []).filter((r) => r.heading === heading).reverse();
  const elsewhere = $derived((view?.rationales ?? []).filter((r) => !headings.includes(r.heading)).reverse());

  async function write(request: WriteRequest, done: string, onConfirmed?: () => void) {
    message = null;
    busy = true;
    try {
      const out = await saveWrite(request, onConfirmed, () => read());
      if (out.kind === "saved") toast(done);
      else if (out.kind === "saved-refresh-failed") message = `${done} The page could not refresh; reload to see it.`;
      else if (out.kind === "uncertain") message = "The result could not be confirmed. Check the record before trying again.";
      else if (out.kind === "preflight-failed") message = out.message;
      else {
        message = refusalText(out.refusal);
        // Someone changed the record first: show the comparison as it stands now. The draft is kept for a fresh, deliberate send.
        await read().catch(() => {});
      }
    } finally {
      busy = false;
    }
  }
  const submit = (heading: string) => {
    const v = view;
    const text = drafts[heading] ?? "";
    if (!v || !text.trim()) return;
    void write(
      (post) => submitRationale(setId, number, v, heading, text, post),
      "Sent to the committee.",
      () => (drafts = { ...drafts, [heading]: "" }),
    );
  };
  const accept = (r: RationaleRecord) => void write((post) => acceptRationale(setId, number, r, post), "Accepted for the Report.");
</script>

{#if topLevel && (headings.length > 0 || elsewhere.length > 0)}
  <section aria-labelledby="proposal-explanation">
    <h2
      id="proposal-explanation"
      tabindex="-1"
      {@attach (el) => {
        if (!land || landed) return;
        landed = true;
        if (!userMoved()) {
          el.focus({ preventScroll: true });
          el.scrollIntoView({ block: "start" });
        }
      }}
    >
      Report explanation
    </h2>
    <p class="meta no-print">
      What the Report prints under each explanation heading. Text accepted after the vote does not change the wording that was voted on.
    </p>
    {#each headings as heading (heading)}
      {@const used = applied.find((r) => r.heading === heading)}
      {@const mine = byHeading(heading)}
      <h3>{heading}</h3>
      {#if used}<p class="meta">Accepted after the vote by {used.acceptedBy} · {fmtLocalDate(used.acceptedAt)}</p>{/if}
      {#if used}
        <div class="argument"><Markdown text={used.text} /></div>
      {:else if !textFor(heading)}
        <p class="meta">Blank in the voted wording.{required(heading) ? " The Report cannot be published while it is blank." : ""}</p>
      {:else}
        <p class="meta">As voted: see {heading} above.</p>
      {/if}
      {#if mine.length > 0}
        <ol class="rows no-print" aria-label={`Proposed text for ${heading}`}>
          {#each mine as r (r.id)}
            <li>
              <article class="comment">
                <header>
                  <span class="name">{r.submittedBy}</span>
                  <time datetime={r.submittedAt} title={fmtDateTime(r.submittedAt)}>{fmtLocalDate(r.submittedAt)}</time>
                </header>
                <Markdown text={r.text} />
                <p class="meta">
                  {STATE[r.state]} · for revision {r.revision}{r.acceptedBy ? ` · accepted by ${r.acceptedBy}` : ""}{r.acceptedAt
                    ? ` · ${fmtLocalDate(r.acceptedAt)}`
                    : ""}
                </p>
                {#if view?.canAccept && r.state === "pending"}
                  <button type="button" class="btn" disabled={busy || blocked} onclick={() => accept(r)}>
                    Accept for the Report<span class="visually-hidden"> ({heading}, from {r.submittedBy})</span>
                  </button>
                {/if}
              </article>
            </li>
          {/each}
        </ol>
      {/if}
      {#if view?.canSubmit && (view.canAccept || isAuthor)}
        <label class="field no-print">
          Suggest report text for {heading}
          <textarea
            rows={3}
            maxlength="10000"
            value={drafts[heading] ?? ""}
            oninput={(e) => (drafts = { ...drafts, [heading]: e.currentTarget.value })}></textarea>
          <span class="help">
            {view?.canAccept
              ? "It is listed above with your name; as chair you can then accept it for the Report."
              : "The committee sees it with your name. The chair accepts one as written."} To change the voted wording, amend or undo the decision
            on the proposal instead. {#if redacted}
              The Report hides names on this site, but a name or email address you type here stays visible.{/if}
          </span>
        </label>
        <button
          type="button"
          class="btn no-print"
          disabled={busy || blocked || !(drafts[heading] ?? "").trim()}
          onclick={() => submit(heading)}
        >
          {view?.canAccept ? "Add to the list" : "Send to the committee"}<span class="visually-hidden"> ({heading})</span>
        </button>
      {/if}
    {/each}
    {#if elsewhere.length > 0}
      <h3 class="no-print">Earlier proposed text</h3>
      <ol class="rows no-print" aria-label="Earlier proposed text">
        {#each elsewhere as r (r.id)}
          <li>
            <article class="comment">
              <header>
                <span class="name">{r.submittedBy}</span>
                <time datetime={r.submittedAt} title={fmtDateTime(r.submittedAt)}>{fmtLocalDate(r.submittedAt)}</time>
              </header>
              <Markdown text={r.text} />
              <p class="meta">{r.heading} · {STATE[r.state]}</p>
            </article>
          </li>
        {/each}
      </ol>
    {/if}
    {#if readFailed}<p class="notice no-print">
        Couldn’t load the committee’s proposed text. <button type="button" class="btn is-plain" onclick={() => void read().catch(() => {})}>
          Try again
        </button>
      </p>{/if}
    {#if message}<p class="notice no-print" role="alert">{message}</p>{/if}
  </section>
{/if}
