-- LibreCanon D1 schema (SPEC.md §7, "D1 schema"). One database per instance, bound as `env.DB`.
-- Every table is STRICT. D1 enforces foreign keys always, so no PRAGMA is needed here.
-- Until the first public release this file is edited in place and the database recreated. From then on a change ships as a step file in
-- steps/ (SPEC.md §15, steps/README.md): additive only, and steps/base.sql, frozen at that release, plus the steps must equal this file.
-- Tables are created parents first (proposals and proposal_revisions point at each other, deferred):
-- the test reset drops them newest first.

CREATE TABLE instance_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public', 'redacted')),
  easter_eggs INTEGER NOT NULL DEFAULT 1 CHECK (easter_eggs IN (0, 1)),
  organization_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(organization_json)),
  branding_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(branding_json)),
  minority_report_json TEXT NOT NULL DEFAULT '{"allowed":true,"minSigners":1}' CHECK (json_valid(minority_report_json)),
  data_version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
) STRICT;

-- The singleton exists from the start, so data_version is always there to read and bump.
INSERT INTO instance_settings (id, updated_at) VALUES (1, '1970-01-01T00:00:00Z');

CREATE TABLE sets (
  -- The names the routes can serve: lower-case letters, digits and hyphens, not starting with a hyphen.
  id TEXT PRIMARY KEY CHECK (length(id) > 0 AND id NOT GLOB '*[^a-z0-9-]*' AND id GLOB '[a-z0-9]*'),
  sort_order INTEGER NOT NULL,
  config_json TEXT NOT NULL CHECK (json_valid(config_json)),
  new_term_json TEXT CHECK (new_term_json IS NULL OR json_valid(new_term_json)), -- Latest rollover receipt, frozen report, and handover inputs (admin export).
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE documents (
  set_id TEXT NOT NULL REFERENCES sets (id),
  id TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  title TEXT NOT NULL,
  kind TEXT,
  source TEXT,
  adopted TEXT,
  amendment_rules_json TEXT NOT NULL CHECK (json_valid(amendment_rules_json)),
  default_rule_json TEXT CHECK (default_rule_json IS NULL OR json_valid(default_rule_json)),
  text TEXT NOT NULL,
  sha TEXT NOT NULL,
  -- The text an import replaced last, kept in base_texts: what "What changed" compares with (SPEC §19). NULL until one has.
  previous_sha TEXT,
  PRIMARY KEY (set_id, id)
) STRICT;

-- Every adopted text a proposal was ever based on, by hash: a rebase needs the text at the revision's
-- baseSha (SPEC §6), and `documents` keeps only the current one. An import adds the new text here too.
CREATE TABLE base_texts (
  set_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  sha TEXT NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (set_id, doc_id, sha),
  FOREIGN KEY (set_id, doc_id) REFERENCES documents (set_id, id)
) STRICT;

-- `id` is the only handle the browser gets: AUTOINCREMENT, so an id is never given to a later person and a stale roster page cannot act on them.
-- The fingerprint stays the join key for member_roles and never leaves the Worker.
CREATE TABLE members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fingerprint TEXT NOT NULL UNIQUE CHECK (length(fingerprint) = 64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
  name TEXT NOT NULL,
  admin INTEGER NOT NULL DEFAULT 0 CHECK (admin IN (0, 1)),
  created_at TEXT NOT NULL,
  -- The founding-chair grant (SPEC §10): NULL none; '' may import one new set; a set id: imported that set, may replace or seed it while it has no filed proposal.
  founding TEXT CHECK (founding IS NULL OR founding = '' OR (founding GLOB '[a-z0-9]*' AND founding NOT GLOB '*[^a-z0-9-]*'))
) STRICT;

CREATE TABLE member_roles (
  fingerprint TEXT NOT NULL REFERENCES members (fingerprint) ON DELETE CASCADE,
  set_id TEXT NOT NULL REFERENCES sets (id),
  role TEXT NOT NULL CHECK (role IN ('chair', 'member', 'alternate', 'nonvoting')),
  PRIMARY KEY (fingerprint, set_id)
) STRICT;

-- The admin log (SPEC §7, §10, §20): who changed the roster, a setting or a set, and who looked up an address. Rows are added and never changed;
-- a restore only adds, and only the daily sweep removes them, by age. No foreign keys: a removed person and a deleted set keep their rows. People are roster ids and names, never fingerprints.
CREATE TABLE audit_log (
  uid TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor_id INTEGER NOT NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL, -- one of AUDIT_ACTIONS (core/auditLog.ts); the Worker holds the list, so a new action needs no new table
  target_id INTEGER,
  target_name TEXT,
  set_id TEXT,
  detail TEXT,
  CHECK ((target_id IS NULL) = (target_name IS NULL))
) STRICT;
CREATE INDEX audit_log_by_time ON audit_log (at);

-- Operational state of the Access sign-in list (SPEC §10): the lease that serializes policy edits, and the marker that says the list
-- may be out of step with the members tables. No address and no fingerprint. Not backed up, not replaced by a restore.
CREATE TABLE sign_in_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  lease_holder TEXT,
  lease_until TEXT,
  drift_since TEXT,
  drift_step TEXT CHECK (drift_step IN ('remove', 'tidy', 'held', 'missing', 'restore')),
  CHECK ((lease_holder IS NULL) = (lease_until IS NULL)),
  CHECK ((drift_since IS NULL) = (drift_step IS NULL))
) STRICT;
INSERT INTO sign_in_state (id) VALUES (1);

