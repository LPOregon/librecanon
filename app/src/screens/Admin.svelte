<script lang="ts">
  import { tuck } from "../tuck";
  import { onDestroy, tick, untrack } from "svelte";
  import type { FieldErrors } from "../../core/fieldProblems";
  import { missingRuleMessages, missingRules, unknownKeys, validateStatuses } from "../../core/admin";
  import {
    loadReviewConfig,
    loadRoster,
    refusalText,
    saveWrite,
    send,
    testReviewConnection,
    type WriteRequest,
    type Person,
    type SignInDrift,
    type UpdateNotice,
  } from "../../core/client";
  import { MAX_INSTRUCTIONS, REVIEW_FAILURE, type ReviewConfig } from "../../core/review";
  import { isSafeName, ROLE_WORDS, ROLES, roleWords } from "../../core/members";
  import { fmtDate, fmtLocalDate } from "../../core/format";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";
  import AdminBackup from "./AdminBackup.svelte";
  import AdminCommittee from "./AdminCommittee.svelte";
  import AdminDeleteSet from "./AdminDeleteSet.svelte";
  import AdminImport from "./AdminImport.svelte";
  import AdminInstance from "./AdminInstance.svelte";
  import AdminLog from "./AdminLog.svelte";
  import AdminReview from "./AdminReview.svelte";
  import AdminSeed from "./AdminSeed.svelte";
  import type { AdminContext } from "./adminContext";
  import NewTerm from "./NewTerm.svelte";
  import UpdateAll from "./UpdateAll.svelte";
  import type { CycleClose } from "../../core/newTerm";
  import { ensureWorkerSession, loadSession, notOnList, session } from "../../core/session";
  import { recoveryFocus } from "../recoveryFocus";
  import { checkWriteRecord, readPassively, refreshSnapshot, snapshot, writeRecovery } from "../../core/state";
  import { isWorkerSnapshot } from "../../core/snapshot";
  import { watchPassage } from "../../core/passageUpdates";
  import { updating } from "../../core/updateAll";
  import { ENGINE_DATE, ENGINE_VERSION, type SetSnapshot, type Visibility } from "../../core/snapshot";

  const KNOWN_CONFIG_KEYS = [
    "v",
    "id",
    "name",
    "short",
    "source",
    "cycle",
    "convention",
    "report_order",
    "minority_report",
    "documents",
    "statuses",
    "template",
    "committee_rules",
  ];

  // No set on the instance page (`#/admin`): an empty instance has nowhere else to import its first one.
  let { set }: { set: SetSnapshot | null } = $props();
  let backupSection = $state<AdminBackup>();
  let backupTaken = $state<string | number>();
  let settingsSection = $state<AdminInstance>();
  let reviewSection = $state<AdminReview>();
  let committeeSection = $state<AdminCommittee>();

  const snap = $derived($snapshot);
  // A primitive, so an effect that reads it re-runs when the set changes and not each time a refresh hands over a new `set` object.
  // (The marks effect below also reads the snapshot's revision: clearing them whenever the record moves is what it is for.)
  const setId = $derived(set?.id ?? "");
  const isAdmin = $derived($session?.admin === true);
  const isChair = $derived(!!set && $session?.roles[set.id] === "chair");
  // The founding chair (SPEC §10): a pending grant imports one new set (on `#/admin`); the set it founded may be re-imported and seeded while it is empty.
  const founding = $derived($session?.admin ? undefined : $session?.founding);
  const founded = $derived(founding ? snap?.sets.find((s) => s.id === founding) : undefined);
  const founderChairs = $derived(!!founded && $session?.roles[founded.id] === "chair" && (!set || set.id === founded.id));
  const maySeed = $derived(founderChairs && founded?.proposals.length === 0);
  const mayImport = $derived((!set && founding === "") || maySeed);
  // Whether this page is the grant holder's at all: read from their rights alone, so a snapshot still catching up never says "only an admin".
  const founderPage = $derived(
    founding !== undefined && (founding === "" || $session?.roles[founding] === "chair") && (!set || set.id === founding),
  );

  let mounted = true;
  onDestroy(() => (mounted = false));
  let busy = $state(false);
  // A result that could not be known keeps every action off until the record has been read again: a second click could write twice.
  // App-wide, so leaving this screen and coming back never re-enables a write before the record has been read.
  // So does a run that brings proposals onto a new text: one write at a time, and its next one must find the way free.
  const blocked = $derived($writeRecovery !== null || $updating);
  const uncertain = $derived($writeRecovery === "uncertain");
  const refreshFailed = $derived($writeRecovery === "refresh");
  let recoverBtn: HTMLButtonElement | undefined = $state();
  // The message that explains a recovery goes when the recovery does, even if another screen's read cleared it.
  // The form to refill when a recovery clears: the area of the write that caused it, or (after a remount, when that is lost) the
  // form as it was filled from a snapshot that predates a confirmed save, which must never be saved back over it.
  let recoveryArea = "";
  const staleForm = untrack(() => $writeRecovery !== null);
  let recoveryNote = $state(false);
  $effect(() => {
    if ($writeRecovery === null && recoveryNote) {
      recoveryNote = false;
      error = null;
    }
  });
  // When a recovery appears its button takes focus: the control that was just clicked is now disabled.
  const focusRecovery = recoveryFocus(untrack(() => $writeRecovery));
  $effect(() => focusRecovery($writeRecovery, recoverBtn, busy));
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let problems = $state<string[]>([]);
  let area = $state("");
  // The field a refusal is about (DESIGN §7): its id -> the reason, shown beside it; the first one takes focus.
  let fieldErr = $state<FieldErrors>({});
  const fa = (id: string) => ({
    id,
    "aria-invalid": fieldErr[id] ? true : undefined,
    "aria-describedby": fieldErr[id] ? `${id}-error` : undefined,
  });
  /** Typing in a marked field takes its mark off: the reason was about what was there. */
  const unmark = (e: Event) => {
    const id = (e.target as HTMLElement).id;
    if (id in fieldErr) fieldErr = Object.fromEntries(Object.entries(fieldErr).filter(([k]) => k !== id));
  };
  // What the instance does not have yet, said to the person who can fix it (SPEC §15): an admin is told what is missing, a chair who to ask.
  const ACCESS_ADMIN =
    "Adding or removing someone needs this instance's Cloudflare Access connection, which is not set up. The Cloudflare account holder sets it up in the Cloudflare dashboard: the Worker's CF_ACCOUNT_ID and CF_ACCESS_POLICY_ID variables and its CF_ACCESS_TOKEN secret (SETUP.md). Changing the role of someone already on the list still works, and so does giving them a first role.";
  const ACCESS_CHAIR =
    "Adding or removing someone is not set up on this site: its Cloudflare Access settings are missing. Ask an admin. Changing the role of someone already on the list still works.";
  const DELETE_SET_ACCESS =
    "The set was not deleted: removing the people who still hold a role in it needs this instance's Cloudflare Access connection, which is not set up (SETUP.md).";
  // A sign-in list check reports wherever its button sits, so the refusal wording follows the action, not the area.
  let checking = false;
  const refusedWords = (r: Parameters<typeof refusalText>[0]) =>
    r.error === "access-not-configured"
      ? checking || area === "signin"
        ? "The sign-in list cannot be checked because Cloudflare Access is not set up."
        : area === "delete-set"
          ? DELETE_SET_ACCESS
          : isAdmin
            ? ACCESS_ADMIN
            : ACCESS_CHAIR
      : refusalText(r);

  /**
   * Every action goes through `saveWrite` (stale-tab guard, one POST, one snapshot read). A refusal says why and lists what the Worker
   * listed; an answer that cannot be known is never repeated for the person. Returns the Worker's answer when it accepted the request.
   */
  // Each `where` has a heading `admin-<where>`: a recovery returns focus to it.
  const run = async (
    where: string,
    label: string,
    request: WriteRequest,
    fields?: (problems: string[]) => FieldErrors,
    readPrivate?: () => Promise<unknown>,
  ): Promise<Record<string, unknown> | null> => {
    area = where;
    fieldErr = {};
    error = null;
    notice = null;
    problems = [];
    busy = true;
    try {
      const out = await saveWrite(request, undefined, readPrivate);
      switch (out.kind) {
        case "preflight-failed":
          error = out.message;
          return null;
        case "refused":
          error = refusedWords(out.refusal);
          problems = out.refusal.problems ?? [];
          if (fields) {
            fieldErr = fields(problems);
            if (Object.keys(fieldErr).length)
              void tick().then(() => document.querySelector<HTMLElement>('main.admin [aria-invalid="true"]:not([readonly])')?.focus());
          }
          if (out.refusal.error === "signed-out") session.set(null);
          // A chair refused here has lost the right since the page was drawn (SPEC §10): say so, and drop the controls.
          if (out.refusal.error === "forbidden" && !isAdmin && (where === "import" || where === "seed" || where === "committee")) {
            error =
              where === "committee"
                ? "You can no longer change the date of the adopting meeting: your role has changed. Ask an admin."
                : "You can no longer import or seed this set: an admin may have changed it, or your role. Ask an admin.";
            await loadSession();
            void tick().then(() => {
              if (!document.activeElement || document.activeElement === document.body) document.getElementById("admin-top")?.focus();
            });
          }
          return null;
        case "uncertain":
          recoveryNote = true;
          recoveryArea = where;
          error = "The result could not be confirmed. Check the record before trying again.";
          return null;
        default:
          notice = label;
          toaster?.show(label);
          if (out.kind === "saved-refresh-failed") recoveryArea = where;
          // The form shows what the record says now: a restore or a save must not leave old values to be saved back over it.
          if (out.kind === "saved") refill(where);
          return out.data;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : "That failed.";
      return null;
    } finally {
      busy = false;
    }
  };

  /** Recovery after an uncertain or saved-but-unread action: only the snapshot read, never a second write. */
  const checkRecord = async () => {
    busy = true;
    try {
      // The record and any private section the write left to read (the machine-review settings), or the lock would never clear.
      await checkWriteRecord();
      if ($writeRecovery !== null) {
        error = "The record could not be read yet. Try again.";
        return;
      }
      if (!isAdmin) await loadSession(); // the unconfirmed write may have changed a founding chair's own rights
      // Only a settings or backup action (or a form left stale by a remount) follows the record: other recoveries keep unsaved edits.
      if (staleForm) refill("backup");
      else refill(recoveryArea);
      // The recovery button is gone and Admin has no single primary control: focus the heading of the section that was saved, whose
      // notice sits under it (the page heading when a remount lost which one).
      const at = recoveryArea;
      if (at === "new-term") await loadPeople();
      void tick().then(() => {
        const now = document.activeElement;
        // Only where focus was lost with the button: never pull it back from somewhere the person moved it during the read.
        if (now && now !== document.body && now.isConnected) return;
        (document.getElementById(`admin-${at}`) ?? document.getElementById("admin-top"))?.focus();
      });
      recoveryArea = "";
      error = null;
    } catch {
      error = "Couldn't read the record. Try again.";
    } finally {
      busy = false;
    }
  };

  // People (SPEC §10, Roster by member id): the table lists the set's people, and every action acts on a row by its id. An email is typed
  // only to add a person: the Worker fingerprints it and drops it, and nothing here remembers an address.
  let email = $state("");
  let name = $state("");
  let role = $state<(typeof ROLES)[number]>("member");
  let makeAdmin = $state(false);
  // With no set there is no role to give: the invitation is a founding grant, or the admin flag.
  const GRANTS = [
    [
      "founding",
      "Founding chair",
      "May import one new document set and becomes its chair; until it has a proposal or an admin changes it, may import it again or seed it. No instance settings, backups or restore.",
    ],
    [
      "admin",
      "Instance admin",
      "May do everything here: import and seed any set, change settings, back up and restore, and manage everyone.",
    ],
  ] as const;
  let grantKind = $state<"founding" | "admin">("founding");
  const roles = $derived(
    isAdmin ? (["chair", "member", "alternate", "nonvoting"] as const) : (["member", "alternate", "nonvoting"] as const),
  );
  const words = roleWords;
  const addLabel = $derived(set ? "Add person" : "Invite");

  let roster = $state<Person[] | null>(null);
  let rosterFailure = $state<"signed-out" | "read" | null>(null);
  /** The sign-in list may be out of step with the committee list (SPEC §10): the Worker keeps saying so until a clean check. */
  let drift = $state<SignInDrift | null>(null);
  /** What the updater last reported (SPEC §7 table 25): the Worker sends it to chairs and admins only, with the roster. */
  let update = $state<UpdateNotice | null>(null);
  let rosterRead = 0;
  let rosterSet = $state("");
  let termReceipt = $state<CycleClose>();
  let textOpen = $state(false);
  // The last text imported under "Adopted text changed": its proposals are brought onto it at once, without a press (SPEC §19).
  let imported = $state<{ set: string; title: string; run: number }>();
  const importText: typeof run = async (where, label, request) => {
    const data = await run(where, label, request);
    const doc = set?.config.documents.find((d) => d.id === data?.["doc"]);
    if (doc && data?.["changed"] === true) imported = { set: setId, title: doc.title, run: (imported?.run ?? 0) + 1 };
    return data;
  };
  const loadPeople = async () => {
    const mine = ++rosterRead;
    const who = session.get();
    const readingSet = setId;
    const out = await loadRoster(readingSet);
    if (!mounted || mine !== rosterRead || session.get() !== who || readingSet !== setId) return;
    if (out.ok) {
      rosterSet = readingSet;
      termReceipt = out.newTerm;
      roster = out.people;
      drift = out.drift;
      update = out.update ?? null;
      rosterFailure = null;
    } else if (out.refusal?.error === "signed-out") {
      roster = null;
      drift = null;
      update = null;
      rosterFailure = "signed-out";
      session.set(null);
    } else {
      if (out.refusal?.status === 403) {
        roster = null;
        drift = null;
        update = null;
      }
      rosterFailure = "read";
    }
  };
  // Every confirmed write refreshes the snapshot, so its revision moving is the cue to read the roster again.
  $effect(() => {
    void setId;
    void snap?.revision;
    if (!(isAdmin || isChair)) {
      rosterRead++;
      roster = null;
      drift = null;
      update = null;
      return;
    }
    void untrack(loadPeople);
  });

  const people = (action: string, body: Record<string, unknown>, label: string) => {
    unmatched = null; // who cannot sign in was asked before this
    return run("people", label, (post) => post("/api/members", { action, ...body }));
  };
  let held = $state(0);
  let confirmTidy = $state(false);
  /**
   * People in the tables whose address is not on the sign-in list. The answer carries a count only, so they are asked for by name (a second
   * read of the sign-in list); if that cannot be had, or names fewer (a chair is told their own set's), the button is the way.
   */
  const missingNote = async (n: number | undefined): Promise<string> => {
    if (!n) return "";
    busy = true;
    try {
      // An admin asks for everyone: the count is instance-wide.
      const out = await send("/api/members", { action: "unmatched", ...(!isAdmin && set && { set: setId }) });
      const list = out.ok ? out.data["unmatched"] : undefined;
      if (Array.isArray(list) && list.length >= n)
        return ` ${list.map((p: { name: string }) => p.name).join(", ")} cannot sign in: add ${list.length === 1 ? "their" : "each one's"} address again.`;
    } catch {
      // The count and the button below still say it.
    } finally {
      busy = false;
    }
    return ` ${n} ${n === 1 ? "person" : "people"} on the list cannot sign in: choose Find people who cannot sign in.`;
  };
  /** The sign-in list's part of an answer: a failed step is told, a held tidy is counted and waits for an admin (SPEC §10). */
  const signInNote = async (data: Record<string, unknown> | null): Promise<string> => {
    const s = data?.["signIn"] as { failed?: string; held?: number; missing?: number; skipped?: boolean } | undefined;
    held = s?.held ?? 0;
    if (!held) confirmTidy = false; // the box is only shown while something is held: a tick left behind must not travel on
    if (s?.skipped) return " The sign-in list was not checked: access is not set up.";
    if (s?.failed) return ` The sign-in list could not be updated (${s.failed}); choose Check sign-in list.`;
    if (s?.held)
      return isAdmin
        ? ` ${s.held} ${s.held === 1 ? "address is" : "addresses are"} still on the sign-in list, held back as a large removal: tick Confirm a large removal and choose Check sign-in list to remove ${s.held === 1 ? "it" : "them"}.`
        : ` ${s.held} ${s.held === 1 ? "address is" : "addresses are"} still on the sign-in list, held back until an admin confirms the large removal.`;
    return missingNote(s?.missing);
  };
  // The Worker answers a malformed address with the generic bad-request; this form knows the address is what it sent.
  const BAD_ADDRESS =
    "That is not an email address the sign-in list accepts. Type it as name@example.org, with no spaces or hidden characters.";
  const addressRefused = (sentName?: string) => {
    // The Worker's same bad-request also covers an unsafe name (long, angle brackets, control characters); that one is not the address.
    if (error === refusalText({ status: 400, error: "bad-request" }) && (sentName === undefined || isSafeName(sentName.trim())))
      error = BAD_ADDRESS;
  };
  const addPerson = async () => {
    const grant = set
      ? { set: setId, role, ...(isAdmin && makeAdmin && { admin: true }) }
      : grantKind === "admin"
        ? { admin: true }
        : { founding: true };
    const data = await people("add", { email, name: name.trim(), ...grant }, "Added.");
    if (!data) addressRefused(name);
    if (data) {
      // Without a set the same address may already be someone's: say what changed for them, since no new row appears.
      const known = !set && (data["signIn"] as { added?: boolean } | undefined)?.added === false;
      notice = `${known ? `Their address was already on the sign-in list; they ${grantKind === "admin" ? "are now an instance admin" : "may now set up a document set"}.` : "Added."}${await signInNote(data)}`;
      email = name = "";
      makeAdmin = false;
      grantKind = "founding"; // full admin is chosen each time, never carried over
      // The old row's address is not known: the same address puts that row back, a different one makes a second row beside it.
      if (repairing)
        notice += ` If this address differs from the one ${repairing} had before, use Change address on the old entry for ${repairing}, not Remove, so their history moves: it still cannot sign in.`;
      repairing = null;
    }
    void loadPeople(); // a repeated add changes no record but its tidy can clear the sign-in marker, and a refused one can set it
  };

  // One row is edited at a time: its role, or its name.
  let editing = $state<{ id: number; kind: "role" | "name" | "address" } | null>(null);
  let draft = $state("");
  /** The address now on the sign-in list for the row being re-addressed: asked of the Worker for that one row, held only while the editor is open (SPEC §10). */
  let current = $state<string | null | false | undefined>(undefined); // undefined: asking; null: none on the list; false: could not be read
  const focusEditor = (id: number) => document.querySelector<HTMLElement>(`tr[data-person="${id}"] .field :is(input, select)`)?.focus();
  const edit = async (p: Person, kind: "role" | "name" | "address") => {
    editing = { id: p.id, kind };
    draft = kind === "name" ? p.name : kind === "address" ? "" : (p.role ?? "member");
    current = undefined;
    await tick();
    focusEditor(p.id);
  };
  /** Leave the editor and return focus to the button that opened it on that row (looked up once the row has re-rendered). */
  const closeEdit = async () => {
    const was = editing;
    editing = null;
    current = undefined;
    await tick();
    const opener = was && document.querySelector<HTMLElement>(`tr[data-person="${was.id}"] [data-edit="${was.kind}"]`);
    opener?.closest("details")?.setAttribute("open", ""); // the row was redrawn, so its "More" is shut again
    opener?.focus();
  };
  const escapeCancels = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || busy || e.isComposing || e.defaultPrevented) return;
    e.preventDefault();
    void closeEdit();
  };
  // A read that changes nothing, like findUnmatched: a refusal says why and leaves the editor open to type the new address anyway.
  const reveal = async (p: Person) => {
    await edit(p, "address"); // open and focus the editor before busy starts, so the read cannot reorder them
    error = notice = null;
    busy = true;
    try {
      const out = await send("/api/members", { action: "reveal", id: p.id });
      if (!out.ok) {
        error = refusedWords(out.refusal);
        current = false;
        if (out.refusal.error === "signed-out") session.set(null);
        return;
      }
      const address = out.data["address"];
      if (address !== null && typeof address !== "string") throw new Error();
      current = address;
    } catch {
      error = "The sign-in list could not be read. Try again.";
      current = false;
    } finally {
      busy = false;
    }
  };
  /** After a write on people: it may have been one's own role, name or right, which the top bar and every form go by. The roster is read after it. */
  const followSelf = async () => {
    await loadSession(fetch, true);
    void loadPeople();
  };
  const saveEdit = async (p: Person) => {
    const kind = editing?.kind;
    const data =
      kind === "role"
        ? await people("set-role", { id: p.id, set: setId, role: draft }, p.role === null ? "Role given." : "Role changed.")
        : kind === "address"
          ? await people("re-address", { id: p.id, email: draft.trim() }, "Address changed.")
          : await people("rename", { id: p.id, name: draft.trim() }, "Renamed.");
    if (!data && kind === "address") addressRefused();
    if (data && kind === "address") notice = `${p.name} now signs in with the new address.${await signInNote(data)}`;
    if (data) {
      void followSelf();
      void closeEdit();
      return;
    }
    // A name is instance-wide: the Worker refuses a chair who renames someone who also sits in another committee, which the roster cannot show.
    if ((kind === "name" || kind === "address") && error === refusalText({ status: 403, error: "forbidden" }))
      error = `Only an admin can ${kind === "name" ? "rename" : "change the address of"} someone who also sits on another committee.`;
    await tick(); // the editor stays open: keep the keyboard in it, where the refusal is read
    focusEditor(p.id);
  };
  // The admin flag opens every set and the restore, so a click only asks; the dialog below makes the change.
  let adminChange = $state<{ p: Person; admin: boolean } | null>(null);
  let adminOpen = $state(false);
  const askAdmin = (p: Person, admin: boolean) => {
    adminChange = { p, admin };
    adminOpen = true;
  };
  const setAdmin = async (p: Person, admin: boolean) => {
    adminOpen = false;
    const data = await people("set-admin", { id: p.id, admin }, admin ? "Made an admin." : "No longer an admin.");
    if (data) void followSelf();
    // Without a set the roles are not shown, so the refusal says what to do about it.
    if (!data && !set && error === refusalText({ status: 409, error: "no-roles" }))
      error = `${p.name} holds no committee role, so removing admin would leave them nothing. Give them a role on a set's Admin page first, or remove them entirely.`;
  };

  // Removal is behind a confirmation that says what it does.
  let removing = $state<Person | null>(null);
  let removeOpen = $state(false);
  const askRemove = (p: Person) => {
    removing = p;
    removeOpen = true;
  };
  const removePerson = async (whole: boolean) => {
    const p = removing;
    if (!p) return;
    removeOpen = false;
    const data = await people(
      "remove",
      { id: p.id, ...(!whole && { set: setId }) },
      whole ? `${p.name} removed from every set.` : `${p.name} removed from this set.`,
    );
    if (data) notice = `${notice}${await signInNote(data)}`;
    void followSelf(); // the sign-in marker can change without the revision moving
  };
  /** A chair acts on the three ordinary roles of people who are not admins; an admin on anyone (SPEC §10). */
  const mayAct = (p: Person) => isAdmin || (p.role !== null && p.role !== "chair" && !p.admin);
  const tidy = async (where = "people") => {
    checking = true;
    const data = await run(where, "Sign-in list checked.", (post) =>
      post("/api/members", { action: "tidy", confirm: held > 0 && confirmTidy }),
    );
    checking = false;
    const s = data?.["signIn"] as { tidied?: number; held?: number; missing?: number } | undefined;
    if (data) {
      held = s?.held ?? 0;
      if (!held) confirmTidy = false;
      notice = `Sign-in list checked: ${s?.tidied ?? 0} ${s?.tidied === 1 ? "address" : "addresses"} removed${s?.held ? `; ${s.held} held back as a large removal: tick Confirm a large removal and check again to remove ${s.held === 1 ? "it" : "them"}` : ""}.${await missingNote(s?.missing)}`;
    }
    // A check changes no record, so the revision does not move: read the roster again for the marker it may have cleared.
    void loadPeople();
  };

  // Who cannot sign in (SPEC §10): roster rows whose address is not on the sign-in list, by id. The Worker reads the list for this one
  // request and returns ids and names only; null until it has been asked, and cleared whenever the roster could have changed under it.
  let unmatched = $state<Set<number> | null>(null);
  const rosterKey = $derived(JSON.stringify((roster ?? []).map((p) => [p.id, p.name])));
  $effect(() => {
    void setId;
    void rosterKey;
    unmatched = null;
  });
  // A read that changes nothing: it goes straight to the endpoint, so an answer that cannot be had never blocks the writes with a "check the record".
  const findUnmatched = async () => {
    area = "signin";
    error = notice = null;
    problems = [];
    unmatched = null;
    busy = true;
    try {
      const out = await send("/api/members", { action: "unmatched", ...(set && { set: setId }) });
      if (!out.ok) {
        error = refusedWords(out.refusal);
        if (out.refusal.error === "signed-out") session.set(null);
        return;
      }
      const list = out.data["unmatched"];
      if (!Array.isArray(list)) throw new Error();
      unmatched = new Set(list.map((p: { id: number }) => p.id));
      notice = list.length
        ? `${list.length} ${list.length === 1 ? "person cannot" : "people cannot"} sign in. Add each one's address again.`
        : "Everyone listed can sign in.";
    } catch {
      error = "The sign-in list could not be read. Try again.";
    } finally {
      busy = false;
    }
  };
  /** The repair: an address cannot be recovered from the tables, so the person is added again, with the name and role the row already has. */
  let emailField: HTMLInputElement | undefined = $state();
  let repairing: string | null = null;
  const addAgain = (p: Person) => {
    repairing = p.name;
    name = p.name;
    makeAdmin = isAdmin && p.admin;
    role = (roles as readonly string[]).includes(p.role ?? "") ? (p.role as typeof role) : "member";
    grantKind = p.admin ? "admin" : "founding";
    email = "";
    area = "people";
    error = null;
    notice = `Type ${p.name}'s address and choose ${addLabel}.${set && makeAdmin ? " “Also an instance admin” is already ticked, because they are one." : ""}`;
    problems = [];
    emailField?.focus();
  };

  // A page left open follows the record, as Reports does: a form nobody typed in then shows what it says now. Not while it writes itself, nor
  // once a backup was taken or a changed text is being brought in: that work is done against the record it was begun on (SPEC §19).
  const live = $derived(isWorkerSnapshot($snapshot));
  $effect(() => {
    if (live)
      return watchPassage(async (alive) => {
        if (!busy && writeRecovery.get() === null && backupTaken === undefined && !textOpen) await readPassively(undefined, alive);
      });
  });

  /** Each form follows the record only after its own save or recovery, so a save in one never throws away typing in the other. A restore replaces both. */
  function refill(where: string) {
    fieldErr = {}; // the marks were about what was typed before the form followed the record
    if (where === "settings" || where === "backup") {
      settingsSection?.fill();
      reviewSection?.follow();
    }
    if (where === "committee" || where === "backup") committeeSection?.fill();
    if (where === "backup" && isAdmin && reviewSection?.loaded()) void reviewSection.reload();
  }
  $effect(() => {
    void setId;
    untrack(() => refill("backup"));
  });

  /** A founding chair's import or seed changes what they may do, and can take the pressed button with it: read the rights again, keep the focus. */
  const followGrant = async () => {
    await loadSession();
    await tick();
    if (!document.activeElement || document.activeElement === document.body) document.getElementById("admin-set-up")?.focus();
  };

  /** What the section components share with this page: its one result area, its write path and its busy flag. */
  const ctx: AdminContext = {
    get isAdmin() {
      return isAdmin;
    },
    get setId() {
      return setId;
    },
    get blocked() {
      return blocked;
    },
    get busy() {
      return busy;
    },
    set busy(v) {
      busy = v;
    },
    get error() {
      return error;
    },
    set error(v) {
      error = v;
    },
    get notice() {
      return notice;
    },
    set notice(v) {
      notice = v;
    },
    get problems() {
      return problems;
    },
    set problems(v) {
      problems = v;
    },
    get area() {
      return area;
    },
    set area(v) {
      area = v;
    },
    get fieldErr() {
      return fieldErr;
    },
    set fieldErr(v) {
      fieldErr = v;
    },
    run,
    fa,
    unmark,
    refusedWords,
    toast: (label) => toaster?.show(label),
    clearedPeople: async (data) => {
      confirmTidy = false;
      const note = await signInNote(data);
      await loadPeople();
      return note;
    },
    followGrant,
  };

  // The section nav lists what this person's page holds, under the same conditions as the sections themselves.
  type Section = readonly [id: string, title: string];
  const nav = $derived.by((): Array<{ part: string; items: Section[] }> => {
    const setUp: Section[] = [
      ...(mayImport ? [["admin-import", "Import a set"] as const] : []),
      ...(maySeed ? [["admin-seed", "Seed proposals"] as const] : []),
    ];
    if (!isAdmin && !isChair) return setUp.length ? [{ part: "Set up", items: setUp }] : [];
    const committee: Section[] = [
      ["admin-people", "People"],
      ["admin-committee", "Committee settings"],
      ["admin-config", "Configuration check"],
    ];
    const instance: Section[] = [
      ...(set
        ? []
        : [
            ["admin-people", "People"] as const,
            ["admin-settings", "Instance settings"] as const,
            ...(reviewSection?.listed() ? [["admin-review", "Machine review"] as const] : []),
            ["admin-import", "Import a set"] as const,
            ["admin-seed", "Seed proposals"] as const,
            ["admin-delete-set", "Delete a set"] as const,
          ]),
      ["admin-backup", "Backup"],
      ...(set ? [["admin-adopted-text", "Adopted text changed"] as const, ["admin-new-term", "New term"] as const] : []),
      ["admin-log", "Admin log"],
    ];
    return [
      ...(set ? [{ part: "Committee", items: committee }] : []),
      ...(isAdmin ? [{ part: "Instance", items: instance }] : []),
      ...(setUp.length && !isAdmin ? [{ part: "Set up", items: setUp }] : []),
    ];
  });
  let navOpen = $state(false);
  const jump = async (id: string) => {
    if (navOpen) {
      navOpen = false;
      await tick();
    }
    const heading = document.getElementById(id);
    heading?.scrollIntoView({ block: "start" });
    heading?.focus({ preventScroll: true });
  };

  // A result is said where it can be seen: scrolled into view beside its section, and a done write or download also in a toast (DESIGN §8).
  // A warning or an instruction is only ever the notice.
  let toaster: Toast | undefined = $state();
  $effect(() => {
    if (!error && !notice) return;
    void area;
    void tick().then(() => document.querySelector("main.admin .result")?.scrollIntoView({ block: "nearest" }));
  });

  const config = $derived(set?.config);
  const statusCheck = $derived(
    !config
      ? { errors: [], warnings: [] }
      : validateStatuses(config.statuses.map((s) => ({ id: s.id, applies_to: [...s.applies_to], default: s.default }))),
  );
  const unknown = $derived(!config ? [] : unknownKeys(config as unknown as Record<string, unknown>, KNOWN_CONFIG_KEYS));
  const rules = $derived(config?.committee_rules as Parameters<typeof missingRules>[0]);
  // Only an admin can set the committee rules, so the chair gets one line to act on instead of the warnings (#144).
  const ruleMessages = $derived(isAdmin && config ? missingRuleMessages(rules) : []);
  const chairRulesLine = $derived.by(() => {
    const missing = config && !isAdmin ? missingRules(rules) : [];
    return missing.length ? `Ask an admin to set the committee's ${missing.join(" and ")} ${missing.length > 1 ? "rules" : "rule"}.` : "";
  });
