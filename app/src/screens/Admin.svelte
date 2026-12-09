<script lang="ts">
  import { onDestroy, tick, untrack } from "svelte";
  import { committeeFieldErrors, settingsFieldErrors, type FieldErrors } from "../core/fieldProblems";
  import { BackupRefused, downloadBackup, openBackupDownload, readArchiveVisibility, restoreBackup, type BackupDownload } from "../core/backupTransfer";
  import { missingRuleWarnings, unknownKeys, validateStatuses } from "../core/admin";
  import { loadReviewConfig, loadRoster, refusalText, saveWrite, send, testReviewConnection, type WriteRequest, type Person, type SignInDrift } from "../core/client";
  import { MAX_INSTRUCTIONS, REVIEW_FAILURE, type ReviewConfig } from "../core/review";
  import { ROLE_WORDS, ROLES, roleWords } from "../core/members";
  import { fmtDate } from "../core/format";
  import Sheet from "../Sheet.svelte";
  import Toast from "../Toast.svelte";
  import NewTerm from "./NewTerm.svelte";
  import type { CycleClose } from "../core/newTerm";
  import { ensureWorkerSession, loadSession, session } from "../core/session";
  import { recoveryFocus } from "../recoveryFocus";
  import { checkWriteRecord, refreshSnapshot, snapshot, writeRecovery } from "../core/state";
  import type { SetSnapshot, Visibility } from "../core/snapshot";

  const KNOWN_CONFIG_KEYS = ["v", "id", "name", "short", "source", "cycle", "convention", "report_order", "minority_report", "documents", "statuses", "template", "committee_rules"];
  const VISIBILITY = ["private", "redacted", "public"] as const;
  const VISIBILITY_WORDS = {
    private: { label: "Private", says: "Only people on the committee's list can read anything." },
    redacted: { label: "Redacted", says: "Anyone can read. Names in structured fields (authors, commenters, voters, signers, recorders) are hidden; names written inside proposal text, comments and documents remain." },
    public: { label: "Public", says: "Anyone can read everything, names included." },
  } as const;
  const rank = (v: string) => VISIBILITY.indexOf(v as (typeof VISIBILITY)[number]);

  // No set on the instance page (`#/admin`): an empty instance has nowhere else to import its first one.
  let { set }: { set: SetSnapshot | null } = $props();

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
  const founderPage = $derived(founding !== undefined && (founding === "" || $session?.roles[founding] === "chair") && (!set || set.id === founding));

  let mounted = true;
  let backupOperation: AbortController | undefined;
  let backupRunning = $state<"export" | "restore" | null>(null);
  onDestroy(() => { mounted = false; backupOperation?.abort(); });
  function backupSignal() {
    const operation = new AbortController();
    backupOperation?.abort();
    backupOperation = operation;
    const owner = session.get();
    const unsubscribe = session.subscribe((current) => {
      if (current !== owner) operation.abort();
    });
    return { signal: operation.signal, unsubscribe };
  }
  let busy = $state(false);
  // A result that could not be known keeps every action off until the record has been read again: a second click could write twice.
  // App-wide, so leaving this screen and coming back never re-enables a write before the record has been read.
  const blocked = $derived($writeRecovery !== null);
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
  const fa = (id: string) => ({ id, "aria-invalid": fieldErr[id] ? true : undefined, "aria-describedby": fieldErr[id] ? `${id}-error` : undefined });
  /** Typing in a marked field takes its mark off: the reason was about what was there. */
  const unmark = (e: Event) => {
    const id = (e.target as HTMLElement).id;
    if (id in fieldErr) fieldErr = Object.fromEntries(Object.entries(fieldErr).filter(([k]) => k !== id));
  };
  // What the instance does not have yet, said to the person who can fix it (SPEC §15): an admin is told what is missing, a chair who to ask.
  const ACCESS_ADMIN = "Adding or removing someone needs this instance's Cloudflare Access settings, which are missing. Set the Worker's CF_ACCOUNT_ID and CF_ACCESS_POLICY_ID variables and its CF_ACCESS_TOKEN secret (SPEC §15). Changing the role of someone already on the list still works, and so does giving them a first role.";
  const ACCESS_CHAIR = "Adding or removing someone is not set up on this site: its Cloudflare Access settings are missing. Ask an admin. Changing the role of someone already on the list still works.";
  const refusedWords = (r: Parameters<typeof refusalText>[0]) => (r.error === "access-not-configured" ? (isAdmin ? ACCESS_ADMIN : ACCESS_CHAIR) : refusalText(r));

  /**
   * Every action goes through `saveWrite` (stale-tab guard, one POST, one snapshot read). A refusal says why and lists what the Worker
   * listed; an answer that cannot be known is never repeated for the person. Returns the Worker's answer when it accepted the request.
   */
  // Each `where` has a heading `admin-<where>`: a recovery returns focus to it (#19).
  const run = async (where: string, label: string, request: WriteRequest, fields?: (problems: string[]) => FieldErrors, readPrivate?: () => Promise<unknown>): Promise<Record<string, unknown> | null> => {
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
            if (Object.keys(fieldErr).length) void tick().then(() => document.querySelector<HTMLElement>('main.admin [aria-invalid="true"]:not([readonly])')?.focus());
          }
          if (out.refusal.error === "signed-out") session.set(null);
          // A founding chair refused here has lost the right since the page was drawn (SPEC §10): say so, and drop the controls.
          if (out.refusal.error === "forbidden" && !isAdmin && (where === "import" || where === "seed")) {
            error = "You can no longer import or seed this set: an admin may have changed it, or your role. Ask an admin.";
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
    ["founding", "Founding chair", "May import one new document set and becomes its chair; until it has a proposal or an admin changes it, may import it again or seed it. No instance settings, backups or restore."],
    ["admin", "Instance admin", "May do everything here: import and seed any set, change settings, back up and restore, and manage everyone."],
  ] as const;
  let grantKind = $state<"founding" | "admin">("founding");
  const roles = $derived(isAdmin ? (["chair", "member", "alternate", "nonvoting"] as const) : (["member", "alternate", "nonvoting"] as const));
  const words = roleWords;
  const addLabel = $derived(set ? "Add person" : "Invite");

  let roster = $state<Person[] | null>(null);
  let rosterFailure = $state<"signed-out" | "read" | null>(null);
  /** The sign-in list may be out of step with the committee list (SPEC §10, #77): the Worker keeps saying so until a clean check. */
  let drift = $state<SignInDrift | null>(null);
  let rosterRead = 0;
  let rosterSet = $state("");
  let termReceipt = $state<CycleClose>();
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
      rosterFailure = null;
    } else if (out.refusal?.error === "signed-out") {
      roster = null;
      drift = null;
      rosterFailure = "signed-out";
      session.set(null);
    } else {
      if (out.refusal?.status === 403) {
        roster = null;
        drift = null;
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
      return;
    }
    void untrack(loadPeople);
  });

  const people = (action: string, body: Record<string, unknown>, label: string) => run("people", label, (post) => post("/api/members", { action, ...body }));
  let held = $state(0);
  let confirmTidy = $state(false);
  /** People in the tables whose address is not on the sign-in list: a count only; Find people who cannot sign in names them (#77). */
  const missingNote = (n: number | undefined): string => (n ? ` ${n} ${n === 1 ? "person" : "people"} on the list cannot sign in: choose Find people who cannot sign in.` : "");
  /** The sign-in list's part of an answer: a failed step is told, a held tidy is counted and waits for an admin (SPEC §10). */
  const signInNote = (data: Record<string, unknown> | null): string => {
    const s = data?.["signIn"] as { failed?: string; held?: number; missing?: number; skipped?: boolean } | undefined;
    held = s?.held ?? 0;
    if (!held) confirmTidy = false; // the box is only shown while something is held: a tick left behind must not travel on
    if (s?.skipped) return " The sign-in list was not checked: access is not set up.";
    if (s?.failed) return ` The sign-in list could not be updated (${s.failed}); choose Check sign-in list.`;
    if (s?.held) return isAdmin ? ` ${s.held} ${s.held === 1 ? "address is" : "addresses are"} still on the sign-in list, held back as a large removal: tick Confirm a large removal and choose Check sign-in list to remove ${s.held === 1 ? "it" : "them"}.` : ` ${s.held} ${s.held === 1 ? "address is" : "addresses are"} still on the sign-in list, held back until an admin confirms the large removal.`;
    return missingNote(s?.missing);
  };
  const addPerson = async () => {
    const grant = set ? { set: setId, role, ...(isAdmin && makeAdmin && { admin: true }) } : grantKind === "admin" ? { admin: true } : { founding: true };
    const data = await people("add", { email, name: name.trim(), ...grant }, "Added.");
    if (data) {
      // Without a set the same address may already be someone's: say what changed for them, since no new row appears.
      const known = !set && (data["signIn"] as { added?: boolean } | undefined)?.added === false;
      notice = `${known ? `Their address was already on the sign-in list; they ${grantKind === "admin" ? "are now an instance admin" : "may now set up a document set"}.` : "Added."}${signInNote(data)}`;
      email = name = "";
      makeAdmin = false;
      grantKind = "founding"; // full admin is chosen each time, never carried over
      // The old row's address is not known: the same address puts that row back, a different one makes a second row beside it.
      if (repairing) notice += ` If this address differs from the one ${repairing} had before, use Change address on the old entry for ${repairing}, not Remove, so their history moves: it still cannot sign in.`;
      repairing = null;
    }
    void loadPeople(); // a repeated add changes no record but its tidy can clear the sign-in marker, and a refused one can set it (#77)
  };

  // One row is edited at a time: its role, or its name.
  let editing = $state<{ id: number; kind: "role" | "name" | "address" } | null>(null);
  let draft = $state("");
  /** The address now on the sign-in list for the row being re-addressed: asked of the Worker for that one row, held only while the editor is open (SPEC §10). */
  let current = $state<string | null | false | undefined>(undefined); // undefined: asking; null: none on the list; false: could not be read
  const edit = (p: Person, kind: "role" | "name" | "address") => {
    editing = { id: p.id, kind };
    draft = kind === "name" ? p.name : kind === "address" ? "" : (p.role ?? "member");
    current = undefined;
  };
  // A read that changes nothing, like findUnmatched: a refusal says why and leaves the editor open to type the new address anyway.
  const reveal = async (p: Person) => {
    edit(p, "address");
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
  const saveEdit = async (p: Person) => {
    const kind = editing?.kind;
    const data = kind === "role" ? await people("set-role", { id: p.id, set: setId, role: draft }, p.role === null ? "Role given." : "Role changed.") : kind === "address" ? await people("re-address", { id: p.id, email: draft.trim() }, "Address changed.") : await people("rename", { id: p.id, name: draft.trim() }, "Renamed.");
    if (data && kind === "address") notice = `${p.name} now signs in with the new address.${signInNote(data)}`;
    if (data) {
      editing = null;
      current = undefined;
    }
    // A name is instance-wide: the Worker refuses a chair who renames someone who also sits in another committee, which the roster cannot show.
    else if ((kind === "name" || kind === "address") && error === refusalText({ status: 403, error: "forbidden" })) error = `Only an admin can ${kind === "name" ? "rename" : "change the address of"} someone who also sits on another committee.`;
  };
  const setAdmin = async (p: Person, admin: boolean) => {
    const data = await people("set-admin", { id: p.id, admin }, admin ? "Made an admin." : "No longer an admin.");
    // Without a set the roles are not shown, so the refusal says what to do about it.
    if (!data && !set && error === refusalText({ status: 409, error: "no-roles" })) error = `${p.name} holds no committee role, so removing admin would leave them nothing. Give them a role on a set's Admin page first, or remove them entirely.`;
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
    const data = await people("remove", { id: p.id, ...(!whole && { set: setId }) }, whole ? `${p.name} removed from every set.` : `${p.name} removed from this set.`);
    if (data) notice = `${notice}${signInNote(data)}`;
    void loadPeople(); // the sign-in marker can change without the revision moving (#77)
  };
  /** A chair acts on the three ordinary roles of people who are not admins; an admin on anyone (SPEC §10). */
  const mayAct = (p: Person) => isAdmin || (p.role !== null && p.role !== "chair" && !p.admin);
  const tidy = async (where = "people") => {
    const data = await run(where, "Sign-in list checked.", (post) => post("/api/members", { action: "tidy", confirm: held > 0 && confirmTidy }));
    const s = data?.["signIn"] as { tidied?: number; held?: number; missing?: number } | undefined;
    if (data) {
      held = s?.held ?? 0;
      if (!held) confirmTidy = false;
      notice = `Sign-in list checked: ${s?.tidied ?? 0} ${s?.tidied === 1 ? "address" : "addresses"} removed${s?.held ? `; ${s.held} held back as a large removal: tick Confirm a large removal and check again to remove ${s.held === 1 ? "it" : "them"}` : ""}.${missingNote(s?.missing)}`;
    }
    // A check changes no record, so the revision does not move: read the roster again for the marker it may have cleared.
    void loadPeople();
  };

  // Who cannot sign in (SPEC §10; #27): roster rows whose address is not on the sign-in list, by id. The Worker reads the list for this one
  // request and returns ids and names only; null until it has been asked, and cleared whenever the roster could have changed under it.
  let unmatched = $state<Set<number> | null>(null);
  $effect(() => {
    void setId;
    void $snapshot?.revision;
    unmatched = null;
  });
  // A read that changes nothing: it goes straight to the endpoint, so an answer that cannot be had never blocks the writes with a "check the record".
  const findUnmatched = async () => {
    area = "people";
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
      notice = list.length ? `${list.length} ${list.length === 1 ? "person cannot" : "people cannot"} sign in. Add each one's address again.` : "Everyone listed can sign in.";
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

  // Instance settings (SPEC §15). Opening the visibility needs the admin's explicit word: it cannot be taken back.
  let visibility = $state<string>("private");
  let confirmOpen = $state(false);
  let easterEggs = $state(true);
  let orgName = $state("");
  let orgShort = $state("");
  let orgUrl = $state("");
  let brandTitle = $state("");
  let brandAccent = $state("");
  let brandLogo = $state("");
  // Committee settings (SPEC §15; #24): cycle, convention and the two guidance rules. `committeeRead` is exactly what the form was filled
  // from, and travels as `expected`, so a save over a changed config is refused (409) and not merged.
  type RuleForm = { label: string; detail: string; basis: string };
  const RULES = [
    { key: "quorum", title: "Committee quorum" },
    { key: "recommendation", title: "Recommendation" },
  ] as const;
  type RuleKey = (typeof RULES)[number]["key"];
  const blankRule = (): RuleForm => ({ label: "", detail: "", basis: "" });
  let committeeRead: Record<string, unknown> = {};
  let cycle = $state("");
  let convName = $state("");
  let convDate = $state("");
  let ruleForm = $state<Record<RuleKey, RuleForm>>({ quorum: blankRule(), recommendation: blankRule() });
  function fillCommittee(c: SetSnapshot["config"]) {
    const conv = c.convention as { name?: string; date?: string } | undefined;
    const rules = (c.committee_rules ?? {}) as Partial<Record<RuleKey, Partial<RuleForm>>>;
    committeeRead = { cycle: c.cycle, ...(c.convention !== undefined && { convention: c.convention }), ...(c.committee_rules !== undefined && { committee_rules: c.committee_rules }) };
    cycle = c.cycle;
    convName = conv?.name ?? "";
    convDate = conv?.date ?? "";
    for (const { key } of RULES) ruleForm[key] = { label: rules[key]?.label ?? "", detail: rules[key]?.detail ?? "", basis: rules[key]?.basis ?? "" };
  }
  /** A rule left wholly blank is absent. A blank basis is left out, not sent empty, so the Worker's refusal says a basis is required. */
  const ruleOf = (key: RuleKey) => {
    const f = ruleForm[key];
    if (!f.label.trim() && !f.detail.trim() && !f.basis.trim()) return undefined;
    const articles = ((committeeRead["committee_rules"] as Record<string, { articles?: unknown }> | undefined)?.[key] ?? {}).articles;
    return { ...(articles !== undefined && { articles }), ...(f.label.trim() && { label: f.label.trim() }), ...(f.detail.trim() && { detail: f.detail.trim() }), ...(f.basis.trim() && { basis: f.basis.trim() }) };
  };
  // A refused save (someone else changed the config) keeps the typing; the way back is to read the current settings, never to retry over them.
  let committeeConflict = $state(false);
  const loadCurrentCommittee = async () => {
    busy = true;
    try {
      await refreshSnapshot();
      if ($writeRecovery === null) {
        refill("committee");
        committeeConflict = false;
        error = null;
      } else error = "The record could not be read yet. Try again.";
    } catch {
      error = "Couldn't read the record. Try again.";
    } finally {
      busy = false;
    }
  };
  const saveCommittee = async () => {
    const rules = Object.fromEntries(RULES.flatMap(({ key }) => { const r = ruleOf(key); return r ? [[key, r]] : []; }));
    const blankConv = !convName.trim() && !convDate.trim();
    const data = await run("committee", "Committee settings saved.", (post) =>
      post("/api/admin/committee-settings", {
        set: setId,
        expected: committeeRead,
        cycle: cycle.trim(),
        convention: blankConv ? null : { name: convName.trim(), date: convDate.trim() },
        committee_rules: Object.keys(rules).length ? rules : null,
      }),
      (list) => committeeFieldErrors(list, { convName, convDate }),
    );
    committeeConflict = !data && error === refusalText({ status: 409, error: "conflict" });
  };
  const MEANINGS: Array<[keyof SetSnapshot["config"]["statuses"][number], string]> = [
    ["default", "the starting status"],
    ["in_package", "goes in the committee's package"],
    ["decided", "records a decision"],
    ["enables_fold", "lets an amendment be folded into its parent"],
    ["carry_forward", "carries into the next term"],
  ];
  let minAllowed = $state(true);
  let minSigners = $state("1");
  let minBasis = $state("");
  function fillSettings() {
    const now = snapshot.get();
    if (!now) return;
    visibility = now.visibility;
    confirmOpen = false;
    easterEggs = now.easterEggs;
    orgName = now.organization?.name ?? "";
    orgShort = now.organization?.short ?? "";
    orgUrl = now.organization?.url ?? "";
    brandTitle = now.branding?.title ?? "";
    brandAccent = now.branding?.accent ?? "";
    brandLogo = now.branding?.logo ?? "";
    minAllowed = now.minorityReport.allowed;
    minSigners = String(now.minorityReport.minSigners);
    minBasis = now.minorityReport.basis ?? "";
    if (review && review.visibility !== now.visibility) {
      const closing = now.visibility === "private";
      review = { config: closing ? { ...review.config, enabled: false, confirmedHost: null } : review.config, visibility: now.visibility };
      if (closing) rvEnabled = false;
      rvConfirm = false;
    }
  }
  const fillCommitteeForm = () => {
    const now = snapshot.get();
    if (now && set) fillCommittee(now.sets.find((x) => x.id === setId)?.config ?? set.config);
  };
  /** Each form follows the record only after its own save or recovery, so a save in one never throws away typing in the other. A restore replaces both. */
  function refill(where: string) {
    fieldErr = {}; // the marks were about what was typed before the form followed the record
    if (where === "settings" || where === "backup") fillSettings();
    if (where === "committee" || where === "backup") fillCommitteeForm();
    if (where === "backup" && review !== null && isAdmin) void loadReviewSection();
  }
  $effect(() => {
    void setId;
    untrack(() => refill("backup"));
  });
  const opening = $derived(!!snap && rank(visibility) > rank(snap.visibility));
  const clean = <T extends Record<string, string>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v.trim() !== "").map(([k, v]) => [k, v.trim()]));
  const saveSettings = () =>
    run("settings", "Settings saved.", (post) =>
      post("/api/admin/settings", {
        visibility,
        ...(opening && { confirmOpen }),
        easterEggs,
        organization: clean({ name: orgName, short: orgShort, url: orgUrl }),
        branding: clean({ title: brandTitle, accent: brandAccent, logo: brandLogo }),
        minorityReport: { allowed: minAllowed, minSigners: Number(minSigners) || 1, ...(minBasis.trim() && { basis: minBasis.trim() }) },
      }),
      settingsFieldErrors,
    );

  // Machine review (#70, SPEC §15, §20). The endpoint and key are Cloudflare settings: this form shows only the host, never the key, and
  // turning review on (or keeping it on after the host changed) asks the admin to agree that committee text leaves for that host.
  let review = $state<{ config: ReviewConfig; visibility: Visibility } | null>(null);
  let reviewState = $state<"loading" | "failed" | "none" | "ok">("loading");
  let rvEnabled = $state(false);
  let rvModel = $state("");
  let rvInstructions = $state("");
  let rvMode = $state<"button" | "auto">("button");
  let rvHourly = $state("20");
  let rvPerson = $state("5");
  let rvConfirm = $state(false);
  let testing = $state(false);
  let testMessage = $state<string | null>(null);
  let reviewReads = 0;
  /**
   * `strict`: as a write's recovery read, a failure or a refusal throws, so the recovery is not reported done when this section was not
   * read. `keepTyping`: after a refused save, show what the Worker has now (host, visibility) and ask for consent again, keeping the form.
   */
  async function loadReviewSection(strict = false, keepTyping = false) {
    const mine = ++reviewReads;
    let out: Awaited<ReturnType<typeof loadReviewConfig>> | undefined;
    try {
      out = await loadReviewConfig();
    } catch (e) {
      out = undefined;
      if (strict) throw e;
    }
    if (!mounted || mine !== reviewReads) {
      if (strict) throw new Error("The machine review settings could not be read.");
      return;
    }
    reviewState = out === undefined ? "failed" : out === null ? "none" : "ok"; // none: signed out, or a Worker without review
    // A refusal (signed out, no longer an admin) takes the settings and the committee's instructions off the page.
    if (out === null) review = null;
    if (strict && !out) throw new Error("The machine review settings could not be read.");
    if (!out) return;
    review = out;
    rvConfirm = false;
    if (keepTyping) return;
    const c = out.config;
    rvEnabled = c.enabled;
    rvModel = c.model ?? "";
    rvInstructions = c.instructions ?? "";
    rvMode = c.mode;
    rvHourly = String(c.hourlyLimit);
    rvPerson = String(c.personHourlyLimit);
    rvConfirm = false;
  }
  $effect(() => {
    if (isAdmin) untrack(() => void loadReviewSection());
  });
  const rvConfigured = $derived(review?.config.configured === true);
  const rvHost = $derived(review?.config.endpointHost ?? "");
  const rvPaused = $derived(!!review && review.config.enabled && review.config.endpointHost !== null && review.config.confirmedHost !== review.config.endpointHost);
  const rvNeedsConfirm = $derived(rvEnabled && !!review && (!review.config.enabled || review.config.confirmedHost !== review.config.endpointHost));
  const rvOff = $derived(!rvConfigured || busy || blocked);
  const rvConfirmText = $derived(`${review?.visibility === "private" ? "This instance is private: its unpublished work will leave Cloudflare. " : ""}Proposal and adopted text will be sent to ${rvHost}. That service’s own terms decide what it keeps.`);
  const saveReview = () =>
    run("review", "Machine review settings saved.", (post) =>
      post("/api/admin/review-settings", {
        enabled: rvEnabled,
        model: rvModel.trim() === "" ? null : rvModel.trim(),
        instructions: rvInstructions,
        mode: rvMode,
        hourlyLimit: Number(rvHourly),
        personHourlyLimit: Number(rvPerson),
        // The consent names the host and the visibility the admin was shown: the Worker refuses it if either changed since.
        ...(rvNeedsConfirm ? { confirmThirdParty: rvConfirm, confirmHost: rvHost, confirmVisibility: review?.visibility } : {}),
      }),
      reviewFieldErrors,
      () => loadReviewSection(true),
    ).then((data) => {
      if (!data && !blocked && isAdmin && Object.keys(fieldErr).length === 0) void loadReviewSection(false, true);
      return data;
    });
  // The field each refusal of the settings is about (DESIGN §7).
  const REVIEW_FIELDS: Record<string, [string, string]> = {
    "model is not valid": ["review-model", "Enter the model name on one line, at most 200 characters."],
    "instructions is not valid": ["review-instructions", "Keep the instructions to 4,000 characters."],
    "hourlyLimit is not valid": ["review-hourly", "Enter a whole number from 1 to 500."],
    "personHourlyLimit is not valid": ["review-person", "Enter a whole number from 1 to 100."],
  };
  const reviewFieldErrors = (list: string[]): FieldErrors => Object.fromEntries(list.flatMap((m) => (REVIEW_FIELDS[m] ? [REVIEW_FIELDS[m]] : [])));
  const testConnection = async () => {
    testing = true;
    testMessage = null;
    const out = await testReviewConnection(rvModel.trim());
    if (!mounted) return;
    testing = false;
    // Only the fixed words for the failure, and the HTTP status at most: never what the service said.
    testMessage = !out.ok ? out.message : out.connected ? `Connected to ${out.model}.` : `${REVIEW_FAILURE[out.reason]}${out.status ? ` (HTTP ${out.status})` : ""}`;
  };

  // A set and its documents (SPEC §15): the set's config.yml and each document it lists, as the files themselves.
  let files = $state<Record<string, string>>({});
  const readFiles = async (list: FileList | null) => {
    const next: Record<string, string> = {};
    for (const f of list ?? []) next[f.name] = await f.text();
    files = next;
  };
  const configName = $derived(Object.keys(files).find((n) => /^config\.ya?ml$/i.test(n)));
  /** A founding chair's import or seed changes what they may do, and can take the pressed button with it: read the rights again, keep the focus. */
  const followGrant = async () => {
    await loadSession();
    await tick();
    if (!document.activeElement || document.activeElement === document.body) document.getElementById("admin-set-up")?.focus();
  };
  // A finished import or seed empties its file field: a selection left there reads as the next one, and a second click would send it again.
  let importInput: HTMLInputElement | undefined = $state();
  let seedInput: HTMLInputElement | undefined = $state();
  const importSet = async () => {
    if (!configName) {
      area = "import";
      error = "Choose the set's config.yml together with the document files it lists.";
      return;
    }
    const { [configName]: config, ...docs } = files;
    if (await run("import", "Set imported.", (post) => post("/api/admin/import-set", { config, files: docs }))) {
      files = {};
      if (importInput) importInput.value = "";
      if (!isAdmin) await followGrant();
    }
  };

  let seedYaml = $state("");
  const seedSet = async () => {
    const data = await run("seed", "Seeded.", (post) => post("/api/admin/seed", { seed: seedYaml }));
    if (data) {
      const made = (data["proposals"] as unknown[] | undefined)?.length ?? 0;
      const skipped = (data["skipped"] as unknown[] | undefined)?.length ?? 0;
      notice = `Seeded ${made} proposal(s)${skipped ? `; ${skipped} already there` : ""}.`;
      seedYaml = "";
      if (seedInput) seedInput.value = "";
    }
    if (data && !isAdmin) await followGrant();
  };

  // Backup (SPEC §7, §11): the archive holds every table whole, names and unpublished work included, and never an address or a key.
  /** True once the file is handed to the browser to save. */
  const exportBackup = async (where = "backup", packageBackup?: (download: BackupDownload, signal: AbortSignal) => Promise<{ blob: Blob; filename: string }>): Promise<boolean> => {
    const who = session.get();
    if (!who?.admin) return false;
    const current = () => mounted && session.get() === who;
    area = where;
    problems = [];
    error = null;
    notice = null;
    busy = true;
    if (!packageBackup) backupRunning = "export";
    const { signal, unsubscribe } = backupSignal();
    try {
      const archive = packageBackup
        ? await packageBackup(await openBackupDownload(signal), signal)
        : { blob: await downloadBackup(signal), filename: 'librecanon-backup-' + new Date().toISOString().slice(0, 10) + '.json.gz' };
      if (!current()) return false;
      const url = URL.createObjectURL(archive.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = archive.filename;
      a.click();
      URL.revokeObjectURL(url);
      const downloaded = `${packageBackup ? "Cycle archive" : "Backup"} downloaded.`;
      notice = `${downloaded} Keep it somewhere private and outside Cloudflare.`;
      toaster?.show(downloaded);
      return true;
    } catch (e) {
      if (current()) {
        if (e instanceof BackupRefused) {
          problems = e.refusal.problems ?? [];
          error = refusedWords(e.refusal);
          if (e.refusal.error === "signed-out") session.set(null);
        } else error = e instanceof Error ? e.message : "The backup could not be made.";
      }
      return false;
    } finally {
      unsubscribe();
      backupRunning = null;
      busy = false;
    }
  };
  let restoreFile = $state<File | null>(null);
  let restoreSure = $state(false);
  let restoreOpen = $state(false);
  // The backup's own visibility, read when the file is chosen: the confirmation to open the record is asked only when it would open it.
  let archiveVisibility = $state<string | null>(null);
  let parsing = $state(false);
  let backupInput: HTMLInputElement | undefined = $state();
  const chooseBackup = async (file: File | null) => {
    restoreFile = file;
    restoreOpen = false;
    restoreSure = false;
    archiveVisibility = null;
    parsing = file !== null;
    if (!file) return;
    try {
      const v = await readArchiveVisibility(file);
      if (restoreFile === file && typeof v === "string") archiveVisibility = v;
    } catch {
      // Not a backup: the Restore button says so when it is pressed.
    } finally {
      if (restoreFile === file) parsing = false;
    }
  };
  const opensRecord = $derived(archiveVisibility !== null && rank(archiveVisibility) > rank(snap?.visibility ?? "public"));
  const restore = async () => {
    const file = restoreFile;
    if (!file) return;
    const { signal, unsubscribe } = backupSignal();
    backupRunning = "restore";
    const data = await run("backup", "Restored.", (_post, owner) => restoreBackup(file, opensRecord && restoreOpen, signal, undefined, owner)).finally(() => {
      unsubscribe();
      backupRunning = null;
    });
    if (data) {
      restoreFile = null;
      restoreSure = false;
      restoreOpen = false;
      archiveVisibility = null;
      if (backupInput) backupInput.value = ""; // choosing the same file again must fire a change
    }
  };

  // The section nav lists what this person's page holds, under the same conditions as the sections themselves.
  type Section = readonly [id: string, title: string];
  const nav = $derived.by((): Array<{ part: string; items: Section[] }> => {
    const setUp: Section[] = [...(mayImport ? [["admin-import", "Import a set"] as const] : []), ...(maySeed ? [["admin-seed", "Seed proposals"] as const] : [])];
    if (!isAdmin && !isChair) return setUp.length ? [{ part: "Set up", items: setUp }] : [];
    const committee: Section[] = [["admin-people", "People"], ["admin-committee", "Committee settings"], ["admin-config", "Configuration check"]];
    const instance: Section[] = [
      ...(set ? [] : [["admin-people", "People"] as const]),
      ["admin-settings", "Instance settings"],
      ...(review || reviewState !== "none" ? [["admin-review", "Machine review"] as const] : []),
      ["admin-import", "Import a set"], ["admin-seed", "Seed proposals"], ["admin-backup", "Backup"],
      ...(set ? [["admin-new-term", "New term"] as const] : []),
    ];
    return [...(set ? [{ part: "Committee", items: committee }] : []), ...(isAdmin ? [{ part: "Instance", items: instance }] : []), ...(setUp.length && !isAdmin ? [{ part: "Set up", items: setUp }] : [])];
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
  const statusCheck = $derived(!config ? { errors: [], warnings: [] } : validateStatuses(config.statuses.map((s) => ({ id: s.id, applies_to: [...s.applies_to], default: s.default }))));
  const unknown = $derived(!config ? [] : unknownKeys(config as unknown as Record<string, unknown>, KNOWN_CONFIG_KEYS));
  const configWarnings = $derived(!config ? [] : [...statusCheck.warnings, ...missingRuleWarnings(config.committee_rules as Parameters<typeof missingRuleWarnings>[0])]);
</script>

{#snippet why(id: string)}{#if fieldErr[id]}<!-- Out of the label's name (aria-hidden), heard as the field's description when it takes focus. --><span class="error" aria-hidden="true" id={`${id}-error`}>{fieldErr[id]}</span>{/if}{/snippet}
{#snippet report(where: string)}
  {#if area === where && error}<p class="notice result" role="alert">{error}</p>{/if}
  {#if area === where && notice}<p class="result" role="status">{notice}</p>{/if}
  {#if area === where && problems.length}<ul>{#each problems as m, i (i)}<li>{m}</li>{/each}</ul>{/if}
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
  {#if unmatched?.has(p.id)}<span class="help warn">Cannot sign in: their address is not on the sign-in list.{#if !set && !p.admin && !p.founding} Add it again on the Admin page of a set they belong to.{/if}</span>{/if}
{/snippet}
{#snippet peopleSection()}
    <section>
      <h3 id="admin-people" tabindex="-1">People</h3>
      <p class="help">{set ? `The people of ${set.config.name}, and what each may do.` : "Everyone on this instance's list. A role in an existing set is given on that set's Admin page."} Adding or removing someone here also updates the sign-in list. Earlier records keep the name they were written with, so renaming someone changes only later records. Change address gives someone a new sign-in address and keeps their roles and what they wrote.</p>
      {#if rosterFailure === "read"}<p role="alert">The list of people could not be loaded. Reload to try again.</p>{/if}
      {#if roster === null && rosterFailure !== "read"}<p class="help">Loading the people…</p>{/if}
      {#if drift}<p class="notice">The sign-in list may have been out of step with {set ? "the committee's" : "this instance's"} list since {fmtDate(drift.since)}. {drift.step === "held" ? "An admin must choose Check sign-in list and confirm the large removal." : isAdmin ? "Choose Check sign-in list." : "Ask an admin to choose Check sign-in list."}</p>{/if}
      {#if roster}
        <table class="roster">
          <thead><tr><th scope="col">Name</th>{#if set}<th scope="col">Role</th>{/if}<th scope="col">Actions</th></tr></thead>
          <tbody>
            {#each roster.filter((p) => p.role !== null || isAdmin) as p (p.id)}
              <tr>
                <th scope="row" data-label="Name">
                  {#if editing?.id === p.id && editing.kind === "name"}
                    <label class="field">New name <input class="input" value={draft} oninput={(e) => (draft = e.currentTarget.value)} /></label>
                    <span class="help">Earlier records keep the name they were written with.</span>
                  {:else if editing?.id === p.id && editing.kind === "address"}
                    {p.name}
                    <span class="help">{current === undefined ? "Reading the sign-in list…" : current === false ? "Their current address could not be shown; you can still type the new one." : current === null ? "No address on the sign-in list is theirs." : `Signs in now as ${current}.`}</span>
                    <label class="field">New address <input class="input" type="email" autocomplete="off" value={draft} oninput={(e) => (draft = e.currentTarget.value)} /></label>
                    <span class="help">Their roles and everything they wrote move to the new address. Ask them to save any open draft first; the old address stops working.</span>
                  {:else}
                    {p.name}{#if p.admin}<span class="chip">Instance admin</span>{/if}{#if p.founding}<span class="chip">Founding chair, invited</span>{/if}
                    {#if !set}{@render cannotSignIn(p)}{/if}
                  {/if}
                </th>
                {#if set}
                <td data-label="Role">
                  {#if editing?.id === p.id && editing.kind === "role"}
                    <label class="field">Role for {p.name}
                      <select class="input" value={draft} onchange={(e) => (draft = e.currentTarget.value)}>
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
                <td data-label="Actions" class="actions">
                  {#if editing?.id === p.id}
                    <button class="btn" disabled={busy || blocked || ((editing.kind === "name" || editing.kind === "address") && !draft.trim())} onclick={() => void saveEdit(p)}>Save</button>
                    <button class="btn is-plain" disabled={busy} onclick={() => { editing = null; current = undefined; }}>Cancel</button>
                  {:else if mayAct(p)}
                    {#if set}<button class="btn is-plain" disabled={busy || blocked} aria-label={`${p.role === null ? "Give a role to" : "Change role of"} ${p.name}`} onclick={() => edit(p, "role")}>{p.role === null ? "Give a role" : "Change role"}</button>{/if}
                    <!-- Adding an address again re-grants what the row has: a role here, or without a set the admin flag or the founding grant. -->
                    {#if unmatched?.has(p.id) && (set ? p.role !== null : p.admin || p.founding)}<button class="btn is-plain" disabled={busy || blocked} aria-label={`Add the address of ${p.name} again`} onclick={() => addAgain(p)}>Add address again</button>{/if}
                    <button class="btn is-plain" disabled={busy || blocked} aria-label={`Rename ${p.name}`} onclick={() => edit(p, "name")}>Rename</button>
                    <button class="btn is-plain" disabled={busy || blocked} aria-label={`Change the address of ${p.name}`} onclick={() => void reveal(p)}>Change address</button>
                    {#if isAdmin}<button class="btn is-plain" disabled={busy || blocked} aria-label={`${p.admin ? "Remove admin from" : "Make admin"} ${p.name}`} onclick={() => void setAdmin(p, !p.admin)}>{p.admin ? "Remove admin" : "Make admin"}</button>{/if}
                    <button class="btn is-plain is-danger" disabled={busy || blocked} aria-label={`Remove ${p.name}`} onclick={() => askRemove(p)}>Remove…</button>
                  {/if}
                </td>
              </tr>
            {:else}
              {#if set}<tr><td colspan="3"><span class="help">Nobody has a role in {set.config.name} yet. Add the first person below.</span></td></tr>{/if}
            {/each}
          </tbody>
        </table>
      {/if}
      {@render report("people")}

      <h4>{addLabel}</h4>
      <p class="help">{set ? "Add a new person" : "Invite someone"} by email address. The address is used once to put them on the sign-in list and is never stored.</p>
      <div class="fields">
        <label class="field">Email <input class="input" type="email" autocomplete="off" bind:this={emailField} value={email} oninput={(e) => (email = e.currentTarget.value)} /></label>
        <label class="field">Name <input class="input" value={name} oninput={(e) => { name = e.currentTarget.value; if (name !== repairing) repairing = null; }} /></label>
        {#if set}
        <label class="field">Role in {set.config.name}
          <select class="input" value={role} onchange={(e) => (role = e.currentTarget.value as typeof role)}>
            {#each roles as r (r)}<option value={r}>{ROLE_WORDS[r].label}</option>{/each}
          </select>
        </label>
        {#if isAdmin}<label class="field"><span><input type="checkbox" checked={makeAdmin} onchange={(e) => (makeAdmin = e.currentTarget.checked)} /> Also an instance admin</span></label>{/if}
        {:else}
        <fieldset class="field">
          <legend>What they can do</legend>
          {#each GRANTS as [kind, label, says] (kind)}
            <div class="choice"><input id={`grant-${kind}`} type="radio" name="grant" value={kind} checked={grantKind === kind} aria-describedby={`grant-${kind}-says`} onchange={() => (grantKind = kind)} /> <span><label for={`grant-${kind}`}><strong>{label}</strong></label> <span class="help" id={`grant-${kind}-says`}>{says}</span></span></div>
          {/each}
        </fieldset>
        {/if}
      </div>
      <div class="actions">
        <button class="btn" disabled={busy || blocked || !email.trim() || !name.trim()} onclick={() => void addPerson()}>{addLabel}</button>
      </div>
      <div class="actions">
        <button class="btn is-plain" disabled={busy || blocked} onclick={() => void findUnmatched()}>Find people who cannot sign in</button>
        {#if isAdmin}
          {@render signInControls("people")}
        {/if}
      </div>
    </section>
{/snippet}

{#snippet importSection()}
    <section>
      <h3 id="admin-import" tabindex="-1">Import a set</h3>
      {#if isAdmin}
      <p class="help">Choose the set's <code>config.yml</code> together with every document file it lists. Importing a set that already exists replaces it; its old text is kept so its proposals can still be updated. To change only the configuration (statuses, rules, titles), choose <code>config.yml</code> alone. It must list the same documents; their stored text and the committee's report order are kept.</p>
      {:else if founded}
      <p class="help">To correct your import, choose <code>config.yml</code> (with the id <code>{founded.id}</code>) together with every document file it lists, or alone to change only the configuration. You can do this while the set has no proposals and no admin has changed it. A document already imported cannot be dropped from the list.</p>
      {:else}
      <p class="help">Choose the set's <code>config.yml</code> together with every document file it lists. The set must be new; its id comes from <code>config.yml</code> and cannot be changed afterwards. While it has no proposals and no admin has changed it, you can import it again to correct it.</p>
      {/if}
      <div class="fields">
        <label class="field">Files <input class="input" type="file" multiple accept=".md,.txt,.yml,.yaml" bind:this={importInput} disabled={busy || blocked} onchange={(e) => void readFiles(e.currentTarget.files)} /></label>
      </div>
      <div class="actions"><button class="btn" disabled={busy || blocked || !configName} onclick={() => void importSet()}>Check and import</button></div>
      {@render report("import")}
    </section>
{/snippet}
{#snippet seedSection()}
    <section>
      <h3 id="admin-seed" tabindex="-1">Seed proposals</h3>
      <div class="fields">
        <label class="field">Seed file (YAML)
          <textarea class="input" rows={8} disabled={busy || blocked} value={seedYaml} oninput={(e) => (seedYaml = e.currentTarget.value)}></textarea>
        </label>
        <label class="field">…or choose a file <input class="input" type="file" accept=".yml,.yaml" bind:this={seedInput} disabled={busy || blocked} onchange={(e) => void e.currentTarget.files?.[0]?.text().then((t) => (seedYaml = t))} /></label>
      </div>
      <div class="actions"><button class="btn" disabled={busy || blocked || !seedYaml.trim()} onclick={() => void seedSet()}>Check and seed</button></div>
      {@render report("seed")}
    </section>
{/snippet}

<main class="admin">
  <h1 id="admin-top" tabindex="-1">Admin</h1>
  {#if refreshFailed}
    <p role="alert">The change was saved, but the page could not refresh.</p>
    <p><button type="button" class="btn" bind:this={recoverBtn} disabled={busy} onclick={() => void checkRecord()}>Retry refresh</button></p>
  {/if}
  {#if uncertain}
    <p role="alert">The last change may or may not have been saved. Check the record before trying again.</p>
    <p><button type="button" class="btn" bind:this={recoverBtn} disabled={busy} onclick={() => void checkRecord()}>Check the record</button></p>
  {/if}
  {#if !$session}
    {#if rosterFailure === "signed-out"}<p role="alert">You are signed out. Sign in again to see the people.</p>{/if}
    <p><button type="button" class="btn" onclick={() => void ensureWorkerSession()}>Sign in</button></p>
  {/if}

  <div class:workspace={nav.length > 0}>
  {#if nav.length > 0}<nav class="rail no-print" aria-label="Admin sections">{@render sections(true)}</nav>{/if}
  <div class="column">
  {#if set}
  <section class="part">
    <h2>Committee</h2>
  {#if isAdmin || isChair}
    {@render peopleSection()}

    <section>
      <h3 id="admin-committee" tabindex="-1">Committee settings</h3>
      <p class="help">{#if isAdmin}These are the committee's own facts. Quorum and recommendation guidance records the rule and where it comes from; it does not set the rule.{:else}Only an admin can change these.{/if}</p>
      <div class="fields" oninput={unmark} onchange={unmark}>
        <label class="field">Cycle <input class="input" {...fa("committee-cycle")} value={cycle} readonly={!isAdmin} oninput={(e) => (cycle = e.currentTarget.value)} />{@render why("committee-cycle")}</label>
        <label class="field">Convention name <input class="input" {...fa("committee-conv-name")} value={convName} readonly={!isAdmin} oninput={(e) => (convName = e.currentTarget.value)} />{@render why("committee-conv-name")}</label>
        <label class="field">Convention date <input class="input" {...fa("committee-conv-date")} type="date" value={convDate} readonly={!isAdmin} oninput={(e) => (convDate = e.currentTarget.value)} />{@render why("committee-conv-date")}</label>
        {#each RULES as { key, title } (key)}
          <fieldset class="rule">
            <legend>{title}</legend>
            <label class="field">Rule <input class="input" {...fa(`rule-${key}-label`)} value={ruleForm[key].label} readonly={!isAdmin} oninput={(e) => (ruleForm[key].label = e.currentTarget.value)} />{@render why(`rule-${key}-label`)}</label>
            <label class="field">Detail <input class="input" {...fa(`rule-${key}-detail`)} value={ruleForm[key].detail} readonly={!isAdmin} oninput={(e) => (ruleForm[key].detail = e.currentTarget.value)} />{@render why(`rule-${key}-detail`)}</label>
            <label class="field">Basis (the bylaws or authority it comes from) <input class="input" {...fa(`rule-${key}-basis`)} value={ruleForm[key].basis} readonly={!isAdmin} oninput={(e) => (ruleForm[key].basis = e.currentTarget.value)} />{@render why(`rule-${key}-basis`)}</label>
          </fieldset>
        {/each}
      </div>
      {#if isAdmin}<div class="actions"><button class="btn" disabled={busy || blocked} onclick={() => void saveCommittee()}>Save committee settings</button></div>{/if}
      {@render report("committee")}
      {#if committeeConflict}<p><button type="button" class="btn is-plain" disabled={busy} onclick={() => void loadCurrentCommittee()}>Load the current settings</button> <span class="help">Your typing is kept until you do.</span></p>{/if}
      <h4>Statuses</h4>
      <p class="help">Changing a status during a cycle affects proposals that already have it, so statuses change only by importing the set's <code>config.yml</code>.</p>
      <ul class="statuses">
        {#each config?.statuses ?? [] as st (st.id)}
          <li><strong>{st.label}</strong> <span class="help">for {st.applies_to.join(" and ")}{#each MEANINGS.filter(([k]) => st[k]) as [, m] (m)}; {m}{/each}</span></li>
        {/each}
      </ul>
    </section>
  {/if}

  <section>
    <h3 id="admin-config" tabindex="-1">Configuration check</h3>
    {#each statusCheck.errors as m, i (i)}
      <p role="alert">{m}</p>
    {/each}
    {#each configWarnings as w, i (i)}
      <p>Warning: {w}</p>
    {/each}
    {#each unknown as k (k)}
      <p>Warning: config.yml has a setting this version does not recognize: {k}</p>
    {/each}
    {#if statusCheck.errors.length === 0 && configWarnings.length === 0 && unknown.length === 0}<p>No configuration problems found.</p>{/if}
  </section>
  </section>
  {:else if $session && !isAdmin && !founderPage}
    <p>Only an admin can use this page.</p>
  {/if}

  {#if !isAdmin && !founderPage}{@render report("import")}{@render report("seed")}{/if}

  {#if founderPage && (mayImport || !set || area === "import" || area === "seed")}
    <section class="part">
      <h2 id="admin-set-up" tabindex="-1">Set up your document set</h2>
      {#if founderChairs && founded && !set}<p>You are the chair of <a href={`#/${founded.id}`}>{founded.config.name}</a>. Add its people on its <a href={`#/${founded.id}/admin`}>Admin page</a>.</p>{/if}
      {#if mayImport}{@render importSection()}{:else}{@render report("import")}{/if}
      {#if maySeed}{@render seedSection()}{:else}{@render report("seed")}{/if}
    </section>
  {/if}

  {#if isAdmin}
    <section class="part">
    <h2>Instance</h2>
    {#if !set}{@render peopleSection()}{/if}
    <section>
      <h3 id="admin-settings" tabindex="-1">Instance settings</h3>
      <div class="fields" oninput={unmark} onchange={unmark}>
        <fieldset class="field">
          <legend>Who can read</legend>
          {#each VISIBILITY as v (v)}
            <div class="choice"><input id={`vis-${v}`} type="radio" name="visibility" value={v} checked={visibility === v} aria-describedby={`vis-${v}-says`} onchange={() => (visibility = v)} /> <span><label for={`vis-${v}`}><strong>{VISIBILITY_WORDS[v].label}</strong></label> <span class="help" id={`vis-${v}-says`}>{VISIBILITY_WORDS[v].says}</span></span></div>
          {/each}
        </fieldset>
        {#if opening}
          <label class="field"><span><input type="checkbox" checked={confirmOpen} onchange={(e) => (confirmOpen = e.currentTarget.checked)} /> I understand that opening this instance cannot be taken back: copies and caches may keep what was public.</span></label>
        {/if}
        <label class="field"><span><input type="checkbox" checked={easterEggs} onchange={(e) => (easterEggs = e.currentTarget.checked)} /> Small surprises in the interface</span></label>
        <label class="field">Organization name <input class="input" {...fa("org-name")} value={orgName} oninput={(e) => (orgName = e.currentTarget.value)} />{@render why("org-name")}</label>
        <label class="field">Short name <input class="input" {...fa("org-short")} value={orgShort} oninput={(e) => (orgShort = e.currentTarget.value)} />{@render why("org-short")}</label>
        <label class="field">Website <input class="input" {...fa("org-url")} value={orgUrl} oninput={(e) => (orgUrl = e.currentTarget.value)} placeholder="https://" />{@render why("org-url")}</label>
        <label class="field">Site title <input class="input" {...fa("brand-title")} value={brandTitle} oninput={(e) => (brandTitle = e.currentTarget.value)} />{@render why("brand-title")}</label>
        <label class="field">Accent colour <input class="input" {...fa("brand-accent")} value={brandAccent} oninput={(e) => (brandAccent = e.currentTarget.value)} placeholder="#fed000" />{@render why("brand-accent")}</label>
        <label class="field">Logo (a path on this site) <input class="input" {...fa("brand-logo")} value={brandLogo} oninput={(e) => (brandLogo = e.currentTarget.value)} placeholder="/logo.svg" />{@render why("brand-logo")}</label>
        <label class="field"><span><input type="checkbox" checked={minAllowed} onchange={(e) => (minAllowed = e.currentTarget.checked)} /> Minority reports allowed</span></label>
        <label class="field">Signers needed <input class="input" {...fa("min-signers")} inputmode="numeric" size={3} value={minSigners} oninput={(e) => (minSigners = e.currentTarget.value)} />{@render why("min-signers")}</label>
        <label class="field">Basis (where the rule comes from) <input class="input" {...fa("min-basis")} value={minBasis} oninput={(e) => (minBasis = e.currentTarget.value)} />{@render why("min-basis")}</label>
      </div>
      <div class="actions"><button class="btn" disabled={busy || blocked || (opening && !confirmOpen)} onclick={() => void saveSettings()}>Save settings</button></div>
      {@render report("settings")}
    </section>

    {#if !review && reviewState === "none"}
      <!-- Static preview without a Worker, or no longer an admin: show no empty section. -->
    {:else}
    <section>
      <h3 id="admin-review" tabindex="-1">Machine review</h3>
      <p class="help">Sends proposal wording and the adopted text it changes to a language-model service, and shows its reply to the committee as suggestions. It never changes anything. Off by default.</p>
      {#if reviewState === "failed"}<p role="alert">The machine review settings could not be loaded. Reload to try again.</p>{/if}
      {#if !review}
        {#if reviewState === "loading"}<p class="help">Loading the machine review settings…</p>{/if}
      {:else}
        {#if rvConfigured}
          <p class="meta">Service: {rvHost}</p>
        {:else}
          <p class="meta">Not set up. The Cloudflare account holder sets the <code>REVIEW_BASE_URL</code> and <code>REVIEW_API_KEY</code> secrets for this site.</p>
        {/if}
        {#if rvPaused}<p class="notice">The service changed to {rvHost}. Reviews are paused until you confirm it.</p>{/if}
        <div class="fields" oninput={unmark} onchange={unmark}>
          <label class="field"><span><input type="checkbox" disabled={rvOff} checked={rvEnabled} onchange={(e) => (rvEnabled = e.currentTarget.checked)} /> Enable machine review</span></label>
          {#if rvNeedsConfirm}
            <label class="field"><span><input type="checkbox" disabled={rvOff} checked={rvConfirm} onchange={(e) => (rvConfirm = e.currentTarget.checked)} /> {rvConfirmText}</span></label>
          {/if}
          <label class="field">Model <input class="input" {...fa("review-model")} maxlength={200} disabled={rvOff} value={rvModel} oninput={(e) => (rvModel = e.currentTarget.value)} />{@render why("review-model")}</label>
          <label class="field">Committee instructions (optional)
            <textarea class="input" {...fa("review-instructions")} rows={4} maxlength={MAX_INSTRUCTIONS} disabled={rvOff} value={rvInstructions} oninput={(e) => (rvInstructions = e.currentTarget.value)}></textarea>{@render why("review-instructions")}
          </label>
          <fieldset class="field">
            <legend>When to run</legend>
            <div class="choice"><input id="review-mode-button" type="radio" name="review-mode" value="button" disabled={rvOff} checked={rvMode === "button"} onchange={() => (rvMode = "button")} /> <span><label for="review-mode-button">Review button only</label></span></div>
            <div class="choice"><input id="review-mode-auto" type="radio" name="review-mode" value="auto" disabled={rvOff} checked={rvMode === "auto"} onchange={() => (rvMode = "auto")} /> <span><label for="review-mode-auto">Also review each draft save</label></span></div>
          </fieldset>
          <label class="field">Reviews per hour, whole instance <input class="input" {...fa("review-hourly")} inputmode="numeric" size={4} disabled={rvOff} value={rvHourly} oninput={(e) => (rvHourly = e.currentTarget.value)} />{@render why("review-hourly")}</label>
          <label class="field">Reviews per hour, each person <input class="input" {...fa("review-person")} inputmode="numeric" size={4} disabled={rvOff} value={rvPerson} oninput={(e) => (rvPerson = e.currentTarget.value)} />{@render why("review-person")}</label>
        </div>
        <div class="actions">
          <button class="btn" disabled={rvOff || (rvNeedsConfirm && !rvConfirm) || (rvEnabled && !rvModel.trim())} onclick={() => void saveReview()}>Save review settings</button>
          <button class="btn" disabled={!rvConfigured || busy || testing || !rvModel.trim()} onclick={() => void testConnection()}>Test connection</button>
        </div>
        {#if testMessage}<p role="status">{testMessage}</p>{/if}
        {@render report("review")}
      {/if}
    </section>
    {/if}

    {@render importSection()}

    {@render seedSection()}

    <section>
      <h3 id="admin-backup" tabindex="-1">Backup</h3>
      <p class="help">The backup holds everything, including names and unpublished work, whatever the instance's visibility. It never holds an email address or a key. The file is not encrypted: store it where only admins can read it, as you would the record itself. Machine-review suggestions are not included, and a restore clears them.</p>
      <p class="help">A large record can take a few minutes. Keep this page open, and pick a quiet time: any change to the record meanwhile cancels the run.</p>
      <div class="actions"><button class="btn" disabled={busy} aria-busy={backupRunning === "export"} onclick={() => void exportBackup()}>Export backup (.json.gz)</button></div>
      <div class="fields">
        <label class="field">Restore from a backup <input class="input" type="file" accept=".json,.gz,application/json,application/gzip" disabled={busy} bind:this={backupInput} onchange={(e) => void chooseBackup(e.currentTarget.files?.[0] ?? null)} /></label>
        <label class="field"><span><input type="checkbox" checked={restoreSure} onchange={(e) => (restoreSure = e.currentTarget.checked)} /> I understand that restoring replaces every record here with the records in this file.</span></label>
        {#if opensRecord}
          <label class="field"><span><input type="checkbox" checked={restoreOpen} onchange={(e) => (restoreOpen = e.currentTarget.checked)} /> This backup makes the record {archiveVisibility === "public" ? "public (anyone can read it, names included)" : "redacted (anyone can read it, names hidden)"}; it is {snap?.visibility} now. Restore it and open the record. This cannot be taken back: copies and caches may keep what was public.</span></label>
        {/if}
      </div>
      <div class="actions"><button class="btn is-danger" disabled={busy || blocked || parsing || !restoreFile || !restoreSure || (opensRecord && !restoreOpen)} aria-busy={backupRunning === "restore"} onclick={() => void restore()}>Restore</button></div>
      {@render report("backup")}
    </section>

    {#if set}
    <section>
      <h3 id="admin-new-term" tabindex="-1">New term</h3>
      {#if rosterFailure === "read"}
        <p role="status">The new-term record could not be read.</p>
        <button class="btn is-plain" disabled={busy} onclick={() => void loadPeople()}>Try again</button>
      {:else if rosterSet !== setId}
        <p role="status">Checking the new-term record…</p>
      {/if}
      {#key set.id}<NewTerm {set} {busy} blocked={blocked || rosterSet !== setId || rosterFailure !== null} {run} exportBackup={(pack) => exportBackup("new-term", pack)} {report}
        {signInControls} signInNeedsCheck={held > 0 || !!drift}
        receipt={rosterSet === setId ? termReceipt : undefined}
        chairAssigned={rosterSet === setId && !rosterFailure && termReceipt?.cleared === true && (roster?.some((p) => p.role === "chair") ?? false)}
        clearRoles={async (clearingSet, expectedDataVersion, transition) => {
          let staleArchive = false;
          const data = await run("new-term", "Committee roles cleared.", async (post) => {
            const out = await post("/api/members", { action: "clear-set", set: clearingSet, expectedDataVersion, transition });
            staleArchive = !out.ok && out.refusal.error === "archive-changed";
            return out;
          });
          if (data) {
            confirmTidy = false;
            notice = `Committee roles cleared.${signInNote(data)}`;
          }
          await loadPeople();
          return staleArchive;
        }} />{/key}
    </section>
    {/if}
    </section>
  {/if}
  </div>
  </div>
  {#if nav.length > 0}
    <button type="button" class="btn sel-btn no-print" onclick={() => (navOpen = true)}>Sections</button>
    <Sheet bind:open={navOpen} title="Sections">{@render sections(false)}</Sheet>
  {/if}
  <Toast bind:this={toaster} silent />
</main>

{#snippet signInControls(where: string)}
  <button class="btn is-plain" disabled={busy || blocked} onclick={() => void tidy(where)}>Check sign-in list</button>
  {#if held > 0}<label class="field"><span><input type="checkbox" checked={confirmTidy} onchange={(e) => (confirmTidy = e.currentTarget.checked)} /> Confirm a large removal</span></label>{/if}
{/snippet}

<Sheet bind:open={removeOpen} title={removing ? `Remove ${removing.name}?` : "Remove"}>
  {#if removing}
    {#if set}<p><strong>Remove from this set</strong> takes away {removing.name}'s role in {set.config.name}. If they are left with no role, admin right or unused invitation, they also lose their place on the sign-in list. Records they wrote keep their name.</p>{/if}
    {#if isAdmin}<p><strong>Remove entirely</strong> takes away their role in every set{removing.admin ? " and their admin rights" : ""}, and their place on the sign-in list.{#if !set} Records they wrote keep their name.{/if}</p>{/if}
    <div class="actions">
      {#if set}<button class="btn is-danger" disabled={busy || blocked || removing.role === null} onclick={() => void removePerson(false)}>Remove from this set</button>{/if}
      {#if isAdmin}<button class="btn is-danger" disabled={busy || blocked} onclick={() => void removePerson(true)}>Remove entirely</button>{/if}
      <button class="btn is-plain" onclick={() => (removeOpen = false)}>Cancel</button>
    </div>
  {/if}
</Sheet>

<style>
  .admin { max-width: 68rem; }
  .part { margin-top: var(--s-8); }
  .column > .part:first-child { margin-top: 0; }
  .workspace { margin-top: var(--s-6); }
  .result { margin-top: var(--s-3); max-width: 40rem; scroll-margin-block: var(--s-8); }
  section { margin-top: var(--s-7); }
  .part > h2 { margin-bottom: 0; }
  section h3 { margin-bottom: var(--s-5); }
  section .field, section > div { margin-top: var(--s-4); max-width: 40rem; }
  fieldset { border: 0; margin: 0; padding: 0; }
  fieldset.rule { display: grid; gap: var(--s-3); margin-top: var(--s-4); }
  fieldset.rule legend { font-weight: 500; }
  .choice { display: flex; gap: var(--s-3); align-items: baseline; margin-top: var(--s-3); }
  .choice .help { display: block; }
  /* A radio is not a text box: the field sizing would drop it a line above its label. */
  .choice input { min-height: 0; padding: 0; }
  .statuses { padding-left: var(--s-5); }
  .warn { color: var(--danger); }
  .actions { display: flex; flex-wrap: wrap; gap: var(--s-3); align-items: center; }
  h4 { margin-top: var(--s-6); }
  .roster { width: 100%; max-width: none; border-collapse: collapse; font-size: var(--t-small); }
  .roster th, .roster td { text-align: left; vertical-align: top; padding: var(--s-3) var(--s-4) var(--s-3) 0; border-bottom: 1px solid var(--line); }
  .roster thead th { color: var(--ink-2); font-weight: normal; }
  .roster .help { display: block; color: var(--ink-2); }
  .roster .chip { margin-left: var(--s-3); }
  @media (max-width: 40rem) {
    .roster thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .roster tr { display: block; padding: var(--s-3) 0; border-bottom: 1px solid var(--line); }
    .roster th, .roster td { display: block; border-bottom: 0; padding: var(--s-2) 0; }
    .roster td[data-label]::before { content: attr(data-label); display: block; color: var(--ink-2); }
  }
</style>