-- proposer_fingerprint and the other *_fingerprint columns carry no foreign key on purpose:
-- removing a member must not rewrite history, which keeps the attested name.
CREATE TABLE proposals (
  set_id TEXT NOT NULL REFERENCES sets (id),
  id TEXT NOT NULL,
  number INTEGER UNIQUE,
  filed_rev INTEGER DEFAULT 1,
  cycle TEXT NOT NULL,
  parent_id TEXT,
  proposer_fingerprint TEXT,
  proposer_name TEXT NOT NULL,
  status_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'withdrawn', 'cycle-closed', 'folded')),
  lock_state TEXT NOT NULL DEFAULT 'draft' CHECK (lock_state IN ('draft', 'considering', 'decided')),
  current_rev INTEGER NOT NULL,
  -- The cycle whose convention passed this wording the first time (SPEC §5, §19): set only by New term's carry. Its wording never changes.
  passed_first TEXT CHECK (passed_first IS NULL OR (length(trim(passed_first)) > 0 AND parent_id IS NULL AND number IS NOT NULL)),
  -- Proposals the committee takes together (SPEC §5, Goes with): those of a set that share a number. Null: none.
  group_id INTEGER CHECK (group_id IS NULL OR (parent_id IS NULL AND number IS NOT NULL)),
  filing_key_hash TEXT,
  filing_body_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (set_id, id),
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK (
    (filing_key_hash IS NULL AND filing_body_hash IS NULL)
    OR (number IS NOT NULL AND filed_rev = 1 AND proposer_fingerprint IS NOT NULL
      AND filing_key_hash IS NOT NULL AND length(filing_key_hash) = 64 AND filing_key_hash NOT GLOB '*[^0-9a-f]*'
      AND filing_body_hash IS NOT NULL AND length(filing_body_hash) = 64 AND filing_body_hash NOT GLOB '*[^0-9a-f]*')
  ),
  CHECK (
    (number IS NULL AND filed_rev IS NULL AND id LIKE '~%' AND parent_id IS NULL AND state = 'open' AND lock_state = 'draft')
    OR (number IS NOT NULL AND filed_rev IS NOT NULL AND filed_rev BETWEEN 1 AND current_rev AND id NOT LIKE '~%')
  ),
  FOREIGN KEY (set_id, parent_id) REFERENCES proposals (set_id, id),
  -- Deferred: a proposal and its revision are inserted in one batch, and the check runs at commit.
  FOREIGN KEY (set_id, id, current_rev) REFERENCES proposal_revisions (set_id, proposal_id, rev) DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE UNIQUE INDEX proposal_filing_keys ON proposals (set_id, proposer_fingerprint, filing_key_hash) WHERE filing_key_hash IS NOT NULL;