</script>

{#snippet why(
  id: string,
)}{#if fieldErr[id]}<!-- Out of the label's name (aria-hidden), heard as the field's description when it takes focus. --><span
      class="error"
      aria-hidden="true"
      id={`${id}-error`}
    >
      {fieldErr[id]}
    </span>{/if}{/snippet}
{#snippet report(where: string)}
  {#if area === where && error}<p class="notice result" role="alert">{error}</p>{/if}
  {#if area === where && notice}<p class="result" role="status">{notice}</p>{/if}
  {#if area === where && problems.length}<ul>
      {#each problems as m, i (i)}<li>{m}</li>{/each}
    </ul>{/if}
{/snippet}
{#snippet sections(inRail: boolean)}
  <div class="rail-body">
    <div class="rail-list">
      {#each nav as group (group.part)}
        {#if inRail || nav.length > 1}<div class="label"><span>{group.part}</span></div>{/if}
        <ol class="toc">
          {#each group.items as [id, title] (id)}<li><button type="button" onclick={() => void jump(id)}>{title}</button></li>{/each}
        </ol>
      {/each}
    </div>
  </div>
{/snippet}

{#snippet cannotSignIn(p: Person)}
  {#if unmatched?.has(p.id)}<span class="help warn">
      Cannot sign in: their address is not on the sign-in list. {#if !set && !p.admin && !p.founding}
        Add it again on the Admin page of a set they belong to.{/if}
    </span>{/if}
{/snippet}
{#snippet peopleSection()}
  <section>
    <h3 id="admin-people" tabindex="-1">{set ? `People of ${set.config.name}` : "Everyone on this instance"}</h3>
    <p class="help">
      {set
        ? `The people of ${set.config.name}, and what each may do.`
        : "Everyone on this instance's list. A role in an existing set is given on that set's Admin page."} Adding or removing someone here also
      updates the sign-in list.
    </p>
    {#if rosterFailure === "read"}<p role="alert">The list of people could not be loaded. Reload to try again.</p>{/if}
    {#if roster === null && rosterFailure !== "read"}<p class="help">Loading the people…</p>{/if}
    {#if drift}<div class="notice">
        <span>
          The sign-in list may have been out of step with {set ? "the committee's" : "this instance's"} list since {fmtLocalDate(
            drift.since,
          )}. {drift.step === "held"
            ? "An admin must choose Check sign-in list and confirm the large removal."
            : isAdmin
              ? "Choose Check sign-in list."
              : "Ask an admin to choose Check sign-in list."}
        </span>
        <!-- The control the notice names sits in it; its result shows under the table, by the notice. -->
        {#if isAdmin}{@render signInControls("people")}{/if}
      </div>{/if}
    {#if roster}
      <table class="roster">
        <thead>
          <tr>
            <th scope="col">Name</th>{#if set}<th scope="col">Role</th>{/if}<th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {#each roster.filter((p) => p.role !== null || isAdmin) as p (p.id)}
            <tr data-person={p.id}>
              <th scope="row" data-label="Name">
                {#if editing?.id === p.id && editing.kind === "name"}
                  <label class="field">
                    New name <input
                      class="input"
                      value={draft}
                      oninput={(e) => (draft = e.currentTarget.value)}
                      onkeydown={escapeCancels}
                    />
                  </label>
                  <span class="help">Earlier records keep the name they were written with.</span>
                {:else if editing?.id === p.id && editing.kind === "address"}
                  {p.name}
                  <span class="help">
                    {current === undefined
                      ? "Reading the sign-in list…"
                      : current === false
                        ? "Their current address could not be shown; you can still type the new one."
                        : current === null
                          ? "No address on the sign-in list is theirs."
                          : `Signs in now as ${current}.`}
                  </span>
                  <label class="field">
                    New address <input
                      class="input"
                      type="email"
                      autocomplete="off"
                      value={draft}
                      oninput={(e) => (draft = e.currentTarget.value)}
                      onkeydown={escapeCancels}
                    />
                  </label>
                  <span class="help">
                    Their roles and everything they wrote move to the new address. Ask them to save any open draft first; the old address
                    stops working.
                  </span>
                {:else}
                  {p.name}{#if p.admin}<span class="chip">Instance admin</span>{/if}{#if p.founding}<span class="chip">
                      Founding chair, invited
                    </span>{/if}
                  {#if !set}{@render cannotSignIn(p)}{/if}
                {/if}
              </th>
              {#if set}
                <td data-label="Role">
                  {#if editing?.id === p.id && editing.kind === "role"}
                    <label class="field">
                      Role for {p.name}
                      <select class="input" value={draft} onchange={(e) => (draft = e.currentTarget.value)} onkeydown={escapeCancels}>
                        {#each roles as r (r)}<option value={r}>{ROLE_WORDS[r].label}</option>{/each}
                      </select>
                    </label>
                  {:else if words(p.role)}
                    <strong>{words(p.role)!.label}</strong>
                    <span class="help">{words(p.role)!.permits}</span>
                  {:else}
                    <span class="help">No role in {set.config.name}.</span>
                  {/if}
                  {@render cannotSignIn(p)}
                </td>
              {/if}
              <td data-label="Actions">
                <!-- The row of buttons is a box inside the cell: a flex cell is no table cell, and its line sat off the row's. -->
                <div class="actions">
                  {#if editing?.id === p.id}
                    <button
                      class="btn"
                      disabled={busy || blocked || ((editing.kind === "name" || editing.kind === "address") && !draft.trim())}
                      onclick={() => void saveEdit(p)}
                    >
                      Save
                    </button>
                    <button class="btn is-plain" disabled={busy} onclick={() => void closeEdit()}>Cancel</button>
                  {:else if mayAct(p)}
                    {#if set}<button
                        class="btn is-plain"
                        disabled={busy || blocked}
                        aria-label={`${p.role === null ? "Give a role to" : "Change role of"} ${p.name}`}
                        data-edit="role"
                        onclick={() => void edit(p, "role")}
                      >
                        {p.role === null ? "Give a role" : "Change role"}
                      </button>{/if}
                    <!-- Adding an address again re-grants what the row has: a role here, or without a set the admin flag or the founding grant. -->
                    {#if unmatched?.has(p.id) && (set ? p.role !== null : p.admin || p.founding)}<button
                        class="btn is-plain"
                        disabled={busy || blocked}
                        aria-label={`Add the address of ${p.name} again`}
                        onclick={() => addAgain(p)}
                      >
                        Add address again
                      </button>{/if}
                    <details class="more">
                      <summary class="btn is-plain" aria-label={`More actions for ${p.name}`}>More</summary>
                      <div class="toolbar">
                        <button
                          class="btn is-plain"
                          disabled={busy || blocked}
                          aria-label={`Rename ${p.name}`}
                          data-edit="name"
                          onclick={() => void edit(p, "name")}
                        >
                          Rename
                        </button>
                        <button
                          class="btn is-plain"
                          disabled={busy || blocked}
                          aria-label={`Change the address of ${p.name}`}
                          data-edit="address"
                          onclick={() => void reveal(p)}
                        >
                          Change address
                        </button>
                        {#if isAdmin}<button
                            class="btn is-plain"
                            disabled={busy || blocked}
                            aria-label={`${p.admin ? "Remove admin from" : "Make admin"} ${p.name}`}
                            onclick={() => askAdmin(p, !p.admin)}
                          >
                            {p.admin ? "Remove admin" : "Make admin"}
                          </button>{/if}
                        <button
                          class="btn is-plain is-danger"
                          disabled={busy || blocked}
                          aria-label={`Remove ${p.name}`}
                          onclick={() => askRemove(p)}
                        >
                          Remove…
                        </button>
                      </div>
                    </details>
                  {/if}
                </div>
              </td>
            </tr>
          {:else}
            {#if set}<tr>
                <td colspan="3"><span class="help">Nobody has a role in {set.config.name} yet. Add the first person below.</span></td>
              </tr>{/if}
          {/each}
        </tbody>
      </table>
    {/if}
    {@render report("people")}

    <h4>{addLabel}</h4>
    <p class="help">
      {set ? "Add a new person" : "Invite someone"} by email address. The address is used once to put them on the sign-in list and is never stored.
    </p>
    <div class="fields">
      <label class="field">
        Email <input
          class="input"
          type="email"
          autocomplete="off"
          aria-required="true"
          bind:this={emailField}
          value={email}
          oninput={(e) => (email = e.currentTarget.value)}
        />
      </label>
      <label class="field">
        Name <input
          class="input"
          aria-required="true"
          value={name}
          oninput={(e) => {
            name = e.currentTarget.value;
            if (name !== repairing) repairing = null;
          }}
        />
      </label>
      {#if set}
        <label class="field">
          Role in {set.config.name}
          <select
            class="input"
            value={role}
            aria-describedby="role-permits"
            onchange={(e) => (role = e.currentTarget.value as typeof role)}
          >
            {#each roles as r (r)}<option value={r}>{ROLE_WORDS[r].label}</option>{/each}
          </select>
        </label>
        <p class="help" id="role-permits">{ROLE_WORDS[role].permits}</p>
        {#if isAdmin}<label class="field">
            <span>
              <input type="checkbox" checked={makeAdmin} onchange={(e) => (makeAdmin = e.currentTarget.checked)} /> Also an instance admin
            </span>
          </label>{/if}
      {:else}
        <fieldset class="field">
          <legend>What they can do</legend>
          {#each GRANTS as [kind, label, says] (kind)}
            <div class="choice">
              <input
                id={`grant-${kind}`}
                type="radio"
                name="grant"
                value={kind}
                checked={grantKind === kind}
                aria-describedby={`grant-${kind}-says`}
                onchange={() => (grantKind = kind)}
              />
              <span>
                <label for={`grant-${kind}`}><strong>{label}</strong></label> <span class="help" id={`grant-${kind}-says`}>{says}</span>
              </span>
            </div>
          {/each}
        </fieldset>
      {/if}
    </div>
    <div class="actions">
      <button class="btn" disabled={busy || blocked || !email.trim() || !name.trim()} onclick={() => void addPerson()}>{addLabel}</button>
    </div>
    <div class="actions">
      <button class="btn is-plain" disabled={busy || blocked} onclick={() => void findUnmatched()}>Find people who cannot sign in</button>
      {#if isAdmin && !drift}
        {@render signInControls("signin")}
      {/if}
    </div>
    {@render report("signin")}
  </section>
{/snippet}

<main class="admin">
  <h1 id="admin-top" tabindex="-1">Admin</h1>
  {#if refreshFailed}
    <p role="alert">The change was saved, but the page could not refresh.</p>
    <p>
      <button type="button" class="btn" bind:this={recoverBtn} disabled={busy} onclick={() => void checkRecord()}>Retry refresh</button>
    </p>
  {/if}
  {#if uncertain}
    <p role="alert">The last change may or may not have been saved. Check the record before trying again.</p>
    <p>
      <button type="button" class="btn" bind:this={recoverBtn} disabled={busy} onclick={() => void checkRecord()}>Check the record</button>
    </p>
  {/if}
  {#if !$session}
    {#if rosterFailure === "signed-out"}<p role="alert">You are signed out. Sign in again to see the people.</p>{/if}
    {#if !$notOnList}<p><button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in</button></p>{/if}
  {/if}
  {#if update}
    {@const what = update.version ? `Version ${update.version}` : "The new version"}
    <p class="notice">
      {#if update.notice === "rolled back"}
        {what} was installed and removed again because the site did not answer. The site is running the earlier version; nothing was lost.
      {:else if update.notice === "failing"}
        This site has not been able to update itself for three days. The site may need its operator;
        <code>{"npx librecanon@<version> check --org <your organization>"}</code> shows why.
      {:else if update.notice === "stopped"}
        This site's updater has not reported for two days, so the site is not taking new versions. The site may need its operator;
        <code>{"npx librecanon@<version> check --org <your organization>"}</code> shows why.
      {:else}
        {update.version ? what : "Newer versions"} cannot be installed over this site's database. Download a backup, set the site up again (setup
        installs the latest release), then restore the backup. SETUP.md has the steps.
      {/if}
    </p>
  {/if}
  {#if isAdmin || isChair}
    <p class="meta">
      Software version: <code>{ENGINE_VERSION.slice(0, 12)}</code>{#if ENGINE_DATE}, dated {fmtDate(ENGINE_DATE)}{/if} — quote this when you ask
      for help.
    </p>
  {/if}

  <div class:workspace={nav.length > 0}>
    {#if nav.length > 0}<nav class="rail no-print" aria-label="Admin sections">{@render sections(true)}</nav>{/if}
    <div class="column">
      {#if set}
        <section class="part">
          <h2>Committee</h2>
          {#if isAdmin || isChair}
            {@render peopleSection()}

            <AdminCommittee bind:this={committeeSection} {set} {ctx} {why} {report} />
          {:else if $session}
            <!-- A member, alternate or non-voting member who typed the address: say what the page is for and where the people are. -->
            {@render report("committee")}
            <p>This page is for the chair of {set.config.name} and admins. It has nothing for you to change.</p>
            <p><a href={`#/${set.id}/people`}>See who holds a role in {set.config.name}</a></p>
          {/if}

          {#if isAdmin || isChair || !$session}<section>
              <h3 id="admin-config" tabindex="-1">Configuration check</h3>
              {#each statusCheck.errors as m, i (i)}
                <p role="alert">{m}</p>
              {/each}
              {#each statusCheck.warnings as w, i (i)}<p>Warning: {w}</p>{/each}
              {#each ruleMessages as message, i (i)}<p>{message}</p>{/each}
              {#if chairRulesLine}<p>{chairRulesLine}</p>{/if}
              {#each unknown as k (k)}
                <p>Warning: config.yml has a setting this version does not recognize: {k}</p>
              {/each}
              {#if statusCheck.errors.length === 0 && statusCheck.warnings.length === 0 && ruleMessages.length === 0 && !chairRulesLine && unknown.length === 0}<p>
                  No configuration problems found.
                </p>{/if}
            </section>{/if}
        </section>
      {:else if $session && !isAdmin && !founderPage}
        <p>Only an admin can use this page.</p>
      {/if}

      {#if !isAdmin && !founderPage}{@render report("import")}{@render report("seed")}{/if}

      {#if founderPage && (mayImport || !set || area === "import" || area === "seed")}
        <section class="part">
          <h2 id="admin-set-up" tabindex="-1">Set up your document set</h2>
          {#if founderChairs && founded && !set}<p>
              You are the chair of <a href={`#/${founded.id}`}>{founded.config.name}</a>. Add its people on its
              <a href={`#/${founded.id}/admin`}>Admin page</a>.
            </p>{/if}
          {#if mayImport}<AdminImport {ctx} {report} {founded} />{:else}{@render report("import")}{/if}
          {#if maySeed}<AdminSeed {ctx} {report} />{:else}{@render report("seed")}{/if}
        </section>
      {/if}

      {#if isAdmin}
        <section class="part">
          <h2>Instance</h2>
          {#if !set}
            {@render peopleSection()}
            <AdminInstance bind:this={settingsSection} {ctx} {why} {report} />

            <AdminReview bind:this={reviewSection} {ctx} {why} {report} />

            <AdminImport {ctx} {report} {founded} />

            <AdminSeed {ctx} {report} />

            <AdminDeleteSet {ctx} {report} />
          {:else}
            <p>
              Instance settings, machine review, importing a set, seeding proposals and deleting a set are on
              <a href="#/admin">the instance page</a>.
            </p>
          {/if}

          <AdminBackup bind:this={backupSection} bind:taken={backupTaken} {ctx} {report} />

          {#if set}
            <section>
              <h3 id="admin-adopted-text" tabindex="-1">Adopted text changed</h3>
              <p class="help">
                The organization adopted new text during the year. Import it here: the year stays open, and each proposal that still fits is
                brought onto the new text at once.
              </p>
              <!-- Opened by a button: shown always, it would repeat New term's backup and import controls on the same page. -->
              {#if textOpen}
                {#key set.id}<NewTerm
                    {set}
                    {busy}
                    {blocked}
                    run={importText}
                    exportBackup={async () => (await backupSection?.exportBackup("adopted-text")) ?? false}
                    {report}
                    backupTaken={backupTaken !== undefined && backupTaken === $snapshot?.revision}
                    textOnly
                  />
                  <div>
                    {#if imported?.set === set.id}<h4>Proposals after the import of {imported.title}</h4>{/if}
                    <UpdateAll {set} scope="all" auto={imported?.set === set.id ? imported.run : undefined} />
                  </div>{/key}
              {:else}
                <button class="btn" onclick={() => (textOpen = true)}>Import changed text…</button>
              {/if}
            </section>
            <section>
              <h3 id="admin-new-term" tabindex="-1">New term</h3>
              <p class="help">Only when the year ends. For text adopted during the year, use Adopted text changed.</p>
              {#if rosterFailure === "read"}
                <p role="status">The new-term record could not be read.</p>
                <button class="btn is-plain" disabled={busy} onclick={() => void loadPeople()}>Try again</button>
              {:else if rosterSet !== setId}
                <p role="status">Checking the new-term record…</p>
              {/if}
              {#key set.id}<NewTerm
                  {set}
                  {busy}
                  blocked={blocked || rosterSet !== setId || rosterFailure !== null}
                  {run}
                  otherFormOpen={textOpen}
                  exportBackup={async (pack) => (await backupSection?.exportBackup("new-term", pack)) ?? false}
                  {report}
                  backupTaken={backupTaken !== undefined && backupTaken === $snapshot?.revision}
                  {signInControls}
                  holders={(rosterSet === setId ? (roster ?? []) : [])
                    .filter((p) => p.role !== null)
                    .map((p) => ({ id: p.id, name: p.name, role: words(p.role)?.label ?? String(p.role) }))}
                  signInNeedsCheck={held > 0 || !!drift}
                  receipt={rosterSet === setId ? termReceipt : undefined}
                  chairAssigned={rosterSet === setId &&
                    !rosterFailure &&
                    termReceipt?.cleared === true &&
                    (roster?.some((p) => p.role === "chair") ?? false)}
                  clearRoles={async (clearingSet, expectedDataVersion, transition) => {
                    let staleArchive = false;
                    const data = await run("new-term", "Committee roles cleared.", async (post) => {
                      const out = await post("/api/members", { action: "clear-set", set: clearingSet, expectedDataVersion, transition });
                      staleArchive = !out.ok && out.refusal.error === "archive-changed";
                      return out;
                    });
                    if (data) {
                      confirmTidy = false;
                      notice = `Committee roles cleared.${await signInNote(data)}`;
                    }
                    await loadPeople();
                    return staleArchive;
                  }}
                />{/key}
            </section>
          {/if}

          {#key $session?.activityOwner}<AdminLog sets={snap?.sets ?? []} />{/key}
        </section>
      {/if}
    </div>
  </div>
  {#if nav.length > 0}
    <button type="button" class="btn sel-btn no-print" use:tuck onclick={() => (navOpen = true)}>Sections</button>
    <Sheet bind:open={navOpen} title="Sections">{@render sections(false)}</Sheet>
  {/if}
  <Toast bind:this={toaster} silent />
</main>

{#snippet signInControls(where: string)}
  <button class="btn is-plain" disabled={busy || blocked} onclick={() => void tidy(where)}>Check sign-in list</button>
  {#if held > 0}<label class="field">
      <span>
        <input type="checkbox" checked={confirmTidy} onchange={(e) => (confirmTidy = e.currentTarget.checked)} /> Confirm a large removal
      </span>
    </label>{/if}
{/snippet}

<Sheet
  bind:open={adminOpen}
  title={adminChange
    ? `${adminChange.admin ? "Make" : "Stop"} ${adminChange.p.name} ${adminChange.admin ? "an admin" : "being an admin"}?`
    : "Admin"}
>
  {#if adminChange}
    <p>
      {#if adminChange.admin}
        An instance admin can import any set, restore a backup, and change who holds a role in every committee on this instance.
      {:else}
        {adminChange.p.name} will lose that. Their role in a committee, if they have one, stays.
      {/if}
    </p>
    <div class="actions">
      <button class="btn is-primary" disabled={busy || blocked} onclick={() => void setAdmin(adminChange!.p, adminChange!.admin)}>
        {adminChange.admin ? "Make admin" : "Remove admin"}
      </button>
      <button class="btn is-plain" onclick={() => (adminOpen = false)}>Cancel</button>
    </div>
  {/if}
</Sheet>

<Sheet bind:open={removeOpen} title={removing ? `Remove ${removing.name}?` : "Remove"}>
  {#if removing}
    {#if set}<p>
        <strong>Remove from this set</strong> takes away {removing.name}'s role in {set.config.name}. If they are left with no role, admin
        right or unused invitation, they also lose their place on the sign-in list. Records they wrote keep their name.
      </p>{/if}
    {#if isAdmin}<p>
        <strong>Remove entirely</strong> takes away their role in every set{removing.admin ? " and their admin rights" : ""}, and their
        place on the sign-in list. {#if !set}
          Records they wrote keep their name.{/if}
      </p>{/if}
    <p>Any open proposals of theirs stay, and the chair can assign them to another member, except a declared minority report.</p>
    <div class="actions">
      {#if set}<button class="btn is-danger" disabled={busy || blocked || removing.role === null} onclick={() => void removePerson(false)}>
          Remove from this set
        </button>{/if}
      {#if isAdmin}<button class="btn is-danger" disabled={busy || blocked} onclick={() => void removePerson(true)}>
          Remove entirely
        </button>{/if}
      <button class="btn is-plain" onclick={() => (removeOpen = false)}>Cancel</button>
    </div>
  {/if}
</Sheet>

<style>
  .admin {
    max-width: 68rem;
  }
  /* The sign-in notice holds a button and a tick box: they drop under its words on a narrow screen. */
  .notice {
    flex-wrap: wrap;
  }
  .part {
    margin-top: var(--s-8);
  }
  .column > .part:first-child {
    margin-top: 0;
  }
  .workspace {
    margin-top: var(--s-6);
  }
  .result {
    font-size: var(--t-small);
    margin-top: var(--s-3);
    max-width: 40rem;
    scroll-margin-block: var(--s-8);
  }
  section {
    margin-top: var(--s-7);
  }
  .part > h2 {
    margin-bottom: 0;
  }
  section h3 {
    margin-bottom: var(--s-5);
  }
  section .field,
  section > div {
    margin-top: var(--s-4);
    max-width: 40rem;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
  }
  .choice {
    display: flex;
    gap: var(--s-3);
    align-items: baseline;
    margin-top: var(--s-3);
  }
  .choice .help {
    display: block;
  }
  /* A radio is not a text box: the field sizing would drop it a line above its label. */
  .choice input {
    min-height: 0;
    padding: 0;
  }
  .warn {
    color: var(--danger);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    align-items: center;
  }
  /* The column keeps its width when "More" opens: sized by what it holds, the whole table jumped. */
  .roster thead th:last-child {
    width: 45%;
  }
  /* "More" stays where it was pressed; what it holds takes its own line in the cell. */
  .more {
    display: contents;
  }
  .more::details-content {
    flex-basis: 100%;
  }
  .more:not([open])::details-content {
    display: none;
  }
  h4 {
    margin-top: var(--s-6);
  }
  /* The section components (AdminBackup, AdminCommittee, …) render their own markup, which the scoped rules above cannot reach: they carry
     the class admin-section, and these rules are the ones above that they rely on. `:where` keeps their specificity low, so a section's own
     rule (AdminCommittee's fieldset.rule) can override them. */
  .admin :global(:where(.admin-section)) {
    margin-top: var(--s-7);
  }
  .admin :global(:where(.admin-section) h3) {
    margin-bottom: var(--s-5);
  }
  .admin :global(:where(.admin-section) h4) {
    margin-top: var(--s-6);
  }
  .admin :global(:where(.admin-section) .field),
  .admin :global(:where(.admin-section) > div) {
    margin-top: var(--s-4);
    max-width: 40rem;
  }
  .admin :global(:where(.admin-section) fieldset) {
    border: 0;
    margin: 0;
    padding: 0;
  }
  .admin :global(:where(.admin-section) .choice) {
    display: flex;
    gap: var(--s-3);
    align-items: baseline;
    margin-top: var(--s-3);
  }
  .admin :global(:where(.admin-section) .choice .help) {
    display: block;
  }
  .admin :global(:where(.admin-section) .choice input) {
    min-height: 0;
    padding: 0;
  }
  .admin :global(:where(.admin-section) .actions) {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s-3);
    align-items: center;
  }
  .roster {
    width: 100%;
    max-width: none;
    border-collapse: collapse;
    font-size: var(--t-small);
  }
  .roster th,
  .roster td {
    text-align: left;
    vertical-align: top;
    padding: var(--s-3) var(--s-4) var(--s-3) 0;
    border-bottom: 1px solid var(--line);
  }
  .roster thead th {
    color: var(--ink-2);
    font-weight: normal;
  }
  .roster .help {
    display: block;
  }
  .roster .chip {
    margin-left: var(--s-3);
  }
  @media (max-width: 40rem) {
    .roster thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .roster tr {
      display: block;
      padding: var(--s-3) 0;
      border-bottom: 1px solid var(--line);
    }
    .roster th,
    .roster td {
      display: block;
      border-bottom: 0;
      padding: var(--s-2) 0;
    }
    .roster td[data-label]::before {
      content: attr(data-label);
      display: block;
      color: var(--ink-2);
    }
  }
</style>
