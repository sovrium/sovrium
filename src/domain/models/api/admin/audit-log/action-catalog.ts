/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Audit-log action catalog (canonical action -> resource-type mapping).
 *
 * Each entry binds an action name (dot-namespaced, e.g. `config.version.queried`)
 * to the canonical `resource.type` value carried in the emitted entry.
 *
 * THE RULE: `resource.type` names the ENTITY THE ACTION TARGETS — never the
 * action's prefix. A sub-resource gets a dotted compound; its parent domain
 * gets the singular. That is why the catalog cannot be derived mechanically:
 *
 *   - `table.overview.queried`       -> `table`            (targets the table)
 *   - `table.record.button.invoked`  -> `table.record`     (targets one record)
 *   - `form.list.queried`            -> `form`
 *   - `form.submission.list.queried` -> `form.submission`
 *   - `automation.overview.queried`  -> `automation`
 *   - `automation.runs.list.queried` -> `automation.run`
 *
 * `table.record` is therefore NOT an exception — it is the same sub-resource
 * convention `form.submission` and `automation.run` follow, and it is what
 * keeps `?resourceType=table` (table-level readbacks) independently
 * addressable from `?resourceType=table.record` (per-record actions).
 *
 * There is NO rule that EVERY `table.*` action carries the singular `table`:
 * no external story defines one, and categories derived from the first
 * dot-segment are not the same thing as `resource.type`. This module is the
 * authority; there is no external rule to defer to.
 *
 * This module is the authoritative source for what `(action, resource.type)`
 * pairs are legitimate. Handlers MUST resolve `resource.type` via
 * `resolveResourceType(action)` so a typo in the action name surfaces as an
 * `undefined` lookup rather than silently producing a resource type that
 * disagrees with the catalog.
 */

/**
 * Canonical action -> resource-type catalog.
 *
 * Keys are action names; values are the singular resource-type label the
 * audit entry must carry. Add new entries when authoring a new audit-emitting
 * endpoint; lookup at write-time guarantees the catalog and the emit agree.
 */