-- Append-only: rows are inserted with rev = 1, 2, ... and never changed.
CREATE TABLE proposal_revisions (
  set_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  editor_fingerprint TEXT,
  editor_name TEXT NOT NULL,
  reason TEXT NOT NULL, -- one of REVISION_REASONS (core/revisions.ts)
  title TEXT NOT NULL,
  sections_json TEXT NOT NULL CHECK (json_valid(sections_json)),
  blanks_json TEXT NOT NULL CHECK (json_valid(blanks_json)),
  alternatives_json TEXT NOT NULL CHECK (json_valid(alternatives_json)),
  condition_text TEXT,
  origin_text TEXT,
  report_number TEXT,
  changes_json TEXT NOT NULL CHECK (json_valid(changes_json)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (set_id, proposal_id, rev),
  FOREIGN KEY (set_id, proposal_id) REFERENCES proposals (set_id, id) ON UPDATE CASCADE
) STRICT;

CREATE TABLE passage_ideas (
  idea_id TEXT PRIMARY KEY,
  set_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  base_sha TEXT NOT NULL,
  start_line INTEGER NOT NULL CHECK (start_line >= 0),
  end_line INTEGER NOT NULL CHECK (end_line > start_line),
  question TEXT NOT NULL,
  -- The words the person selected, quoted on the thread instead of the whole anchored passage (SPEC §9); NULL for a section action.
  quote TEXT,
  resolved_by TEXT,
  resolved_at TEXT,
  CHECK ((resolved_by IS NULL) = (resolved_at IS NULL)),
  UNIQUE (set_id, proposal_id),
  FOREIGN KEY (set_id, proposal_id) REFERENCES proposals (set_id, id) ON UPDATE CASCADE,
  FOREIGN KEY (set_id, doc_id, base_sha) REFERENCES base_texts (set_id, doc_id, sha)
) STRICT;

CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  set_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  author_fingerprint TEXT,
  author_name TEXT NOT NULL,
  quote TEXT,
  body TEXT NOT NULL,
  committee_only INTEGER NOT NULL DEFAULT 0 CHECK (committee_only IN (0, 1)),
  reply_id TEXT UNIQUE,
  -- A public comment answering another public comment on the same proposal (SPEC §9); NULL otherwise.
  reply_to INTEGER,
  -- Set once by the author's withdraw; the text stays in the record (SPEC §9).
  withdrawn_at TEXT,
  created_at TEXT NOT NULL,
  CHECK ((committee_only = 1) = (reply_id IS NOT NULL)),
  CHECK (committee_only = 0 OR (reply_to IS NULL AND withdrawn_at IS NULL)),
  FOREIGN KEY (set_id, proposal_id) REFERENCES proposals (set_id, id) ON UPDATE CASCADE
) STRICT;

CREATE INDEX comments_by_proposal ON comments (set_id, proposal_id);

