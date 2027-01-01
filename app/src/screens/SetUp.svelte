<script lang="ts">
  // Set up a set from a PDF (SPEC §15). The PDF is read in the browser; pdf.js is fetched only once a file has been chosen. What was read,
  // chosen and typed is `setUpDraft`, so leaving for another page keeps it; nothing is stored until Create.
  import { dump } from "js-yaml";
  import { onDestroy, tick, untrack } from "svelte";
  import { canon } from "../../core/canon";
  import { createSet, refusalText, saveWrite } from "../../core/client";
  import { ended } from "../../core/edit/draft";
  import { today } from "../../core/format";
  import { buildSet, buildTexts, type FieldProblems, type Fields, slug } from "../../core/importPdf/build";
  import { type Block, blockOfPage, type Hyphen, isSentence, pagesToCheck, type Role } from "../../core/importPdf/detect";
  import { printedLines, putBack, startReview } from "../../core/importPdf/review";
  import { firstSession, loadSession, notOnList, session } from "../../core/session";
  import { refreshSnapshot, route, setUpDraft, type SetUpDraft, snapshot, writeRecovery } from "../../core/state";
  import { storeZip } from "../../core/zip";
  import RecoveryBar from "../RecoveryBar.svelte";
  import Seg from "../Seg.svelte";
  import Sheet from "../Sheet.svelte";

  const uid = $props.id();
  const ROLES: Array<[Role | "out", string]> = [
    ["title", "Title"],
    ["level1", "Heading"],
    ["level2", "Subheading"],
    ["text", "Text"],
    ["out", "Leave out"],
  ];
  /** Cloudflare's free plan saves a longer document too slowly (SPEC §15). */
  const LONG = 600;
  /** So many lines are drawn at once, and more when asked for. */
  const ROWS = 3000;

  /** Who is signed in has been answered: until then nobody is told that the page is not for them. */
  let asked = $state(false);
  void firstSession.then(() => (asked = true));
  const may = $derived(!!$session?.admin || $session?.founding === "");
  const draft = $derived($setUpDraft);
  // Typing in a field makes a new draft with the same parts and choices, and leaves the texts as they are.
  const parts = $derived(draft?.parts);
  const choices = $derived(draft?.choices);
  const texts = $derived(parts && choices && untrack(() => buildTexts(draft!.pages, draft!.read, parts, choices)));
  const built = $derived(draft && texts ? buildSet(texts, draft.fields) : null);
  const off = $derived($writeRecovery !== null);
  const plural = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
  const list = (items: Array<string | number>) =>
    items.length < 2 ? `${items[0] ?? ""}` : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  const onPages = (pages: number[]) => `page${pages.length === 1 ? "" : "s"} ${list(pages)}`;

  let reading: AbortController | undefined;
  onDestroy(() => reading?.abort());

  // ---- Choosing the file

  let status = $state("");
  async function choose(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    reading?.abort();
    const mine = (reading = new AbortController());
    status = "Reading the PDF…";
    let pdf: typeof import("../pdfText");
    try {
      pdf = await import("../pdfText");
    } catch {
      if (mine.signal.aborted) return;
      input.value = "";
      status = "The PDF reader did not load. Check your connection, then reload the page.";
      return;
    }
    try {
      const pages = await pdf.readPdf(file, mine.signal);
      if (mine.signal.aborted) return;
      const review = startReview(pages, $snapshot?.organization, today().slice(0, 4));
      setUpDraft.set({ ...review, touched: false, idTyped: false, checked: { pages: "", words: "" } });
      status = "";
      await tick();
      document.getElementById(`${uid}-name`)?.focus();
    } catch (e) {
      if (mine.signal.aborted) return;
      input.value = ""; // so the same file can be chosen again, once it has been put right
      status = e instanceof pdf.PdfRefused ? e.message : "This PDF could not be read.";
    }
  }

  let asking = $state(false);
  async function startOver() {
    asking = false;
    setUpDraft.set(null);
    await tick();
    document.getElementById(`${uid}-file`)?.focus();
  }

  // ---- What the admin changes

  const change = (patch: Partial<SetUpDraft>) => draft && setUpDraft.set({ ...draft, touched: true, ...patch });
  const pick = (patch: Partial<SetUpDraft["choices"]>) => draft && change({ choices: { ...draft.choices, ...patch } });
  const type = (patch: Partial<Fields>) => draft && change({ fields: { ...draft.fields, ...patch } });
  const typeDoc = (i: number, patch: Partial<Fields["documents"][number]>) =>
    draft && type({ documents: draft.fields.documents.map((d, k) => (k === i ? { ...d, ...patch } : d)) });
  const typeName = (name: string) => draft && type({ name, ...(draft.idTyped ? {} : { id: slug(name) }) });
  const typeId = (id: string) => draft && change({ idTyped: true, fields: { ...draft.fields, id } });

  const isOut = (b: Block) => draft?.choices.out[b.id] ?? b.out !== null;
  const isJoined = (i: number) => i > 0 && !!draft?.choices.joined.includes(i);
  const roleOf = (b: Block, i: number): Role => draft?.choices.roles[b.id] ?? (b.role === "title" && isJoined(i) ? "level1" : b.role);
  function setRole(b: Block, value: string) {
    if (!draft) return;
    const { roles, out } = draft.choices;
    if (value === "out") pick({ out: { ...out, [b.id]: true } });
    else pick({ out: { ...out, [b.id]: false }, roles: { ...roles, [b.id]: value as Role } });
  }
  const join = (i: number, joins: boolean) =>
    draft && pick({ joined: [...draft.choices.joined.filter((k) => k !== i), ...(joins ? [i] : [])] });

  // ---- What is shown

  let view = $state<"headings" | "all">("headings");
  /** A line that was a heading, or that the admin changed, stays in the list of headings, so that a change does not take it from under the hand. */
  const inHeadings = (b: Block) => b.role !== "text" || draft?.choices.roles[b.id] !== undefined || draft?.choices.out[b.id] !== undefined;
  let room = $state(ROWS);
  const shown = $derived(
    (draft?.parts ?? []).map(({ blocks }) =>
      blocks.filter((b) => (!b.out || draft!.choices.out[b.id] !== undefined) && (view === "all" || inHeadings(b))),
    ),
  );
  const all = $derived(shown.reduce((n, part) => n + part.length, 0));
  const rows = $derived.by(() => {
    let left = room;
    return shown.slice(0, room).map((blocks) => {
      const part = blocks.slice(0, left);
      left -= part.length;
      return part.map((b, k) => ({ b, page: view === "all" && b.page !== part[k - 1]?.page ? b.page : null }));
    });
  });
  /** The length of each document, by the part it starts with. */
  const lineCounts = $derived(
    new Map((draft?.parts ?? []).flatMap((_, i) => (isJoined(i) ? [] : [i])).map((i, k) => [i, built?.lineCounts[k] ?? 0])),
  );
  const allBlocks = $derived(draft?.parts.flatMap((p) => p.blocks) ?? []);
  const listed = $derived({
    contents: allBlocks.filter((b) => b.out === "contents"),
    cover: allBlocks.filter((b) => b.out === "cover"),
  });
  const leftOut = $derived(
    [
      listed.contents.length ? `the contents list (${plural(listed.contents.length, "line")})` : "",
      listed.cover.length ? plural(listed.cover.length, "cover line") : "",
    ].filter(Boolean),
  );
  const doubtful = $derived([...listed.contents, ...listed.cover].some((b) => isSentence(b.text)));
  const printed = $derived(draft ? printedLines(draft) : []);

  const hyphens = $derived(allBlocks.flatMap((b) => (isOut(b) ? [] : b.hyphens.map((h) => ({ h, page: b.page })))));
  const open = $derived(hyphens.filter(({ h }) => h.choice === null));
  const settled = $derived(hyphens.filter(({ h }) => h.choice !== null));
  const notes = $derived(draft?.parts.flatMap((p) => p.notes) ?? []);
  const noHeadings = $derived(!allBlocks.some((b) => !isOut(b) && ["level1", "level2"].includes(roleOf(b, 0))));

  const disordered = $derived(draft ? pagesToCheck(draft.read, draft.parts) : []);
  const words = $derived((texts?.oddWords ?? []).map((w) => `${w.word} (page ${w.page})`));
  // A tick holds for what was listed when it was made: put a line back, and the pages may be others.
  const pagesTicked = $derived(!disordered.length || draft?.checked.pages === disordered.join());
  const wordsTicked = $derived(!words.length || draft?.checked.words === words.join());
  const toCheck = $derived(!!(open.length || settled.length || notes.length || noHeadings || disordered.length || words.length));

  async function showMore() {
    const next = shown.flat()[room];
    room += ROWS;
    await tick();
    document.getElementById(`${uid}-line-${next?.id}`)?.focus();
  }
  async function showPage(page: number) {
    if (!draft) return;
    view = "all";
    room = Infinity;
    await tick();
    const at = document.getElementById(`${uid}-line-${blockOfPage(draft.read, draft.parts, page)}`);
    at?.scrollIntoView({ block: "center" });
    at?.focus({ preventScroll: true });
  }

  // ---- Creating the set

  let createBtn: HTMLButtonElement | undefined = $state();
  /** The set just made, until the record that holds it has been read. */
  let made = $state<{ id: string; founder: boolean } | null>(null);

  let saving = $state(false);
  const taken = $derived(
    !!draft && !draft.sent && (draft.taken === draft.fields.id || !!$snapshot?.sets.some((s) => s.id === draft.fields.id)),
  );
  const fieldError = (at: keyof FieldProblems): string | undefined =>
    at === "id" && taken ? "That address is already used. Choose another." : built?.fieldProblems[at];
  const empty = (at: keyof FieldProblems): boolean => {
    if (!draft || at === "adopted") return false;
    const [key, i] = at.split(" ") as [string, string?];
    const value = i === undefined ? draft.fields[key as "name"] : draft.fields.documents[Number(i)]?.[key as "title"];
    return !value?.trim();
  };
  const LABELS: Record<string, string> = {
    name: "Name",
    short: "Short name",
    id: "Address",
    cycle: "Cycle",
    adopted: "Adopted",
    title: "Title",
    kind: "Kind",
    vote: "Vote to amend",
  };
  const wrongFields = $derived([
    ...new Set([...(Object.keys(built?.fieldProblems ?? {}) as Array<keyof FieldProblems>), ...(taken ? (["id"] as const) : [])]),
  ]);

  // Signing in from this tab leaves the page, and the review with it.
  const SIGN_IN = "You are not signed in here. Sign in in another tab, then come back to this one.";
  /** Why Create is off, or null. */
  const why = $derived.by(() => {
    if (!built) return null;
    if (!$session && $notOnList) return "You are not on this site’s list any more, so you cannot create this.";
    if (!$session) return SIGN_IN;
    if (!may) return "Only an admin can create this.";
    if (off) return null; // the bar above says it
    const left = [
      built.problems.length ? "settle what is listed under “Before you create”" : "",
      ...[["fill in", wrongFields.filter(empty)] as const, ["correct", wrongFields.filter((k) => !empty(k))] as const].map(
        ([verb, fields]) => (fields.length ? `${verb} ${list([...new Set(fields.map((k) => LABELS[k.split(" ")[0]!]!))])}` : ""),
      ),
      built.unsettled ? `settle ${plural(built.unsettled, "broken word")}` : "",
      pagesTicked ? "" : `check ${onPages(disordered)}`,
      wordsTicked ? "" : "check the words with odd letters",
    ].filter(Boolean);
    return left.length ? `To create this, ${list(left)}.` : null;
  });

  /** The record has the set as it was sent. One with the same texts and another name or vote is somebody else's. */
  const holds = ({ id, config, texts }: NonNullable<SetUpDraft["sent"]>): boolean => {
    const set = $snapshot?.sets.find((s) => s.id === id);
    return (
      !!set &&
      canon(set.config) === config &&
      set.documents.length === Object.keys(texts).length &&
      set.documents.every((d) => texts[d.id] === d.base.text)
    );
  };

  /** Also run when the page was left while the create was sent: then it only takes the founder's new rights. */
  async function openSet(id: string, founder: boolean) {
    setUpDraft.set(null);
    if (founder) await loadSession(); // the grant became the chair of this set
    made = null;
    if (route.get().kind === "setup") window.location.hash = `#/${id}/text`;
  }
  /** What was sent is settled: it was refused, or the record does not have it. */
  const settle = (patch: Partial<SetUpDraft>) => {
    const held = setUpDraft.get();
    if (held) setUpDraft.set({ ...held, sent: undefined, ...patch });
  };

  async function create() {
    if (!draft || !built || why || off) return;
    const { config, files } = built;
    const founder = !$session?.admin;
    const sent = {
      id: config.id,
      config: canon(config),
      texts: Object.fromEntries(config.documents.map((d) => [d.id, ended(files[d.file]!)])),
    };
    setUpDraft.set({ ...draft, sent, error: undefined });
    const out = await saveWrite(createSet(config, files), () => {
      made = { id: config.id, founder };
      setUpDraft.set(null);
    });
    if (out.kind === "saved") return openSet(config.id, founder);
    if (out.kind === "saved-refresh-failed") {
      if (founder) await loadSession(); // here too if the page was left; the set is opened once the record has been read
      return;
    }
    if (out.kind === "uncertain") return; // the effect below settles it
    if (out.kind === "refused" && out.refusal.error === "set-exists") {
      // An earlier create of this same set may have gone through without its answer.
      await refreshSnapshot().catch(() => {});
      if (holds(sent)) return openSet(sent.id, founder);
      settle({ taken: sent.id });
      await tick();
      document.getElementById(`${uid}-id`)?.focus();
      return;
    }
    const said = () => {
      if (out.kind === "preflight-failed") return out.message;
      return out.refusal.status === 401 ? SIGN_IN : [refusalText(out.refusal), ...(out.refusal.problems ?? [])].join(" ");
    };
    settle({ error: said() });
    await tick();
    if (document.activeElement === document.body) createBtn?.focus();
  }

  $effect(() => {
    if ($writeRecovery !== null || saving || !made || !$snapshot?.sets.some((s) => s.id === made!.id)) return;
    const { id, founder } = made;
    untrack(() => void openSet(id, founder));
  });
  // The answer to a create was lost, and the record has been read since: it says whether the set was made. Here too after leaving the page.
  $effect(() => {
    if ($writeRecovery !== null || !$snapshot) return;
    untrack(() => {
      const sent = setUpDraft.get()?.sent;
      if (!sent || saving) return;
      if (holds(sent)) void openSet(sent.id, !$session?.admin);
      else settle({});
    });
  });
  async function press() {
    saving = true;
    try {
      await create();
    } finally {
      saving = false;
    }
  }

  function downloadFiles() {
    if (!draft || !built) return;
    const zip = storeZip({ "config.yml": dump(built.config, { noRefs: true, lineWidth: -1 }), ...built.files });
    const url = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug(draft.fields.id) || "documents"}-setup.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