export const ACTION_CATALOG: Readonly<Record<string, string>> = {
  // End-user account deletion events, emitted from the /api/account/delete and
  // /api/account/purge-due handlers. Both key on the singular `user`
  // resource type — the audit entry's resource is the user being deleted.
  //
  // - `scheduled` fires on a confirmed `POST /api/account/delete { confirm: true }`,
  //   carries severity 'info' + result 'success', actor = the user themself.
  // - `purged`    fires from the background purge job after the grace window
  //   elapses. Severity 'critical' because the action is irreversible;
  //   actor_id is null-ified by the FK ON DELETE SET NULL on the audit_log
  //   table (the user row is gone by the time anyone reads the entry).
  //
  // - `requested` fires on a `POST /api/auth/delete-user` that mailed its
  //   confirmation link (the immediate door), actor = the user themself.
  //
  // - `deferred`  fires from the background purge job when a due erasure would
  //   leave no one able to administer the app: the account stays scheduled and
  //   is retried on every sweep. Written once per scheduled erasure, actor =
  //   the sweep (`system`), severity 'warning', result 'failure'.
  'account.deletion.scheduled': 'user',
  'account.deletion.requested': 'user',
  'account.deletion.deferred': 'user',
  'account.deletion.purged': 'user',
  // An account's erasure waits on an outside database holding her rows: the
  // metadata names the connection and the kind of failure, never a value.
  'account.erasure_deferred': 'user',
  // That erasure was still waiting thirty days after it was due.
  'account.erasure_overdue': 'user',
  // An erased account never verified its address: her outside rows were left, named.
  'account.erasure_elsewhere_skipped': 'user',
  // Admin config readbacks
  'config.version.queried': 'config',
  // Config-reflection readbacks authorised by ADR-022 amendment A1:
  // the App-schema explorer and the env viewer. Both key on the singular
  // `config` resource type — the running configuration is the one entity these
  // reads target, exactly as `config.version.queried` does.
  //
  // These two are audited more consequentially than a version readback: a full
  // config reflection is the broadest read an operator can perform against this
  // instance, so "who read the whole config, and when" is a question the audit
  // trail must be able to answer. They remain severity `info` / result `success`
  // — a READ is not an incident — but they are never emit-on-cold-start
  // optimised away, because the actor is the point.
  'config.schema.queried': 'config',
  'config.env.queried': 'config',
  // The design-system export (ADR-022 amendment A2). Audited for the same
  // reason as the two reflections above: it is a whole-config projection an
  // operator is likely to paste somewhere else, so who exported it, and when,
  // must be answerable afterwards. `config` is the resource — the export
  // describes the running configuration, it is not an entity of its own.
  'config.design.queried': 'config',
  // The audit log's own CSV export (`GET /api/admin/audit-log?format=csv`). A
  // page of the trail records nothing, or reading it would grow it; a download
  // is a copy that leaves the console, so who took it, and when, is kept. A
  // read (`.queried`), so `reads=false` leaves it out like the others.
  'audit.export.queried': 'audit',
  // Admin tables overview readback. `table` singular because the action
  // TARGETS the table itself — a naive derivation from the action prefix would
  // produce `table.overview`, which names no entity. This entry is the override.
  'table.overview.queried': 'table',
  // Button-field invocation (POST …/records/:id/buttons/:field). Targets a
  // single RECORD, not the table, so it takes the dotted sub-resource compound
  // — the same convention `form.submission` and `automation.run` follow. That
  // keeps `?resourceType=table.record` returning per-record actions without
  // dragging in every table-level readback, and vice versa.
  //
  // This entry is also the ONLY durable record of who pressed a button:
  // `system.automation_runs` carries no actor column in either dialect, so the
  // caller identity threaded into the run is never persisted alongside it.
  'table.record.button.invoked': 'table.record',
  // A view or a table emailed as a file from a page (POST …/export/email):
  // targets the table. Its metadata counts the recipients and never names one.
  'records.export.emailed': 'table',
  // A view summarised by an agent from a page (POST /api/ai/summaries): targets
  // the table. Its metadata names the view, the agent and the rows read, never a row or the text.
  'ai.summary.generated': 'table',
  // Admin buckets readbacks — every `bucket.*` action shares the singular
  // resource type per the audit-log story.
  // `bucket.files.queried` (the per-bucket file browser, the admin buckets files requirement)
  // keys on `bucket` too: the file enumeration is a read OF a bucket, so the
  // resource is the bucket — `/api/admin/audit-log?resourceType=bucket` returns
  // every bucket-domain action (list, overview, files) with one filter.
  'bucket.list.queried': 'bucket',
  'bucket.overview.queried': 'bucket',
  'bucket.files.queried': 'bucket',
  // Admin console file upload (POST /api/admin/buckets/:name/files). A MUTATION
  // (not a read) but keys on the singular `bucket` resource like every other
  // `bucket.*` action — the upload writes a file INTO a bucket, so the resource
  // is the bucket. `/api/admin/audit-log?resourceType=bucket` thus returns the
  // upload alongside list/overview/files with one filter.
  'bucket.file.uploaded': 'bucket',
  // Admin forms readbacks.
  // `form.*` actions key on the singular resource type `form`.
  'form.list.queried': 'form',
  'form.detail.queried': 'form',
  // Admin form-submissions readbacks. Submissions are a sub-resource of
  // form, so the canonical type is the dotted compound `form.submission`
  // (singular). All three of list/detail/bulk share the same compound type
  // so admin UIs can group submission-class entries with one filter.
  'form.submission.list.queried': 'form.submission',
  'form.submission.detail.queried': 'form.submission',
  'form.submission.bulk.queried': 'form.submission',
  // Body reveal (D7) — same resource type, severity escalates at emit time
  // (handler passes severity: 'critical' to emitAuditEvent).
  'form.submission.body.revealed': 'form.submission',
  // The same reveal over one page of the list: ONE event per revealed read,
  // naming the form rather than each submission, at the same critical severity.
  'form.submission.bodies.revealed': 'form.submission',
  // The form analytics and export endpoints. Aggregate analytics keys on the
  // singular `form` resource (it's a form-level metric), the CSV export
  // keys on `form.submission` (it returns submission rows).
  'form.analytics.queried': 'form',
  'form.export.queried': 'form.submission',
  // Admin users overview readback (the admin users overview requirement). The
  // overview endpoint keys on the singular resource type `user` per the
  // single-role-per-user contract; sibling per-user CRUD endpoints (story
  // `admin-user-management.md`) share the same compound-free type.
  'user.overview.queried': 'user',
  // Privileged acts ON an account. A role change is a change of what
  // somebody may do, and an impersonation is an admin acting as somebody else,
  // so both are kept on the retained admin trail rather than the per-record
  // activity feed, whose rows an erasure deletes. All three key on `user`: the
  // resource is the account acted upon, named by its opaque id alone — never
  // its email address or name — so the entry outlives that account's erasure
  // without keeping anything of theirs but an id that resolves to no one.
  //
  // - `user.role.changed` — one entry per write that actually changes the
  //   stored role (set-role, update-user, the user update route, the
  //   `auth/assignRole` action); `metadata: { previousRole, role }`, plus
  //   `automation` when an automation made it.
  // - `user.impersonation.started` / `.stopped` — the actor is the impersonating
  //   admin in both, never the account being acted as.
  //
  // WRITES: `emitAuditEvent` drops an unregistered action with a warning, so a
  // missing entry here would leave these acts unrecorded and fail nothing.
  'user.role.changed': 'user',
  'user.impersonation.started': 'user',
  'user.impersonation.stopped': 'user',
  // The other privileged acts on an account, on the same terms: the resource is
  // the account acted upon, named by its id alone, and only an act that stood
  // is recorded.
  //
  // - `user.banned` — `metadata: { expiresAt }` (an ISO timestamp, or null for
  //   a ban without an end). Never the ban reason: it is free text an admin
  //   wrote about the person, and the entry outlives that person's erasure.
  // - `user.unbanned` — no metadata. Lifting a ban on an account that was not
  //   banned changes nothing and records nothing.
  // - `user.password.set` — an admin set the account's password. No metadata:
  //   neither the password nor anything derived from it is ever written here.
  //
  // An automation author is recorded as for `user.role.changed`: actor
  // `{ id: null, type: 'automation' }`, the automation's name in `metadata`.
  'user.banned': 'user',
  'user.unbanned': 'user',
  'user.password.set': 'user',
  // - `user.groups.changed` — the groups an account belongs to changed, by the
  //   console's `PUT /api/admin/users/:userId/groups` or by an `auth/addToGroup`
  //   / `auth/removeFromGroup` action. `metadata: { added, removed }`, each a
  //   sorted list of group NAMES (never team ids), plus `automation` when an
  //   automation made it. A write that changes nothing records nothing.
  'user.groups.changed': 'user',
  'user.attributes.changed': 'user',
  // - `user.data.exported` — an administrator exported a person's data through
  //   `GET /api/admin/users/:userId/export`. The actor is the administrator,
  //   the resource the person by her id. No metadata: nothing of the export
  //   itself is written here.
  'user.data.exported': 'user',
  // - `user.sessions.replaced` — with `auth.sessions.single`, a sign-in ended
  //   the account's other sessions. The account is both actor and resource;
  //   `metadata: { ended }`, how many sessions it ended. A session ended by an
  //   idle or absolute timeout records nothing.
  'user.sessions.replaced': 'user',
  // Invite links (`auth.inviteLinks`), on the resource type `user`:
  // - `user.invite_link.created` / `.revoked` — the actor is who acted, the
  //   resource the link by its id; `metadata: { role, maxUses, expiresAt }`.
  // - `user.invite_link.used` — an account was made through a link; the
  //   account is actor and resource; `metadata: { linkId, role }`.
  // Never the secret, the link's address or a typed address.
  'user.invite_link.created': 'user',
  'user.invite_link.revoked': 'user',
  'user.invite_link.used': 'user',
  // Guest accounts (`auth.strategies[].type: anonymous`), on the resource type `user`:
  // - `user.anonymous.upgraded` — a guest signed up from her guest session and
  //   kept the account; the account is actor and resource.
  // - `user.anonymous.expired` — one entry per retention sweep that deleted
  //   guest accounts nobody used for `deleteAfter`; the system is the actor and
  //   `metadata: { deleted }` the number deleted, never an id.
  'user.anonymous.upgraded': 'user',
  'user.anonymous.expired': 'user',
  // Phone sign-in (`auth.strategies[].type: phone`, `auth.twoFactor.phone`):
  // - `user.phone.confirmed` — a signed-in person confirmed a number on her
  //   account with a texted code; the account is actor and resource, and the
  //   entry never holds the number.
  // - `auth.sms.limit_reached` — the instance reached `SOVRIUM_AUTH_SMS_PER_HOUR`,
  //   at most once per clock hour; the system is the actor and nothing names a number.
  'user.phone.confirmed': 'user',
  'auth.sms.limit_reached': 'auth.sms',
  // Customer organisations (`auth.organizations`), on the resource type
  // `organization`:
  // - `organization.member.role_changed` — staff gave a person of an
  //   organisation the other role there; the resource is the organisation and
  //   `metadata: { userId, previousRole, role }` names the person by id. What
  //   an owner does in her own organisation is no act of staff and writes none.
  // - `organization.created` — one was opened, by the person who asked or by
  //   the operator from the command line.
  // - `organization.closed` — access to it ended: the actor is its owner, the
  //   automation, or the operator. Closing it again writes nothing.
  // - `organization.erased` — everything it held is deleted. The entry names
  //   the organisation by id, and nobody who belonged to it.
  'organization.member.role_changed': 'organization',
  'organization.created': 'organization',
  'organization.closed': 'organization',
  'organization.erased': 'organization',
  // The operator took the sample records a seed added out of the app
  // (`sovrium seed --remove`): how many per table is in the entry.
  'sample_records.removed': 'table.record',
  // Access requests (`auth.accessRequests`), on the resource type
  // `access_request`: made, approved, declined, withdrawn, expired. The actor
  // is who acted (the requester, the approver, or the system for an expiry);
  // `metadata: { kind, role }`, never the address or the note.
  'access_request.created': 'access_request',
  'access_request.approved': 'access_request',
  'access_request.declined': 'access_request',
  'access_request.withdrawn': 'access_request',
  'access_request.expired': 'access_request',
  // SCIM provisioning writes, made by the identity provider (actor
  // `{ id: null, type: 'system', role: 'system' }`, `metadata.source: 'scim'`).
  // A read records nothing.
  'scim.user.created': 'user',
  'scim.user.updated': 'user',
  'scim.user.deactivated': 'user',
  'scim.user.reactivated': 'user',
  'scim.group.members.updated': 'group',
  // Admin automations readbacks.
  // The overview endpoint keys on the singular resource type `automation`
  // (every `automation.*` action shares the singular type).
  'automation.overview.queried': 'automation',
  // Runs list/detail endpoints. Runs
  // are a sub-resource of automation, so the canonical type is the dotted
  // compound `automation.run` (singular). Both list and detail share the
  // same compound type so admin UIs can group run-class entries with one
  // filter.
  'automation.runs.list.queried': 'automation.run',
  'automation.runs.detail.queried': 'automation.run',
  // Operational pause/resume. The FIRST
  // audited automation MUTATIONS — every `automation.*` entry above is a
  // readback, and the sibling `POST /runs/:runId/retry` emits nothing today.
  // Past-tense verb per the mutation convention (`bucket.file.uploaded`,
  // `account.deletion.purged`). Keyed on the singular `automation` type: a
  // pause is a state change OF an automation, not of a run, so one
  // `?resourceType=automation` filter returns pause history alongside the
  // overview readbacks.
  //
  // These two entries are load-bearing, not documentation: `emitAuditEvent`
  // looks the action up here and SILENTLY DROPS the emit (a warning only) when
  // it is absent — so an unregistered action means the audit row is never
  // written and nothing fails loudly.
  'automation.paused': 'automation',
  'automation.resumed': 'automation',
  // The platform's own pause, after repeated final failures
  // (`SOVRIUM_AUTOMATION_AUTOPAUSE`). A distinct action from
  // `automation.paused`, whose actor is always a person.
  'automation.auto_paused': 'automation',
  // Flood protection: a burst held (once, when its first run is held), and
  // the shell's release and discard of the held runs, and the retention sweep
  // that discarded some. Keyed on the automation; `metadata` carries its name,
  // the threshold or the number of runs, never trigger data.
  'automation.flood.held': 'automation',
  'automation.flood.released': 'automation',
  'automation.flood.discarded': 'automation',
  'automation.flood.expired': 'automation',
  // A run started by hand whose manual trigger names write-only fields in
  // `revealWriteOnly`: its record steps read them as stored. Keyed on the run
  // it revealed them to; the actor is the starter, `metadata` carries the
  // automation and the `table.field` NAMES, never a value.
  'automation.run.write_only_revealed': 'automation.run',
  // A failed run of an automation with `onFailure: rollback` whose record
  // writes were undone. Keyed on the run; the actor is the system, `metadata`
  // carries the automation and the counts (undone, left as it was), never a value.
  'automation.run.rolled_back': 'automation.run',
  // Admin agent-conversations readbacks. The
  // conversation list + detail endpoints both key on the singular `agent`
  // resource type — a conversation read is a read OF an agent's history, so
  // the resource is the agent. Uniform with `agent.*` (e.g. the sibling
  // agent-metrics endpoint would emit on `agent` too): one
  // `/api/admin/audit-log?resourceType=agent` filter returns every
  // agent-domain action. Mirrors the `bucket.files.queried` precedent
  // (the per-bucket file browser keys on `bucket`, not `bucket.files`).
  'agent.conversation.list.queried': 'agent',
  'agent.conversation.detail.queried': 'agent',
  // The agent INDEX readback (`GET /api/admin/agents`) keys on the same
  // singular `agent` type as its conversation siblings, so one
  // `?resourceType=agent` filter still returns every agent-domain action.
  'agent.list.queried': 'agent',
  'agent.detail.queried': 'agent',
  // Admin app-connections readbacks. The connection
  // list + detail endpoints both key on the singular `connection` resource
  // type — a connection read is a read OF a connection, so the resource is the
  // connection. Uniform with the sibling per-connection call-history endpoint
  // (`/api/admin/connections/:name/calls`): one
  // `/api/admin/audit-log?resourceType=connection` filter returns every
  // connection-domain action. Mirrors the `bucket.files.queried` →
  // `bucket` / `agent.conversation.list.queried` → `agent` precedents (the
  // sub-resource read keys on the parent resource type, not a compound type).
  'connection.list.queried': 'connection',
  'connection.detail.queried': 'connection',
  // A credential request link: asked for by an admin, used once by whoever
  // follows it, or removed by the sweep once expired. The entries name the
  // connection, never the link's secret.
  'connection.credential_request.created': 'connection',
  'connection.credential_request.completed': 'connection',
  'connection.credential_request.expired': 'connection',
  'connection.credential_request.revoked': 'connection',

  // Short-link mutations. All five key on the
  // singular `link`, so one `?resourceType=link` filter returns a link's whole
  // operational history — which is the question an operator actually asks
  // ("what happened to /l/spring-promo?"), and it is only answerable if the
  // enable/disable overlay shares a resource type with create and delete.
  //
  // These are WRITES, unlike most of the catalog above: `emitAuditEvent` DROPS
  // an unregistered action with a warning rather than throwing, so a mutation
  // missing from here would succeed while leaving no trace and failing no test.
  'link.created': 'link',
  'link.updated': 'link',
  'link.deleted': 'link',
  'link.disabled': 'link',
  'link.enabled': 'link',

  // Design-system share links (ADR-022 amendment A3 Part 2). Both key on the
  // singular `design.share`, following the `link.*` precedent for the same
  // reason: one `?resourceType=design.share` filter answers "what happened to
  // this share?", which is only possible if mint and revoke share a type.
  //
  // WRITES, like the `link.*` block above — and consequential ones. Publishing
  // an app's design principles, voice guidance and per-component usage rules to
  // the anonymous internet is at least as worth recording as minting a
  // redirect, and `emitAuditEvent` DROPS an unregistered action with a warning
  // rather than throwing, so an entry missing from here would leave the
  // publication with no trace at all.
  //
  // Segment spelling is load-bearing: `action-catalog.test.ts` pins the
  // shape. A hyphen is kept only for a name the product already uses
  // (`storage.owed-deletes.forgotten`); a share is a `design.share`, so dots.
  'design.share.created': 'design.share',
  'design.share.revoked': 'design.share',

  // ── Storage ─────────────────────────────────────────────────────────────
  //
  // An operator on the host forgot the file deletes still owed on a store she
  // emptied herself (`sovrium storage forget-owed`). The entity is the STORE,
  // named by its identity, never a credential; the metadata carries the count.
  // A WRITE, and a consequential one: it drops deletes owed on someone's
  // behalf, possibly an erased person's. The segment `owed-deletes` keeps its
  // hyphen: it is the name the command and the log line use.
  'storage.owed-deletes.forgotten': 'storage.store',
  // An operator said the files and deletes recorded under one store's name
  // are in the store the server uses now (`sovrium storage moved`): a renamed
  // endpoint, a copied bucket. The entity is the store the server uses; the
  // metadata names the old store and how many records moved.
  'storage.store.moved': 'storage.store',
  // An operator carried the files kept in the database into the store the
  // server uses (`sovrium storage transfer`), each written, read back and
  // checked before its record moved. The entity is the store the server uses;
  // the metadata names the source and how many files and bytes moved.
  'storage.store.transferred': 'storage.store',
  // Received email, exported or erased by its sender's address (the email
  // trigger's ledger). The entity is the received mail; the metadata holds
  // the counts, never the address: the audit trail outlives the erasure.
  'inbound_mail.exported': 'inbound_mail',
  'inbound_mail.erased': 'inbound_mail',
  // An address was put back on a mailing list (`email/unsuppress` or the
  // admin route). The entity is the category lifted, or `*` for every one;
  // the metadata holds the count and the reasons, never the address: the
  // audit trail outlives an account erasure.
  'email.suppression.lifted': 'email.suppression',
  // The life of one account's connection to one AI client (an OAuth client
  // such as Claude). The entity is the grant (one account, one client), named
  // by the id the console's MCP page lists, whether or not a consent stands.
  // Every entry's metadata names the client as that page does (`client`,
  // `identifiedBy`, `redirectOrigin`) and the account by its id (`account`):
  // never a token, a secret, the client's `client_id` or a scope.
  //
  // - `connected` — the person allowed the client on the consent screen.
  // - `denied` — she refused it there.
  // - `disconnected` — a connection ended, one entry per connection, with
  //   `metadata.cause`: her own disconnect, an administrator's (`operator`), a
  //   ban, a lifted ban, a password reset, change or set, or two-step
  //   verification turned on. An automation's is attributed as for `user.banned`.
  // - `refresh_refused` — the token endpoint refused, and removed, a refresh
  //   token it had issued, because its connection had ended. Acted by the system.
  // - `access_changed` — the person changed what her connection may do on her
  //   connected apps page, with `metadata.access` (from now on) and
  //   `metadata.previousAccess`. A change to the same access writes nothing.
  //   `connected` carries `metadata.access` too: what the Allow recorded.
  'ai_client.connected': 'ai_client',
  'ai_client.denied': 'ai_client',
  'ai_client.disconnected': 'ai_client',
  'ai_client.refresh_refused': 'ai_client',
  'ai_client.access_changed': 'ai_client',
}