CREATE TABLE passage_suggestions (
  suggestion_id TEXT PRIMARY KEY,
  set_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  source_rev INTEGER NOT NULL,
  doc_id TEXT NOT NULL,
  source_sha TEXT NOT NULL,
  start_line INTEGER NOT NULL CHECK (start_line >= 0),
  end_line INTEGER NOT NULL CHECK (end_line > start_line),
  start_column INTEGER CHECK (start_column >= 0),
  end_column INTEGER CHECK (end_column >= 0),
  excerpt TEXT NOT NULL,
  replacement TEXT NOT NULL,
  author_fingerprint TEXT NOT NULL,
  author_name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  reviewed_by TEXT,
  reviewed_at TEXT,
  applied_rev INTEGER,
  offered_id TEXT,
  -- The author took it back (SPEC §9): closed like a dismissal, by the author, text kept.
  withdrawn INTEGER NOT NULL DEFAULT 0 CHECK (withdrawn IN (0, 1)),
  -- Why the author suggests it. Nothing writes it yet (#217).
  reason TEXT,
  FOREIGN KEY (set_id, proposal_id, source_rev) REFERENCES proposal_revisions (set_id, proposal_id, rev) ON UPDATE CASCADE,
  FOREIGN KEY (set_id, proposal_id, applied_rev) REFERENCES proposal_revisions (set_id, proposal_id, rev) ON UPDATE CASCADE,
  FOREIGN KEY (set_id, doc_id) REFERENCES documents (set_id, id),
  FOREIGN KEY (set_id, offered_id) REFERENCES proposals (set_id, id),
  CHECK ((reviewed_by IS NULL) = (reviewed_at IS NULL)),
  CHECK (applied_rev IS NULL OR (reviewed_by IS NOT NULL AND applied_rev > source_rev)),
  -- A declined suggestion may still be put to the committee, and keeps who declined it (SPEC §5).
  CHECK (offered_id IS NULL OR applied_rev IS NULL),
  CHECK ((start_column IS NULL) = (end_column IS NULL)),
  CHECK (withdrawn = 0 OR (reviewed_at IS NOT NULL AND applied_rev IS NULL AND offered_id IS NULL))
) STRICT;

CREATE INDEX passage_suggestions_by_proposal ON passage_suggestions (set_id, proposal_id);

CREATE TABLE status_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  set_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  status_id TEXT NOT NULL,
  event_kind TEXT NOT NULL DEFAULT 'status', -- one of EVENT_KINDS (core/deriveState.ts)
  bound_rev INTEGER,
  from_rev INTEGER,
  recorder_fingerprint TEXT,
  recorder_name TEXT NOT NULL,
  recorded_date TEXT,
  note TEXT,
  ballot TEXT,
  tally_json TEXT CHECK (tally_json IS NULL OR json_valid(tally_json)),
  roll_json TEXT CHECK (roll_json IS NULL OR json_valid(roll_json)),
  without_objection INTEGER NOT NULL DEFAULT 0 CHECK (without_objection IN (0, 1)),
  consensus INTEGER NOT NULL DEFAULT 0 CHECK (consensus IN (0, 1)),
  as_amended INTEGER NOT NULL DEFAULT 0 CHECK (as_amended IN (0, 1)),
  reconsiders_event_id INTEGER REFERENCES status_events (id),
  -- A placement vote names the decision whose report placement it moves; a correction names the event whose count it corrects;
  -- a hold taken back names the hold, and an outcome the close (SPEC §5).
  target_event_id INTEGER REFERENCES status_events (id),
  placement TEXT CHECK (placement IS NULL OR placement IN ('primary', 'reserve', 'cut')),
  carried INTEGER CHECK (carried IS NULL OR carried IN (0, 1)),
  question TEXT,
  -- One result recorded for several proposals at once (SPEC §5): the first of its events, on each of the others.
  group_event_id INTEGER REFERENCES status_events (id),
  -- A held-over item (SPEC §5): the date the committee put it off to; no other kind of the base carries one.
  held_to TEXT CHECK (event_kind NOT IN ('status', 'consider', 'return_to_drafting', 'agree', 'withdraw', 'restore', 'fold', 'cycle-closed', 'placement', 'correction', 'held-over', 'hold-undone', 'assigned', 'outcome') OR (held_to IS NOT NULL) = (event_kind = 'held-over')),
  created_at TEXT NOT NULL,
  FOREIGN KEY (set_id, proposal_id) REFERENCES proposals (set_id, id),
  FOREIGN KEY (set_id, proposal_id, bound_rev) REFERENCES proposal_revisions (set_id, proposal_id, rev),
  FOREIGN KEY (set_id, proposal_id, from_rev) REFERENCES proposal_revisions (set_id, proposal_id, rev),
  -- The rules on which kind carries which column, here and on `held_to`, hold the kinds of the frozen base. The list each `NOT IN` names
  -- is the base's and is never added to: the Worker and the restore check hold a kind that comes later (SPEC §7). What a consensus and
  -- consent may not come with, and the three values of `placement`, hold every kind.
  CHECK (event_kind <> 'consider' OR bound_rev IS NOT NULL),
  -- A release (SPEC §5, Formal consideration) names the wording it concerns, and `note` holds the committee permission that allowed it.
  CHECK (event_kind <> 'return_to_drafting' OR (bound_rev IS NOT NULL AND length(trim(coalesce(note, ''))) > 0)),
  -- A reported consensus is its own manner (SPEC §5): never with a count, a roll or without objection.
  CHECK (consensus = 0 OR ((event_kind IN ('status', 'placement') OR event_kind NOT IN ('status', 'consider', 'return_to_drafting', 'agree', 'withdraw', 'restore', 'fold', 'cycle-closed', 'placement', 'correction', 'held-over', 'hold-undone', 'assigned', 'outcome')) AND reconsiders_event_id IS NULL AND without_objection = 0 AND tally_json IS NULL AND roll_json IS NULL)),
  -- Unanimous consent has no count or roll (SPEC §5).
  CHECK (without_objection = 0 OR (tally_json IS NULL AND roll_json IS NULL)),
  -- Agreed wording names the revision it replaced and the one agreed; it carries no vote.
  CHECK (event_kind NOT IN ('status', 'consider', 'return_to_drafting', 'agree', 'withdraw', 'restore', 'fold', 'cycle-closed', 'placement', 'correction', 'held-over', 'hold-undone', 'assigned', 'outcome') OR (from_rev IS NULL) = (event_kind <> 'agree')),
  CHECK (event_kind <> 'agree' OR (bound_rev IS NOT NULL AND bound_rev > from_rev AND reconsiders_event_id IS NULL AND as_amended = 0 AND without_objection = 0 AND tally_json IS NULL AND roll_json IS NULL)),
  -- Of the base's kinds, only a placement, a correction, a hold taken back or an outcome names a target event.
  CHECK (event_kind NOT IN ('status', 'consider', 'return_to_drafting', 'agree', 'withdraw', 'restore', 'fold', 'cycle-closed', 'placement', 'correction', 'held-over', 'hold-undone', 'assigned', 'outcome') OR (event_kind IN ('placement', 'correction', 'hold-undone', 'outcome')) = (target_event_id IS NOT NULL)),
  -- A placement states its question, the placement voted on and whether the motion carried; the recorder states it, never the counts.
  CHECK (event_kind NOT IN ('status', 'consider', 'return_to_drafting', 'agree', 'withdraw', 'restore', 'fold', 'cycle-closed', 'placement', 'correction', 'held-over', 'hold-undone', 'assigned', 'outcome') OR (event_kind = 'placement') = (placement IS NOT NULL AND carried IS NOT NULL AND length(trim(coalesce(question, ''))) > 0)),
  -- A placement is bound to the wording decided, says how it was decided, and is never a reconsideration or an as-amended vote.
  CHECK (event_kind <> 'placement' OR (bound_rev IS NOT NULL AND reconsiders_event_id IS NULL AND as_amended = 0 AND (tally_json IS NOT NULL OR roll_json IS NOT NULL OR without_objection = 1 OR consensus = 1))),
  -- A correction carries its reason (`note`), its source (`ballot`) and the corrected count (a roll's own, with the roll), and nothing else of a vote.
  CHECK (event_kind <> 'correction' OR (length(trim(coalesce(note, ''))) > 0 AND length(trim(coalesce(ballot, ''))) > 0 AND tally_json IS NOT NULL AND without_objection = 0 AND consensus = 0 AND as_amended = 0 AND reconsiders_event_id IS NULL AND bound_rev IS NULL)),
  -- An outcome added or put right after the close (SPEC §19): it names the cycle-closed event and carries the outcome, and nothing of a vote.
  CHECK (event_kind <> 'outcome' OR (length(trim(coalesce(note, ''))) BETWEEN 1 AND 500 AND ballot IS NULL AND tally_json IS NULL AND roll_json IS NULL AND without_objection = 0 AND consensus = 0 AND as_amended = 0 AND reconsiders_event_id IS NULL AND bound_rev IS NULL))
) STRICT;

CREATE INDEX status_events_by_proposal ON status_events (set_id, proposal_id);

-- A report rationale supplied after the vote (SPEC §5): a member's text for one rationale heading of a standing recommendation,
-- bound to that decision and the revision it voted. The text never changes. The set's chair accepts one for the Report; a correction
-- names the acceptance it replaces (`previous_accepted_id`), so only one correction to an acceptance can win. Pending, superseded and
-- stale are worked out from these columns, never stored. Unaccepted rows are committee-only (§20).
CREATE TABLE report_rationales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  set_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  decision_id INTEGER NOT NULL REFERENCES status_events (id),
  bound_rev INTEGER NOT NULL,
  heading TEXT NOT NULL CHECK (length(trim(heading)) > 0),
  text TEXT NOT NULL CHECK (length(trim(text)) > 0),
  submitter_fingerprint TEXT CHECK (submitter_fingerprint IS NULL OR (length(submitter_fingerprint) = 64 AND submitter_fingerprint NOT GLOB '*[^0-9a-f]*')),
  submitter_name TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  previous_accepted_id INTEGER REFERENCES report_rationales (id),
  acceptor_fingerprint TEXT CHECK (acceptor_fingerprint IS NULL OR (length(acceptor_fingerprint) = 64 AND acceptor_fingerprint NOT GLOB '*[^0-9a-f]*')),
  acceptor_name TEXT,
  accepted_at TEXT,
  decliner_fingerprint TEXT CHECK (decliner_fingerprint IS NULL OR (length(decliner_fingerprint) = 64 AND decliner_fingerprint NOT GLOB '*[^0-9a-f]*')),
  decliner_name TEXT,
  declined_at TEXT,
  FOREIGN KEY (set_id, proposal_id) REFERENCES proposals (set_id, id),
  FOREIGN KEY (set_id, proposal_id, bound_rev) REFERENCES proposal_revisions (set_id, proposal_id, rev),
  CHECK (previous_accepted_id IS NULL OR previous_accepted_id < id),
  CHECK ((acceptor_name IS NULL) = (accepted_at IS NULL) AND (acceptor_fingerprint IS NULL OR acceptor_name IS NOT NULL)),
  CHECK ((decliner_name IS NULL) = (declined_at IS NULL) AND (decliner_fingerprint IS NULL OR decliner_name IS NOT NULL)),
  CHECK (accepted_at IS NULL OR declined_at IS NULL)
) STRICT;

