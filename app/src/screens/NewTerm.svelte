<script lang="ts">
  // Admin › New term (SPEC §11, §19): close a cycle one confirmed step at a time: the restore-point backup, each document's
  // officially published text imported (with the word-count check) or marked unchanged, then the cycle closed (every open proposal closed
  // with its outcome, the chosen ones carried into the new cycle).
  // Admin renders this inside {#key set.id}, so nothing typed or done here carries over to another set.
  import { untrack, type Snippet } from "svelte";
  import {
    bodyStats,
    compareWarning,
    composeDocument,
    cycleSlug,
    importChanges,
    importPlace,
    importDocument,
    importParts,
    type ImportedDocument,
  } from "../../core/admin";
  import { storedAdopted } from "../../core/adminFiles";
  import type { WriteRequest } from "../../core/client";
  import type { BackupDownload } from "../../core/backupTransfer";
  import {
    packageCycleArchive,
    closeRows,
    closeWords,
    GROUPS,
    markRecommended,
    MAX_NOTE,
    OUTCOME_NOTES,
    ratifyStatuses,
    rowChoice,
    type CycleClose,
    type Row,
    type RowChoice,
  } from "../../core/newTerm";
  import { session } from "../../core/session";
  import { refreshSnapshot, snapshot } from "../../core/state";
  import { type EditionDoc, type SetSnapshot } from "../../core/snapshot";
  import { guidanceOf } from "../../core/decision";
  import { hashFor } from "../../core/route";
  import { unitWords } from "../../core/edit/sections";
  import { isNoChange, ruleFor } from "../../core/minority";
  import { behindMark } from "../../core/select";
  import { behindCount } from "../../core/updateAll";
  import { sha256Hex } from "../../core/hash";
  import { DOT, fmtDate } from "../../core/format";
  import ImportResult from "../ImportResult.svelte";
  import Seg from "../Seg.svelte";
  import Sheet from "../Sheet.svelte";
  import UpdateAll from "./UpdateAll.svelte";

  let {
    set,
    busy,
    blocked,
    run,
    exportBackup,
    clearRoles,
    receipt,
    chairAssigned,
    signInControls,
    signInNeedsCheck,
    report,
    backupTaken = false,
    holders = [],
    textOnly = false,
    otherFormOpen = false,
  }: {
    set: SetSnapshot;
    busy: boolean;
    blocked: boolean;
    run: (where: string, label: string, request: WriteRequest) => Promise<Record<string, unknown> | null>;
    exportBackup: (pack?: (download: BackupDownload, signal: AbortSignal) => Promise<{ blob: Blob; filename: string }>) => Promise<boolean>;
    clearRoles?: (setId: string, version: number, transition: string) => Promise<boolean>;
    receipt?: CycleClose;
    chairAssigned?: boolean;
    signInControls?: Snippet<[string]>;
    signInNeedsCheck?: boolean;
    report: Snippet<[string]>;
    /** A backup downloaded from the Backup section on this page counts as this step's. */
    backupTaken?: boolean;
    /** Everyone who holds a role in this set, named before the roles are cleared. */
    holders?: { id: number; name: string; role: string }[];
    /** Only the backup and import steps: the organization adopted new text and the year stays open (SPEC §19). */
    textOnly?: boolean;
    /** Admin's changed-text form is open: a backup shared with it does not open this term's import boxes unasked. */
    otherFormOpen?: boolean;
  } = $props();

  // Admin mounts this twice (textOnly and the whole term): each says its own results and has its own ids.
  const AREA = untrack(() => (textOnly ? "adopted-text" : "new-term"));
  const today = () => new Date().toLocaleDateString("en-CA"); // the admin's calendar day, never the Worker's UTC one
  const MAX_ADOPTED = 500; // the Worker refuses a longer front-matter value
  // Before the cycle closes, a reload starts again from the restore-point backup.
  let ownBackup = $state(false);
  const backedUp = $derived(ownBackup || backupTaken);
  let asked = $state(false);
  // The step whose action ran last: its result is said there, not under the last step.
  let at = $state("");
  let importing = $state(""); // the document the last import was of
  let before = $state.raw<SetSnapshot>(); // the set as it was when that import was sent
  let pasted = $state<Record<string, string>>({});
  let adopted = $state<Record<string, string>>({});
  // What was compared when the admin confirmed despite the warning (stored text's sha and the paste): a new paste or a refreshed stored
  // text asks again; typing the Adopted line does not.
  let confirmed = $state<Record<string, string>>({});
  let done = $state<Record<string, "imported" | "same" | "unchanged">>({});
  // A document whose stored text changed under a refused import: the page now compares with the current one.
  let moved = $state<Record<string, boolean>>({});

  type Doc = SetSnapshot["documents"][number];
  type Prepared = {
    built: ImportedDocument;
    text: string;
    warning: string | null;
    changes: ReturnType<typeof importChanges>;
  };
  const titleOf = (id: string) => set.config.documents.find((d) => d.id === id)?.title ?? id;
  const conv = $derived(set.config["convention"] as { name: string; date: string } | undefined);
  const meetingName = $derived(conv?.name || "adopting meeting");
  /** The line stored now, offered again under "Adopted text changed": a correction keeps it, a later adoption changes it. */
  const keptLine = (id: string) => (textOnly ? storedAdopted(set.documents.find((d) => d.id === id)?.base.text ?? "") : "");
  const adoptedOf = (id: string) => adopted[id] ?? (keptLine(id) || (conv && conv.date <= today() ? `${conv.date} (${conv.name})` : "")); // never a meeting still ahead
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  /** What an import left to do (SPEC §5): the open proposals the Proposals list marks, and how many of them Update all brings along. */
  const behindSaid = $derived.by(() => {
    const marks = set.proposals.filter((p) => p.state === "open").map((p) => behindMark(set, p)?.result);
    const earlier = marks.filter((mark) => mark === "rebased").length;
    const broken = marks.filter((mark) => mark === "conflict").length;
    const fit = `no longer ${broken === 1 ? "fits" : "fit"}`;
    if (!earlier) return broken ? `${plural(broken, "open proposal")} ${fit}.` : "";
    const said = `${plural(earlier, "open proposal")} ${earlier === 1 ? "is" : "are"} now on an earlier text${broken ? ` and ${broken} ${fit}` : ""}.`;
    const brought = behindCount(set, "all");
    if (brought >= earlier) return said;
    return `${said} ${earlier === 1 ? "Update all does not bring it" : `Update all brings ${brought || "none"} of them`} onto the new text.`;
  });
  // Keyed by what each result depends on, so typing in one document does not rebuild the others.
  const cache = new Map<string, { key: string; value: Prepared }>();
  /** What each pasted document becomes: the import's report, the text to store, and how it compares with the stored one. */
  const prepared = $derived(
    Object.fromEntries(
      set.documents
        .filter((d) => (pasted[d.id] ?? "").trim())
        .map((d): [string, Prepared] => {
          const key = `${d.base.sha}|${adoptedOf(d.id)}|${pasted[d.id]}`;
          const hit = cache.get(d.id);
          if (hit?.key === key) return [d.id, hit.value];
          const built = importDocument(pasted[d.id]!, d.base.text);
          const text = composeDocument(built, d.base.text, adoptedOf(d.id));
          const value = {
            built,
            text,
            warning: compareWarning(d.base.text, text),
            changes: importChanges(d.base.text, text, set.config.documents.find((c) => c.id === d.id)!.structure),
          };
          cache.set(d.id, { key, value });
          return [d.id, value];
        }),
    ),
  );
  const comparedOf = (d: Doc) => `${d.base.sha}|${pasted[d.id]}`;
  /** Everything an import needs but the Adopted line. */
  const checked = (d: Doc): boolean => {
    const p = prepared[d.id];
    return !!p && p.built.errors.length === 0 && (!p.warning || confirmed[d.id] === comparedOf(d));
  };
  const ready = (d: Doc): boolean => checked(d) && adoptedOf(d.id).trim() !== "";
  const allDone = $derived(set.documents.length > 0 && set.documents.every((d) => done[d.id]));
  const lines = (list: Array<{ line: number; text: string }>) => list.map((d) => `${d.text} (line ${d.line})`).join(", ");

  // Step 3: close the cycle. Each row's choice is kept by proposal number, so a re-read list keeps what was chosen for the rows still there.
  type Choice = RowChoice & { passedFirst: boolean; ratify: string };
  const rows = $derived(closeRows(set, $snapshot ?? undefined));
  const noChange = (id: string) => set.proposals.some((p) => p.id === id && isNoChange(p));
  const ratifiable = $derived(ratifyStatuses(set));
  let choice = $state<Record<number, Choice>>({});
  const firstPassage = (n: number) => set.proposals.find((p) => p.number === n)?.passedFirst;
  $effect.pre(() => {
    for (const r of rows) {
      const was = choice[r.number];
      const now = rowChoice(r, was);
      // The import moves what a row suggests: one the admin has not touched follows it.
      if (was && was.given.outcome === now.given.outcome && was.given.note === now.given.note) continue;
      choice[r.number] = {
        ...now,
        passedFirst: was?.passedFirst ?? firstPassage(r.number) !== undefined,
        ratify: was?.ratify ?? ratifiable.find((s) => s.id === "ratify")?.id ?? ratifiable[0]?.id ?? "",
      };
    }
  });
  // A two-vote rule is rare: the choice is on the rows only when the admin says so, or the set has a status for it.
  const twoVotes = () => ratifiable.some((s) => s.id === "ratify");
  let someFirst = $state(untrack(twoVotes));
  /** Whether a carried row asks if it passed first: always for one that already did. */
  const asksFirst = (n: number) => ratifiable.length > 0 && (someFirst || firstPassage(n) !== undefined);
  let newCycle = $state("");
  let convName = $state("");
  let convDate = $state("");
  let confirmOpen = $state(false);
  type Progress = { id: string; archiveVersion?: number; rules?: string };
  const setId = untrack(() => set.id); // Admin keys this component by set id.
  // Kept for the person signed in; nothing is kept while it is not known who that is. "Start another new term" clears the progress.
  const owner = $derived($session?.activityOwner);
  const resumeKey = $derived(owner && `librecanon/new-term/${owner}/${setId}`);
  const finishedKey = $derived(resumeKey && `${resumeKey}/finished`);
  let finished = $state<string | null>(null);
  let progress = $state<Progress | null>(null);
  let immediate = $state<CycleClose | null>(null);
  const active = $derived(immediate && immediate.id !== receipt?.id ? immediate : (receipt ?? immediate));
  $effect(() => {
    if (immediate?.id === receipt?.id && immediate) immediate = null;
  });
  const closed = $derived(!textOnly && active && (!active.cleared || active.id !== finished) ? active : null);
  const progressOf = (id: string): Progress => (progress?.id === id ? progress : { id });
  const archiveVersion = $derived(closed && progressOf(closed.id).archiveVersion);
  const phase = $derived(closed?.cleared ? "cleared" : archiveVersion != null ? "archived" : "closed");
  let clearOpen = $state(false);
  const minority = $derived($snapshot && ruleFor($snapshot, set));
  const rulesShown = $derived(
    JSON.stringify([minority, guidanceOf(set), set.config.documents.map((doc) => [doc.title, doc.amendment_rules, doc.default_rule])]),
  );
  let rulesHash = $state("");
  $effect(() => {
    const shown = rulesShown;
    let current = true;
    rulesHash = "";
    void sha256Hex(shown).then((hash) => {
      if (current) rulesHash = hash;
    });
    return () => {
      current = false;
    };
  });
  const rulesChecked = $derived(closed && rulesHash !== "" && progressOf(closed.id).rules === rulesHash);
  const remember = (value: Progress | null) => {
    progress = value;
    if (!resumeKey) return;
    try {
      if (value) sessionStorage.setItem(resumeKey, JSON.stringify(value));
      else sessionStorage.removeItem(resumeKey);
    } catch {
      /* the in-memory flow still works */
    }
  };
  $effect.pre(() => {
    finished = progress = null; // another person's, if somebody else has signed in
    if (!resumeKey || !finishedKey) return;
    try {
      finished = localStorage.getItem(finishedKey);
      const saved = JSON.parse(sessionStorage.getItem(resumeKey) ?? "null") as Progress | null;
      if (typeof saved?.id === "string") progress = saved;
    } catch {
      /* the Worker still holds the transition */
    }
  });
  const jump = (event: MouseEvent, id: string) => {
    event.preventDefault();
    document.getElementById(id)?.focus();
  };

  // As the Worker counts them: the current label and every filed proposal's (SPEC §11).
  const cycleTaken = $derived(
    newCycle.trim() !== "" &&
      [set.config.cycle, ...set.proposals.map((p) => p.cycle)].some((c) => cycleSlug(c) === cycleSlug(newCycle.trim())),
  );
  const words = $derived(closeWords(rows, choice, newCycle.trim()));
  const canClose = $derived(
    allDone &&
      newCycle.trim() !== "" &&
      !cycleTaken &&
      rows.every((r) => choice[r.number]) &&
      !rows.some((r) => (choice[r.number]?.note.length ?? 0) > MAX_NOTE),
  );
  // Where the first passage is recorded (the Worker's rule): the convention in Committee settings unless it is dated after today.
  const passedAt = $derived.by(() => {
    return conv && conv.date <= today()
      ? `Recorded as passed first at ${conv.name} on ${fmtDate(conv.date)}.`
      : `Recorded as passed first in ${set.config.cycle}, dated today, because ${conv ? `the ${meetingName} in Committee settings is dated after today` : "Committee settings has no adopting meeting dated today or earlier"}.`;
  });
  const BEHIND = {
    empty: "already in the published text",
    conflict: "no longer fits the new text",
    rebased: "earlier text, will need Update",
  } as const;

  /** The record as it stood when the dialog opened: one that moves under it is refused by the Worker, not closed unread. */
  let confirmVersion: number | undefined;
  /** The close made on this page: the copies it carried are then brought onto the new text at once (SPEC §19). */
  let closedHere = $state<string>();
  const closeCycle = async () => {
    const version = confirmVersion;
    if (!canClose || version === undefined) return;
    confirmOpen = false;
    at = "close";
    const before = set;
    const c = before.config;
    const expected = {
      cycle: c.cycle,
      ...(c["convention"] !== undefined && { convention: c["convention"] }),
      ...(c["committee_rules"] !== undefined && { committee_rules: c["committee_rules"] }),
    };
    const sent = rows.map((r) => {
      const x = choice[r.number]!;
      const carry = r.group !== "amendment" && x.outcome === "carry";
      return {
        number: r.number,
        outcome: carry ? "carry" : "close",
        ...(x.note.trim() && { note: x.note.trim() }),
        ...(carry && asksFirst(r.number) && x.passedFirst && x.ratify && { ratifyStatus: x.ratify }),
      };
    });
    const cycle = newCycle.trim();
    const convention = convName.trim() || convDate.trim() ? { name: convName.trim(), date: convDate.trim() } : null;
    const data = await run(AREA, "The cycle is closed.", (post) =>
      post("/api/admin/new-term", { set: setId, expectedDataVersion: version, expected, cycle, convention, rows: sent, date: today() }),
    );
    if (data) {
      immediate = data["receipt"] as CycleClose;
      closedHere = immediate.id;
    }
    // Refused: the list re-reads, so what changed shows before the next try.
    else if (!blocked) await refreshSnapshot().catch(() => undefined);
  };

  /** The latest closed cycle, whose archive can be downloaded again until another cycle closes. */
  const archived = $derived(textOnly ? null : (closed ?? (active?.cleared ? active : null)));
  const downloadArchive = async () => {
    const transition = archived;
    if (!transition) return;
    let revision: number | undefined;
    at = "archive";
    const downloaded = await exportBackup(async (download, signal) => {
      const snap = await refreshSnapshot();
      const current = snap.sets.find((s) => s.id === setId);
      const { version } = download;
      if (!current || version !== snap.revision) {
        throw new Error("The records changed while the archive was read. Check the cycle and try again.");
      }
      const editions = await Promise.all(
        current.editions.map(async ({ slug }) => {
          const res = await fetch(`/api/editions/${encodeURIComponent(setId)}/${encodeURIComponent(slug)}`, {
            cache: "no-store",
            redirect: "manual",
            signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
          });
          if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json"))
            throw new Error(`Edition ${slug} could not be downloaded.`);
          const edition = (await res.json()) as EditionDoc;
          if (edition.slug !== slug) throw new Error(`Edition ${slug} could not be downloaded.`);
          return edition;
        }),
      );
      if (editions.length && (await refreshSnapshot()).revision !== version)
        throw new Error("The records changed while the archive was read. Try again.");
      const archived = await packageCycleArchive(download, setId, editions, transition.id, signal);
      revision = version;
      return {
        blob: archived,
        filename: `${setId}-${cycleSlug(transition.previous)}-archive.zip`,
      };
    });
    if (downloaded && revision !== undefined && !transition.cleared) remember({ ...progressOf(transition.id), archiveVersion: revision });
  };

  const clear = async () => {
    const transition = closed;
    const version = archiveVersion;
    if (!transition || phase !== "archived" || version == null) return;
    clearOpen = false;
    at = "clear";
    if (await clearRoles?.(setId, version, transition.id)) {
      at = "archive"; // the archive went stale: the refusal belongs beside the button that takes a fresh one
      remember({ ...progressOf(transition.id), archiveVersion: undefined });
    }
  };

  const startAnother = () => {
    if (!closed?.cleared || !chairAssigned || !rulesChecked) return;
    finished = closed.id;
    try {
      if (finishedKey) localStorage.setItem(finishedKey, finished);
    } catch {
      /* this page still remembers the dismissal */
    }
    immediate = null;
    ownBackup = false;
    at = "";
    pasted = {};
    adopted = {};
    confirmed = {};
    moved = {};
    done = {};
    choice = {};
    someFirst = twoVotes();
    markSaid = "";
    newCycle = convName = convDate = "";
    remember(null);
  };

  let markSaid = $state("");
  const markAdopted = () => {
    const { mark, said } = markRecommended(rows, choice);
    for (const n of mark) choice[n]!.note = "Adopted as recommended";
    markSaid = said;
  };

  const backup = async () => {
    at = "backup";
    if (await exportBackup()) ownBackup = true;
  };
  // The stored text each paste was first compared with: one that changes under it (another admin's import) is said, not only redrawn.
  const against = new Map<string, string>();
  $effect(() => {
    for (const doc of set.documents) {
      if (!pasted[doc.id]?.trim()) against.delete(doc.id);
      else if (!against.has(doc.id)) against.set(doc.id, doc.base.sha);
      else if (against.get(doc.id) !== doc.base.sha) {
        against.set(doc.id, doc.base.sha);
        if (importing !== doc.id || !busy) untrack(() => (moved = { ...moved, [doc.id]: true }));
      }
    }
  });
  const readFile = async (id: string, input: HTMLInputElement) => {
    const f = input.files?.[0];
    if (f) pasted = { ...pasted, [id]: await f.text() };
    input.value = ""; // choosing the same file again (after editing the paste) reads it again
  };
  const importOne = async (doc: Doc) => {
    const p = prepared[doc.id];
    if (!p || !ready(doc)) return;
    const sentSha = doc.base.sha;
    moved = { ...moved, [doc.id]: false };
    delete done[doc.id];
    at = "import";
    importing = doc.id;
    before = set;
    ownBackup = backedUp; // the import moves the record: the backup that opened this step stays this term's restore point
    const data = await run(AREA, `${titleOf(doc.id)}: import finished.`, (post) =>
      post("/api/admin/import-document", { set: setId, doc: doc.id, expectedSha: sentSha, text: p.text }),
    );
    if (data) {
      done = { ...done, [doc.id]: data["changed"] === false ? "same" : "imported" };
      // A text-only import can be run again (a second correction), so its fields empty and stay.
      if (textOnly) {
        delete pasted[doc.id];
        delete adopted[doc.id];
        delete confirmed[doc.id];
      }
      return;
    }
    // Refused (most likely another import landed): read the record again so the comparison and the next try use the stored text as it is now.
    if (!blocked) {
      await refreshSnapshot().catch(() => undefined);
      moved = { ...moved, [doc.id]: set.documents.find((d) => d.id === doc.id)?.base.sha !== sentSha };
    }
  };