/**
 * Resolve the canonical resource type for an action.
 *
 * Returns `undefined` when the action is not in the catalog — emitters MUST
 * treat that as a programming error (the action was never registered) rather
 * than silently emitting a derived value.
 */
export function resolveResourceType(action: string): string | undefined {
  return ACTION_CATALOG[action]
}

/**
 * Named-constant view of the action catalog for ergonomic use at emit sites
 * (`AUDIT_ACTIONS.BUCKET_LIST_QUERIED`). Kept in sync with `ACTION_CATALOG`
 * by hand; if you add a new action above, add the matching constant here.
 */
export const AUDIT_ACTIONS = {
  ACCOUNT_DELETION_SCHEDULED: 'account.deletion.scheduled',
  ACCOUNT_DELETION_REQUESTED: 'account.deletion.requested',
  ACCOUNT_DELETION_DEFERRED: 'account.deletion.deferred',
  ACCOUNT_DELETION_PURGED: 'account.deletion.purged',
  ACCOUNT_ERASURE_DEFERRED: 'account.erasure_deferred',
  ACCOUNT_ERASURE_OVERDUE: 'account.erasure_overdue',
  ACCOUNT_ERASURE_ELSEWHERE_SKIPPED: 'account.erasure_elsewhere_skipped',
  CONFIG_VERSION_QUERIED: 'config.version.queried',
  CONFIG_SCHEMA_QUERIED: 'config.schema.queried',
  CONFIG_ENV_QUERIED: 'config.env.queried',
  CONFIG_DESIGN_QUERIED: 'config.design.queried',
  AUDIT_EXPORT_QUERIED: 'audit.export.queried',
  TABLE_OVERVIEW_QUERIED: 'table.overview.queried',
  TABLE_RECORD_BUTTON_INVOKED: 'table.record.button.invoked',
  RECORDS_EXPORT_EMAILED: 'records.export.emailed',
  AI_SUMMARY_GENERATED: 'ai.summary.generated',
  BUCKET_LIST_QUERIED: 'bucket.list.queried',
  BUCKET_OVERVIEW_QUERIED: 'bucket.overview.queried',
  BUCKET_FILES_QUERIED: 'bucket.files.queried',
  BUCKET_FILE_UPLOADED: 'bucket.file.uploaded',
  FORM_LIST_QUERIED: 'form.list.queried',
  FORM_DETAIL_QUERIED: 'form.detail.queried',
  FORM_SUBMISSION_LIST_QUERIED: 'form.submission.list.queried',
  FORM_SUBMISSION_DETAIL_QUERIED: 'form.submission.detail.queried',
  FORM_SUBMISSION_BULK_QUERIED: 'form.submission.bulk.queried',
  FORM_SUBMISSION_BODY_REVEALED: 'form.submission.body.revealed',
  FORM_SUBMISSION_BODIES_REVEALED: 'form.submission.bodies.revealed',
  FORM_ANALYTICS_QUERIED: 'form.analytics.queried',
  FORM_EXPORT_QUERIED: 'form.export.queried',
  USER_OVERVIEW_QUERIED: 'user.overview.queried',
  USER_ROLE_CHANGED: 'user.role.changed',
  USER_IMPERSONATION_STARTED: 'user.impersonation.started',
  USER_IMPERSONATION_STOPPED: 'user.impersonation.stopped',
  USER_BANNED: 'user.banned',
  SCIM_USER_CREATED: 'scim.user.created',
  SCIM_USER_UPDATED: 'scim.user.updated',
  SCIM_USER_DEACTIVATED: 'scim.user.deactivated',
  SCIM_USER_REACTIVATED: 'scim.user.reactivated',
  SCIM_GROUP_MEMBERS_UPDATED: 'scim.group.members.updated',
  USER_UNBANNED: 'user.unbanned',
  USER_GROUPS_CHANGED: 'user.groups.changed',
  USER_ATTRIBUTES_CHANGED: 'user.attributes.changed',
  USER_DATA_EXPORTED: 'user.data.exported',
  USER_PASSWORD_SET: 'user.password.set',
  USER_SESSIONS_REPLACED: 'user.sessions.replaced',
  USER_INVITE_LINK_CREATED: 'user.invite_link.created',
  USER_INVITE_LINK_REVOKED: 'user.invite_link.revoked',
  USER_INVITE_LINK_USED: 'user.invite_link.used',
  USER_ANONYMOUS_UPGRADED: 'user.anonymous.upgraded',
  USER_ANONYMOUS_EXPIRED: 'user.anonymous.expired',
  USER_PHONE_CONFIRMED: 'user.phone.confirmed',
  ORGANIZATION_MEMBER_ROLE_CHANGED: 'organization.member.role_changed',
  ORGANIZATION_CREATED: 'organization.created',
  ORGANIZATION_CLOSED: 'organization.closed',
  ORGANIZATION_ERASED: 'organization.erased',
  SAMPLE_RECORDS_REMOVED: 'sample_records.removed',
  AUTH_SMS_LIMIT_REACHED: 'auth.sms.limit_reached',
  ACCESS_REQUEST_CREATED: 'access_request.created',
  ACCESS_REQUEST_APPROVED: 'access_request.approved',
  ACCESS_REQUEST_DECLINED: 'access_request.declined',
  ACCESS_REQUEST_WITHDRAWN: 'access_request.withdrawn',
  ACCESS_REQUEST_EXPIRED: 'access_request.expired',
  AUTOMATION_OVERVIEW_QUERIED: 'automation.overview.queried',
  AUTOMATION_RUNS_LIST_QUERIED: 'automation.runs.list.queried',
  AUTOMATION_RUNS_DETAIL_QUERIED: 'automation.runs.detail.queried',
  AUTOMATION_PAUSED: 'automation.paused',
  AUTOMATION_RESUMED: 'automation.resumed',
  AUTOMATION_AUTO_PAUSED: 'automation.auto_paused',
  AUTOMATION_FLOOD_HELD: 'automation.flood.held',
  AUTOMATION_FLOOD_RELEASED: 'automation.flood.released',
  AUTOMATION_FLOOD_DISCARDED: 'automation.flood.discarded',
  AUTOMATION_FLOOD_EXPIRED: 'automation.flood.expired',
  AUTOMATION_RUN_WRITE_ONLY_REVEALED: 'automation.run.write_only_revealed',
  AUTOMATION_RUN_ROLLED_BACK: 'automation.run.rolled_back',
  AGENT_LIST_QUERIED: 'agent.list.queried',
  AGENT_DETAIL_QUERIED: 'agent.detail.queried',
  AGENT_CONVERSATION_LIST_QUERIED: 'agent.conversation.list.queried',
  AGENT_CONVERSATION_DETAIL_QUERIED: 'agent.conversation.detail.queried',
  CONNECTION_LIST_QUERIED: 'connection.list.queried',
  CONNECTION_DETAIL_QUERIED: 'connection.detail.queried',
  CONNECTION_CREDENTIAL_REQUEST_CREATED: 'connection.credential_request.created',
  CONNECTION_CREDENTIAL_REQUEST_COMPLETED: 'connection.credential_request.completed',
  CONNECTION_CREDENTIAL_REQUEST_EXPIRED: 'connection.credential_request.expired',
  CONNECTION_CREDENTIAL_REQUEST_REVOKED: 'connection.credential_request.revoked',
  LINK_CREATED: 'link.created',
  LINK_UPDATED: 'link.updated',
  LINK_DELETED: 'link.deleted',
  LINK_DISABLED: 'link.disabled',
  LINK_ENABLED: 'link.enabled',
  DESIGN_SHARE_CREATED: 'design.share.created',
  DESIGN_SHARE_REVOKED: 'design.share.revoked',
  STORAGE_OWED_DELETES_FORGOTTEN: 'storage.owed-deletes.forgotten',
  STORAGE_STORE_MOVED: 'storage.store.moved',
  STORAGE_STORE_TRANSFERRED: 'storage.store.transferred',
  INBOUND_MAIL_EXPORTED: 'inbound_mail.exported',
  INBOUND_MAIL_ERASED: 'inbound_mail.erased',
  EMAIL_SUPPRESSION_LIFTED: 'email.suppression.lifted',
  AI_CLIENT_CONNECTED: 'ai_client.connected',
  AI_CLIENT_DENIED: 'ai_client.denied',
  AI_CLIENT_DISCONNECTED: 'ai_client.disconnected',
  AI_CLIENT_REFRESH_REFUSED: 'ai_client.refresh_refused',
  AI_CLIENT_ACCESS_CHANGED: 'ai_client.access_changed',
} as const

/** @public — union of all valid audit action codes. */
export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS]