CREATE INDEX report_rationales_by_proposal ON report_rationales (set_id, proposal_id);

-- A proposal declared as the minority report for the proposal `for_id` (SPEC §5). A declaration is not a wording change, so it is not a revision.
-- The declarer is the verified caller; an import's declaration has none.
CREATE TABLE minority_reports (
  set_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  for_id TEXT NOT NULL,
  declarer_fingerprint TEXT CHECK (declarer_fingerprint IS NULL OR (length(declarer_fingerprint) = 64 AND declarer_fingerprint NOT GLOB '*[^0-9a-f]*')),
  declarer_name TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (set_id, proposal_id),
  FOREIGN KEY (set_id, proposal_id) REFERENCES proposals (set_id, id),
  FOREIGN KEY (set_id, for_id) REFERENCES proposals (set_id, id),
  CHECK ((declarer_fingerprint IS NULL) = (declarer_name IS NULL))
) STRICT;

-- A minority report is signed in the app by the person themselves (SPEC §5, §10; RONR 51:66). The name is the one the Worker attested when the
-- person signed; `note` is what they do not agree with, if anything (RONR 51:71).
CREATE TABLE minority_signers (
  set_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
  name TEXT NOT NULL,
  note TEXT CHECK (note IS NULL OR length(note) BETWEEN 1 AND 500),
  created_at TEXT NOT NULL,
  PRIMARY KEY (set_id, proposal_id, fingerprint),
  FOREIGN KEY (set_id, proposal_id) REFERENCES minority_reports (set_id, proposal_id)
) STRICT;