</script>

{#if !textOnly}<p class="help">
    At the end of a cycle: take a backup, then bring in the text the organization published. Each step opens when the one before it is done.
  </p>{/if}
<ol class="steps">
  <li>
    <h4>Download a backup</h4>
    <p class="help">A restore point taken before anything changes. Keep it outside Cloudflare.</p>
    {#if backedUp || closed}<p>Done: backup downloaded.</p>{/if}
    {#if !closed}<div class="actions">
        <button class="btn" disabled={busy || blocked} onclick={() => void backup()}>
          {backedUp ? "Download another backup" : "Download a backup"}
        </button>
      </div>{/if}
    {#if at === "backup"}{@render report(AREA)}{/if}
  </li>
  <li>
    <h4>Import the published text</h4>
    <p class="help">
      Paste each document as the organization published it, or choose its file. Never type the changes in by hand. Check the result before
      importing.
    </p>
    {#if closed && !allDone}
      <p>Done: every document is imported or unchanged.</p>
    {:else if backedUp && otherFormOpen && !ownBackup && !asked}
      <div class="actions">
        <button class="btn" onclick={() => (asked = true)}>Import for the new term…</button>
      </div>
    {:else if backedUp}
      {#each set.documents as doc (doc.id)}
        {@const p = prepared[doc.id]}
        {@const title = titleOf(doc.id)}
        {@const was = bodyStats(doc.base.text)}
        <section aria-labelledby={`${AREA}-${doc.id}`}>
          <h5 id={`${AREA}-${doc.id}`}>{title}</h5>
          <p role="status">
            {#if moved[doc.id] && !done[doc.id]}The stored text changed since this page was loaded (another import). The comparison below
              now uses it: check it before importing again.{/if}
          </p>
          {#if done[doc.id] && !(textOnly && pasted[doc.id])}
            <p>
              Done: {done[doc.id] === "imported"
                ? "the published text is imported."
                : done[doc.id] === "same"
                  ? "the published text is the one already stored; nothing changed."
                  : "marked unchanged."}
            </p>
          {/if}
          {#if textOnly || !done[doc.id]}
            <div class="fields">
              <label class="field">
                Published text
                <textarea
                  class="input"
                  rows={8}
                  aria-label={`Published text, ${title}`}
                  aria-invalid={p?.built.errors.length ? true : undefined}
                  aria-describedby={p?.built.errors.length ? `${AREA}-${doc.id}-error` : undefined}
                  value={pasted[doc.id] ?? ""}
                  oninput={(e) => (pasted = { ...pasted, [doc.id]: e.currentTarget.value })}></textarea>
                {#if p?.built.errors.length}<span class="error" aria-hidden="true" id={`${AREA}-${doc.id}-error`}>
                    {p.built.errors.join("; ")}
                  </span>{/if}
              </label>
              <label class="field">
                …or choose a file <input
                  class="input"
                  type="file"
                  accept=".md,.txt"
                  aria-label={`…or choose a file, ${title}`}
                  onchange={(e) => void readFile(doc.id, e.currentTarget)}
                />
              </label>
              <label class="field">
                Adopted (when and by whom) <input
                  class="input"
                  maxlength={MAX_ADOPTED}
                  required
                  aria-label={`Adopted (when and by whom), ${title}`}
                  value={adoptedOf(doc.id)}
                  oninput={(e) => (adopted = { ...adopted, [doc.id]: e.currentTarget.value })}
                />
                {#if adopted[doc.id] === undefined && keptLine(doc.id)}<span class="help">
                    From the text stored now. Change it if this text was adopted at another meeting.
                  </span>{/if}
              </label>
            </div>
            {#if p}
              {@const now = bodyStats(p.text)}
              <p>
                Stored now: {plural(was.words, "word")}, {plural(was.headings, "heading")}, {plural(was.paragraphs, "paragraph")}; text to
                import: {plural(now.words, "word")}, {plural(now.headings, "heading")}, {plural(now.paragraphs, "paragraph")}.
              </p>
              {#if p.built.dropped.length}<p>Taken out: {lines(p.built.dropped)}.</p>{/if}
              {#if p.built.hyphenated.length}<p>Joined across a line end (check each is one word): {lines(p.built.hyphenated)}.</p>{/if}
              {#if p.built.repeated.length}<p>
                  These lines repeat; take out any page header or footer: {p.built.repeated.join(" · ")}.
                </p>{/if}
              {#if p.built.wrapped.length}<p>
                  These Markdown lines look broken mid-sentence; join them in the paste if so: {lines(p.built.wrapped)}.
                </p>{/if}
              {@const parts = importParts(p.text)}
              <label class="field">
                Text to import, one sentence per line <textarea
                  class="input"
                  rows={12}
                  readonly
                  aria-label={`Text to import, one sentence per line, ${title}`}
                  value={parts.body}></textarea>
              </label>
              {#if parts.front.length}<p class="help">Kept with the text: {parts.front.join(" · ")}</p>{/if}
              <!-- Open from the start: the box under it says the difference was checked. -->
              <details open={p.changes.passages.length + p.changes.headings.length > 0}>
                <summary>
                  {p.changes.passages.length === 0 ? "No wording changes" : `${plural(p.changes.passages.length, "passage")} would change`}
                </summary>
                {#if p.changes.headings.length}<ul>
                    {#each p.changes.headings as h, i (i)}<li>{h.text}: {h.said}</li>{/each}
                  </ul>{/if}
                {#each p.changes.passages as c, i (c.at)}
                  {@const under = importPlace(doc.base.text, c.at, c.gone.length > 0)}
                  <div class="doc">
                    {#if under && (!i || under !== importPlace(doc.base.text, p.changes.passages[i - 1]!.at, p.changes.passages[i - 1]!.gone.length > 0))}<p
                        class="meta"
                      >
                        {under}
                      </p>{/if}
                    {#each c.gone as line}<p><del>{line}</del></p>{/each}
                    {#each c.come as line}<p><ins>{line}</ins></p>{/each}
                  </div>
                {/each}
              </details>
              {#if p.warning}
                <p class="notice is-info">{p.warning}</p>
                <label class="field">
                  <span>
                    <input
                      type="checkbox"
                      checked={confirmed[doc.id] === comparedOf(doc)}
                      onchange={(e) => (confirmed = { ...confirmed, [doc.id]: e.currentTarget.checked ? comparedOf(doc) : "" })}
                    /> I checked the difference; import this text.
                  </span>
                </label>
              {/if}
            {/if}
            <div class="actions">
              <button
                class="btn"
                aria-label={`Import ${title}`}
                disabled={busy || blocked || !ready(doc)}
                onclick={() => void importOne(doc)}
              >
                Import
              </button>
              {#if !textOnly}<button
                  class="btn is-plain"
                  aria-label={`This document did not change, ${title}`}
                  disabled={busy || blocked}
                  onclick={() => (done = { ...done, [doc.id]: "unchanged" })}
                >
                  This document did not change
                </button>{/if}
            </div>
            {#if checked(doc) && !adoptedOf(doc.id).trim()}<p class="help">Say when and by whom this text was adopted.</p>{/if}
          {/if}
          {#if at === "import" && importing === doc.id}{@render report(AREA)}{/if}
          {#if before && importing === doc.id && done[doc.id] === "imported"}
            {#key before}<ImportResult {before} {set} proposals={textOnly} run={textOnly} />{/key}
          {/if}
          <!-- "Adopted text changed" brings them onto the new text at once, and Admin lists what became of each. -->
          {#if !textOnly && importing === doc.id && done[doc.id] === "imported" && behindSaid}<p>
              {behindSaid} <a href={hashFor({ kind: "set", set: setId })}>See them in Proposals</a>.
            </p>{/if}
        </section>
      {/each}
      {#if allDone && !textOnly}<p>Done: every document is imported or unchanged.</p>{/if}
    {/if}
  </li>
  {#if !textOnly}<li>
      <h4>Close the cycle</h4>
      <p class="help">
        Every open proposal closes with this cycle; note what became of each. Choose Carry for one the new committee should take up. What
        you note is part of the record: anyone who can read the proposals sees it.
      </p>
      {#if closed}
        <p>
          Done: {plural(closed.closed, "proposal")} closed; the cycle is now {receipt?.id === closed.id
            ? set.config.cycle
            : closed.cycle}.{closed.carried.length
            ? ` Carried forward: ${closed.carried.map((c) => `#${set.proposals.find((p) => p.number === c.from)?.id ?? c.from} as #${c.id}`).join(", ")}.`
            : ""}
        </p>
        {#if phase !== "cleared"}<UpdateAll {set} scope="all" auto={closedHere} quiet={otherFormOpen} />{/if}
      {:else if allDone}
        <div class="fields">
          <label class="field">
            New cycle <input
              class="input"
              required
              aria-invalid={cycleTaken || undefined}
              aria-describedby={cycleTaken ? "nt-cycle-error" : undefined}
              value={newCycle}
              oninput={(e) => (newCycle = e.currentTarget.value)}
            />
            {#if cycleTaken}<span class="error" aria-hidden="true" id="nt-cycle-error">
                This set has used that cycle name before. Choose a new one.
              </span>{/if}
          </label>
          <label class="field">
            Next adopting meeting: name <input class="input" value={convName} oninput={(e) => (convName = e.currentTarget.value)} />
          </label>
          <label class="field">
            Next adopting meeting: date
            <input class="input" type="date" value={convDate} oninput={(e) => (convDate = e.currentTarget.value)} />
          </label>
        </div>
        <p class="help">
          Closing {set.config.cycle}{conv ? `; last meeting: ${conv.name}, ${conv.date}` : ""}. Leave the next meeting blank if it is not
          set yet.
        </p>
        <datalist id="nt-notes">
          {#each OUTCOME_NOTES as n (n)}<option value={n}></option>{/each}
        </datalist>
        {#if rows.length === 0}<p>No proposal is open.</p>{:else}<p class="help">
            Suggested: carry what the committee never decided and what your statuses mark to carry forward; close the rest.
          </p>
          {#if ratifiable.length}<label class="field">
              <span><input type="checkbox" bind:checked={someFirst} /> Some of these passed the first of two votes</span>
            </label>{/if}{/if}
        {#each GROUPS as [group, heading] (group)}
          {@const list = rows.filter((r) => r.group === group)}
          {#if list.length}
            <h5>{heading}</h5>
            {#if group === "recommended"}<div class="actions">
                <button class="btn is-plain" onclick={markAdopted}>Mark every recommended proposal: Adopted as recommended</button>
              </div>
              {@const differs = list.filter((r) => r.differs)}
              {#if differs.length}<p class="help">
                  The adopted text differs from what was recommended: {differs.map((r) => `#${r.id}`).join(", ")}.
                  {#if differs.some((r) => !choice[r.number]?.note.trim())}Say what became of {differs.length === 1 ? "it" : "each"}, for
                    example "Adopted with changes".{/if}
                </p>{/if}
              {@const unread = list.filter((r) => r.unread)}
              {#if unread.length}<p class="help">
                  The recommended wording of {unread.map((r) => `#${r.id}`).join(", ")} cannot be read here; check it against the published text.
                </p>{/if}
              <p class="help" role="status">{markSaid}</p>{/if}
            <ul class="close-list">
              {#each list as r (r.number)}
                {@render closeRow(r)}
              {/each}
            </ul>
          {/if}
        {/each}
        <div class="actions">
          <button
            class="btn is-danger"
            disabled={busy || blocked || !canClose}
            onclick={() => {
              confirmVersion = $snapshot?.revision;
              confirmOpen = true;
            }}
          >
            Close the cycle…
          </button>
        </div>
        {#if !canClose}<p class="help">
            {newCycle.trim() === ""
              ? "Name the new cycle above to close this one."
              : cycleTaken
                ? "Choose a cycle name this set has not used."
                : "Choose what becomes of each proposal, and keep each note within its limit, to close the cycle."}
          </p>{/if}
      {/if}
      {#if at === "close"}{@render report(AREA)}{/if}
    </li>
    <li>
      <h4>Download the cycle archive</h4>
      {#if !closed}<p class="help">
          A complete copy of the finished cycle for the organization's records. It opens once the cycle is closed.
        </p>{/if}
      {#if closed}
        <p class="help">The archive includes the outgoing roster, names and unpublished work. Keep it private and outside Cloudflare.</p>
        {#if phase !== "closed"}
          <p>{archiveVersion != null ? "Done: cycle archive downloaded." : "Role reset recorded for this cycle."}</p>
        {/if}
      {/if}
      {#if archived}
        {#if archived.cleared}<p class="help">
            {closed ? "" : `The last cycle closed is ${archived.previous}. `}The outgoing list of people is only in an archive downloaded
            before the roles were cleared.
          </p>{/if}
        <div class="actions">
          <button
            class={["btn", !(closed && phase === "closed") && "is-plain"]}
            disabled={busy || blocked}
            onclick={() => void downloadArchive()}
          >
            {closed && phase === "closed" ? "Download cycle archive" : "Download cycle archive again"}
          </button>
        </div>
      {/if}
      {#if at === "archive"}{@render report(AREA)}{/if}
    </li>
    <li>
      <h4>Clear the committee's roles</h4>
      <p class="help">
        Ends every role in this set so the incoming committee can be named. To keep someone on the new committee, add them again in People
        afterwards: you will need their email address. Do the archive first: this cannot be undone.
      </p>
      {#if closed && phase === "archived"}
        <div class="actions">
          <button class="btn is-danger" disabled={busy || blocked} onclick={() => (clearOpen = true)}>Clear this committee's roles…</button>
        </div>
      {:else if closed && phase === "cleared"}
        <p>Done: committee roles cleared.</p>
        {#if signInNeedsCheck}<div class="actions" aria-label="New term sign-in list">{@render signInControls?.(AREA)}</div>{/if}
      {/if}
      {#if at === "clear" || (at === "" && phase === "cleared")}{@render report(AREA)}{/if}
    </li>
    <li>
      <h4>Re-confirm rules and assign the incoming chair</h4>
      <p class="help">
        The rules below carry over from the last term. Read each one and its basis, then name the chair who will run the new committee.
      </p>
      {#if closed && phase === "cleared"}
        <dl>
          {#if minority}
            <dt>Minority-report minimum</dt>
            <dd>
              {minority.minSigners}
              {minority.minSigners === 1 ? "signer" : "signers"}{minority.allowed ? "" : " (minority reports disabled)"} · Basis: {minority.basis}
            </dd>
          {/if}
          {#each guidanceOf(set) as { title, rule } (title)}
            <dt>{title}</dt>
            <dd>{rule?.label}{rule?.detail ? ` · ${rule.detail}` : ""} · Basis: {rule?.basis ?? "Unspecified"}</dd>
          {/each}
          {#each set.config.documents as doc (doc.id)}
            <dt>{doc.title}: votes needed to adopt (change by importing config.yml alone)</dt>
            {#each doc.amendment_rules ?? [] as rule}
              <dd>
                {rule.articles?.join(", ") || `All ${unitWords(doc.structure).top}s`}: {rule.label} · Basis: {rule.detail || "Unspecified"}
              </dd>
            {/each}
            <dd>Default: {doc.default_rule?.label ?? "Unspecified"} · Basis: {doc.default_rule?.detail || "Unspecified"}</dd>
          {/each}
        </dl>
        <p>
          <a href="#admin-committee" onclick={(e) => jump(e, "admin-committee")}>Committee settings</a> ·
          <a href="#/admin">Instance settings</a>
        </p>
        {#if !rulesChecked}
          <button class="btn" disabled={!rulesHash} onclick={() => remember({ ...progressOf(closed.id), rules: rulesHash })}>
            Confirm the rules again
          </button>
        {:else if chairAssigned}
          <p>Done: rules re-confirmed and incoming chair assigned.</p>
          <button class="btn is-plain" onclick={startAnother}>Start another new term</button>
        {:else}
          <p>
            Done: rules re-confirmed. <a href="#admin-people" onclick={(e) => jump(e, "admin-people")}>Add the incoming chair in People</a>.
          </p>
        {/if}
      {/if}
    </li>{/if}
</ol>

{#snippet closeRow(r: Row)}
  {@const x = choice[r.number]}
  <li>
    <p>
      <strong>#{r.id}</strong>
      {r.title} · {r.decision}{#if r.behind}{DOT}{BEHIND[r.behind]}{/if}{#if r.reason}{DOT}Reason: {r.reason}{/if}
    </p>
    {#if r.carries}<p class="help">“{r.carries}” carries forward in Committee settings.</p>{/if}
    {#if x}
      {#if r.group === "amendment"}
        <p class="help">An amendment closes with its cycle.</p>
      {:else if noChange(r.id)}
        <p class="help">A minority report that asks for no change closes with its cycle.</p>
      {:else}
        <Seg
          label={`Carry or close #${r.id}`}
          name={`nt-row-${r.number}`}
          options={[
            { value: "carry", label: "Carry" },
            { value: "close", label: "Close" },
          ]}
          bind:value={x.outcome}
        />
        {#if x.outcome === "carry" && asksFirst(r.number)}
          <label class="field">
            <span>
              <input type="checkbox" bind:checked={x.passedFirst} /> It passed the first of the two votes it needs: carry it to be ratified
            </span>
          </label>
          {#if x.passedFirst}<p class="help">
              {firstPassage(r.number) ? `It keeps its first passage in ${firstPassage(r.number)}.` : passedAt}
            </p>{/if}
          {#if x.passedFirst}
            <label class="field">
              Status to carry it in <select class="input" aria-label={`Status to carry #${r.id} in`} bind:value={x.ratify}>
                {#each ratifiable as s (s.id)}<option value={s.id}>{s.label}</option>{/each}
              </select>
            </label>
          {/if}
        {/if}
      {/if}
      {#if r.group !== "minority"}<label class="field">
          What became of it <input
            class="input"
            list="nt-notes"
            maxlength={MAX_NOTE}
            aria-label={`What became of #${r.id}`}
            bind:value={x.note}
          />
        </label>{/if}
    {/if}
  </li>
{/snippet}

<Sheet bind:open={confirmOpen} title="Close the cycle?">
  <p>
    {words.close || "No proposal is open."} The cycle becomes {newCycle.trim()}. This cannot be undone except by restoring the backup.
  </p>
  {#if words.missing}<p>{words.missing}</p>{/if}
  <div class="actions">
    <button class="btn is-danger" disabled={busy || blocked || !canClose} onclick={() => void closeCycle()}>Close the cycle</button>
    <button class="btn is-plain" onclick={() => (confirmOpen = false)}>{words.missing ? "Go back" : "Cancel"}</button>
  </div>
</Sheet>
<Sheet bind:open={clearOpen} title="Clear this committee's roles?">
  <p>Everyone loses their role in {set.config.name}. Instance admins and people with roles in other sets keep their sign-in.</p>
  {#if holders.length}
    <ul>
      {#each holders as h (h.id)}<li>{h.name}: {h.role}</li>{/each}
    </ul>
  {/if}
  <p>To keep someone on the new committee, add them again in People afterwards: you will need their email address.</p>
  <p>People who have the site open will lose the page until you add them again.</p>
  <div class="actions">
    <button class="btn is-danger" disabled={busy || blocked} onclick={() => void clear()}>Clear this committee's roles</button>
    <button class="btn is-plain" onclick={() => (clearOpen = false)}>Cancel</button>
  </div>
</Sheet>
{#if at === "" && phase !== "cleared"}{@render report(AREA)}{/if}

<style>
  /* Admin's section rules do not reach into this component: the same spacing and action row, from tokens only. */
  .steps {
    padding-left: var(--s-5);
  }
  .steps > li + li {
    margin-top: var(--s-6);
  }
  h4 {
    margin-top: var(--s-6);
  }
  section {
    margin-top: var(--s-5);
  }
  .field,
  .fields,
  p {
    max-width: var(--measure);
  }
  .field {
    margin-top: var(--s-4);
  }
  /* What a step says about itself is set like the help and labels around it, so its lines end where the boxes do. */
  p {
    font-size: var(--t-small);
  }
  .fields + p,
  details {
    margin-top: var(--s-4);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    align-items: center;
    margin-top: var(--s-4);
  }
  .close-list {
    list-style: none;
    padding: 0;
  }
  .close-list > li {
    margin-top: var(--s-5);
  }
  /* A long list read for one thing, which half is chosen: the chosen half is inverted, as it is in dark. */
  .close-list :global(.seg label:has(:checked)) {
    background: var(--ink);
    color: var(--paper);
  }
</style>