</script>

{#snippet field(at: keyof FieldProblems, label: string, value: string, type: (v: string) => void, title?: string, placeholder?: string)}
  {@const key = at.replace(" ", "-")}
  {@const blank = empty(at)}
  {@const wrong = blank ? undefined : fieldError(at)}
  <div class="field">
    <label for={`${uid}-${key}`}>{label}</label>
    <input
      id={`${uid}-${key}`}
      class="input"
      {value}
      {title}
      {placeholder}
      autocomplete="off"
      disabled={off}
      aria-invalid={wrong ? true : undefined}
      aria-describedby={wrong || (blank && built?.fieldProblems[at]) ? `${uid}-${key}-note` : undefined}
      oninput={(e) => type(e.currentTarget.value)}
    />
    {#if wrong}<span class="error" id={`${uid}-${key}-note`}>{wrong}</span>
    {:else if blank && built?.fieldProblems[at]}<span class="help is-state" id={`${uid}-${key}-note`}>required</span>{/if}
  </div>
{/snippet}

{#snippet roleMenu(b: Block, i: number)}
  <select
    aria-label={`What this line is: ${b.text.slice(0, 80)}`}
    disabled={off}
    value={isOut(b) ? "out" : roleOf(b, i)}
    onchange={(e) => setRole(b, e.currentTarget.value)}
  >
    {#each ROLES as [value, label] (value)}<option {value}>{label}</option>{/each}
  </select>
{/snippet}

{#snippet broken(h: Hyphen, page: number)}
  {@const choice = draft?.choices.hyphens[h.at] ?? h.choice}
  <li class="broken">
    <span class="seg" role="group" aria-label={`${h.before}- at a line’s end, then ${h.after}`}>
      {#each [["join", `${h.before}${h.after}`], ["keep", `${h.before}-${h.after}`]] as const as [value, word] (value)}
        <button
          type="button"
          aria-pressed={choice === value}
          disabled={off}
          onclick={() => draft && pick({ hyphens: { ...draft.choices.hyphens, [h.at]: value } })}
        >
          {word}
        </button>
      {/each}
    </span>
    <span class="meta">page {page}</span>
  </li>
{/snippet}

<main>
  <h1>Set up from a PDF</h1>
  {#if !draft}
    {#if made}
      <p role="status">The set is made.</p>
      <RecoveryBar />
    {:else if may}
      <div class="fields">
        <label class="field">
          Choose a PDF
          <input
            id={`${uid}-file`}
            class="input"
            type="file"
            title="The PDF is read on this device. Nothing is sent until you create the set."
            accept="application/pdf,.pdf"
            onchange={(e) => void choose(e.currentTarget)}
          />
        </label>
        <p class="help is-state" role="status">{status}</p>
      </div>
    {:else if asked}
      <p>Only an admin can use this page.</p>
    {/if}
  {:else if built}
    <p class="over">
      <button type="button" class="btn" disabled={off} onclick={() => (draft.touched ? (asking = true) : void startOver())}>
        Start over
      </button>
    </p>
    <div class="set">
      {@render field("name", "Name", draft.fields.name, typeName, "The organization or committee, in full.")}
      {@render field("short", "Short name", draft.fields.short, (short) => type({ short }), "Shown where the full name has no room.")}
      {@render field("id", "Address", draft.fields.id, typeId, "The word in this set’s web address. It cannot be changed afterwards.")}
      {@render field(
        "cycle",
        "Cycle",
        draft.fields.cycle,
        (cycle) => type({ cycle }),
        "The term the committee is working in, such as 2027.",
      )}
      {@render field(
        "adopted",
        "Adopted",
        draft.fields.adopted,
        (adopted) => type({ adopted }),
        "When and where this text was adopted, shown with it. Leave it blank if you are not sure.",
      )}
    </div>

    <div class="view">
      <Seg
        label="Show"
        name={`${uid}-view`}
        options={[
          { value: "headings", label: "Headings" },
          { value: "all", label: "All text" },
        ]}
        bind:value={view}
      />
    </div>

    {#each rows as part, i (i)}
      {@const joined = isJoined(i)}
      {@const doc = draft.fields.documents[i]!}
      <section class="document" aria-label={joined ? "Joined to the document above" : doc.title || "Document"}>
        {#if !joined}
          <div class="about">
            {@render field(`title ${i}`, "Title", doc.title, (title) => typeDoc(i, { title }))}
            {@render field(
              `kind ${i}`,
              "Kind",
              doc.kind,
              (kind) => typeDoc(i, { kind }),
              "What the document is, such as Bylaws or Platform: the word on the site’s first tab.",
            )}
            {@render field(
              `vote ${i}`,
              "Vote to amend",
              doc.vote,
              (vote) => typeDoc(i, { vote }),
              "The vote an amendment needs, such as: Two-thirds vote at a convention. Shown on each proposal. Leave it blank if you are not sure.",
            )}
          </div>
          {@const lines = lineCounts.get(i) ?? 0}
          <p class="meta">
            {plural(lines, "line")}{#if lines > LONG}: more than the {LONG} that Cloudflare’s free plan saves quickly{/if}
          </p>
        {/if}
        {#if i > 0}
          <p>
            <button type="button" class="btn" disabled={off} onclick={() => join(i, !joined)}>
              {joined ? "Make this a document of its own" : "Join to the document above"}
            </button>
          </p>
        {/if}
        {#if part.length}
          <ul class="lines">
            {#each part as { b, page } (b.id)}
              {#if page !== null}<li class="label">Page {page}</li>{/if}
              <li class="line" class:is-out={isOut(b)} id={`${uid}-line-${b.id}`} tabindex="-1">
                {@render roleMenu(b, i)}
                <span class="words is-{roleOf(b, i)}">{b.text}</span>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/each}

    {#if all > room}
      <p class="more">
        <button type="button" class="btn" onclick={() => void showMore()}>Show more</button>
        <span class="meta">{room.toLocaleString("en-US")} of {plural(all, "line")} shown</span>
      </p>
    {/if}

    {#if toCheck}
      <section>
        <h2>To check</h2>
        {#if noHeadings}<p class="meta">No headings were found.</p>{/if}
        {#if notes.length}
          <ul>
            {#each notes as note, n (n)}<li>{note}</li>{/each}
          </ul>
        {/if}
        {#if open.length}
          <h3>Words broken at a line’s end</h3>
          <ul class="bare">
            {#each open as { h, page } (h.at)}{@render broken(h, page)}{/each}
          </ul>
        {/if}
        {#if settled.length}
          <details>
            <summary>{plural(settled.length, "broken word")} settled by the rest of the text</summary>
            <ul class="bare">
              {#each settled as { h, page } (h.at)}{@render broken(h, page)}{/each}
            </ul>
          </details>
        {/if}
        {#if disordered.length}
          <h3>Pages to compare with the PDF</h3>
          <p class="pages">
            {#each disordered as page (page)}
              <button type="button" class="btn" onclick={() => void showPage(page)}>Show page {page}</button>
            {/each}
          </p>
          <label class="tick-row">
            <input
              class="check"
              type="checkbox"
              disabled={off}
              checked={pagesTicked}
              onchange={(e) => change({ checked: { ...draft.checked, pages: e.currentTarget.checked ? disordered.join() : "" } })}
            />
            I compared {onPages(disordered)} with the PDF
          </label>
        {/if}
        {#if words.length}
          <h3>Words with odd letters</h3>
          <ul class="odd">
            {#each words as word, n (n)}<li>{word}</li>{/each}
          </ul>
          <label class="tick-row">
            <input
              class="check"
              type="checkbox"
              disabled={off}
              checked={wordsTicked}
              onchange={(e) => change({ checked: { ...draft.checked, words: e.currentTarget.checked ? words.join() : "" } })}
            />
            I read these words
          </label>
        {/if}
      </section>
    {/if}

    {#if printed.length || leftOut.length}
      <section>
        <h2>Left out</h2>
        {#if printed.length}
          <h3>Printed on every page</h3>
          <ul class="bare">
            {#each printed as p (p.pattern)}
              <li class="printed">
                <span class="words">
                  {#if p.lineNumbers}The numbers beside the lines{:else}“{p.example}”{#if p.last !== p.example}
                      to “{p.last}”{/if}{/if}
                  <span class="meta">
                    {p.back ? "put back on" : "on"}
                    {plural(p.pages.length, "page")}{#if p.check && !p.back}. Check this one: it reads like part of the text{/if}
                  </span>
                </span>
                <button
                  type="button"
                  class="btn"
                  aria-label={`${p.back ? "Leave out" : "Put back"}: ${p.lineNumbers ? "the numbers beside the lines" : p.example}`}
                  disabled={off}
                  onclick={() => change(putBack(draft, p.pattern, !p.back))}
                >
                  {p.back ? "Leave out" : "Put back"}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if leftOut.length}
          <details open={doubtful}>
            <summary>
              Before the text: {list(leftOut)}{#if doubtful}. Check these: some read like part of the text{/if}
            </summary>
            <ul class="lines">
              {#each [...listed.cover, ...listed.contents].sort((a, b) => a.id - b.id).slice(0, room) as b (b.id)}
                <li class="line" class:is-out={isOut(b)}>
                  {@render roleMenu(b, 0)}
                  <span class="words is-text">{b.text}</span>
                </li>
              {/each}
            </ul>
          </details>
        {/if}
      </section>
    {/if}

    {#if built.problems.length}
      <section>
        <h2>Before you create</h2>
        <ul class="problems">
          {#each built.problems.slice(0, 50) as problem, n (n)}<li>{problem}</li>{/each}
          {#if built.problems.length > 50}<li>And {plural(built.problems.length - 50, "more line")} like these.</li>{/if}
        </ul>
      </section>
    {/if}

    <RecoveryBar />
    {#if draft.error}<p class="notice" role="alert">{draft.error}</p>{/if}
    <div class="finish">
      <button
        type="button"
        class="btn is-primary"
        bind:this={createBtn}
        aria-busy={$writeRecovery === "pending"}
        aria-describedby={why ? `${uid}-why` : undefined}
        disabled={off || !!why}
        onclick={() => void press()}
      >
        Create
      </button>
      <button
        type="button"
        class="btn"
        title="A zip of the config.yml and the documents as they are now, to correct by hand and import."
        onclick={downloadFiles}
      >
        Download these files
      </button>
      {#if why}<span class="meta" id={`${uid}-why`}>{why}</span>{/if}
    </div>
  {/if}
</main>

<Sheet bind:open={asking} title="Start over?">
  <p>What you chose and typed here is dropped. The PDF is not changed.</p>
  {#snippet footer()}
    <button type="button" class="btn is-danger" onclick={() => void startOver()}>Start over</button>
  {/snippet}
</Sheet>

<style>
  .fields,
  .set,
  .view,
  .document,
  section {
    margin-top: var(--s-6);
  }
  .fields {
    max-width: 40rem;
  }
  .set,
  .about {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
    align-items: start;
    gap: var(--s-4);
    max-width: 68rem;
  }
  .document {
    padding-top: var(--s-5);
    border-top: 1px solid var(--line);
  }
  .over {
    margin-top: var(--s-5);
  }
  .document > p {
    margin-top: var(--s-3);
  }
  h3 {
    margin-top: var(--s-4);
  }
  ul.bare,
  ul.lines {
    margin: var(--s-3) 0 0;
    padding: 0;
    list-style: none;
  }
  .line {
    display: grid;
    grid-template-columns: 9rem minmax(0, var(--measure));
    align-items: baseline;
    gap: var(--s-3);
    padding-block: var(--s-1);
    /* A long document has two thousand of these. */
    content-visibility: auto;
    contain-intrinsic-size: auto 2.75rem;
  }
  .lines > .label {
    padding-top: var(--s-4);
    scroll-margin-top: var(--bar-h);
  }
  .words {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .line > .words {
    font: 400 var(--t-read) / 1.5 var(--serif);
  }
  .line > :is(.is-title, .is-level1, .is-level2) {
    font-weight: 600;
  }
  .line > .is-level2 {
    padding-inline-start: var(--s-5);
  }
  .line > .is-text {
    padding-inline-start: var(--s-6);
  }
  .line.is-out > .words {
    color: var(--ink-2);
    text-decoration: line-through;
  }
  .broken,
  .printed,
  .pages,
  .more,
  .finish {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s-2) var(--s-3);
  }
  .broken,
  .printed {
    padding-block: var(--s-1);
  }
  .broken > .seg {
    flex-wrap: wrap;
    max-width: 100%;
  }
  .broken button {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .odd,
  .problems {
    max-width: var(--measure);
    overflow-wrap: anywhere;
  }
  .problems {
    color: var(--danger);
  }
  details {
    margin-top: var(--s-4);
  }
  .finish {
    margin-top: var(--s-6);
  }
  @media (width < 48rem) {
    .line {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--s-1);
      padding-block: var(--s-2);
    }
    .line > select {
      justify-self: start;
    }
    .line > .words {
      padding-inline-start: 0;
    }
  }
</style>