-- A member's own ranking of the package (SPEC §5 Report order): advisory, committee-only. Not in the admin archive; a restore deletes every row.
CREATE TABLE rankings (
  set_id TEXT NOT NULL REFERENCES sets (id) ON DELETE CASCADE,
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
  ranked TEXT NOT NULL,   -- JSON array of proposal ids, best first
  left_out TEXT NOT NULL, -- JSON array of proposal ids the member would leave out
  updated_at TEXT NOT NULL,
  PRIMARY KEY (set_id, fingerprint)
) STRICT;

-- The item before the committee while its chair's meeting is on (SPEC §5): an echo of the chair's browser, for the set's people. Not in the
-- admin archive. A restore, New term, clearing the roster, deleting the set and demoting or removing a chair delete it.
CREATE TABLE meeting_now (
  set_id TEXT PRIMARY KEY REFERENCES sets (id) ON DELETE CASCADE,
  proposal_id TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (set_id, proposal_id) REFERENCES proposals (set_id, id) ON UPDATE CASCADE ON DELETE CASCADE
) STRICT;

CREATE TABLE editions (
  set_id TEXT NOT NULL REFERENCES sets (id),
  slug TEXT NOT NULL CHECK (length(slug) > 0 AND slug NOT GLOB '*[^a-z0-9-]*' AND slug GLOB '[a-z0-9]*'),
  title TEXT NOT NULL,
  designation TEXT NOT NULL CHECK (designation IN ('draft', 'final', 'supplement')),
  published_by_name TEXT NOT NULL,
  published_at TEXT NOT NULL,
  snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)),
  PRIMARY KEY (set_id, slug)
) STRICT;

