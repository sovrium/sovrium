# GDPR & Privacy

> Self-service data export and account erasure: authenticated end users download their data footprint or schedule an irreversible hard delete with a grace period, with the erasure census and its known residuals stated in full.

Signed-in users can download their own data and erase their own account, with no operator involved. Both endpoints act only on the caller, identified by the session:

```text
GET  /api/account/export
POST /api/account/delete   { "confirm": true }
```

## Export a user's data (Articles 15 and 20)

`GET /api/account/export` returns the caller's data as JSON, covering the right of access and the right to data portability. It takes no body or parameters.

```text
GET /api/account/export
Cookie: <session cookie>
```

The export holds the caller's profile, sessions, linked accounts, authored records, form submissions, audit-trail entries, AI history, favourites, signatures, approval answers, mailing-list suppressions, received email and recent items. Secrets are never included: no password hash, OAuth token, second-factor secret or API key.

:::details What each section of the export holds

| Section                    | Holds                                                                                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Profile, sessions          | The caller's user row and session rows.                                                                                                                                                                                                      |
| Linked accounts            | OAuth providers and the email/password credential, with every secret removed.                                                                                                                                                                |
| Authored records           | Every record the caller created (through any `created-by` field, whatever its column name), or that names her in a required or primary-key `user` field. Each once, with only the fields she may read. Exactly what erasure deletes as hers. |
| Form submissions           | Every submission she made. Anonymous submissions belong to nobody.                                                                                                                                                                           |
| Audit trail                | Entries she made, as `{ action, occurredAt, resourceType, resourceId, result }`, without metadata. Entries where she was only the target are not listed.                                                                                     |
| `aiChatAttachments`        | Files she attached to a chat: name, size, type, conversation. Bytes download separately.                                                                                                                                                     |
| `aiConversations`          | Every conversation, with every message on both sides, verbatim. A tool call shows only its id and name.                                                                                                                                      |
| `aiFacts`                  | What agents remember about her: the fact, namespace, agent and date.                                                                                                                                                                         |
| `aiMemberUsage`            | Tokens she spent per agent allowance and period.                                                                                                                                                                                             |
| `aiActivity`               | AI activity entries naming her: her chat turns, and actions an agent recorded as done for her.                                                                                                                                               |
| `aiToolCalls`              | Tool calls she made through an AI client: tool, role, transport, session, outcome, error code, latency.                                                                                                                                      |
| `favorites`, `recentItems` | Records and pages she kept or opened: kind, table, id, date. The records themselves stay behind today's permissions.                                                                                                                         |
| `signatures`               | Signatures she gave from her account, with the request, flow, role, record, field, method, statement and her identification details.                                                                                                         |
| `approvalAnswers`          | Her answers to automation approval requests, including multi-approver votes.                                                                                                                                                                 |
| `emailSuppressions`        | Categories her address no longer receives, why (`unsubscribe`, `bounce`, `complaint`) and since when.                                                                                                                                        |
| `inboundEmails`            | Emails an email trigger received from her verified address: subject (first 200 characters), size, date, run and attachments. Bodies are not stored.                                                                                          |

Lists run newest first, except conversation messages, signatures and received email, which run oldest first. Ties break by id, so two exports list the same entries in the same order.

:::

:::details What the export leaves out

- A field, link, count, rollup or lookup the caller's read rules withhold. Serve an access request for it from the console, as an admin.
- Tool-call arguments, inputs, outputs and errors, which describe other people's records.
- Comments, row-level access grants, the activity feed and uploaded files. Erasure deletes these, but the export does not list them yet. Serve an access request covering them from the console.
- A record of a table keyed by several fields has no `id`. It is named by its key values as a JSON array of strings, and a key field the caller cannot read is `null`.

:::

## Erase an account (Article 17)

`POST /api/account/delete` schedules the caller's erasure seven days out:

```text
POST /api/account/delete
Cookie: <session cookie>
Content-Type: application/json

{ "confirm": true }
```

1. **Schedule.** `{ "confirm": true }` signs the user out everywhere, records `account.deletion.scheduled` and returns `202 Accepted`. Nothing is deleted yet.
2. **Cancel.** Within seven days, the user signs back in and sends `{ "cancel": true }`, which returns `200 OK`.
3. **Purge.** After seven days an hourly job hard-deletes the account and everything that is the user's, removes their identifier from other people's rows, and records `account.deletion.purged`. The startup log prints the minute the job runs. Open pages on a changed table read it again and receive nothing naming the user or their rows.

A request with neither flag returns `400`. The last admin who can still sign in is refused with `409`.

:::details The last admin's erasure is deferred

If the account due for erasure is the only one left that can administer the app, the hourly job skips it and records `account.deletion.deferred` once. It is erased by the first run after someone else holds the admin role. Its owner can still cancel meanwhile.

:::

### Delete at once by mailed link

With email configured, `POST /api/auth/delete-user` mails a confirmation link. Following it while signed in as that account erases the account at once and signs the browser out. The link works once, for 24 hours. The trail records `account.deletion.requested`, then `account.deletion.purged`.

To keep the seven-day window as the only way out, set `auth.immediateAccountDeletion: false`. With that setting, or without email, the endpoint returns `404`.

:::details Upgrading from 0.29.1 or earlier

Immediate deletion is on by default as soon as the new version starts. To keep only the seven-day window, add `auth.immediateAccountDeletion: false` after `sovrium update` (0.29.1 refuses the key), check it with `sovrium validate`, then restart. The confirmation email uses the `accountDeletion` template: review it if you customised it.

:::

## What erasure removes

