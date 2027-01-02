# Admin

Admin is where the chair manages the committee's people and settings, and where an admin (marked **Instance admin** under **People**) manages the whole site.
The list of sections beside the page (on a phone, the **Sections** button) jumps to each one.
The software version under the page's title is what to quote when you ask for help.

## What happens here, and what happens elsewhere

Who serves on the committee, who chairs it, and when a term begins are decided by the organization under its own rules.
Admin records those decisions so the app lets each person do what their role allows; it does not appoint anyone.
The adopted text changes only when the organization adopts amendments; Admin imports the officially published result.

## Who uses this

- A **chair** manages the people of their own committee and can change the date of its adopting meeting in **Committee settings**; the other settings there are an admin's.
- An **admin** manages the whole site: **Instance settings**, importing a document set (**Import a set**), backups, **Adopted text changed** (the organization adopted new text during the year), and **New term**. An admin does not need a role in a document set to do this.
- A **founding chair**, invited by an admin, sets up one new document set and chairs it.

## People

Adding a person gives them a role on this committee, tied to the email address they sign in with.
Adding or removing someone also updates the site's sign-in list.
The committee's record keeps only a fingerprint of the address, never the address you type as their address. A name cannot be an email address. The address itself is on the site's sign-in list in Cloudflare.
The person who runs the site's Cloudflare account can see that list, and **Change address** shows one person's address to a chair or admin.

A **member** proposes and amends wording and is counted in a vote. An **alternate** or a **non-voting** member comments and suggests wording for a member or the chair to file, and does not vote or propose.
The site treats an alternate and a non-voting member alike; the name records which one the person is. Either can write the explanation for a recommendation after the vote.

Removing a person ends their role on this committee at once.
Their open proposals stay, and the chair can assign each to another member, except a declared minority report.
Names in the change history stay after a person leaves the committee's list, and a minority report keeps its signatures.
Renaming someone changes only later records: earlier records keep the name they were written with.
Printed pages, downloaded copies, and published editions keep what they held.
If the sign-in list falls out of step with the committee's list, Admin says so until **Check sign-in list** finds that they match.

### Inviting an admin or a founding chair

On the instance's own Admin page, outside any set, **People** invites someone as one of two things.
An **instance admin** can do everything.
A **founding chair** can import one new document set and becomes its chair; while it has no proposals they can import it again to correct it, or seed its starting proposals.
That ends when an admin changes the set (an import, committee settings, or a new term) or they stop being its chair.
A founding chair gets no site settings, backups, or restore.
Roles in a set that already exists are given on that set's Admin page.

### Changing an address

If someone's address was mistyped, has changed, or the sign-in code never reaches them, open **More** beside their name and choose **Change address**.
It shows the address they sign in with now, and you type the new one.
Their roles and everything they wrote move to the new address, so they are still the author of their proposals.
Ask them to save any open draft first, because a draft is not carried over and the old address stops working at once.
A chair can do this for a member of their own committee; an admin for anyone but themselves.
If you restore an older backup, a change of address made after it is undone, and the person is marked **Cannot sign in** until you change it again.
Removing a person and adding them again gives a new person with no history, so use Change address instead.
Looking up and changing an address are recorded in the **Admin log**. The person is not told.

## Admin log
**Admin log**, at the foot of Admin, lists who changed people's roles, names and addresses, settings and document sets, who looked up an address, who started a new term, and who restored a backup.
Only an admin sees it, newest first.
Entries are kept for 180 days, unless whoever set up the site chose another period, and older ones are dropped once a day.
It records no email address, except where a person's name is one (allowed by version 0.11.0). It keeps the names people had at the time, including people since removed.
Deleting a set keeps its entries.
Restoring a backup removes no entry: it adds the ones the backup holds that the site lacks, then the restore itself.
Those older than the period are dropped again within a day; the backup file keeps them.
It helps settle an honest dispute. Whoever runs the site's Cloudflare account can still change it.

## Time zone
**Time zone**, under **Instance settings**, decides which day is today, for everyone, and which day a decision is dated.
Times of day stay on each reader's own clock, and dates already recorded stay as they are.
With **Each reader's own**, two people in different places can see different days.

## Who can read what

**Private** lets only people on the committee's list read the record.
**Public** lets anyone read it, names included.
**Redacted** lets anyone read it but hides the names of authors, commenters, voters, signers, and recorders, from signed-in members too; passage comments and suggested wording keep their names. A name or email address typed into proposal text, comments, or documents stays visible.

On every setting, committee working material, such as passage comments, suggested wording not yet filed, earlier drafts, and committee-only replies, stays readable only by people with a current role on that committee.

## Backups

A backup holds the whole site's record, including every committee's working material.
Keep it private, and keep it somewhere other than Cloudflare, so the record survives if the site or its account is lost.
A downloaded backup cannot be recalled, and a copy holds everything, names and unpublished work included.
It is not encrypted. It never holds a key, or an email address unless one was given as a person's name.
Machine-review suggestions are not in a backup, and a restore clears them.
A large record can take a few minutes; keep the page open until it finishes.
Pick a quiet time for a large record: any change while a backup or restore runs cancels it, as **Cancel** does.
Before you restore, the page gives the backup's date and counts.
It also counts the people on the roster whose name is an email address, which version 0.11.0 allowed: rename them in **People** after the restore. What they already wrote keeps the old name. People since removed or renamed are not counted, though such a name may still stand on what they wrote.
The site keeps its own time zone when the backup has none.
If it would make someone an admin or a chair, or let them import a set, it lists them for you to confirm.

## Set up from a PDF

