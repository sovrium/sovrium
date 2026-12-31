# Personal data: export, erasure, retention, logs

## Contents

- The two self-service rights
- What erasure leaves, by design and by limit
- Retention you can declare
- Logs
- What stays the operator's
- Checks

Manual: `sovrium docs operations/gdpr-privacy`, `sovrium docs operations/logs-and-personal-data`, `sovrium docs tables/table-retention`, `sovrium docs configuration/env-vars-ai`, `sovrium docs admin/analytics`, `sovrium docs guides-ops/analytics-and-consent`, `sovrium docs signatures/signing-flows`.

## The two self-service rights

- **Access and portability** (GDPR Articles 15 and 20): `GET /api/account/export`, signed in, returns the caller's profile, sessions, linked accounts with secrets stripped, the records that are hers in every table (one a `created-by` field names her in, or one a one-person `user` field she cannot be removed from names her in, because it is required or part of the table's primary key; these are the records erasing her deletes), with only the fields she may read, plus her form submissions, audit entries she made, chat files and conversations, agent facts about her, favourites and recent items. Both are found by the field **type**, so either field may have any name. A table with neither contributes nothing to anyone's export: add a `created-by` field where people's own records live.
- **Erasure** (GDPR Article 17): `POST /api/account/delete` with `{ "confirm": true }` schedules erasure seven days out and signs her out everywhere; `{ "cancel": true }` within the window undoes it. With `auth.immediateAccountDeletion` (on by default when email works), a mailed link erases at once. The purge hard-deletes, it does not soft-delete. The last admin who can sign in is refused.

The export is narrower than the erasure: comments, row-level grants, the activity feed and uploaded files are erased but not exported. Serve an access request covering those from the operator console.

## What erasure leaves, by design and by limit

Tell the operator, before launch, so the privacy notice is true:

- **Kept on purpose**: the audit trail, with the actor's id and email removed; the deletion event keeps the erased address as proof the erasure happened.
- **Shed, not deleted**: rows that belong to someone else lose her identifier and stay (grants she issued, links she published, fields naming her in other people's records).
- **Kept until a signing flow's retention ends**: the signed document and the proof file still carry the name she signed with. Her contact details, a decline reason and what ties her to the log are erased on request (`POST /api/signatures/requests/<id>/erasures`, an admin call) or with her account; the log still verifies.
- **Out of reach**: files stored with no uploader (an anonymous form, an automation, `sovrium seed`); webhook deliveries that name her only in typed text, kept until seven days after they settle, and any the receiver was already sent; AI index entries of a knowledge document, or of a record that stays (those of the records erased with her go with them); values typed into free text that name her; log lines already written.

## Retention you can declare

- `tables[].retention: { field, days }` deletes rows older than the window, for good, in a daily sweep; it starts no automation and writes no history. Use it on log-like and event tables.
- The activity log keeps one year of entries on every table, and cannot be turned off per table. An update's entry holds only the fields it changed, before and after; a creation, a deletion and a restore copy no value. A value an update moved stays in its entry until the year is up, even after the record is deleted for good.
- `AI_MEMORY_MAX_AGE_DAYS` deletes a user's chat conversations, and the files sent in them, once idle that long. Unset, they are kept until she deletes them or her account is erased.
- `analytics.retentionDays` bounds page-view analytics. The tracker sets no cookie. `analytics.profile` decides what its rows hold: `audience-only`, the default, keeps page paths without their query string, the referring host, device, browser, operating system, language and a server-computed visitor identifier rotated daily, with one shared identifier on short-link clicks, QR scans and form submissions; `full` adds page titles, full referrers, UTM values, screen size and per-visitor identifiers on those three events. A `consent` purpose with the id `analytics` holds the tracker until a visitor accepts; short-link clicks, QR scans, form submissions and an automation's analytics events are recorded by the server and stay outside it. Whether visitors must consent before it runs is the operator's to assess: walk them through `sovrium docs guides-ops/analytics-and-consent`, and never tell them a setup settles the question.
- A signing flow's `evidence: { keep, basis }` is required and has no default: the evidence of each request is deleted within the hour after `keep` has passed since the request ended, and not before, even when the record or the account goes. `basis` records why it is kept. Both are the operator's decision; never choose them.
- Soft-deleted records stay recoverable and are not purged on a timer.

## Logs

Sovrium keeps no log file. Console output, OTLP log records and error reports are stored by whatever you run: a process manager, a collector, an error tracker. Credentials in log attributes are replaced by `[redacted]`, and error reports copy only four request headers and redact query values, but logs still hold personal data (ids, paths naming records, error text quoting a value). Set a retention period where each stream lands, restrict who reads them like the database, and state the period in the privacy notice. Erasure does not reach a line already written.

## What stays the operator's

A privacy notice and a record of processing (Article 30), the reverse proxy's access logs, backups and their expiry, the object store, the hosting contract, and any data an automation sends to a third party. Sovrium sends no personal data to a third party by itself.

## Checks

```
- [ ] Sign up a test account, create a record, upload a file, chat once
- [ ] GET /api/account/export as that account → the record, the chat, the submission are there
- [ ] POST /api/account/delete { "confirm": true } → 202, signed out everywhere
- [ ] After the purge (or the immediate link): the record, the file bytes and the chat are gone
- [ ] Every table where people's own data lives has a created-by field
- [ ] Log-like tables declare retention; AI_MEMORY_MAX_AGE_DAYS is set if chats hold personal data
- [ ] The privacy notice names the log, backup and chat retention periods, and each signing flow's evidence period
```
