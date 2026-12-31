# What Erasure Removes

> Every table that references a user gets one verdict when an account is erased: deleted, shed, scrubbed or kept.

Use when the person asks: "what happens to a deleted user's records", "is the audit trail erased too", "does deleting an account remove their files".

## Operation

No operation ships for this: erasure runs from **GDPR & Privacy** or **Deleting an Account at Once**.

## Trigger it

```bash
curl -X POST -H "Cookie: <session cookie>" -H 'Content-Type: application/json' \
  -d '{ "confirm": true }' https://app.example.com/api/account/delete
```

## Deleted: the user's own data

- Identity, sessions, credentials, second factors, API keys and OAuth tokens; organization and team rows; invitations she sent or received; sign-in links still pending for her address.
- Authored records, and the records the config cascades from them (`onDelete: 'cascade'`); form submissions, with their analytics events under `analytics.profile: full`, and the bookings those made, each in the table it was made in.
- Comments and read state, including comments left as a guest under the user's address in any letter case; grants the user holds; favourites and recent items; the address's mailing-list suppressions; connection tokens.
- AI conversations, facts, allowance spending and tool calls; the AI activity, under whatever address it was written.
- Every file the user uploaded, on every storage provider, except those named by an organisation's record or by one the law still keeps.
- Webhook deliveries about the user or their records, with their log. One being sent at that moment is the last: it is not tried again, nor logged.
- The activity feed, and what is drawn from the records erasure removes: their AI index entries, their AI field statuses and proposals, and their translation memory.
- From the console search: the user's address, the names of her files and the titles of her conversations.
- What she asked an agent for: a call already decided keeps who decided, what and when, without its arguments, message and outcome; one still waiting is rejected.

## Shed, scrubbed and kept

- **Shed**, the row belongs to someone else, so only the user's identifier goes: grants the user issued to others, short links they published, shared connections; automation pauses, approval decisions (the activity then shows the decision with `actor: null`, on every server at once), and the starter of a run started by hand; user fields, last-editor and deleted-by stamps in other people's records, with the lookups and formulas that read them; her address among a request's approvers, replaced by `deleted account`, which names nobody (an administrator can still answer); moderator stamps on other people's comments, and the audit trail's actor id and email.
- **Shed, in an app serving customer organisations** (`auth.organizations`): a record she filed in a table that is not shared is the organisation's. It stays with the files its attachment fields name and its rich text shows, and loses her identifier. One naming her in a required person field is deleted.
- **Shed, in a table with `legalKeep`**: a record she filed stays with its files until its years are over, and loses her identifier (**Records Kept by Law**).
- **Scrubbed**: an automation run that read the user's records, whose trigger names her, or that such a run handed a value to, keeps its steps and timings but loses its trigger data, step inputs, outputs, errors and logs. It is marked "values erased" and leaves the operator search. One waiting on a delay or an approval is cancelled. What a step or an agent of it asked approval for keeps its status alone; one pending is rejected, and answering it runs nothing.
- **Kept**: the audit trail. The user's entries stay, without their id or email, and `account.deletion.purged` keeps the erased address in its metadata as proof the erasure happened.

## Runs that name her

- **Started by her** through a webhook called signed in or with her API key, an edit or a form; its replays too. A run started by hand keeps its values.
- **About her**: a comment she wrote or that mentions her, an event of her account, a record holding her in a user field or stamp, now or before the change, and a signing request she signed or declined.
- **Only listing her** among a comment thread's participants: her address leaves the list and the run's copies, and the run goes on.
- **When**: those that wait stop in the erasure itself. All are emptied just after it commits, so one may show her values a moment longer. After a stop, the next start or the daily run sweep ends the work, for past erasures too, whatever the retention.
- Of a long history an earlier release recorded, the erasure looks through a part; that pass reaches the rest, and the server log says how many runs it is.

## What stays in a run

- A name or address with no account beside it (an anonymous form), and a thread address she had changed before the erasure.
- In a run only listing her, her address within a longer word (a file name), encoded, or split over two values.
- An account an administrator removed before 0.51.0, or an erasure before 0.9.0.
- A record a step read, not the trigger, that no longer names her.
- A run an earlier release recorded, whose automation or trigger entry has left the config, when only a user field of its record names her, or a stamp under another name than `created_by`, `updated_by` or `deleted_by` (or one of these a table now gives another type).

It leaves with `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS`.

## Prove it live

After the purge, the audit trail lists `account.deletion.purged` with the address in its metadata, and the user's records are gone from every table.

## Next

- **What Erasure Cannot Reach**: files and values to delete yourself.
- **Soft Delete and Restore**: the recoverable tombstone model erasure bypasses.
