<script lang="ts">
  // Two forms of one line each: the chair's change of a title (SPEC §5), and what became of a proposal its cycle closed (§19). A press that is
  // refused leaves the form open with its words and says why in it; a lost answer closes it over the page's own recovery, and the words are
  // there when it is opened again (core/formDraft.ts). The words are their writer's: signed out or in as someone else, the form closes.
  import type { WriteRequest } from "../../core/client";
  import { MAX_NOTE, OUTCOME_NOTES, outcomeTarget } from "../../core/closedYear";
  import { isDecided } from "../../core/decision";
  import { PROPOSAL_LIMITS } from "../../core/edit/draft";
  import { dropFormWords, formWords, keepFormWords, type FormKey } from "../../core/formDraft";
  import { markOwnActivity } from "../../core/proposalActivity";
  import type { Offered } from "../../core/proposalActions";
  import { formBarred } from "../../core/proposalPage";
  import { closedWith } from "../../core/proposalView";
  import { loadSession, session } from "../../core/session";
  import type { SetSnapshot, SnapProposal } from "../../core/snapshot";
  import { refreshSnapshot, writeRecovery } from "../../core/state";
  import { titleWarning } from "../../core/titleWarning";
  import { visible } from "../stripHidden";
  import Sheet from "../Sheet.svelte";
  import { noBreak, typedTitle } from "../titleBox";

  let {
    set,
    proposal,
    offers,
    act,
    lastRefusal,
    busy,
    blocked,
    error,
    since,
  }: {
    set: SetSnapshot;
    proposal: SnapProposal;
    offers: ReadonlySet<Offered>;
    act: (label: string, request: WriteRequest, confirmed?: (data: Record<string, unknown>) => void) => Promise<boolean>;
    lastRefusal: () => string | null;
    busy: boolean;
    blocked: boolean;
    /** The page's message about the last write. */
    error: string | null;
    /** The wording as it was when the title was written, against today's: what the title may still say of it. */
    since: ReadonlyArray<{ before: string; after: string }>;
  } = $props();

  const uid = $props.id();
  let form = $state<FormKey["form"]>("title");
  let shown = $state(false);
  let words = $state("");
  let key = $state.raw<FormKey>({ owner: undefined, set: "", number: 0, form: "title" });
  /** What stood on the record when the person last read it here. */
  let read = $state("");
  let failed = $state<string | null>(null);
  /** The words are from an earlier try, not from the record. */
  let restored = $state(false);

  export const isOpen = () => shown;
  export function open(which: FormKey["form"]) {
    form = which;
    key = { owner: $session?.activityOwner, set: set.id, number: proposal.number, form: which };
    read = stands;
    let before = formWords(key);
    // Saved after all, though no answer came: nothing is left to go on with.
    if (before?.trim() === stands) {
      dropFormWords();
      before = undefined;
    }
    words = before ?? stands;
    restored = before !== undefined;
    failed = null;
    shown = true;
  }

  const target = $derived(outcomeTarget(set, proposal));
  const stands = $derived(form === "title" ? proposal.title : (closedWith(set, proposal)?.note ?? ""));
  const name = $derived(form === "title" ? "Change title" : (target?.label ?? "Add outcome"));
  const allowed = $derived(offers.has(form));
  /** Why the form can no longer be sent; its words stay, to be copied. */
  const barred = $derived(allowed ? "" : formBarred(form, set, proposal, $session));
  const text = $derived(words.trim());
  const moved = $derived(stands !== read);
  const warning = $derived(form === "title" ? titleWarning(text, since) : "");

  $effect(() => {
    if (shown && ($session?.activityOwner !== key.owner || proposal.number !== key.number || set.id !== key.set)) {
      shown = false;
      words = "";
    }
  });

  const type = (value: string) => {
    words = value;
    keepFormWords(key, value);
  };
  const cancel = () => {
    dropFormWords();
    shown = false;
  };

  const save = async () => {
    if (!text || text === stands || !allowed || busy || blocked) return;
    const { number } = proposal;
    const sent = form;
    const confirmed = (data: Record<string, unknown>) => {
      dropFormWords();
      shown = false; // before the record is read again, or the form would say its own change was somebody else's
      if (sent === "title") void markOwnActivity(set.id, number, "wording", Number(data["revision"]));
    };
    failed = null;
    const saved = await act(
      sent === "title" ? "Title changed." : "Outcome recorded.",
      sent === "title"
        ? (
            (body) => (post) =>
              post(`/api/proposal/${number}/title`, body)
          )({ set: set.id, expectedRev: proposal.revision, title: text })
        : (
            (body) => (post) =>
              post("/api/admin/outcome", body)
          )({
            set: set.id,
            number,
            event: target!.event,
            note: text,
            date: new Date().toLocaleDateString("en-CA"),
          }),
      confirmed,
    );
    // Saved, or not known: the page says so, and has the way to find out.
    if (saved || $writeRecovery !== null) {
      shown = false;
      return;
    }
    if (!shown) return;
    failed = error;
    const code = lastRefusal();
    if (code === null) return;
    if (["forbidden", "not-on-list", "identity-changed"].includes(code)) void loadSession();
    else if (["stale-revision", "stale-correction", "closed", "vote-open", "minority-report", "not-closed", "conflict"].includes(code)) {
      const fresh = await refreshSnapshot().then(
        () => true,
        () => false,
      );
      if (fresh && code.startsWith("stale"))
        failed = `Nothing was saved: #${proposal.id} was changed a moment ago. Check it, then press the button again.`;
    }
  };
