# Admin

Admin is where the chair manages the committee's people and settings, and where an admin (marked **Instance admin** under **People**) manages the whole site.

## What happens here, and what happens elsewhere

Who serves on the committee, who chairs it and when a term begins are decided by the organization under its own rules.
Admin records those decisions so the app lets each person do what their role allows; it does not appoint anyone.
The adopted text changes only when the organization adopts amendments; Admin imports the officially published result.

The list of sections beside the page (on a phone, the **Sections** button) jumps to each one.

## Who uses this

- A **chair** manages the people and the committee settings of their own committee.
- An **admin** manages the whole site: **Instance settings**, importing a document set (**Import a set**), backups and **New term**. An admin does not need a role in a document set to do this.
- A **founding chair**, invited by an admin, sets up one new document set and chairs it (below).

## People

Adding a person gives them a role on this committee, tied to the email address they sign in with.
The committee's record keeps only a fingerprint of the address. The address itself is on the site's sign-in list in Cloudflare, which only the person who runs the site's Cloudflare account can see.

On the instance's own Admin page, outside any set, **People** invites someone as one of two things.
A **founding chair** can import one new document set and becomes its chair; while it has no proposals they can import it again to correct it, or seed its starting proposals.
That ends when an admin changes the set (an import, committee settings or a new term), after which they stay its chair.
It also ends for good if they stop being its chair.
They get no site settings, backups or restore.
An **instance admin** can do everything.
Roles in a set that already exists are given on that set's Admin page.

If someone's address was mistyped, has changed, or the sign-in code never reaches them, choose **Change address** beside their name.
It shows the address they sign in with now, and you type the new one.
Their roles and everything they wrote move to the new address, so they are still the author of their proposals.
Ask them to save any open draft first, because a draft is not carried over and the old address stops working at once.
A chair can do this for a member of their own committee; an admin for anyone but themselves.
Only the chair or admin sees the address, one person at a time, and the committee's record still keeps only a fingerprint.
If you restore an older backup, a change of address made after it is undone, and the person is marked **Cannot sign in** until you change it again.
Removing a person and adding them again gives a new person with no history, so use Change address instead.

Removing a person ends their role on this committee at once.
If the sign-in list falls out of step with the committee's list, Admin says so until **Check sign-in list** finds that they match.

Names in the change history stay after a person leaves the committee's list, and a minority report keeps its signatures.
You can withdraw your own comment: it is folded away and marked "Withdrawn by author", but its text stays in the record.
Printed pages, downloaded copies and published editions keep what they held.

## Who can read what

**Private** lets only people on the committee's list read the record.
**Public** lets anyone read it, names included.
**Redacted** lets anyone read it but hides the names in authors, commenters, voters, signers and recorders; a name or email address typed into proposal text, comments or documents stays visible.

On every setting, committee working material, such as passage comments, suggested wording not yet filed, earlier drafts and committee-only replies, stays readable only by people with a current role on that committee.
It is included in an admin's backup.

## Backups

A backup holds the whole site's record, including every committee's working material.
Keep it private, and keep it somewhere other than Cloudflare, so the record survives if the site or its account is lost.
A downloaded backup cannot be recalled: anyone who has a copy has everything in it.

## Starting a new term

Start a new term by importing the officially published amended text; the app never edits the adopted text itself.
Before you import, open the list of passages that would change and check it against what the convention adopted.
A backup you downloaded from Backup on the same page counts as the new term's restore point, as long as nothing has changed since you took it.
When the cycle closes, note what became of each proposal: its page then shows that note, and a link to the proposal it was carried forward as.
The Text page shows when the text was adopted and offers it as a download.
After a new term, everyone with a current role can read the earlier committee's working record, so the next committee can pick up its work.
An outgoing member whose role is cleared loses that access; the cycle archive downloaded at the new term keeps all of it.