**Set up from a PDF** makes a new set from the PDF of your bylaws, platform or rules.
The file is read on your own device, and nothing is sent until you press **Create**.
A scanned PDF has no text to read, and a PDF with a password cannot be opened: use a copy exported from the program it was written in.
Save a Word file as a PDF first.

Check these before you create the set:

- **The fields.** The address is the word in the set's web address and cannot be changed later. Adopted says when and where the text was adopted.
- **Vote to amend** is the vote an amendment needs, in your words. The page never takes it from the text. Leave it blank if you are not sure. A vote that differs for some articles, or a later change to it, is set in `config.yml`.
- **The headings.** Each line can be made a title, a heading, a subheading, or text, or be left out. **All text** shows every line, page by page.
- **Headings that were missed.** Headings written `Art. I` or `Sec.1` are read as text. Make each one a heading or a subheading here. The site does not renumber headings written this way when one is added or struck. If you want it to, choose **Download these files**, write them as `Article I` or `Sec. 1` in the heading lines, and import the files. That changes the wording of your text, so check that your organization accepts it.
- **Several documents in one PDF.** A charter and its bylaws become two documents. **Join to the document above** makes them one.
- **To check.** Words broken at a line's end, pages whose lines may be out of order (tables and columns), words with a wrong letter, and gaps in the numbering. Compare them with the PDF.
- **Left out.** Page headers and footers, line numbers, the contents list, and the cover. **Put back** returns a header, a footer or line numbers to the text. A line of the contents list or the cover is returned by choosing what it is.

Nothing can be typed into the text here. If the PDF was read badly, **Download these files** gives you the documents and the `config.yml` to correct by hand, and **Import a set** takes them.
Form fields and comments in a PDF are not part of its text, and are not read.
On Cloudflare's free plan, a document over about 600 lines is slow to save.

## Importing a set

A set is imported from its `config.yml` and one file for each document it lists.
**Import a set** offers a starter `config.yml`: replace every value in capitals, following the notes beside each line.
Until its `id` is replaced the import refuses it, and it refuses a document whose file was not chosen with it.
In a document file, begin the title with `#`, each heading of the first level with `##` and of the second with `###`. A title without these marks is stored as ordinary text. The headings found in each file are listed before you import.
The file sets:

- **id, name, short, cycle:** the set's address on the site (it cannot be changed later), its full and short names, and the committee's current cycle.
- **documents:** each document's file, title, and `kind`. When a set has one document, the site's first tab carries its kind, such as Bylaws or Platform; otherwise the tab reads Text.
- **structure:** what the document calls its parts and how it numbers them, such as Articles holding Sections or Sections holding Planks.
- **default_rule and amendment_rules:** the vote or notice an amendment needs, shown on each proposal that touches the parts named.
- **statuses:** the words the committee uses for where a proposal or an amendment stands, which of them are decisions, which put a proposal in the Report and Notice, and who may record each.
- **template:** the headed sections of a proposal's explanation.

Importing a set that already exists replaces it; its old text is kept so its proposals can still be updated.
Importing `config.yml` alone changes only the configuration: it must list the same documents, and their stored text and the committee's report order are kept.
A founding chair can import their set again to correct it while it has no proposals and no admin has changed it; a document already imported cannot be dropped from the list.

## Committee settings
These are the committee's own facts: its cycle, its adopting meeting, and its quorum and recommendation rules.
The rules record what the organization's rule is and where it comes from; they do not set it.
The adopting meeting's name and date go together: once set, each undecided proposal shows them as its next step until the date passes.
If someone else saved the settings first, **Load the current settings** replaces what you typed with what is saved now.
Statuses are listed there but change only by importing the set's `config.yml`, because changing one during a cycle affects the proposals that already have it.

## Adopted text changed
Use **Adopted text changed** when the organization adopted new text during the year.
The year stays open, and each proposal that still fits is brought onto the new text at once.
**New term** is only for the end of the year.

## Deleting a set

Deleting a set removes its proposals, comments, decisions, editions, and adopted texts.
Anyone who still holds a role in the set is removed from it first.

## Starting a new term

Start a new term by importing the officially published amended text; the app never edits the adopted text itself.
Only the published text says what was adopted, so never type the changes in by hand.
Text copied from a PDF is put back together: page numbers and cover lines are taken out, broken lines are joined, and articles and sections become headings.
Before you import, open the list of passages that would change and check it against what was adopted, and say when and by whom it was adopted.
A backup you downloaded from Backup on the same page counts as the new term's restore point, as long as nothing has changed since you took it.
When you say when the text was adopted, the line starts from the text stored now; change it if this text was adopted at another meeting.
Leave the next meeting blank if it is not set yet.
The page suggests what to carry: what the committee never decided and what your statuses mark to carry forward; it closes the rest unless you change it.
When the cycle closes, note what became of each proposal (Not reached, Adopted as recommended, Adopted with changes, Already in the published text, Failed, or your own words): its page then shows that note, and a link to the proposal it was carried forward as.
An admin can add or change the note later with **Add outcome** or **Correct outcome**.
What was recorded before stays in History. **Download cycle archive again** gives the corrected outcome in the hand-over and the proposals list; the closing report stays as it was at the close.
A carried proposal becomes a new proposal in the new cycle that cites the old one, and the page then updates each one that still fits the new text.
A closed proposal keeps its decisions, placement, and number as recorded.
The committee's quorum and recommendation rules stay as they are; change them in **Committee settings**.
Published editions start again at Draft 1, and the closed year's move to **Previous years** on Reports.
After a new term, everyone with a current role can read the earlier committee's working record, so the next committee can pick up its work.
An outgoing member whose role is cleared loses that access; the cycle archive downloaded at the new term keeps all of it.