</script>

<Sheet bind:open={shown} title={`${name} · #${proposal.id}`} {footer}>
  {#if failed}<p class="notice" role="alert">{failed}</p>{/if}
  <!-- There from the start, so that what comes into it is announced. -->
  <div role="status">
    {#if barred}<p class="notice">{barred}</p>
    {:else if moved}<p class="notice">
        {form === "title" ? "The title changed" : "An outcome was recorded"} while this was open. It is now “{stands}”.
      </p>
    {:else if restored && text !== stands}<p class="help">
        These are the words you typed before.{stands ? ` On the record: “${stands}”.` : ""}
      </p>{/if}
  </div>
  <div class="fields">
    {#if form === "title"}
      <label class="field">
        Title<textarea
          class="is-title"
          rows="2"
          maxlength={PROPOSAL_LIMITS.title}
          readonly={busy}
          value={words}
          onkeydown={noBreak}
          oninput={(e) => type(typedTitle(e.currentTarget))}></textarea>
      </label>
      <div role="status">
        {#if warning}<p class="notice">{warning}</p>{/if}
      </div>
      <p class="help">
        Only the title changes{isDecided(set, proposal) ? ": the wording and the decision stay" : ""}. The old one stays in History, and an
        edition already published keeps it.
      </p>
    {:else}
      <label class="field">
        What became of it<input
          class="input"
          list={`${uid}-outcomes`}
          maxlength={MAX_NOTE}
          readonly={busy}
          value={words}
          oninput={(e) => type(visible(e.currentTarget))}
        />
      </label>
      <datalist id={`${uid}-outcomes`}>
        {#each OUTCOME_NOTES as n (n)}<option value={n}></option>{/each}
      </datalist>
      <p class="help">
        What was recorded before stays in History. Download cycle archive again gives the corrected outcome in the hand-over and the
        proposals list; the closing report stays as it was at the close.
      </p>
    {/if}
  </div>
</Sheet>
{#snippet footer()}
  <button type="button" class="btn is-plain" onclick={cancel}>Cancel</button>
  <button
    type="button"
    class="btn is-primary"
    disabled={busy || blocked || !allowed || !text || text === stands}
    onclick={(e) => e.detail < 2 && void save()}
  >
    {name}{moved && !barred ? " anyway" : ""}
  </button>
{/snippet}
