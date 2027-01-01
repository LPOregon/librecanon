<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { textLabel } from "../core/docLabel";
  import { SAMPLE, sampleAsked } from "../core/sample";
  import Help, { type HelpPage } from "./Help.svelte";
  import Icon from "./Icon.svelte";
  import Popover from "./Popover.svelte";
  import Seg from "./Seg.svelte";
  import Toast from "./Toast.svelte";
  import { copyLink } from "./copyLink";
  import { roleWords } from "../core/members";
  import NotFound from "./screens/NotFound.svelte";
  import MeetingNow from "./MeetingNow.svelte";
  import { menuKey, menuLeft, menuOpened } from "./menuKeys";
  import {
    accessRefused,
    arrived,
    checkDay,
    day,
    hasUnsentComment,
    lastDoc,
    openListAtTop,
    leavePicker,
    refreshSnapshot,
    remembered,
    route,
    setUpDraft,
    snapshot,
    textRoute,
  } from "../core/state";
  import { init } from "../core/state";
  import { ACTIVITY_PREFIX } from "../core/activityKeys";
  import { activityChanged } from "../core/proposalActivity";
  import { hashFor, landsItself, parseHash } from "../core/route";
  import { selectableIds } from "../core/select";
  import { applyTheme, readTheme, safeStorage, THEME_KEY, type Theme } from "../core/theme";
  import { checkVersion, loadVersion, type SetSnapshot } from "../core/snapshot";
  import { SnapshotRefused } from "../core/snapshotRefused";
  import { readSuggestionDrafts } from "../core/edit/suggestionDraft";
  import { ownedDraftPrefix, signoutClears } from "../core/edit/draft";
  import {
    catchUpSignOut,
    checkOpenPage,
    clearBrowserSession,
    ensureWorkerSession,
    SIGNOUT_KEY,
    loadSession,
    notOnList,
    notOnListAddress,
    notOnListOwner,
    unsentWording,
    pendingResume,
    refusalAsked,
    session,
    shellView,
    signOut,
    takeReturn,
    tryRecord,
  } from "../core/session";
  const themeOptions: { value: Theme; label: string }[] = [
    { value: "system", label: "System" },
    { value: "light", label: "Light" },
    { value: "dark", label: "Dark" },
  ];
  // main.ts already applied the stored choice before first paint; this keeps the control and the document in step.
  let theme = $state<Theme>(readTheme(safeStorage()));
  $effect(() => applyTheme(theme, document.documentElement, safeStorage()));
  // A choice made in another tab applies here too.
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_KEY || event.key === null) theme = readTheme(safeStorage());
    // What was read in another tab is read here too.
    if (event.key?.startsWith(ACTIVITY_PREFIX)) activityChanged.set(activityChanged.get() + 1);
    if (event.key === SIGNOUT_KEY && event.newValue) {
      // A private record stays dropped ("You cannot read…"); only an open one is read again, anonymously.
      const open = $snapshot?.visibility !== "private";
      clearBrowserSession(null);
      catchUpSignOut();
      failed = false;
      if (open) void refreshSnapshot().catch(() => {});
    }
  };
  let failed = $state(false);
  let online = $state(typeof navigator !== "undefined" ? navigator.onLine : true);
  let versionNotice = $state("");

  const snap = $derived($snapshot);
  const r = $derived($route);

  // What a screen works out from a set may hang on what day it is (a hold, the meeting ahead), so once the day turns under a page left open,
  // its sets are handed over anew, as a record read again hands them.
  const drawnOn = $derived((void snap, untrack(() => day.get())));
  const sets = $derived($day === drawnOn ? (snap?.sets ?? []) : (snap?.sets ?? []).map((s) => ({ ...s })));
  // The set for set-scoped routes; null on the picker and unknown routes.
  const set = $derived("set" in r ? (sets.find((s) => s.id === r.set) ?? null) : null);
  // Which nav tab the current route belongs to.
  const tab = $derived(
    r.kind === "combine"
      ? "combine"
      : r.kind === "text" || r.kind === "idea"
        ? "text"
        : r.kind === "reports"
          ? "reports"
          : r.kind === "admin"
            ? "admin"
            : r.kind === "people"
              ? "people"
              : "proposals",
  );
  // The task page "?" opens (SPEC §18); the picker and unknown routes get the Proposals page.
  const helpPage = $derived<HelpPage>(
    r.kind === "combine"
      ? "combine"
      : r.kind === "proposal"
        ? "proposal"
        : r.kind === "text" || r.kind === "idea"
          ? "text"
          : r.kind === "reports"
            ? "reports"
            : r.kind === "admin" || r.kind === "instance" || r.kind === "setup"
              ? "admin"
              : "proposals",
  );
  // The ruleset's accepted selection travels between its screens (SPEC §8); another ruleset's never appears here.
  let lastSetId = $state<string>();
  $effect(() => {
    if (set) lastSetId = set.id;
  });
  const returnSet = $derived(snap?.sets.length === 1 ? snap.sets[0] : snap?.sets.find((s) => s.id === lastSetId));
  const selForNav = $derived((set && $remembered[set.id]) || { ids: [], blanks: {} });
  // The badge counts what Combined would open: a remembered id that can no longer be selected (decided against, withdrawn, folded or
  // closed with its term) is not counted.
  const selCount = $derived(set ? selectableIds(set, selForNav.ids).filter((id) => set.proposals.some((p) => p.id === id)).length : 0);
  // Document-kind label for the Text tab (SPEC §8, DESIGN §6).
  const textTab = $derived(textLabel(set?.config.documents ?? []));
  // After in-app navigation, keyboard and screen-reader users land on the new screen's heading.
  $effect(() => {
    const to = $arrived;
    if (!to) return;
    const content = document.getElementById("content")!;
    let live = true;
    let from: Element | null = null;
    const take = () => {
      const at = document.activeElement;
      // The new screen has taken focus itself (the list's originating row), or the reader has moved on while it loaded: leave it.
      if ((at !== content && content.contains(at)) || (at !== from && at !== document.body)) return true;
      const heading = content.querySelector("h1");
      if (!heading) return false;
      if (landsItself(to) && !heading.hasAttribute("data-screen-load-error")) return true;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      return true;
    };
    // Wait for the screen's module and any reads it needs before its heading appears.
    const observer = new MutationObserver(() => {
      if (take()) observer.disconnect();
    });
    void tick().then(() => {
      from = document.activeElement;
      if (live && !take()) observer.observe(content, { childList: true, subtree: true });
    });
    return () => {
      live = false;
      observer.disconnect();
    };
  });
  // A bar that wraps (large text) is taller than its minimum: sticky headings and jumps follow its real height.
  let barHeight = $state(0);
  $effect(() => {
    if (barHeight) document.documentElement.style.setProperty("--bar-h", `${barHeight}px`);
    else document.documentElement.style.removeProperty("--bar-h");
  });
  // The two pages that come before any set: their bar has no tabs, only the way back and the person.
  const noSetPage = $derived(r.kind === "instance" || r.kind === "setup");
  // One title per route: "<page> · <ruleset> — LibreCanon" (picker: just LibreCanon).
  $effect(() => {
    if (r.kind === "instance") {
      document.title = "Admin — LibreCanon";
      return;
    }
    if (r.kind === "setup") {
      document.title = "Set up from a PDF — LibreCanon";
      return;
    }
    if (!set) {
      document.title = "LibreCanon";
      return;
    }
    const page =
      r.kind === "combine"
        ? "Combined"
        : r.kind === "text"
          ? textTab
          : r.kind === "idea"
            ? "Passage comment"
            : r.kind === "changes"
              ? "What changed"
              : r.kind === "reports"
                ? "Reports"
                : r.kind === "admin"
                  ? "Admin"
                  : r.kind === "people"
                    ? "People"
                    : r.kind === "proposal"
                      ? (() => {
                          const p = set.proposals.find((x) => x.id === r.id);
                          return p ? `#${p.id} ${p.title}` : `#${r.id}`;
                        })()
                      : "Proposals";
    document.title = `${page} · ${set.config.name} — LibreCanon`;
  });
  // Roles come from the Worker's `/api/session`; until its first answer nothing role-gated is shown, and a later check keeps the rights held.
  const storedName = $derived($session?.name ?? null);
  const canAdmin = $derived($session?.admin === true || (!!set && $session?.roles[set.id] === "chair"));
  // Signed in at Access but not in the tables: a line with Sign out replaces the Sign in button, which could only loop back here (SPEC §8).
  const unlisted = $derived($notOnList);
  /** The record was refused: nothing of it is held, and it is asked for again. */
  const barred = $derived(!snap && $accessRefused);
  const view = $derived(
    shellView({ held: !!snap, failed, refused: $accessRefused, asked: $refusalAsked, unlisted, address: $notOnListAddress }),
  );
  async function readAgain(first?: boolean) {
    await tryRecord(first);
    if (!snapshot.get()) return;
    leavePicker();
    arrived.set({ ...route.get() }); // the button or heading that held focus is gone
  }
  const inView = () => document.visibilityState === "visible" && navigator.onLine;
  $effect(() => {
    if (!barred) return;
    void readAgain(true);
    const timer = setInterval(() => inView() && void readAgain(), 30_000);
    return () => clearInterval(timer);
  });
  // A page left open asks who it is once a minute, as a window focus does (SPEC §8). Someone off the list is asked for too: they may be put back.
  const known = $derived(!!$session || unlisted);
  $effect(() => {
    if (!known || barred) return;
    const timer = setInterval(() => inView() && void checkOpenPage(), 60_000);
    return () => clearInterval(timer);
  });
  // A page left open past midnight turns its "today" over by itself.
  $effect(() => {
    const timer = setInterval(checkDay, 60_000);
    document.addEventListener("visibilitychange", checkDay);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", checkDay);
    };
  });
  // A review of a PDF is held in this tab only: closing it, or a reload, asks first.
  $effect(() => {
    if (!$setUpDraft) return;
    // Asked of the store: a sign-out drops the review and leaves the page before this effect is run again.
    const ask = (event: BeforeUnloadEvent) => {
      if (setUpDraft.get()) event.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  });
  // A screen that broke is drawn afresh when the reader goes elsewhere.
  let redraw: (() => void) | undefined;
  const onBroken = (error: unknown, reset: () => void) => {
    console.error(error);
    redraw = reset;
  };
  $effect(() => {
    void r;
    const again = redraw;
    redraw = undefined;
    if (again) untrack(again);
  });
  /** Sign out discards unsent wording and comments, and a review of a PDF (SPEC §20), so say so once when there is some; storage may be blocked, which is then no wording. */
  function leave() {
    const mine = ownedDraftPrefix($session?.activityOwner ?? $notOnListOwner);
    let drafts = Object.keys(readSuggestionDrafts()).length > 0 || hasUnsentComment() || !!setUpDraft.get()?.touched;
    try {
      drafts ||= Object.keys(localStorage).some((k) => signoutClears(k, mine));
    } catch {
      /* none to lose */
    }
    if (!drafts || confirm("Signing out discards your unsaved wording.")) signOut();
  }
  // A person taken off the list has no screen that opens a draft: their own unsent wording is listed here to copy. Read only.
  const unsent = $derived.by(() => {
    if (!unlisted) return [];
    try {
      return unsentWording(Object.keys(localStorage), (k) => localStorage.getItem(k), readSuggestionDrafts(), $notOnListOwner);
    } catch {
      return [];
    }
  });
  let toast = $state<Toast>();
  /** The wording the clipboard refused, opened to select by hand. */
  let byHand = $state("");
  async function copyWording(id: string, text: string) {
    const copied = await copyLink(text);
    byHand = copied ? "" : id;
    toast?.show(copied ? "Wording copied." : "Could not copy. Select the wording and copy it by hand.");
  }
  // The signed-in person's role in the active set, in plain words; null on the picker, where no set is active.
  const myRole = $derived(set && $session ? roleWords($session.roles[set.id]) : null);
  const initials = $derived(
    (storedName ?? "")
      .split(/\s+/)
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase(),
  );
  /** In a box Home scrolls: at its top already, Home moves the page. */
  const inScrollBox = (el: Element | null): boolean =>
    !!el &&
    el !== document.body &&
    ((el.scrollTop > 0 && /auto|scroll/.test(getComputedStyle(el).overflowY)) || inScrollBox(el.parentElement));
  /** Home takes the keyboard's place to the top with the page, or the next Tab goes back down to where it was. */
  function onKey(event: KeyboardEvent) {
    menuKey(event);
    // Not where Home is the control's own, or moves a box that scrolls by itself.
    const own = 'input:not([type="checkbox"], [type="radio"]), textarea, select, [contenteditable], dialog';
    const target = event.target as Element;
    if (event.key === "Home" && !event.defaultPrevented && !event.shiftKey && !target.closest(own) && !inScrollBox(target))
      document.getElementById("content")?.focus({ preventScroll: true });
  }
  async function focusCheck() {
    if (barred) return void readAgain();
    void loadSession();
    try {
      const version = await loadVersion();
      if (version && !checkVersion(version)) versionNotice = "A newer version of this site is available — reload.";
    } catch (e) {
      // An ended session: reading the record says so now. Anything else: saving checks again and reports it.
      if (e instanceof SnapshotRefused) void refreshSnapshot().catch(() => {});
    }
  }

  /** After a confirmed refusal the stored session is stale: forget it so sign-in really runs, and read the record again if it succeeds in place. */
  const signInAgain = async () => {
    session.set(null);
    await ensureWorkerSession();
    if (session.get()?.name) await readAgain();
  };
  onMount(() => {
    catchUpSignOut(); // before the return stash is read: it may be from before that sign-out
    // Restore an Access return before init can choose a default set for the empty fragment.
    const ret = takeReturn();
    if (ret && (!window.location.hash || window.location.hash === "#/")) window.location.hash = ret.hash;
    void init()
      .then(() => {
        void loadSession();
        if (!ret?.resume) return;
        const resume = ret.resume;
        if (hashFor(parseHash(ret.hash)) === hashFor(parseHash(window.location.hash))) pendingResume.set(resume);
      })
      .catch((e) => {
        if (e instanceof SnapshotRefused) return; // `barred` asks who is signed in and tries again
        failed = true;
        void loadSession();
      });
  });
</script>

{#snippet who()}
  <span class="meta">
    {storedName}{#if $session?.admin}{" · Admin"}{/if}
  </span>
  {#if set}
    {#if myRole}
      <span class="meta">{myRole.label} in {set.config.name}.</span>
    {:else}
      <span class="meta">No role in {set.config.name}.</span>
    {/if}
    {#if myRole || $session?.admin}<a href={`#/${set.id}/people`}>People in {set.config.name}</a>{/if}
  {/if}
  {#if !$session?.admin && $session?.founding === ""}<a href="#/admin">Import your document set</a>{/if}
{/snippet}
{#snippet loading()}
  <main role="status" aria-label="Loading">
    <span class="visually-hidden">Loading…</span>
    <span class="skeleton is-title" aria-hidden="true"></span>
    <span class="skeleton is-row" aria-hidden="true"></span>
    <span class="skeleton is-row" aria-hidden="true"></span>
    <span class="skeleton is-row" aria-hidden="true"></span>
    <span class="skeleton is-row" aria-hidden="true"></span>
  </main>
{/snippet}
{#snippet unsentList()}
  {#if unsent.length}
    <section class="unsent" aria-label="Unsent wording">
      <p>Wording you had not sent is still on this device. Copy what you want to keep: it cannot be sent from here.</p>
      <ul>
        {#each unsent as draft (draft.id)}
          <li>
            <details open={!snap || byHand === draft.id}>
              <summary>{draft.label}</summary>
              <p class="words">{draft.text}</p>
            </details>
            <button type="button" class="btn" aria-label={`Copy ${draft.label}`} onclick={() => void copyWording(draft.id, draft.text)}>
              Copy
            </button>
          </li>
        {/each}
      </ul>
      <Toast bind:this={toast} />
    </section>
  {/if}
{/snippet}
{#snippet screenFailed()}
  <main>
    <div class="empty" role="alert">
      <h1 class="lead" data-screen-load-error>Couldn’t load this screen.</h1>
      <p>Check your connection and try again.</p>
      <button class="btn" onclick={() => window.location.reload()}>Retry</button>
    </div>
  </main>
{/snippet}
{#snippet setUp()}
  <svelte:boundary failed={screenFailed} onerror={onBroken}>
    {#await import("./screens/SetUp.svelte")}
      {@render loading()}
    {:then { default: SetUp }}
      <SetUp />
    {:catch}
      {@render screenFailed()}
    {/await}
  </svelte:boundary>
{/snippet}
{#snippet admin(activeSet: SetSnapshot | null)}
  {#await import("./screens/Admin.svelte")}
    {@render loading()}
  {:then { default: Admin }}
    <Admin set={activeSet} />
  {:catch}
    {@render screenFailed()}
  {/await}
{/snippet}
<svelte:window
  onstorage={onStorage}
  ononline={() => (online = true)}
  onoffline={() => (online = false)}
  onfocus={focusCheck}
  onkeydown={onKey}
  ontogglecapture={menuOpened}
  onfocusin={menuLeft}
/>
<a
  class="skip"
  href="#content"
  onclick={(e) => {
    e.preventDefault();
    document.getElementById("content")?.focus();
  }}
>
  Skip to content
</a>
{#if set && $route.kind === "set"}
  <a
    class="skip no-print"
    href="#content"
    onclick={(e) => {
      e.preventDefault();
      // Pressed before the list is drawn, it goes where the other link does.
      (document.getElementById("proposal-search") ?? document.getElementById("content"))?.focus();
    }}
  >
    Skip to search
  </a>
{/if}
<header class="app-bar" bind:offsetHeight={barHeight}>
  <a class="wordmark" href="#/"><span><i>Libre</i>Canon</span></a>
  {#if set}
    {#if snap!.sets.length > 1}
      <!-- The only way back to the list of committees, so it is drawn as a link and named for where it goes. -->
      <a class="set-name" href="#/" title={`${set.config.name} (all committees)`} aria-label={`${set.config.name}, all committees`}>
        <span>{set.config.name}</span>
      </a>
    {:else}
      <span class="set-name" title={set.config.name}><span>{set.config.name}</span></span>
    {/if}
    <!-- Pressing the tab one is already on goes to the top of it, as a phone's tab bar does: its address does not change, so nothing else would happen. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (the links inside take the keys) -->
    <nav
      class="nav"
      aria-label="Main"
      onclick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // opening it elsewhere leaves this page where it is
        const link = (e.target as Element).closest("a");
        if (link?.getAttribute("aria-current") === "page" && link.getAttribute("href")!.split("?")[0] === location.hash.split("?")[0])
          scrollTo({ top: 0 });
      }}
    >
      <!-- On Text it is the page's own document, so pressing it again scrolls to the top. -->
      <a
        href={hashFor(textRoute(set.id, $route.kind === "text" ? { [set.id]: $route.doc } : $lastDoc))}
        aria-current={tab === "text" ? "page" : undefined}
      >
        <Icon name="text" />
        {textTab}
      </a>
      <a
        href={hashFor({ kind: "set", set: set.id, sel: selForNav })}
        aria-current={tab === "proposals" ? "page" : undefined}
        onclick={(e) => {
          if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) openListAtTop(set.id);
        }}
      >
        <Icon name="proposals" />
        Proposals
      </a>
      <a href={hashFor({ kind: "combine", set: set.id, sel: selForNav })} aria-current={tab === "combine" ? "page" : undefined}>
        <Icon name="combine" />
        Combined{#if selCount > 0}
          <span class="count">{selCount}</span>{/if}
      </a>
      <a href={`#/${set.id}/reports`} aria-current={tab === "reports" ? "page" : undefined}>
        <Icon name="reports" />
        Reports
      </a>
      {#if canAdmin}
        <a href={`#/${set.id}/admin`} aria-current={tab === "admin" ? "page" : undefined}>
          <Icon name="admin" />
          Admin
        </a>
      {/if}
    </nav>
  {:else if noSetPage && snap?.sets.length}
    <a class="btn is-plain" href={returnSet ? hashFor({ kind: "set", set: returnSet.id, sel: $remembered[returnSet.id] }) : "#/"}>
      {returnSet ? "Back to " + returnSet.config.name : "Document sets"}
    </a>
  {/if}
  {#if set || noSetPage}
    {#if storedName}
      <button class="avatar" popovertarget="person-menu" aria-label={`Signed in as ${storedName}. Open account menu.`}>
        {initials}
      </button>
      {#if myRole}<span class="meta role">{"·\u00a0"}{myRole.label}</span>{/if}
      <Popover id="person-menu" beside>
        {@render who()}
        <Seg label="Theme" name="theme" options={themeOptions} bind:value={theme} />
        <button type="button" onclick={leave}>Sign out</button>
      </Popover>
    {:else if set && !unlisted}
      <button type="button" class="btn is-plain" onclick={() => void ensureWorkerSession()}>
        <span class="short">Sign in</span><span class="whole">Sign in to take part</span>
      </button>
    {/if}
  {/if}
  {#if (!set && !noSetPage) || !storedName}
    <!-- Signed out, or on a screen with no ruleset (picker, unknown route): the person menu is not there to hold it. -->
    <!-- No ruleset: neither the person menu nor the bar's Sign in is here, so both live in this group (SPEC §8). -->
    {#if !set && !storedName && !unlisted}
      <button type="button" class="btn is-plain theme-end" onclick={() => void ensureWorkerSession()}>
        <span class="short">Sign in</span><span class="whole">Sign in to take part</span>
      </button>
    {/if}
    <button type="button" class="btn is-plain" class:theme-end={!set && (storedName || unlisted)} popovertarget="theme-menu">Theme</button>
    <Popover id="theme-menu" beside>
      {#if storedName}{@render who()}{/if}
      <Seg label="Theme" name="theme" options={themeOptions} bind:value={theme} />
      {#if storedName}<button type="button" onclick={leave}>Sign out</button>{/if}
    </Popover>
  {/if}
  <Help page={helpPage} set={set && $session?.roles[set.id] ? set.id : null} />
  {#if set}<MeetingNow {set} />{/if}
</header>
<div id="content" tabindex="-1">
  {#if unlisted && snap && $notOnListAddress !== undefined}
    <div class="notice is-info" role="status">
      <span class="who">
        {#if $notOnListAddress}Signed in as {$notOnListAddress}, which is not on this site’s list.{:else}Signed in, but your address is not
          on this site’s list.{/if}
      </span>
      <button type="button" class="btn is-plain" onclick={leave}>Sign out</button>
    </div>
    {@render unsentList()}
  {/if}
  {#if SAMPLE}
    <p
      class="notice is-info demo"
      role="status"
      tabindex="-1"
      {@attach (el) => {
        if ($sampleAsked) el.focus();
      }}
    >
      <span>Demo, read-only: signing in, commenting and proposing work on a real instance, not here.</span>
      <a href="https://github.com/LPOregon/librecanon/blob/main/SETUP.md">Set up your own</a>
    </p>
  {/if}
  {#if versionNotice}<p class="notice" role="alert">{versionNotice}</p>{/if}
  {#if r.kind === "setup" && ($setUpDraft || snap)}
    <!-- What was read and chosen is the person's own, and stays on the screen when the record may not be read for a while. One branch for
         both, so that the page is not made anew when a PDF has been read. -->
    {@render setUp()}
  {:else if view === "not-listed"}
    <main>
      <!-- The screen that held focus is gone: focus starts on the heading, which reads its explanation with it, so no alert repeats it. -->
      <div class="empty">
        <h1 class="lead who" tabindex="-1" aria-describedby="not-listed-why" {@attach (el) => el.focus()}>
          {$notOnListAddress ? `You are signed in as ${$notOnListAddress}.` : "You are signed in."}
        </h1>
        <p id="not-listed-why">
          {$notOnListAddress ? "That address" : "Your address"} is not on this site’s list. If you were on it before, the chair or an admin may
          have taken you off. Proposal drafts and comments you typed while signed in are kept on this device, unless you signed out. Sign out
          to try another address.
        </p>
        <button type="button" class="btn" onclick={leave}>Sign out</button>
      </div>
      {@render unsentList()}
    </main>
  {:else if view === "failed"}
    <main>
      <div class="empty" role="alert">
        {#if !online}
          <h1 class="lead">You’re offline.</h1>
          <p>Connect to load the committee’s record, then try again.</p>
        {:else}
          <h1 class="lead">Couldn’t read the record.</h1>
          <p>The snapshot didn’t load. Check your connection and try again.</p>
        {/if}
        <button class="btn" onclick={() => window.location.reload()}>Retry</button>
      </div>
    </main>
  {:else if view === "cannot-read"}
    <main>
      <div class="empty">
        <h1 class="lead" tabindex="-1" aria-describedby="cannot-read-why" {@attach (el) => el.focus()}>
          You cannot read this committee’s record right now.
        </h1>
        <p id="cannot-read-why">The list of people may be changing, or your sign-in ran out.</p>
        <button type="button" class="btn" onclick={() => void readAgain()}>Try again</button>
        <button type="button" class="btn" onclick={() => void signInAgain()}>Sign in</button>
      </div>
    </main>
  {:else if !snap}
    {@render loading()}
  {:else if r.kind === "picker"}
    <main>
      {#if snap.sets.length === 0}
        <h1>No documents yet</h1>
        {#if $session?.admin}
          <p>Add the first document (bylaws, a platform or rules) from its PDF. Or invite its chair to do that.</p>
          <p><a class="btn is-primary" href="#/admin/setup">Set up from a PDF</a></p>
          <p><a href="#/admin">Invite people or import documents</a></p>
        {:else if $session?.founding === ""}
          <p>
            You are invited to set up a set of documents (bylaws, a platform or rules). Add the first from its PDF, and you become its
            chair.
          </p>
          <p><a class="btn is-primary" href="#/admin/setup">Set up from a PDF</a></p>
          <p><a href="#/admin">Import documents</a></p>
        {:else}
          <p>An admin has not added any yet.</p>
        {/if}
      {:else}
        <h1>Choose a document set</h1>
      {/if}
      {#if snap.sets.length > 0}
        <ul class="picker">
          {#each snap.sets as s (s.id)}
            {@const open = s.proposals.filter((p) => p.state === "open").length}
            <li>
              <a href={`#/${s.id}/text`}>
                <span class="picker-name">{s.config.name}</span>
                <span class="meta">
                  {s.config.documents.length}
                  {s.config.documents.length === 1 ? "document" : "documents"} · {open}
                  {open === 1 ? "proposal" : "proposals"}
                </span>
              </a>
            </li>
          {/each}
        </ul>
      {/if}
      {#if snap.sets.length > 0 && $session?.admin}<p><a href="#/admin">Instance admin</a></p>{/if}
      {#if snap.sets.length > 0 && !$session?.admin && $session?.founding === ""}<p><a href="#/admin">Import your document set</a></p>{/if}
    </main>
  {:else if r.kind === "instance"}
    <svelte:boundary failed={screenFailed} onerror={onBroken}>{@render admin(null)}</svelte:boundary>
  {:else if !set}
    <NotFound />
  {:else}
    <!-- A screen is remounted when the set changes, so state seeded from `set` never outlives it. -->
    <svelte:boundary failed={screenFailed} onerror={onBroken}>
      {#key set.id}
        {#if r.kind === "set"}
          {#await import("./screens/Proposals.svelte")}
            {@render loading()}
          {:then { default: Proposals }}
            <Proposals {set} sel={r.sel ?? { ids: [], blanks: {} }} pending={r.filter === "pending"} />
          {:catch}
            {@render screenFailed()}
          {/await}
        {:else if r.kind === "combine"}
          {#await import("./screens/Combine.svelte")}
            {@render loading()}
          {:then { default: Combine }}
            <Combine {set} sel={r.sel} passage={r.passage} glance={r.glance} />
          {:catch}
            {@render screenFailed()}
          {/await}
        {:else if r.kind === "proposal"}
          {#await import("./screens/Proposal.svelte")}
            {@render loading()}
          {:then { default: Proposal }}
            {#key r.id}
              <Proposal {set} id={r.id} activity={r.activity} />
            {/key}
          {:catch}
            {@render screenFailed()}
          {/await}
        {:else if r.kind === "text"}
          {#await import("./screens/Bylaws.svelte")}
            {@render loading()}
          {:then { default: Bylaws }}
            {#key set.id}<Bylaws {set} doc={r.doc} line={r.line} view={r.view} note={r.note} />{/key}
          {:catch}
            {@render screenFailed()}
          {/await}
        {:else if r.kind === "idea"}
          {#await import("./screens/PassageIdea.svelte")}
            {@render loading()}
          {:then { default: PassageIdea }}
            {#key r.ideaId}<PassageIdea {set} ideaId={r.ideaId} visibility={snap.visibility} />{/key}
          {:catch}
            {@render screenFailed()}
          {/await}
        {:else if r.kind === "changes"}
          {#await import("./screens/WhatChanged.svelte")}
            {@render loading()}
          {:then { default: WhatChanged }}
            {#key r.doc}<WhatChanged {set} doc={r.doc} />{/key}
          {:catch}
            {@render screenFailed()}
          {/await}
        {:else if r.kind === "reports"}
          {#await import("./screens/Reports.svelte")}
            {@render loading()}
          {:then { default: Reports }}
            <Reports
              {set}
              snapshot={snap}
              illustration={r.illustration}
              edition={r.edition}
              complete={r.complete}
              compare={r.compare}
              canPublish={$session?.roles[set.id] === "chair"}
            />
          {:catch}
            {@render screenFailed()}
          {/await}
        {:else if r.kind === "admin"}
          {@render admin(set)}
        {:else if r.kind === "people"}
          {#await import("./screens/People.svelte")}
            {@render loading()}
          {:then { default: People }}
            <People {set} />
          {:catch}
            {@render screenFailed()}
          {/await}
        {/if}
      {/key}
    </svelte:boundary>
  {/if}
</div>

<style>
  /* Narrower than this the longer words push the bar onto another line. */
  .short {
    display: none;
  }
  @media (width < 64rem) {
    .short {
      display: inline;
    }
    .whole {
      display: none;
    }
  }
  .avatar {
    width: var(--control-h);
    height: var(--control-h);
    flex: none; /* a crowded bar ellipsizes the set name; the avatar stays round */
    margin-left: auto;
    border: 1px solid var(--line-strong);
    border-radius: var(--r-pill);
    background: transparent;
    color: var(--ink);
    font: 600 var(--t-small) / 1 var(--sans);
    cursor: pointer;
  }
  .unsent {
    max-width: 40rem;
    padding: var(--s-4);
  }
  .unsent ul {
    list-style: none;
    margin: var(--s-4) 0 0;
    padding: 0;
    display: grid;
    gap: var(--s-3);
  }
  .unsent li {
    display: flex;
    align-items: start;
    justify-content: space-between;
    gap: var(--s-3);
    overflow-wrap: anywhere;
  }
  .unsent summary {
    cursor: pointer;
  }
  .words {
    white-space: pre-wrap;
  }
  .who {
    overflow-wrap: anywhere;
  }
  /* The demo banner's link is never broken; on a narrow phone it takes a line of its own under the sentence. */
  .demo > a {
    white-space: nowrap;
  }
  @media (width < 30rem) {
    .demo {
      flex-direction: column;
      align-items: start;
    }
  }
  /* Beside the initials where the bar has room; on a narrower one the account menu says it. */
  .role {
    flex: none;
    margin-inline-start: calc(var(--s-2) - var(--bar-gap));
  }
  @media (width < 64rem) {
    .role {
      display: none;
    }
  }
  .picker {
    list-style: none;
    margin: var(--s-6) 0 0;
    padding: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--s-4);
    max-width: 40rem;
  }
  .picker ~ p {
    margin-top: var(--s-4);
  }
  .picker a {
    display: block;
    padding: var(--s-5);
    background: var(--surface);
    border-radius: var(--r-2);
    text-decoration: none;
  }
  .picker a:hover {
    outline: 2px solid var(--line-strong);
  }
  .picker-name {
    display: block;
    margin-bottom: var(--s-1);
    overflow-wrap: anywhere;
    font: 600 var(--t-title) / 1.3 var(--serif);
    color: var(--ink);
  }
</style>