-- Machine review (SPEC §7, §15, §20). The endpoint and key are Cloudflare settings (REVIEW_BASE_URL, REVIEW_API_KEY), never stored here.
-- Not in the admin archive; a restore leaves this row as it is.
CREATE TABLE review_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  confirmed_host TEXT,
  model TEXT,
  instructions TEXT,
  mode TEXT NOT NULL DEFAULT 'button' CHECK (mode IN ('button', 'auto')),
  hourly_limit INTEGER NOT NULL DEFAULT 20 CHECK (hourly_limit BETWEEN 1 AND 500),
  person_hourly_limit INTEGER NOT NULL DEFAULT 5 CHECK (person_hourly_limit BETWEEN 1 AND 100),
  window_start TEXT,
  window_count INTEGER NOT NULL DEFAULT 0 CHECK (window_count >= 0),
  CHECK (enabled = 0 OR (model IS NOT NULL AND confirmed_host IS NOT NULL))
) STRICT;
INSERT INTO review_settings (id) VALUES (1);

-- The latest machine review of one filed proposal, by its number. Advisory text, never acted on.
-- Not in the admin archive; a restore deletes every row.
CREATE TABLE reviews (
  set_id TEXT NOT NULL REFERENCES sets (id) ON DELETE CASCADE,
  number INTEGER NOT NULL CHECK (number >= 1),
  state TEXT NOT NULL CHECK (state IN ('running', 'done', 'failed')),
  run_id TEXT NOT NULL,
  model TEXT NOT NULL,
  revs_json TEXT NOT NULL CHECK (json_valid(revs_json)),
  text TEXT,
  started_at TEXT NOT NULL,
  deadline_at TEXT NOT NULL,
  finished_at TEXT,
  -- While an automatic run holds the row: the finished review it replaces, restored if the run fails or is abandoned (JSON of the columns above).
  kept_json TEXT CHECK (kept_json IS NULL OR json_valid(kept_json)),
  PRIMARY KEY (set_id, number),
  CHECK (kept_json IS NULL OR state = 'running'),
  CHECK ((state = 'running') = (finished_at IS NULL)),
  CHECK (state = 'running' OR text IS NOT NULL)
) STRICT;

-- Each person's machine-review count in the current hour (D9). Keyed by fingerprint like every other *_fingerprint column; no foreign key.
-- Not in the admin archive; a restore deletes every row.
CREATE TABLE review_usage (
  fingerprint TEXT PRIMARY KEY CHECK (length(fingerprint) = 64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
  window_start TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (count >= 1)
) STRICT;

-- The stored snapshot (SPEC §7, §10, §20). All three tables are derived from the ones above and can be dropped at any time: they are
-- never archived, and a restore clears them. The body is the private (unredacted) snapshot, served only while `revision` equals
-- instance_settings.data_version, `visibility` its visibility and `engine` the running build. A write that patches it does so in its own
-- batch; any other write leaves it behind, and the next read rebuilds it.
CREATE TABLE snapshot_body (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  engine TEXT NOT NULL,
  revision INTEGER NOT NULL,
  visibility TEXT NOT NULL,
  body TEXT NOT NULL CHECK (json_valid(body))
) STRICT;

-- Where each filed proposal sits in that body (a JSON path), rewritten with it.
CREATE TABLE snapshot_paths (
  set_id TEXT NOT NULL,
  id TEXT NOT NULL,
  path TEXT NOT NULL,
  PRIMARY KEY (set_id, id)
) STRICT, WITHOUT ROWID;

-- An amendment revision's edits against the parent wording it was written on, so a parent edit need not diff every amendment again.
-- `eol`: whether its text ends in a newline. A revision never changes, so a row is never out of date.
CREATE TABLE snapshot_edits (
  set_id TEXT NOT NULL,
  proposal_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  doc_id TEXT NOT NULL,
  edits_json TEXT NOT NULL CHECK (json_valid(edits_json)),
  eol INTEGER NOT NULL CHECK (eol IN (0, 1)),
  PRIMARY KEY (set_id, proposal_id, rev, doc_id),
  FOREIGN KEY (set_id, proposal_id, rev) REFERENCES proposal_revisions (set_id, proposal_id, rev) ON UPDATE CASCADE ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

-- The update machinery's own state (SPEC.md §7 tables 24 and 25, §15). Neither is in a backup and a restore leaves both alone.
-- schema_steps: `base-<id>` and one row per applied step (`NNNN-<name>`), written by setup and the updater, read by GET /api/health.
CREATE TABLE schema_steps (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
) STRICT;

-- update_status: the updater's last verdict, shown to chairs and admins only. No row until the updater first writes one.
CREATE TABLE update_status (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  notice TEXT CHECK (notice IN ('reinstall', 'rolled back', 'failing')),
  version TEXT,
  at TEXT NOT NULL
) STRICT;