Erasure covers every table that references a user, not only the sign-in tables. Each table gets one verdict, and the build fails if a new one is left unclassified.

**Deleted**: the user's own data.

- Identity, sessions, credentials, second factors, API keys and OAuth tokens; organization, team and invitation rows.
- Authored records, and the records the config cascades from them (`onDelete: 'cascade'`); form submissions, with their analytics events under `analytics.profile: full`.
- Comments and read state, including comments left as a guest under the user's address in any letter case; grants the user holds; favourites and recent items; the address's mailing-list suppressions; connection tokens.
- AI conversations, facts, allowance spending, tool calls and activity.
- Every file the user uploaded, on every storage provider.
- The activity feed, the operator search index, and webhook deliveries about the user or their records.

**Shed**: the row belongs to someone else, so only the user's identifier goes.

- Grants the user issued to others, short links they published, and shared connections.
- Automation pauses, approval decisions and run starters.
- User fields, last-editor and deleted-by stamps in other people's records, with the lookups and formulas that read them.
- Moderator stamps on other people's comments, and the audit trail's actor id and email.

**Scrubbed**: an automation run that read the user's records, or was handed a value by such a run, keeps its steps and timings but loses its trigger data, step inputs, outputs, errors and logs. It is marked "values erased" and leaves the operator search. A run still waiting for an approval is scrubbed at the first start after it ends.

**Kept**: the audit trail. The user's entries stay, without their id or email, and `account.deletion.purged` keeps the erased address in its metadata as proof the erasure happened. Content embeddings are kept too.

:::details What erasure cannot reach

Act on these yourself when you answer an erasure request.

- **Files that name no uploader.** A file stored by an anonymous form, an automation, `sovrium seed`, or before uploaders were recorded survives. Find it by key in the console and delete it. An anonymous form's files are listed under the submission's file field.
- **Webhook delivery payloads** copy the record and name no person. Set a delivery retention window to bound them.
- **Content embeddings** of a deleted record outlive it, for every record delete.
- **Values from outside the app**: a webhook body, an anonymous form's answers, or a name typed into a text or JSON field. Erasure cannot match them, in records or in runs.
- **Backups.** A restored backup brings back files whose delete was still owed. Delete them from the old store yourself, and treat the archive as holding them until it expires.
- **Incomplete multipart uploads** in an object store. Add a bucket lifecycle rule that aborts them.
- **An empty file left by a crash** on local disk, with no record. Delete one the console does not list.
- **Files written by hand** into the storage directory or bucket under a name Sovrium uses can be deleted as an upload's bytes. Do not write there.

:::

:::details When a storage delete is still owed

File bytes are deleted after the database commits. A delete the store refuses stays owed and is retried at every erasure sweep, hourly and at each start. The log counts owed deletes without naming files, and no route serves those files.

- `sovrium storage owed` lists the deletes still owed on every store.
- A delete is owed on the store that held the file, named in the log as `local:` with the folder's `.sovrium-store` id, or `s3:` with the endpoint host and bucket. Configure that store again and the deletes run.
- For a store you retired, delete its objects yourself, then run `sovrium storage forget-owed <store>`. The store in use cannot be forgotten.
- Files stored before stores were recorded are owed under `local:unknown-location` or `s3:unknown-location`. Those never run on their own: delete the objects yourself, then `forget-owed` the store.
- After renaming an endpoint or copying a bucket, run `sovrium storage moved <old store>` once the files are all there.
- One bucket reached by a virtual-hosted and a path-style address counts as two stores. Keep one spelling of the endpoint. Two stores on one host whose endpoints differ only by path count as one: do not move between them while deletes are owed.
- An object-store upload that gave up after two minutes is owed a delete ten minutes later, in case the request still lands. A request held open longer can leave a file with no record.
- Moving or remounting a local upload folder is not a change of store.

:::

## Hard delete, not soft delete

Erasure physically removes rows, and nothing restores them. Ordinary deletes elsewhere are recoverable. The only other hard delete is `DELETE /api/tables/:tableId/records/:recordId?permanent=true`, reserved to admins on every table; a non-admin gets `404`.

**Heap snapshots are outside erasure.** A heap snapshot holds whatever personal data was in memory when it was taken. Erasing a person removes their data from the database and storage, not from a snapshot already written. Delete snapshots once analysed, and include `heap-snapshots/` in your retention policy.

## Privacy by default

The analytics tracker sets no cookie, stores nothing in the browser, and respects Do Not Track and Global Privacy Control. The default `analytics.profile: audience-only` records paths without query strings, the referring host, device, browser, system, language and a visitor id rotated daily.

`full` adds page titles, full referrers, UTM values, screen size and per-visitor ids. Whether you need visitor consent is yours to assess: see **Set up analytics and visitor consent**.

A signed-in user carries two strictly necessary cookies, so neither needs consent. The session cookie is `HttpOnly` and lasts as long as the session (see **Sessions**).

The session mark, `sovrium-session-mark` (`__Host-sovrium-session-mark` over HTTPS), holds a one-way digest of the session so a cached page is never shown to the wrong session. It names nobody and is cleared with the session. A visitor who never signs in carries neither.

Soft-deleted rows are not purged on a timer; when they go is your decision. All personal data stays on your server.

## Related reading

- **Activity Monitoring**: the audit trail of deletion and access events.
- **Soft Delete and Restore**: the recoverable tombstone model erasure bypasses, and the admin-only permanent delete.
- **Table Permissions**: per-table and field-level access.
- **Security Hardening**: auth, CSRF and anti-enumeration.
- **Analytics**: what the tracker stores.
- **Set up analytics and visitor consent**: choosing a profile and a control, and what they leave to you.
