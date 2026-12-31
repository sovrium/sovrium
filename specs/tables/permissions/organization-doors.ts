/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The organisation door registry: every way a request or a run reaches what the
 * customers of an app keep, and where the proof lives that it answers a record
 * of another organisation as a missing one.
 *
 * Its reader is the statement half of the `Organization Door Census`
 * (`scripts/drift/check-organization-door-census.ts`, ADR-185 D8, part C). The
 * proof is `organization-isolation.spec.ts` for the wide doors and
 * `organization-door-matrix.spec.ts` for the narrower ones, beside this file,
 * or a spec split off one of them, or the spec of the feature itself where that
 * one already drives the door.
 *
 * CONTRACT FOR THE CENSUS
 * -----------------------
 * - This file imports nothing, so a script may `import` it directly.
 * - A `handler` is a repo-relative path that exists, on exactly one row.
 * - `matrix`: `criterion` opens a `test.step` of one of the two matrix specs,
 *   when its id is `…-ORGANIZATION-ISOLATION-…` or `…-ORGANIZATION-DOOR-…`, or
 *   of a spec beside them named by `provenElsewhere`, once its story was split.
 *   One of the two opens it, never both. Any other id opens one in the spec
 *   `provenElsewhere` names for it. That list is in
 *   `scripts/baselines/organization-doors.json`: each spec it names serves an
 *   app of several organisations, and opens the step in a live `@regression`.
 *   A row that also carries a `reason` is a door the statement builder does not
 *   cover: the reason says what holds it, and its importers are never asked for.
 * - `deferred`: no step drives it; `reason` says why. No row is deferred.
 * - `outside`: the module names a table and is no door for a customer; `reason`
 *   says why. It carries no criterion.
 * - `tables` lists the engine tables a door answers from. Every table the
 *   baseline `scripts/baselines/organization-engine-tables.json` judges `own`,
 *   `through` or `record` is named by at least one row.
 * - A module that names every one of its tables through the statement builder
 *   (`table-queries/statement/tenant-relation.ts`, `statement/owned-rows.ts`)
 *   needs no row: the builder limits it. It may have one, for the step that
 *   drives it. A module reaching a table by itself needs a row, or to be run by
 *   `outside` rows alone. `scripts/baselines/organization-doors.json` holds the
 *   directories that only build the tables, and the list of modules nobody has
 *   judged, which is empty.
 * - A door whose statement moves to another module takes its row along.
 */

/** What a door is, to whoever stands before it. */
export type OrganizationDoorKind =
  | 'records-list'
  | 'record-read'
  | 'trash'
  | 'aggregate'
  | 'view-records'
  | 'read-model'
  | 'linked-figures'
  | 'activity-feed'
  | 'history'
  | 'export'
  | 'batch-read'
  | 'link-preview'
  | 'record-create'
  | 'record-update'
  | 'record-delete'
  | 'record-restore'
  | 'batch-write'
  | 'merge-key'
  | 'import'
  | 'link-target'
  | 'picker'
  | 'record-button'
  | 'unique-conflict'
  | 'translation'
  | 'computed-by-ai'
  | 'comments'
  | 'read-state'
  | 'favourites'
  | 'notifications'
  | 'user-access'
  | 'groups'
  | 'record-share'
  | 'search'
  | 'console-search'
  | 'page-render'
  | 'form-submit'
  | 'form-results'
  | 'form-choices'
  | 'form-booking'
  | 'form-clock'
  | 'form-draft'
  | 'run-history'
  | 'run-undo'
  | 'approvals'
  | 'record-step'
  | 'kept-value'
  | 'digest'
  | 'repeated-start'
  | 'code-step'
  | 'record-event'
  | 'agent-chat'
  | 'agent-memory'
  | 'agent-conversation'
  | 'agent-approval'
  | 'agent-knowledge'
  | 'agent-activity'
  | 'mcp'
  | 'key'
  | 'connected-client'
  | 'device-sign-in'
  | 'file'
  | 'live-updates'
  | 'presence'
  | 'calendar-feed'
  | 'signature'
  | 'kept-answer'
  | 'webhook'
  | 'account-export'
  | 'account-erasure'
  | 'retention'
  | 'schema-build'
  | 'database-function'
  | 'outside-records'
  | 'view-feed'
  | 'console-overview'
  | 'maintenance'
  | 'command-line'
  | 'organisation-life'
  | 'sign-in'

export type OrganizationDoorCoverage = 'matrix' | 'deferred' | 'outside'

export interface OrganizationDoor {
  readonly kind: OrganizationDoorKind
  /** Repo-relative path of the module that answers. */
  readonly handler: string
  readonly coverage: OrganizationDoorCoverage
  /** The criterion whose step drives the door; set on `matrix` rows alone. */
  readonly criterion?: string
  /** Why the row is deferred or outside, or what holds a door the builder does not cover. */
  readonly reason?: string
  /** The engine tables the door answers from, as the baseline names them. */
  readonly tables?: readonly string[]
}

/** Every door, one row each. */
export const ORGANIZATION_DOORS: readonly OrganizationDoor[] = [
  // ── Records: read ─────────────────────────────────────────────────────────
  {
    kind: 'records-list',
    handler: 'src/infrastructure/database/table-queries/crud/crud-read.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-001',
  },
  {
    kind: 'records-list',
    handler: 'src/presentation/api/tables/row-level-read-helpers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-001',
  },
  {
    kind: 'record-read',
    handler: 'src/presentation/api/tables/record-read-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-002',
  },
  {
    kind: 'record-read',
    handler: 'src/application/use-cases/tables/read-record-programs.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-002',
  },
  {
    kind: 'trash',
    handler: 'src/infrastructure/database/table-queries/crud/crud-trash.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-009',
  },
  {
    kind: 'aggregate',
    handler: 'src/presentation/api/tables/aggregate-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-005',
  },
  {
    kind: 'aggregate',
    handler: 'src/infrastructure/database/table-queries/query-helpers/aggregation-helpers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-005',
  },
  {
    kind: 'view-records',
    handler: 'src/presentation/api/tables/view-records-handler.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-005',
  },
  {
    kind: 'view-records',
    handler: 'src/infrastructure/database/table-queries/crud/crud-group.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-005',
  },
  {
    kind: 'read-model',
    handler: 'src/infrastructure/database/repositories/tables/read-model-query-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-005',
  },
  {
    kind: 'linked-figures',
    handler: 'src/infrastructure/database/lookup/lookup-expressions.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-007',
  },
  {
    kind: 'linked-figures',
    handler: 'src/application/use-cases/tables/expand-related-records.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-007',
  },
  {
    kind: 'activity-feed',
    handler: 'src/presentation/api/tables/activity-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-009',
    tables: ['system.activity_logs'],
  },
  {
    kind: 'history',
    handler: 'src/infrastructure/database/table-queries/query-helpers/activity-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    tables: ['system.activity_logs'],
  },
  {
    kind: 'export',
    handler: 'src/presentation/api/tables/export-read.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-010',
  },
  {
    kind: 'export',
    handler: 'src/presentation/api/tables/export-email-handler.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-010',
  },
  {
    kind: 'export',
    handler: 'src/presentation/api/tables/print-handler.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-001',
  },
  {
    kind: 'batch-read',
    handler: 'src/presentation/api/tables/batch-reads.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-002',
  },
  {
    kind: 'link-preview',
    handler: 'src/presentation/api/tables/link-preview-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-003',
  },

  // ── Records: write ────────────────────────────────────────────────────────
  {
    kind: 'record-create',
    handler: 'src/application/use-cases/tables/record-create-orchestration.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-003',
  },
  {
    kind: 'record-create',
    handler: 'src/infrastructure/database/table-queries/mutation-helpers/create-record-helpers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-003',
  },
  {
    kind: 'record-update',
    handler: 'src/application/use-cases/tables/record-update-orchestration.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-002',
  },
  {
    kind: 'record-update',
    handler: 'src/infrastructure/database/table-queries/mutation-helpers/update-helpers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-002',
  },
  {
    kind: 'record-delete',
    handler: 'src/application/use-cases/tables/record-delete-orchestration.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-002',
  },
  {
    kind: 'record-delete',
    handler: 'src/infrastructure/database/table-queries/mutation-helpers/delete-helpers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-002',
  },
  {
    kind: 'record-restore',
    handler: 'src/application/use-cases/tables/record-restore-orchestration.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-004',
  },
  {
    kind: 'record-restore',
    handler: 'src/infrastructure/database/table-queries/crud/crud-restore.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-004',
  },
  {
    kind: 'batch-write',
    handler: 'src/infrastructure/database/table-queries/batch/batch-update.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-004',
  },
  {
    kind: 'batch-write',
    handler: 'src/infrastructure/database/table-queries/batch/batch-delete.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-004',
  },
  {
    kind: 'batch-write',
    handler: 'src/infrastructure/database/table-queries/batch/batch-restore.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-004',
  },
  {
    kind: 'batch-write',
    handler: 'src/infrastructure/database/table-queries/batch/batch-upsert.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-004',
  },
  {
    kind: 'batch-write',
    handler: 'src/presentation/api/tables/batch-routes.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-004',
  },
  {
    kind: 'merge-key',
    handler: 'src/infrastructure/database/repositories/tables/upsert-match-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-004',
  },
  {
    kind: 'import',
    handler: 'src/presentation/api/tables/record-import-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-004',
  },
  {
    kind: 'link-target',
    handler: 'src/application/use-cases/tables/link-key-admission.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-034',
  },
  {
    kind: 'link-target',
    handler: 'src/application/use-cases/tables/declared-key-check.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-035',
  },
  {
    kind: 'picker',
    handler: 'src/application/use-cases/tables/offered-records-scope.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-006',
  },
  {
    kind: 'record-update',
    handler: 'src/application/use-cases/tables/sheet-operations-program.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
  },
  {
    kind: 'record-create',
    handler: 'src/presentation/api/tables/record-duplicate-handler.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-004',
  },
  {
    kind: 'record-create',
    handler: 'src/application/use-cases/tables/record-template-programs.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-005',
    tables: ['system.template_runs'],
  },
  {
    kind: 'record-create',
    handler: 'src/infrastructure/database/repositories/tables/template-run-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-005',
    reason:
      'What a repeating template already made is kept for each organisation: its own is in the key of the row.',
    tables: ['system.template_runs'],
  },
  {
    kind: 'record-update',
    handler: 'src/application/use-cases/tables/cell-colors-programs.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-006',
  },
  {
    kind: 'record-update',
    handler: 'src/presentation/api/tables/proposal-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-007',
  },
  {
    kind: 'batch-write',
    handler: 'src/presentation/api/tables/bulk-form-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-008',
  },
  {
    kind: 'record-button',
    handler: 'src/presentation/api/tables/record-button-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-009',
  },
  {
    kind: 'unique-conflict',
    handler: 'src/application/use-cases/tables/unique-conflict-caller.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-010',
    reason:
      'Held by the unique index, which carries the organisation, and by a refusal naming the field alone.',
  },
  {
    kind: 'translation',
    handler:
      'src/infrastructure/database/repositories/ai/record-translation-memory-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-011',
    tables: ['system.record_translations'],
  },
  {
    kind: 'computed-by-ai',
    handler: 'src/infrastructure/database/repositories/ai/ai-compute-status-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-012',
    tables: ['system.ai_compute_status', 'system.ai_field_cache'],
  },
  {
    kind: 'computed-by-ai',
    handler: 'src/infrastructure/database/ai-compute-status-with-values.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-012',
  },
  {
    kind: 'computed-by-ai',
    handler: 'src/infrastructure/database/ai-compute-writeback.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-012',
    reason:
      'Writes a value into the record whose own write asked for it, by its id. What sweeps many records reads them through the statement builder.',
  },

  // ── What is kept beside a record ──────────────────────────────────────────
  {
    kind: 'comments',
    handler: 'src/presentation/api/tables/comment-handler-shared.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    tables: ['system.record_comments', 'system.record_comment_attachments'],
  },
  {
    kind: 'comments',
    handler: 'src/infrastructure/database/table-queries/query-helpers/comment-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    tables: ['system.record_comments'],
  },
  {
    kind: 'read-state',
    handler: 'src/infrastructure/database/repositories/tables/read-state-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    tables: ['system.read_state', 'system.comment_read_state'],
  },
  {
    kind: 'favourites',
    handler: 'src/infrastructure/database/repositories/tables/user-entity-list-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-009',
    tables: ['system.user_favorites', 'system.user_recent_items'],
  },
  {
    kind: 'notifications',
    handler: 'src/infrastructure/database/repositories/automations/notification-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-009',
    tables: ['system.notifications'],
  },
  {
    kind: 'user-access',
    handler: 'src/infrastructure/database/repositories/auth/user-access-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-020',
    tables: ['system.user_access'],
  },
  {
    kind: 'user-access',
    handler: 'src/infrastructure/database/user-access-record-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-020',
    reason: 'Reads the organisation of the record a grant names, so the grant is filed under it.',
  },
  {
    kind: 'groups',
    handler: 'src/infrastructure/auth/identity-stamp-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-020',
    reason:
      'The groups, the grants and the role of one person, for the organisation her request works in.',
  },
  {
    kind: 'groups',
    handler: 'src/infrastructure/database/repositories/auth/organization-team-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-020',
    tables: ['auth.team_member'],
  },
  {
    kind: 'record-share',
    handler: 'src/infrastructure/database/repositories/tables/record-share-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-016',
    tables: ['system.record_shares'],
  },

  // ── Search ────────────────────────────────────────────────────────────────
  {
    kind: 'search',
    handler: 'src/application/use-cases/search/command-search.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-012',
  },
  {
    kind: 'search',
    handler: 'src/application/use-cases/search/record-search-groups.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-012',
    tables: ['system.search_index'],
  },
  {
    kind: 'console-search',
    handler: 'src/application/use-cases/admin/search.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-019',
    reason:
      'Staff signed in read every organisation. A key naming one is answered by the two indexes it asks, each limited to that one.',
    tables: ['system._admin_search_index'],
  },

  // ── Pages ─────────────────────────────────────────────────────────────────
  {
    kind: 'page-render',
    handler: 'src/presentation/api/pages/caller-table-reader.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-014',
  },
  {
    kind: 'page-render',
    handler: 'src/presentation/render/resolve/record-read-gate.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-014',
  },
  {
    kind: 'page-render',
    handler: 'src/presentation/api/pages/page-data-plan-run.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-014',
  },
  {
    kind: 'page-render',
    handler: 'src/presentation/api/pages/mounted-page-plan.ts',
    coverage: 'matrix',
    criterion: 'ADMIN-DASHBOARD-ORGANIZATIONS-020',
    reason:
      'Draws the first read of a list the console fills from an address of its own, as the person the page was opened for.',
  },
  {
    kind: 'page-render',
    handler: 'src/application/use-cases/tables/record-organizations.ts',
    coverage: 'matrix',
    criterion: 'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-009',
    reason:
      'The names of organisations by their ids, and the ids of the erased ones, for whoever reads the records of every organisation. Anybody else gets none.',
  },
  {
    kind: 'page-render',
    handler: 'src/presentation/api/admin/mounted-record-page.ts',
    coverage: 'matrix',
    criterion: 'ADMIN-DASHBOARD-RECORDS-ORGANIZATION-004',
    reason:
      'The name of the organisation of a record on its page of the console, and of the one a list is kept to (step -002). Staff only, and only for a table each customer has records in (step -007).',
  },
  {
    kind: 'page-render',
    handler: 'src/presentation/api/pages/rss-feed-routes.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-025',
    reason:
      'A feed is read with no session, and `permissions.read: all` is refused on a customer table (APP-TABLES-ORGANIZATION-ISOLATION-026).',
  },
  {
    kind: 'page-render',
    handler: 'src/presentation/api/pages/markdown-export-routes.ts',
    coverage: 'outside',
    reason:
      'Serves the articles written in the files of the project, as their page does. It reads no record.',
  },

  // ── Forms ─────────────────────────────────────────────────────────────────
  {
    kind: 'form-submit',
    handler: 'src/application/use-cases/forms/submit-form.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-006',
    tables: ['system.form_submissions'],
  },
  {
    kind: 'form-submit',
    handler: 'src/infrastructure/database/repositories/forms/form-submission-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-023',
    tables: ['system.form_submissions'],
  },
  {
    kind: 'form-results',
    handler: 'src/presentation/api/forms/form-results-handler.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    tables: ['system.form_submissions'],
  },
  {
    kind: 'form-choices',
    handler: 'src/application/use-cases/forms/resolve-form-option-sources.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-014',
  },
  {
    kind: 'form-booking',
    handler: 'src/infrastructure/database/repositories/forms/booking-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-031',
    tables: ['system.booking_links'],
  },
  {
    kind: 'form-clock',
    handler: 'src/infrastructure/database/repositories/forms/form-clock-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-032',
    tables: ['system.form_clocks'],
  },
  {
    kind: 'form-draft',
    handler: 'src/presentation/api/forms/step-draft-store.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-034',
    tables: ['system.form_submissions'],
  },

  // ── Automations ───────────────────────────────────────────────────────────
  {
    kind: 'run-history',
    handler:
      'src/infrastructure/database/repositories/automations/automation-run-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-018',
    tables: [
      'system.automation_runs',
      'system.automation_run_steps',
      'system.automation_delayed_steps',
      'system.automation_run_refs',
    ],
  },
  {
    kind: 'run-history',
    handler: 'src/presentation/api/automations/run-read-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-015',
    reason: 'The owner of an organisation reads the runs she started, and staff every run.',
  },
  {
    kind: 'run-undo',
    handler: 'src/application/use-cases/automations/run/undo-run-writes.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-025',
    reason: 'Undoes the writes a failed run made, each in the organisation that holds the record.',
    tables: ['system.automation_run_writes'],
  },
  {
    kind: 'approvals',
    handler: 'src/presentation/api/automations/approvals-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    tables: [
      'system.automation_approval_requests',
      'system.automation_approval_tables',
      'system.automation_approval_votes',
    ],
  },
  {
    kind: 'approvals',
    handler: 'src/presentation/api/automations/approval-email-routes.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-050',
    reason:
      'A decision taken from the link of an email has no session: the organisation is on the request, and the link is one person’s, judged as she stands that day.',
  },
  {
    kind: 'notifications',
    handler: 'src/application/use-cases/automations/action-handlers/notification.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-038',
    reason:
      'Writes to the people the step names who are of the organisation its run, or the record it is about, is in, and to staff. A job about no record writes to everybody it names.',
  },
  {
    kind: 'approvals',
    handler: 'src/application/use-cases/automations/approval-email.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-039',
    reason:
      'Mails those approval-electorate.ts says may answer: the people of the organisation of the run, and staff.',
  },
  {
    kind: 'approvals',
    handler: 'src/application/use-cases/automations/approval-electorate.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-021',
    reason:
      'Who counts toward a request asking several people: those of the organisation of its run, and the staff it names; staff alone for a run of none.',
  },
  {
    kind: 'mcp',
    handler: 'src/presentation/api/auth/oauth-consent-organization.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTH-OAUTH-SERVER-086',
    reason:
      'The organisations a person may connect a client to are her own memberships, and one she does not belong to answers 404. What the screen lists follows the one she chose: APP-AUTH-OAUTH-SERVER-089.',
  },
  {
    kind: 'mcp',
    handler: 'src/presentation/api/auth/connected-app-rows.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTH-OAUTH-SERVER-090',
    reason:
      'What each connection of a person reaches is judged in the organisation the connection works in, whichever she works in herself.',
  },
  {
    kind: 'comments',
    handler: 'src/application/use-cases/automations/comment-trigger-recipients.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-040',
    reason:
      'Hands an automation the people a comment names who are of the organisation of its record.',
  },
  {
    kind: 'run-history',
    handler: 'src/application/use-cases/automations/replay-automation-run.ts',
    coverage: 'matrix',
    criterion: 'API-AUTH-SCOPED-API-KEYS-031',
    reason:
      'Starts again a run within the reach of who asks, where that run ran. One staff started and retried reads what the first run read, however often it is retried: APP-AUTOMATIONS-INSTANCE-022 and -023.',
  },
  {
    kind: 'record-step',
    handler: 'src/application/use-cases/automations/action-handlers/record/record.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-018',
  },
  {
    kind: 'record-step',
    handler: 'src/application/use-cases/automations/action-handlers/record/read-scope.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-021',
  },
  {
    kind: 'kept-value',
    handler:
      'src/infrastructure/database/repositories/automations/automation-state-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-019',
    tables: ['system.automation_state'],
  },
  {
    kind: 'kept-value',
    handler:
      'src/infrastructure/database/repositories/automations/browser-session-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATION-ACTION-BROWSER-SESSION-013',
    tables: ['system.browser_sessions'],
  },
  {
    kind: 'digest',
    handler:
      'src/infrastructure/database/repositories/automations/automation-digest-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-019',
    tables: ['system.automation_digest_buckets', 'system.automation_digest_items'],
  },
  {
    kind: 'repeated-start',
    handler: 'src/presentation/api/automations/webhook-dedup.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-019',
  },
  {
    kind: 'code-step',
    handler: 'src/application/use-cases/automations/action-handlers/code.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-029',
  },
  {
    kind: 'record-event',
    handler: 'src/application/use-cases/automations/trigger-record-event.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-005',
    reason: 'A record that starts an automation gives it its organisation.',
  },

  // ── Assistants ────────────────────────────────────────────────────────────
  {
    kind: 'agent-chat',
    handler: 'src/presentation/api/agents/chat-read-scope.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-015',
  },
  {
    kind: 'agent-memory',
    handler: 'src/infrastructure/database/repositories/ai/ai-facts-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-043',
    tables: ['system.ai_facts'],
  },
  {
    kind: 'agent-chat',
    handler: 'src/presentation/api/agents/chat-elicitations.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-044',
    reason:
      'Keeps a question in the process under the person and the organisation she was asked in, and finds it by both.',
  },
  {
    kind: 'agent-conversation',
    handler: 'src/infrastructure/database/repositories/ai/ai-memory-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-028',
    tables: ['system.ai_conversations', 'system.ai_messages'],
  },
  {
    kind: 'agent-conversation',
    handler: 'src/infrastructure/database/repositories/ai/chat-attachment-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-028',
    tables: ['system.ai_chat_attachments'],
  },
  {
    kind: 'agent-approval',
    handler: 'src/infrastructure/database/repositories/ai/approval-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-033',
    reason:
      'A call an assistant waits a decision for is listed to the people of the organisation it was asked in and to staff, who alone decide it.',
    tables: ['system.ai_tool_calls', 'system.ai_tool_call_records'],
  },
  {
    kind: 'agent-knowledge',
    handler: 'src/infrastructure/database/repositories/ai/ai-embedding-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-027',
    tables: ['system.ai_embeddings'],
  },
  {
    kind: 'agent-activity',
    handler: 'src/infrastructure/database/repositories/ai/ai-activity-log-repository-live.ts',
    coverage: 'outside',
    reason:
      'Adds a line for what an assistant did, and reads none. The line carries the organisation of whoever asked, and goes with it at its erasure.',
    tables: ['system.ai_activity_logs'],
  },

  {
    kind: 'agent-approval',
    handler: 'src/infrastructure/database/agent-approval-rows.ts',
    coverage: 'outside',
    reason:
      'Names the columns a request is read back from and makes no statement: `approval-repository-live.ts` reads them.',
  },
  {
    kind: 'agent-approval',
    handler: 'src/infrastructure/database/unasked-held-calls.ts',
    coverage: 'outside',
    reason:
      'The sweep of the engine closes the waiting calls nobody is known to have asked for, whatever the organisation, and shows none.',
  },
  {
    kind: 'agent-conversation',
    handler: 'src/infrastructure/database/withheld-conversation-scope.ts',
    coverage: 'outside',
    reason:
      'The agents that read files in the conversations of one person, by her account, and the condition leaving such conversations out of a list `ai-memory-repository-live.ts` already limits. It only leaves out.',
  },

  // ── Tools of a key or of a connected client ───────────────────────────────
  {
    kind: 'mcp',
    handler: 'src/presentation/api/mcp/tool-dispatch.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-015',
  },
  {
    kind: 'mcp',
    handler: 'src/presentation/api/mcp/caller-row-context.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-015',
  },
  {
    kind: 'mcp',
    handler: 'src/presentation/api/mcp/row-level-write-gate.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-015',
  },
  {
    kind: 'key',
    handler: 'src/presentation/api/mcp/caller-authority.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-015',
    tables: ['auth.api_key'],
  },
  {
    kind: 'connected-client',
    handler: 'src/presentation/api/mcp/oauth-caller-bridge.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-015',
    tables: ['auth.oauth_access_token', 'auth.oauth_refresh_token', 'auth.oauth_consent'],
  },
  {
    kind: 'connected-client',
    handler: 'src/infrastructure/database/repositories/auth/oauth-connection-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-015',
    reason:
      'A connection is read by its own token, and names the organisation chosen when it was allowed.',
  },
  {
    kind: 'device-sign-in',
    handler: 'src/presentation/api/auth/better-auth-routes.ts',
    coverage: 'matrix',
    criterion: 'API-AUTH-DEVICE-AUTHORIZATION-024',
    reason:
      'A program signed in by a code typed on another device works in the organisation chosen there.',
    tables: ['auth.device_code'],
  },

  // ── Held elsewhere than in a statement of their own ───────────────────────
  {
    kind: 'file',
    handler: 'src/presentation/api/buckets/routes.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason:
      'The organisation is on the row of the file, read before any byte is. A file of none is asked of files-of-nobody.ts.',
    tables: ['system.file_storage_metadata', 'system.file_storage_bytea'],
  },
  {
    kind: 'file',
    handler: 'src/application/use-cases/buckets/files-of-nobody.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-042',
    reason:
      'A file of no organisation is read by staff. Anybody else reads it where the bucket is public, where it is a picture of a person, or where a record of a shared table she is served names it.',
  },
  {
    kind: 'file',
    handler: 'src/presentation/api/buckets/download-response.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason: 'The organisation is on the row of the file, read before any byte is.',
  },
  {
    kind: 'file',
    handler: 'src/presentation/api/buckets/file-listing.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason: 'The list asks for the files of one organisation.',
  },
  {
    kind: 'file',
    handler: 'src/presentation/api/buckets/signed-urls.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-016',
    reason: 'An address is signed only for a file of the organisation of who asks.',
  },
  {
    kind: 'file',
    handler: 'src/presentation/api/buckets/signed-download.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-016',
    reason:
      'The signature names one file, and the organisation is on the row of the file, read before any byte is.',
  },
  {
    kind: 'file',
    handler: 'src/presentation/api/forms/file-upload-handler.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason: 'The file is written with the organisation of who sends it; a visitor belongs to none.',
  },
  {
    kind: 'file',
    handler: 'src/presentation/api/ai/attachment-routes.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-028',
  },
  {
    kind: 'file',
    handler: 'src/application/use-cases/automations/action-handlers/file/file.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-026',
    reason:
      'A file a run writes belongs to the organisation of the run, and one of a run of none to staff. A file of a job serving them all belongs to the organisation of the record it is attached to, or to staff alone: driven by APP-AUTOMATIONS-INSTANCE-019 and -020, in the same spec.',
  },
  {
    kind: 'live-updates',
    handler: 'src/presentation/api/tables/subscribe-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-013',
    reason:
      'Each change is judged by the organisation of its record, against the one the connection was opened in, and the connection is closed when what the person may read changes.',
  },
  {
    kind: 'live-updates',
    handler: 'src/presentation/api/tables/subscription-grant.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-013',
    reason:
      'Each change is judged by the organisation of its record, against the one the connection was opened in, and the connection is closed when what the person may read changes.',
  },
  {
    kind: 'live-updates',
    handler: 'src/infrastructure/realtime/realtime-channels-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-013',
    reason:
      'Each change is judged by the organisation of its record, against the one the connection was opened in, and the connection is closed when what the person may read changes.',
  },
  {
    kind: 'live-updates',
    handler: 'src/presentation/api/tables/subscription-websocket.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-026',
  },
  {
    kind: 'live-updates',
    handler: 'src/presentation/api/tables/app-connection-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-026',
  },
  {
    kind: 'presence',
    handler: 'src/presentation/api/tables/presence-handlers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-037',
    reason:
      'Who else is on the page of a record is told only to who may open the record (-008). On a page naming none, a person is told of the people of her organisation, and staff of everybody.',
  },
  {
    kind: 'calendar-feed',
    handler: 'src/application/use-cases/tables/calendar-feed.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-016',
    reason: 'The address needs no session: the organisation is on the row of its token.',
    tables: ['system.calendar_feed_tokens'],
  },
  {
    kind: 'signature',
    handler:
      'src/infrastructure/database/repositories/signatures/signature-request-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'The organisation is on the request, and its signers, its document and its proof are reached through it.',
    tables: [
      'system.signature_requests',
      'system.signature_signers',
      'system.signature_subjects',
      'system.signature_evidence',
    ],
  },
  {
    kind: 'signature',
    handler: 'src/presentation/api/signatures/signing-session-handlers.ts',
    coverage: 'outside',
    reason:
      'A signer has no account and is of no organisation: her link opens the one request it was made for, and she signs, declines or asks for a code on that one alone, written inside the organisation of the request (`inRequestOrganization`). Every other answer is the same 404. A closing ends her link: API-ACCOUNT-ORGANIZATION-LIFECYCLE-021.',
    tables: ['system.signature_challenges'],
  },
  {
    kind: 'kept-answer',
    handler: 'src/application/use-cases/tables/permissions/permission-fingerprint.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-014',
    reason:
      'An answer is kept under what its reader may read, her organisation included; a unit test holds the inputs of the key equal to what the evaluator reads.',
  },
  {
    kind: 'webhook',
    handler: 'src/infrastructure/webhooks/webhook-outbox-enqueue.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-018',
    reason: 'The organisation is on the queued row, written in the transaction of the record.',
    tables: ['system.webhook_outbox', 'system.webhook_outbox_subjects'],
  },
  {
    kind: 'webhook',
    handler: 'src/presentation/api/tables/webhook-delivery-handlers.ts',
    coverage: 'matrix',
    criterion: 'API-ACCOUNT-ORGANIZATION-LIFECYCLE-023',
    reason:
      'What was sent and answered, read and sent again by staff alone. Its rows carry the organisation, so that an erasure finds them: one of an erased organisation answers 404.',
    tables: ['system.webhook_deliveries', 'public._webhook_deliveries'],
  },
  {
    kind: 'account-export',
    handler: 'src/presentation/api/auth/person-data-export.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-015',
    reason:
      'Her own export names the organisations she belongs to now, and lists the records and the files of those; the one staff make of her holds them all. The export of one organisation is driven by API-ACCOUNT-ORGANIZATION-LIFECYCLE-001.',
  },

  // ── Reads outside the statement builder ──────────────────────────────────
  {
    kind: 'console-overview',
    handler: 'src/infrastructure/database/repositories/tables/tables-overview-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-048',
    reason:
      'Counts the records of every organisation, for staff and for the weekly summary sent to them (DEC-2040, point 27), and those of one for a key naming it.',
  },
  {
    kind: 'console-overview',
    handler:
      'src/infrastructure/database/repositories/buckets/admin-bucket-files-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-046',
    reason:
      'The list of files and the figures beside it (a bucket, the storage overview, what was sent day by day) are limited to the reach of the caller.',
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/database/record-attachment-links.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-029',
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/database/table-queries/mutation-helpers/reference-confirmation.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-042',
    reason:
      'Confirms, inside a record write, the accounts and files it names, and holds them. A file of another organisation is not found: `ownedOrNobodys` limits the read. `holdFiles` takes the keys its caller has judged: those a write names, or those the undo of a run gives back to the record they came from.',
  },
  {
    kind: 'agent-knowledge',
    handler: 'src/infrastructure/ai/knowledge-sync.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-027',
    reason:
      'Reads every organisation to build the index, and keeps each passage with the organisation of its record.',
  },
  {
    kind: 'activity-feed',
    handler: 'src/infrastructure/database/repositories/analytics/activity-log-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-033',
  },
  {
    kind: 'activity-feed',
    handler: 'src/infrastructure/database/table-queries/query-helpers/activity-admission.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-033',
  },
  {
    kind: 'run-undo',
    handler:
      'src/infrastructure/database/repositories/automations/automation-run-write-journal-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-025',
    reason: 'Keeps what each step of a run wrote, by record, and puts it back when the run fails.',
    tables: ['system.automation_run_writes'],
  },
  {
    kind: 'retention',
    handler: 'src/infrastructure/database/table-retention.ts',
    coverage: 'outside',
    reason:
      'The daily sweep deletes the records past the days their table declares, whatever the organisation, and shows none.',
  },
  {
    kind: 'search',
    handler: 'src/infrastructure/database/table-queries/query-helpers/typo-search-fragments.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-029',
    reason:
      'Looks for a word near the one typed over the whole index; the read around it is limited to her organisation.',
  },

  // ── No door: they name a table and answer nobody ──────────────────────────
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge.ts',
    coverage: 'outside',
    reason: 'Erases one person everywhere, whatever the organisation, on a schedule.',
  },
  {
    kind: 'retention',
    handler: 'src/application/use-cases/tables/purge-expired-rows.ts',
    coverage: 'outside',
    reason: 'Removes what is past its time in every organisation, on a schedule.',
  },
  {
    kind: 'schema-build',
    handler: 'src/infrastructure/database/drizzle/migrate.ts',
    coverage: 'outside',
    reason: 'Builds the tables, before any request.',
  },
  {
    kind: 'database-function',
    handler: 'src/infrastructure/database/repositories/tables/database-function-repository-live.ts',
    coverage: 'outside',
    reason:
      'A function customers may call is refused when the app is read, as is a trigger on their table (APP-TABLES-ORGANIZATION-ISOLATION-030); staff read every organisation.',
  },
  {
    kind: 'outside-records',
    handler: 'src/application/use-cases/tables/outside-record-programs.ts',
    coverage: 'outside',
    reason:
      'A customer table in an outside database is refused when the app is read (APP-TABLES-ORGANIZATION-ISOLATION-026).',
  },
  {
    kind: 'view-feed',
    handler: 'src/presentation/api/tables/view-feed-routes.ts',
    coverage: 'outside',
    reason:
      'A feed of a customer table is refused when the app is read (APP-TABLES-ORGANIZATION-ISOLATION-026).',
  },

  // ── The command line and the building of the tables ───────────────────────
  {
    kind: 'command-line',
    handler: 'src/cli/commands/seed/table-rows.ts',
    coverage: 'outside',
    reason:
      'Empties a table for `sovrium seed --mode replace`, run by the operator, and only a table every organisation shares: a customer table goes through the deletion of the one organisation the run names, and a run naming none is refused (CLI-SEED-RUNS-011, -012).',
  },
  {
    kind: 'command-line',
    handler: 'src/cli/commands/seed/autonumber.ts',
    coverage: 'outside',
    reason:
      'Moves the counter of a table past the highest number a seed wrote, on the command line. It reads one number and shows no record.',
  },
  {
    kind: 'command-line',
    handler: 'src/cli/commands/seed/comments.ts',
    coverage: 'outside',
    reason:
      'Writes the comments of a seed on the command line, each filed under the organisation the run names.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/samples/sample-removal.ts',
    coverage: 'matrix',
    criterion: 'CLI-SEED-SAMPLE-011',
    reason:
      'Deletes the sample records of the one organisation the command names, by the notes their seed left under it. A run naming none is refused in an app serving several.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/samples/sample-records-sql.ts',
    coverage: 'matrix',
    criterion: 'CLI-SEED-SAMPLE-011',
    reason:
      'Finds the sample records noted under the organisation the command names, and the records linked to them.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/samples/sample-accounts-sql.ts',
    coverage: 'outside',
    reason:
      'Finds the accounts a seed created, and takes the name of each that goes off the records that stay, whatever their organisation: an account is the app’s. One belonging to another organisation than the one named stays.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/samples/sample-notes-sql.ts',
    coverage: 'matrix',
    criterion: 'CLI-SEED-SAMPLE-011',
    reason:
      'Notes each record and account a seed creates, under the organisation the run names. It shows no record.',
    tables: ['system.sample_records'],
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/account-purge-record-locks.ts',
    coverage: 'outside',
    reason:
      'Ends the approvals and the runs waiting on records deleted for good, each named by its table and id by an erasure or by the removal of the samples.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/seed-reset-baseline.ts',
    coverage: 'outside',
    reason:
      'Keeps and puts back the settings of the accounts a reset leaves in place. It changes accounts, which belong to the app, and no record.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/seed-reset-clear.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-021',
    reason:
      'Empties every organisation, so an app holding customer tables is refused when an automation asks for it. On the command line the operator runs it.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/seed-reset-organisation.ts',
    coverage: 'outside',
    reason:
      'Puts back the groups of the app after a reset. It writes the organisation holding them, by its fixed id, and none of a customer.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/seed-reset-accounts.ts',
    coverage: 'outside',
    reason:
      'Removes the accounts a seed does not list, after a reset: accounts belong to the app. Whether an app holding customer tables may be reset at all is the row of seed-reset-clear.ts.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/seed-reset-record-locks.ts',
    coverage: 'outside',
    reason:
      'Ends the approvals waiting on a table a seed empties whole, which is never a customer table: that one is emptied for one organisation, by its own records. It also names the tables an approval holds, never the record.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/live-record-counts.ts',
    coverage: 'outside',
    reason:
      'Counts the records of a table before a change of configuration drops it, for who edits the file on the server. It gives a number, never a record.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/live-owner-address.ts',
    coverage: 'outside',
    reason:
      'Reads the address of the app\'s own first administrator, whom an automation emails when it is asked to write to "me", for who edits the file on the server. It reads no organisation and no record.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/sql/held-value-text.ts',
    coverage: 'outside',
    reason:
      'Lists the values one column holds, for the count, the copy and the migration of a change of configuration: made by who edits the file on the server, over every organisation, since the change is the same for all of them.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/live-stored-names.ts',
    coverage: 'outside',
    reason:
      'Lists the names of the tables and columns a database holds before something is added to the configuration, for who edits the file on the server. It gives names, never a record.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/live-taken-schema.ts',
    coverage: 'outside',
    reason:
      'Reads the configuration the last start recorded, to compare a change with it, for who edits the file on the server. It opens no table of the app.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/dropped-data-copy.ts',
    coverage: 'outside',
    reason:
      'Copies what a change of configuration is about to drop, for who edits the file on the server.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/table-statistics-reader.ts',
    coverage: 'outside',
    reason: 'Counts rows for `sovrium advise`, run by the operator on a database she names.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/database/table-queries/encrypted-field-migration.ts',
    coverage: 'outside',
    reason:
      'Rewrites one field of every record, by an operator command. Each value goes back to the row it came from, and none is shown.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/filesystem/backup-workspace-live.ts',
    coverage: 'outside',
    reason:
      'Backs up or restores the whole database, by an operator command, a copy from SQLite to PostgreSQL included: every row keeps the organisation it had.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/filesystem/store-transfer-live.ts',
    coverage: 'outside',
    reason:
      'Moves every stored file from one store to another, by an operator command. A file keeps its key and its row, and so its organisation.',
  },
  {
    kind: 'schema-build',
    handler: 'src/infrastructure/database/sql/dialect-introspection.ts',
    coverage: 'outside',
    reason:
      'Reads the names of tables and columns in the catalogue of the database, never a row of one.',
  },
  {
    kind: 'schema-build',
    handler: 'src/infrastructure/database/sql/sql-language-unique-indexes.ts',
    coverage: 'outside',
    reason:
      'Writes the text of a unique index when the tables are built, and counts what would break it, before any request.',
  },

  // ── The life of an organisation ──────────────────────────────────────────
  {
    kind: 'organisation-life',
    handler: 'src/application/use-cases/auth/customer-organizations.ts',
    coverage: 'matrix',
    criterion: 'API-AUTH-TENANT-ORGANIZATIONS-014',
    reason:
      'What staff read of the organisations: the list, which that step drives, and one of them, by GET /api/admin/organizations/{id} and the assistant tool customer_organizations_get. ADMIN-ORGANIZATIONS-001 and -002 drive the read of one, and ADMIN-ORGANIZATIONS-014 what read-only staff read.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/application/use-cases/auth/open-organization.ts',
    coverage: 'matrix',
    criterion: 'API-AUTH-TENANT-ORGANIZATIONS-004',
    reason:
      'Writes a new organisation, its first owner and the record describing it. Where only staff open them, a member of the app is answered 404 and nothing is written.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/application/use-cases/auth/end-organization-as-staff.ts',
    coverage: 'matrix',
    criterion: 'ADMIN-ORGANIZATIONS-005',
    reason:
      'Closes or erases the one organisation staff name, its name typed again and, where the app asks for it, a passkey used just before. ADMIN-ORGANIZATIONS-011 and -014 drive who is refused.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/application/use-cases/auth/organization-members.ts',
    coverage: 'matrix',
    criterion: 'ADMIN-ORGANIZATIONS-003',
    reason:
      'The people of one organisation: read and changed by its owner, and read by staff whichever it is. That step drives the read of staff, which names nobody of another.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/application/use-cases/admin/erasure-refusal-words.ts',
    coverage: 'outside',
    reason:
      'Words the outcome of an erasure it is handed, in the language of the administrator who asked. It reads her language and no organisation.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/table-queries/statement/owned-rows.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-009',
    reason:
      'The conditions limiting the tables of the engine, shared by the doors of this list. Its own read tells whether an organisation has closed.',
    tables: ['system.organization_closures'],
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/storage/organization-files.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-request-organization-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/auth/better-auth/starting-organization.ts',
    coverage: 'outside',
    reason:
      'Chooses the organisation a new session works in, among the open ones the person belongs to.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organizations/organization-access-end.ts',
    coverage: 'outside',
    reason:
      'Ends the keys, the clients and the calendar links of the one organisation its caller is closing or erasing.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organizations/organization-erasure.ts',
    coverage: 'outside',
    reason:
      'Erases the one organisation the operator or an automation of the instance names, once it is closed.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organizations/organization-erasure-files.ts',
    coverage: 'outside',
    reason:
      'The files and the signing requests of the organisation being erased, by its id. A file a kept record names stays with it.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organizations/organization-file-stores.ts',
    coverage: 'matrix',
    criterion: 'API-ACCOUNT-ORGANIZATION-LIFECYCLE-029',
    reason:
      'Which storages hold the files of the one organisation being erased or exported by the operator, by its id, and the deletes still owed for it. It tells the name of a storage, and of no file. The storages an app no longer names: API-ACCOUNT-ORGANIZATION-LIFECYCLE-028 and -030.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organizations/organization-erasure-records.ts',
    coverage: 'matrix',
    criterion: 'API-ACCOUNT-ORGANIZATION-LIFECYCLE-031',
    reason:
      'The records of the organisation being erased, by its id, and the links of any other to them: emptied, or counted when their table requires them (API-ACCOUNT-ORGANIZATION-LIFECYCLE-032).',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organizations/organization-erasure-rows.ts',
    coverage: 'outside',
    reason:
      'What the engine keeps for the organisation being erased, by its id or by one of its records.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organizations/organization-keep-sweep.ts',
    coverage: 'outside',
    reason:
      'The daily sweep of records the law kept: each erased organisation in turn, once its years are over.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organizations/organization-mismatches.ts',
    coverage: 'outside',
    reason:
      'Tells the operator, at start and on the command line, where the organisations and the records describing them differ.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organization-sole-owner.ts',
    coverage: 'outside',
    reason: 'Names to a person erasing her account the open organisations she alone owns.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organizations/organization-unassigned-records.ts',
    coverage: 'outside',
    reason:
      'Counts the records of no organisation for the operator, and gives them to the one she names. A record that has one is never touched.',
  },

  // ── Erasing an account ───────────────────────────────────────────────────
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-authored-rows.ts',
    coverage: 'outside',
    reason: 'Deletes the rows the erased person filed, by her account, in every organisation.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-derived-entries.ts',
    coverage: 'outside',
    reason: 'What was drawn from the records the erasure just removed, by their ids.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-keyless-tables.ts',
    coverage: 'outside',
    reason:
      'Whether a table without ids held a row naming the erased person, so its runs are found.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-run-index.ts',
    coverage: 'outside',
    reason: 'The runs that read one of the records just erased, by their ids.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-runs.ts',
    coverage: 'outside',
    reason:
      'What a run kept of the erased person, by the records naming her. The run stays where it was filed.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-share-entries.ts',
    coverage: 'outside',
    reason: 'The history entries holding the address of the erased person.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-signatures.ts',
    coverage: 'outside',
    reason:
      'The signatures the erased person gave, by her account: she is taken off them wherever she signed.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-steps.ts',
    coverage: 'outside',
    reason: 'What the engine keeps of the erased person, by her account.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-user-lists.ts',
    coverage: 'outside',
    reason: 'Takes the erased person off the lists of people naming her, and keeps the others.',
  },

  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-address-change.ts',
    coverage: 'outside',
    reason:
      'The activity lines naming an account by its address follow it to the new one, wherever she worked: hers alone, and none is answered.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-held-calls.ts',
    coverage: 'outside',
    reason:
      'The calls the erased person asked an agent for, by her account, and her address among the approvers of any request, whatever the organisation.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-held-runs.ts',
    coverage: 'outside',
    reason:
      'The held runs she started, or whose trigger names a record the erasure reaches: closed where they were filed.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-run-locks.ts',
    coverage: 'outside',
    reason:
      'Takes the rows of the runs an erasure is about to write to, by their ids, and answers none.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-run-people.ts',
    coverage: 'outside',
    reason:
      'The runs naming the erased person, by the entries each run indexed: she is erased from the runs of every organisation, and each stays where it was filed.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-run-scrub.ts',
    coverage: 'outside',
    reason:
      'Empties the runs an erasure found, by their ids, with their steps, their requests and their search text.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-waiting-runs.ts',
    coverage: 'outside',
    reason:
      'The runs that wait and name the erased person: closed in every organisation, so none goes on without her.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/approval-request-erasure-sweep.ts',
    coverage: 'outside',
    reason:
      'The daily sweep empties the requests of accounts already erased, whatever the organisation, and shows none.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/automation-run-erasure-sweep.ts',
    coverage: 'outside',
    reason:
      'The daily sweep empties the runs naming an account whose erasure the audit log records and that nobody holds any more, whatever the organisation.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/automation-run-index-place.ts',
    coverage: 'outside',
    reason:
      'How far the engine has indexed whom each run names: ids and dates of every run, answered to that pass alone.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/automation-run-participant-removal.ts',
    coverage: 'outside',
    reason:
      'Takes one address out of the runs that only list the erased person in a thread, by their ids, and leaves the rest as it stands.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/automation-run-people-index.ts',
    coverage: 'outside',
    reason:
      'Writes beside each run whom its trigger names, for every run of the server, and answers nobody.',
  },

  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/automation-run-erased-organizations.ts',
    coverage: 'outside',
    reason:
      'Says, as a run is written, whether an organisation it read is being erased or is gone, by the ids the run names, and empties that run alone. It answers nobody.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/automation-run-cut-organizations.ts',
    coverage: 'outside',
    reason:
      'Lists, for each run something else than itself ended, by the id of the run, the organisations it may have read, and empties the run when one of them is being erased or is gone. It answers nobody.',
  },

  // ── What is swept by its date ────────────────────────────────────────────
  {
    kind: 'retention',
    handler: 'src/infrastructure/database/activity-log-retention.ts',
    coverage: 'outside',
    reason: 'The daily sweep deletes the history past a year, whatever the organisation.',
  },
  {
    kind: 'retention',
    handler: 'src/infrastructure/database/ai-tool-call-retention.ts',
    coverage: 'outside',
    reason:
      'The daily sweep deletes the calls of assistants past their age, whatever the organisation.',
  },
  {
    kind: 'retention',
    handler: 'src/infrastructure/database/auth-expired-rows-sweep.ts',
    coverage: 'outside',
    reason:
      'The daily sweep deletes sign-in codes past their hour, which no answer accepts any more.',
  },
  {
    kind: 'retention',
    handler: 'src/infrastructure/database/notification-retention.ts',
    coverage: 'outside',
    reason:
      'The daily sweep deletes read notifications past the days the app declares, whatever the organisation.',
  },
  {
    kind: 'retention',
    handler: 'src/infrastructure/database/retention-sweeps-live.ts',
    coverage: 'outside',
    reason: 'Runs the sweeps of this section on demand, for a caller holding the internal token.',
  },
  {
    kind: 'retention',
    handler: 'src/infrastructure/scheduling/register-table-retention.ts',
    coverage: 'outside',
    reason: 'Sets the daily sweeps going.',
  },

  // ── What follows one person or one key ───────────────────────────────────
  {
    kind: 'account-export',
    handler: 'src/infrastructure/database/account-export-ai-reads.ts',
    coverage: 'outside',
    reason:
      'What assistants keep of the person exporting, by her account: it follows her into every organisation and goes with her account.',
  },
  {
    kind: 'account-export',
    handler: 'src/infrastructure/database/account-export-engine-reads.ts',
    coverage: 'outside',
    reason:
      'Her comments, files, history and access, by her account. The records she wrote are another module, account-repository-live.ts. With APP-TABLES-ORGANIZATION-DOOR-036 it looks for the records naming her files, only to leave out a file of an organisation she left: it answers with no value of theirs.',
  },
  {
    kind: 'account-export',
    handler: 'src/infrastructure/database/account-export-entity-list-reads.ts',
    coverage: 'outside',
    reason:
      'Her favourites and what she opened last, by her account: the table and the id, never the record.',
  },
  {
    kind: 'sign-in',
    handler: 'src/infrastructure/auth/better-auth/api-key-tombstones.ts',
    coverage: 'outside',
    reason: 'The trace of a key that stopped working, read by its holder or by the key itself.',
  },
  {
    kind: 'sign-in',
    handler: 'src/infrastructure/auth/better-auth/auth-drizzle-adapter.ts',
    coverage: 'outside',
    reason:
      'Gives the sign-in library its tables. Every organisation route of the library is judged in scripts/baselines/organization-plugin-routes.json.',
  },
  {
    kind: 'sign-in',
    handler: 'src/infrastructure/auth/better-auth/invitation-scope-queries.ts',
    coverage: 'outside',
    reason:
      'Gives somebody invited the grants of whoever invites her, each filed under the organisation of the one it copies.',
  },
  {
    kind: 'connected-client',
    handler:
      'src/infrastructure/database/repositories/auth/oauth-client-standing-repository-live.ts',
    coverage: 'outside',
    reason:
      'Whether anybody still connects a client, asked before it is removed: a yes or a no, shown to nobody.',
  },
  {
    kind: 'form-booking',
    handler: 'src/infrastructure/database/booking-link-memory-sql.ts',
    coverage: 'outside',
    reason:
      'What kept the links of bookings deleted for good, by the ids just deleted, in the same transaction.',
  },
  {
    kind: 'comments',
    handler: 'src/infrastructure/database/record-comments-memory-sql.ts',
    coverage: 'outside',
    reason:
      'The comments and files of records deleted for good, by the ids just deleted, in the same transaction.',
  },
  {
    kind: 'computed-by-ai',
    handler: 'src/infrastructure/database/ai-status-orphans.ts',
    coverage: 'outside',
    reason: 'Removes the state of computed values whose record is gone, at start and daily.',
  },
  {
    kind: 'console-search',
    handler: 'src/infrastructure/database/repositories/admin-search-fixed-sources.ts',
    coverage: 'outside',
    reason:
      'Builds the index of the console, each entry with the organisation of what it names. The reads of that index are search.ts and admin-search-query.ts.',
  },

  // ── People, their accounts and what staff read by a key ──────────────────
  {
    kind: 'picker',
    handler: 'src/infrastructure/database/repositories/auth/user-directory-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-013',
    reason:
      'Lists the people who work with the caller (`worksWithCaller`); staff read every account.',
  },
  {
    kind: 'form-choices',
    handler: 'src/infrastructure/database/repositories/auth/auth-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-038',
    reason:
      'Reads by id the accounts its caller already names, for their names. Whom a person may choose is asked of account-choice-repository-live.ts, and who holds a role inside one organisation is asked with that organisation named.',
  },
  {
    kind: 'form-choices',
    handler: 'src/infrastructure/database/repositories/auth/account-choice-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-014',
    reason:
      'The people a form offers, and which of those a write names are her colleagues: limited by `worksWithCaller`, on the organisation she works in.',
  },
  {
    kind: 'account-export',
    handler: 'src/infrastructure/database/repositories/auth/account-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-036',
    reason:
      'The records and the files of a person, in the organisations its caller names. Staff name none, and read them all.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-authorship.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-016',
    reason:
      'Takes her name off the records of an organisation and off those the law keeps (-017), and deletes no such record.',
  },
  {
    kind: 'account-erasure',
    handler: 'src/infrastructure/database/account-purge-objects.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-037',
    reason:
      'Deletes the files she uploaded that no record of the organisation names or shows in its text.',
  },
  {
    kind: 'mcp',
    handler: 'src/infrastructure/database/repositories/mcp/mcp-audit-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-018',
    reason:
      'Files each call with the organisation the caller works in, so an erasure finds it. The records held while a call is written are named by their caller, which read them within its reach.',
    tables: ['system.ai_tool_calls', 'system.ai_tool_call_records'],
  },
  {
    kind: 'mcp',
    handler: 'src/infrastructure/database/repositories/mcp/mcp-internals-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-020',
    reason:
      'A key naming one organisation reads the rows filed with it, by `ownedWithinReach`; a table whose rows carry none is refused to it.',
  },
  {
    kind: 'console-overview',
    handler: 'src/infrastructure/database/repositories/forms/admin-forms-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-019',
    reason:
      'Limited by `ownedWithinReach` for a key naming one organisation; staff signed in read them all.',
  },
  {
    kind: 'console-overview',
    handler:
      'src/infrastructure/database/repositories/agents/admin-agent-conversations-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-019',
    reason:
      'Limited by `ownedWithinReach` for a key naming one organisation; staff signed in read them all.',
  },
  {
    kind: 'console-search',
    handler: 'src/infrastructure/database/repositories/admin-search-query.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-019',
    reason:
      'Limited by `ownedWithinReach` for a key naming one organisation; staff signed in read them all.',
  },

  // ── Judged, and held ─────────────────────────────────────────────────────
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/repositories/auth/organization-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-022',
  },
  {
    kind: 'organisation-life',
    handler:
      'src/infrastructure/database/repositories/auth/organization-lifecycle-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-022',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/repositories/auth/organization-member-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-022',
  },
  {
    kind: 'organisation-life',
    handler:
      'src/infrastructure/database/repositories/auth/organization-invitation-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-022',
    reason:
      'Lists and stores the invitations of the one organisation its caller owns, by its id. It reads whether that one has closed under the lock a closing holds, so none is stored in a closing one: API-AUTH-ORGANIZATION-MEMBERS-020.',
  },
  {
    kind: 'organisation-life',
    handler:
      'src/infrastructure/database/repositories/auth/organization-api-key-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-022',
  },
  {
    kind: 'form-submit',
    handler: 'src/infrastructure/database/form-option-stock-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-023',
    reason: 'What a limit counts is limited by `ownedTowardsLimit`.',
  },
  {
    kind: 'form-submit',
    handler: 'src/infrastructure/database/form-submission-reserve-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-023',
    reason: 'The row is filed, and the places counted, by `ownedTowardsLimit`.',
  },
  {
    kind: 'form-draft',
    handler:
      'src/infrastructure/database/repositories/forms/form-submission-autosave-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-023',
  },
  {
    kind: 'form-draft',
    handler:
      'src/infrastructure/database/repositories/forms/form-submission-earlier-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-023',
  },
  {
    kind: 'form-draft',
    handler:
      'src/infrastructure/database/repositories/forms/form-submission-access-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-024',
    reason:
      'Limited by `ownedByLink`; the sweep of drafts past their date reads every organisation and answers nobody.',
  },
  {
    kind: 'form-results',
    handler:
      'src/infrastructure/database/repositories/forms/form-submission-result-token-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-024',
  },

  // ── What belongs to the whole app ────────────────────────────────────────
  {
    kind: 'console-overview',
    handler: 'src/presentation/api/admin/audit-log-routes.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-030',
    reason:
      'What staff did in the whole app, which no organisation narrows: refused to a key naming one.',
  },
  {
    kind: 'console-overview',
    handler: 'src/presentation/api/admin/users-routes.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-044',
    reason:
      'The accounts of the whole app, which belong to no organisation, and what counts or names them beside: the invitations, the roles, the groups. Refused to a key naming one, with -030.',
  },
  {
    kind: 'agent-knowledge',
    handler: 'src/infrastructure/database/sql/sqlite-vec-search.ts',
    coverage: 'matrix',
    criterion: 'APP-AI-RAG-SQLITE-VEC-007',
    reason:
      'Limits a search by meaning as the plain one does, by the organisation of each passage or none. Loaded only by a server started from source with RAG_SQLITE_VEC=on, on a system whose SQLite loads extensions: Linux, where the suite runs in CI. On macOS the same step drives the plain search.',
  },

  // ── Grants, searches, webhooks and signatures ────────────────────────────
  {
    kind: 'user-access',
    handler: 'src/infrastructure/database/sql/user-access-rows.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-020',
    reason:
      'The one condition on grants, `grantsWithinReach`: those filed in the organisation of the reader, and one filed in none only on a shared table or naming a record the builder finds for her.',
  },
  {
    kind: 'page-render',
    handler: 'src/infrastructure/database/repositories/tables/data-source-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-014',
    reason:
      'The records of a page come from the builder, and the grants opening them through `grantsWithinReach` (-020).',
  },
  {
    kind: 'user-access',
    handler: 'src/infrastructure/database/repositories/tables/view-state-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-020',
    reason:
      'The roles come through `grantsWithinReach`. The columns and the order a person gave a view are hers, by her account and the view, in every organisation she works in: they hold no record.',
  },
  {
    kind: 'console-search',
    handler: 'src/infrastructure/database/repositories/admin-search-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-019',
    reason:
      'Rebuilds the index of the console whole, each entry with its organisation, and answers from it through admin-search-query.ts.',
  },
  {
    kind: 'console-search',
    handler: 'src/infrastructure/database/admin-search-index-purge.ts',
    coverage: 'outside',
    reason:
      'Empties the index of the console at each start, before the first request: it is built again from the records.',
  },
  {
    kind: 'webhook',
    handler: 'src/infrastructure/webhooks/webhook-outbox-due-queries.ts',
    coverage: 'outside',
    reason:
      'The sender of the server takes the messages that are due, whatever their organisation, and sends each to the address the app declares. Nobody reads one here. What waits when an organisation closes is sent.',
  },
  {
    kind: 'webhook',
    handler: 'src/infrastructure/webhooks/table-webhook-dispatch.ts',
    coverage: 'outside',
    reason:
      'Holds the queued message a delivery settles, by its id, while the line of that delivery is written: the line carries the organisation of the record.',
  },
  {
    kind: 'webhook',
    handler: 'src/infrastructure/webhooks/webhook-delivery-resend.ts',
    coverage: 'outside',
    reason:
      'Sends once more the delivery an administrator asked for, by its id, and writes the line of it: the line carries the organisation of the record, and the erasure of that organisation leaves none.',
  },
  {
    kind: 'webhook',
    handler: 'src/infrastructure/webhooks/webhook-outbox-leases.ts',
    coverage: 'outside',
    reason:
      'Holds one queued message for the server sending it, then settles it or plans the next try, by its own id.',
  },
  {
    kind: 'retention',
    handler: 'src/infrastructure/webhooks/webhook-outbox-retention.ts',
    coverage: 'outside',
    reason:
      'Deletes the messages settled for more than seven days, by their date, in every organisation.',
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/organizations/organization-signings-end.ts',
    coverage: 'outside',
    reason:
      'Ends the signing requests still open in the one organisation its caller is closing, by its id.',
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-request-ending.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'Ends one request by its id. Whoever asks for it has read that request first, in her organisation; the reminders and the closing name it themselves.',
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-request-opening.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'Opens a request in the organisation of its record, found by whoever sends it. It asks whether that one alone has closed, by its id, under the lock a closing holds: API-ACCOUNT-ORGANIZATION-LIFECYCLE-035.',
    tables: ['system.organization_closures'],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-request-unsaid.ts',
    coverage: 'matrix',
    criterion: 'API-ACCOUNT-ORGANIZATION-LIFECYCLE-034',
    reason:
      'The sweep of the server finds, in every organisation closed and not yet erased, the records still saying that a request its closing ended is open. A record is read by its id alone, to compare that one field, and nobody is shown the list. Each is then written inside its own organisation.',
    tables: ['system.organization_closures', 'system.signature_requests'],
  },

  // ── The runs of automations ──────────────────────────────────────────────
  {
    kind: 'run-history',
    handler:
      'src/infrastructure/database/repositories/automations/automation-run-by-id-repository-live.ts',
    coverage: 'outside',
    reason:
      'The lookups the engine makes by the id of a run it holds: to go on, to end it, to judge what it hides. A person reaches a run through `findReadable` or a list first, each limited by `runsWithinReach`.',
  },
  {
    kind: 'run-history',
    handler:
      'src/infrastructure/database/repositories/automations/automation-run-reader-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-018',
    reason:
      'One run or none, by `runsWithinReach`: the runs of her organisation for a customer, all of them for staff. APP-AUTOMATIONS-INSTANCE-015 drives the answer to a run of the other. The runs a closing ends are listed the same way, in the organisation that closes: API-ACCOUNT-ORGANIZATION-LIFECYCLE-027.',
  },
  {
    kind: 'run-history',
    handler:
      'src/infrastructure/database/repositories/automations/automation-run-list-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-015',
    reason: 'Limited by `runsWithinReach`.',
  },
  {
    kind: 'run-history',
    handler:
      'src/infrastructure/database/repositories/automations/admin-automations-repository-live.ts',
    coverage: 'matrix',
    criterion: 'API-AUTH-SCOPED-API-KEYS-030',
    reason: 'The runs and their counts in the console, limited to the organisation a key names.',
  },
  {
    kind: 'run-history',
    handler:
      'src/infrastructure/database/repositories/automations/submission-runs-repository-live.ts',
    coverage: 'matrix',
    criterion: 'API-AUTH-SCOPED-API-KEYS-030',
    reason: 'The runs an answer to a form started, limited as the console is.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/automation-run-lease.ts',
    coverage: 'outside',
    reason: 'Which server holds a run, by the ids of both, so that one run is never done twice.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/automation-run-park.ts',
    coverage: 'outside',
    reason:
      'Puts a run to wait and takes up those whose date has come, whatever their organisation: each goes on in the one it carries.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/automation-run-sweeps.ts',
    coverage: 'outside',
    reason:
      'Closes the runs a stopped server left unfinished, in every organisation. It says why on each and answers nobody.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/automation-run-sole-slot.ts',
    coverage: 'outside',
    reason:
      'Counts the runs of one automation under way, in every organisation. The limit is what the app allows its own server; a run past it waits its turn and is never lost.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/automation-streak-runs.ts',
    coverage: 'outside',
    reason:
      'Counts the failures of an automation in a row, in every organisation, for the operator whom it alerts and whose setting pauses it.',
  },
  {
    kind: 'maintenance',
    handler:
      'src/infrastructure/database/repositories/automations/automation-run-outcome-repository-live.ts',
    coverage: 'outside',
    reason:
      'How the runs of an automation ended, for the alerts and the weekly summary of the operator.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/legacy-run-scrub.ts',
    coverage: 'outside',
    reason:
      'At start, removes from runs already stored what a newer version no longer keeps there.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/server/idle-exit.ts',
    coverage: 'outside',
    reason:
      'Asks whether any run is unfinished, in any organisation, before a server with nothing to do stops.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/automation-run-refs.ts',
    coverage: 'outside',
    reason:
      'The records and the people a run names, by the id of the run, so that an erasure finds it.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/automation-run-withhold.ts',
    coverage: 'outside',
    reason: 'Takes out of one run, by its id, the values its author marked confidential.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/automation-run-end-forget.ts',
    coverage: 'outside',
    reason: 'Empties what one run no longer needs once it has ended, by its id.',
  },
  {
    kind: 'retention',
    handler: 'src/infrastructure/database/automation-run-retention.ts',
    coverage: 'outside',
    reason: 'The daily sweep of runs past the days the app keeps them, in every organisation.',
  },
  {
    kind: 'maintenance',
    handler:
      'src/infrastructure/database/repositories/automations/automation-chain-writes-repository-live.ts',
    coverage: 'outside',
    reason:
      'Counts what the runs one start set off have written, by the first of them, to stop a loop.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/repositories/automations/config-apply-repository-live.ts',
    coverage: 'outside',
    reason:
      'Records that the app started with a new config, for the automations that watch it. It belongs to no customer.',
  },
  {
    kind: 'maintenance',
    handler:
      'src/infrastructure/database/repositories/automations/inbound-email-repository-live.ts',
    coverage: 'outside',
    reason:
      'The mails the mailbox of the app received. A run they start belongs to nobody: only one declaring `organizations: all` may reach a customer table.',
  },
  {
    kind: 'run-history',
    handler:
      'src/infrastructure/database/repositories/automations/read-model-failure-repository-live.ts',
    coverage: 'matrix',
    criterion: 'API-ACCOUNT-ORGANIZATION-LIFECYCLE-036',
    reason:
      'The failure of a computed table is kept with the organisation it was read for, one line for each, and is erased with it.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/repositories/forms/form-opening-repository-live.ts',
    coverage: 'outside',
    reason:
      'Queues the runs a form starts when it opens or closes. They belong to nobody: only one declaring `organizations: all` may reach a customer table.',
  },
  {
    kind: 'run-undo',
    handler: 'src/infrastructure/database/automation-run-write-undo.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-025',
    reason: 'The writes a failed run undoes are its own, named by the run.',
  },
  {
    kind: 'run-undo',
    handler: 'src/infrastructure/database/automation-run-write-organization.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-025',
    reason:
      'Allows the undo of a record of the organisation of the run, or of any for a run serving them all. That it leaves one of another alone is held by automation-run-write-undo.test.ts: a record moved from one organisation to another is stamped again, so the undo already leaves it as changed since.',
  },
  {
    kind: 'run-undo',
    handler: 'src/infrastructure/database/automation-run-write-relation.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-025',
    reason:
      'Reads by id a record the run wrote, which automation-run-write-organization.ts then judges.',
  },
  {
    kind: 'run-undo',
    handler: 'src/infrastructure/database/automation-run-write-restamp.ts',
    coverage: 'matrix',
    criterion: 'APP-AUTOMATIONS-INSTANCE-025',
    reason:
      'Gives the older writes of a record put back the stamp the undo left, by its id, after the same judgement: the run changes one invoice twice.',
  },
  {
    kind: 'approvals',
    handler:
      'src/infrastructure/database/repositories/automations/automation-approval-reader-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason: 'Listed and found by `ownedWithinReach`, on the organisation the request carries.',
  },
  {
    kind: 'approvals',
    handler:
      'src/infrastructure/database/repositories/automations/automation-approval-vote-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'Files the request in the organisation of its run, and counts the answers to one the reader has found. Who counts is resolved by approval-electorate.ts.',
  },
  {
    kind: 'approvals',
    handler:
      'src/infrastructure/database/repositories/automations/automation-approval-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'Settles one request by its id, after the reader has found it for whoever answers. Its reminders and its dates run for every organisation.',
  },
  {
    kind: 'account-export',
    handler:
      'src/infrastructure/database/repositories/automations/automation-approval-answer-repository-live.ts',
    coverage: 'outside',
    reason:
      'The answers she gave herself, for her own export: which request, which automation, what she said.',
  },
  {
    kind: 'approvals',
    handler:
      'src/infrastructure/database/repositories/automations/automation-approval-table-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-041',
    reason:
      'A request on whole tables freezes the records of the organisation that asked (`freeze_scope`), and looks only for a freeze on those or on the whole table. Its list answers within the reach of the caller. On a shared table, and raised by a run of no organisation, it freezes the table for all.',
  },
  {
    kind: 'approvals',
    handler:
      'src/infrastructure/database/repositories/automations/automation-approval-record-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-043',
    reason:
      'The requests on a record are listed to the people of the organisation whose run asked, and to staff, by `ownedWithinReach`. The lock of one record holds for whoever reads it.',
  },
  {
    kind: 'run-history',
    handler:
      'src/infrastructure/database/repositories/automations/automation-held-run-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-042',
    reason:
      'Counts, holds and settles a burst in the organisation of its runs, by `ownedWhereFiled`. Runs of no organisation count together. The command line, the operator’s own, lists and settles them all.',
  },

  // ── The proof of a signature ──────────────────────────────────────────────────
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-evidence-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-048',
    reason:
      'By its caller: the chain, the signers and their contact data of one request, by its id. The page of a request asks its record; its proof, its copy and an erasure ask the organisation the request was sent in (`signatureEvidenceTheReaderOpens`), since it may outlive its record.',
    tables: [
      'system.signature_evidence',
      'system.signature_requests',
      'system.signature_signers',
      'system.signature_subjects',
    ],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-challenge-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'By its caller: the signer is the one the session of the signing link names, and `challenge-verify.ts` compares the document and the channel before a code is tried.',
    tables: ['system.signature_challenges'],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-delivery-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'By its caller: the completion of one request, inside the organisation of that request. Each signer is sent her own link.',
    tables: ['system.signature_requests', 'system.signature_signers'],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-evidence-guard-clock.ts',
    coverage: 'outside',
    reason:
      'Rewrites, at start, the clock of the trigger that keeps the chain from being changed. It reads no row.',
    tables: ['system.signature_requests'],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-evidence-recorder-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'Files a request in the organisation of the record it is for, by `organizationBesideRecord`, in the transaction that writes the record.',
    tables: ['system.signature_requests', 'system.signature_signers'],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-evidence-retention-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'By its caller: the daily sweep, which answers nobody, or a delete already judged within reach. The rows read by account are those of the person herself.',
    tables: [
      'system.signature_challenges',
      'system.signature_evidence',
      'system.signature_requests',
      'system.signature_signers',
      'system.signature_subjects',
    ],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-output-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'By its caller: the completion of one request, or the sweep that takes each request up inside its own organisation (`inRequestOrganization`).',
    tables: ['system.signature_requests'],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-reminder-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'By its caller: the sweep of the reminders, for every organisation. Each signer is written to at her own address, about her own link.',
    tables: ['system.signature_requests', 'system.signature_signers'],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-request-list-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'By its caller: `signatures-read-operations.ts` keeps the requests whose record the reader reaches, before the search. The newest five hundred are counted among the requests of the organisation asked for, so another organisation never fills them: APP-TABLES-ORGANIZATION-ISOLATION-052.',
    tables: ['system.signature_requests', 'system.signature_signers', 'system.signature_subjects'],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-request-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'Requests of a record are found by `ownedBesideRecord`. One read by its id is judged by `signatureRequestTheReaderOpens`, one read by a token is that of the link.',
    tables: ['system.signature_requests', 'system.signature_signers', 'system.signature_subjects'],
  },
  {
    kind: 'signature',
    handler: 'src/infrastructure/database/signature-request-sign-with.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-017',
    reason:
      'By its caller: the signer whose link opened the session, inside the organisation of the request.',
    tables: ['system.signature_requests'],
  },

  // ── Stored files, behind the guard of `organization-files.ts` ─────────────────
  {
    kind: 'file',
    handler: 'src/infrastructure/storage/bytea-adapter.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason:
      'By its caller: `filesWithinOrganization` stands before every storage and asks whose file it is. A key of another organisation answers as one where nothing is stored.',
    tables: ['system.file_storage_bytea', 'system.file_storage_metadata'],
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/storage/bytea-list.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason:
      'By its caller, `filesWithinOrganization`, which leaves the files of others out of a list.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/storage/stored-object-identity.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason:
      'By its caller, `filesWithinOrganization`: which stored object a key names now, asked once the key is judged.',
    tables: ['system.file_storage_bytea', 'system.file_storage_metadata'],
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/storage/bytea-create-only.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason:
      'By its caller, `filesWithinOrganization`. It files the organisation of the target, and never replaces a file.',
    tables: ['system.file_storage_bytea', 'system.file_storage_metadata'],
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/storage/bytea-upload.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason:
      'By its caller, `filesWithinOrganization`. It files the organisation of the target, and cannot replace the file of another.',
    tables: ['system.file_storage_bytea', 'system.file_storage_metadata'],
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/storage/catalog-claim.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason:
      'By its caller, `filesWithinOrganization`. A key belongs to one file; the doors of an upload ask `storedFileHiddenFrom` first.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/storage/catalog-guards.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason:
      'By its caller, `filesWithinOrganization`: conditions beside the write of one catalogue row, by its key.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/storage/key-spelling-catalog.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-011',
    reason:
      'By its caller, `filesWithinOrganization`. A name is taken in every spelling of it; the doors of an upload ask `storedFileHiddenFrom` first.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'file',
    handler: 'src/infrastructure/database/table-queries/bucket-file-rule-condition.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-046',
    reason:
      'By its caller: `admin-bucket-files-repository-live.ts` adds the rule of the bucket after `ownedWithinReach`.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/storage/catalog-totals.ts',
    coverage: 'outside',
    reason:
      'One sum over the whole storage, against the limit the operator set. Nobody is told it.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/storage/owed-ledger.ts',
    coverage: 'matrix',
    criterion: 'API-ACCOUNT-ORGANIZATION-LIFECYCLE-038',
    reason:
      'What a storage has still to delete, each entry naming the organisation whose file it was. The erasure of one organisation counts its own (`owedKeysOf`) and is not over while one is left; everything else works on every entry of a storage, for the sweep and the commands of the operator, and answers no customer.',
    tables: ['system.owed_object_deletes'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/storage/owed-claims.ts',
    coverage: 'outside',
    reason:
      'Bytes still to remove after a delete already judged, by key, for the next try of the server. It answers nobody.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/storage/owed-delete-guard.ts',
    coverage: 'outside',
    reason:
      'Keeps a key from being used again while its bytes are still to be removed. It answers nobody.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/storage/owed-deletes.ts',
    coverage: 'outside',
    reason:
      'Removes the bytes of files whose delete was already judged, and forgets the mark. It answers nobody.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/storage/replace-hold.ts',
    coverage: 'matrix',
    criterion: 'API-ACCOUNT-ORGANIZATION-LIFECYCLE-039',
    reason:
      'The mark of a replacement under way: a key, a bucket, a storage and the organisation whose file is replaced, nothing of the person nor of the content. It answers nobody. The erasure of an organisation releases its old marks and counts the recent ones among the files left. One on a storage out of reach is named only once the records are gone: API-ACCOUNT-ORGANIZATION-LIFECYCLE-041.',
    tables: ['system.file_storage_metadata', 'system.replace_holds'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/storage/store-rekey.ts',
    coverage: 'outside',
    reason:
      'Run at start or by `sovrium storage moved`, when the operator moved her storage. It answers counts, to her.',
    tables: ['system.file_storage_metadata', 'system.owed_object_deletes', 'system.replace_holds'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/storage/local-store-preparation.ts',
    coverage: 'outside',
    reason:
      'Run at start: compares some keys with the folder, and names storages and counts to the operator.',
    tables: ['system.file_storage_metadata', 'system.owed_object_deletes', 'system.replace_holds'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/attachment-url-backfill.ts',
    coverage: 'outside',
    reason:
      'Run once at start: writes the bucket into an address a record already holds, and logs a count.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/storage-bucket-backfill.ts',
    coverage: 'outside',
    reason: 'Run once at start: writes the bucket of a file already stored, and logs a count.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/files-runs-may-give-back.ts',
    coverage: 'outside',
    reason:
      'Reads the journals of the runs of every organisation on purpose: a file one of them may put back on a record is not removed. It answers yes or no, before a delete, to nobody. The undo of a run also holds here the files it gives back, by the keys its own journal kept.',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/unnamed-file-removal.ts',
    coverage: 'outside',
    reason:
      'Removes one file a record let go, once nothing names it. A file the caller may not change (`changesFileOf`) is answered as one that is not stored, and what is answered reaches no reader (`table-repository-live.organizations.test.ts`).',
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/database/table-queries/query-helpers/file-reference-helpers.ts',
    coverage: 'outside',
    reason:
      'Reads the records of every organisation on purpose: a file still named by any of them is not removed. It answers yes or no, before a delete, to nobody.',
  },
  {
    kind: 'command-line',
    handler: 'src/infrastructure/filesystem/install-usage-reader-live.ts',
    coverage: 'outside',
    reason: 'What the whole installation takes, for `sovrium usage`, which only the operator runs.',
    tables: ['system.file_storage_metadata'],
  },
  {
    kind: 'maintenance',
    handler: 'src/infrastructure/process/instance-health-probe-live.ts',
    coverage: 'outside',
    reason: 'Asks the database whether it answers. It reads no row.',
    tables: ['system.file_storage_metadata'],
  },

  // ── Comments of a record ──────────────────────────────────────────────────────
  {
    kind: 'comments',
    handler: 'src/infrastructure/database/table-queries/query-helpers/comment-query-predicates.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    reason: 'Every condition holds `ownedOrNobodys`, on the organisation the comment carries.',
    tables: ['system.record_comments'],
  },
  {
    kind: 'comments',
    handler: 'src/infrastructure/database/table-queries/query-helpers/comment-auth-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    reason: 'Asked through the conditions of `comment-query-predicates.ts`.',
    tables: ['system.record_comments'],
  },
  {
    kind: 'comments',
    handler:
      'src/infrastructure/database/table-queries/query-helpers/comment-moderation-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    reason: 'Asked through the conditions of `comment-query-predicates.ts`.',
    tables: ['system.record_comments'],
  },
  {
    kind: 'comments',
    handler: 'src/infrastructure/database/table-queries/query-helpers/comment-summary-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    reason: 'Asked through the conditions of `comment-query-predicates.ts`.',
    tables: ['system.record_comments'],
  },
  {
    kind: 'read-state',
    handler:
      'src/infrastructure/database/table-queries/query-helpers/comment-read-state-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    reason: 'Her own mark, by her account, written once the record has opened for her.',
    tables: ['system.record_comments'],
  },
  {
    kind: 'comments',
    handler:
      'src/infrastructure/database/table-queries/query-helpers/comment-author-email-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    reason:
      'The people of a thread come through the conditions of `comment-query-predicates.ts`; the two reads by account are given one its caller has just judged.',
    tables: ['system.record_comments'],
  },
  {
    kind: 'comments',
    handler:
      'src/infrastructure/database/table-queries/query-helpers/comment-attachment-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    reason:
      'By its caller: `resolveGatedComment` finds the comment within reach and opens its record before a file of it is read.',
    tables: ['system.record_comment_attachments'],
  },
  {
    kind: 'comments',
    handler: 'src/infrastructure/database/table-queries/mutation-helpers/comment-insert.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-008',
    reason:
      'By its caller: the values `comment-queries.ts` hands over already carry the organisation of the record.',
    tables: ['system.record_comment_attachments', 'system.record_comments'],
  },
  {
    kind: 'comments',
    handler: 'src/infrastructure/database/table-queries/query-helpers/comment-row-transform.ts',
    coverage: 'outside',
    reason: 'Shapes a comment already read. It asks the database nothing.',
    tables: ['system.record_comments'],
  },

  // ── What was done to a record ─────────────────────────────────────────────────
  {
    kind: 'history',
    handler: 'src/infrastructure/database/record-activity-values-sql.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-049',
    reason:
      'By its caller: empties what the history says of the records a delete takes along, by their ids. Each delete, of one record or of several, asks first whether the record is one its caller may change; the retention, an erasure, an undone run and a seed judge first too.',
    tables: ['system.activity_logs', 'system.ai_tool_call_records', 'system.ai_tool_calls'],
  },
  {
    kind: 'activity-feed',
    handler: 'src/infrastructure/database/table-queries/activity-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-009',
    reason: 'Limited by `ownedAcrossTables`, on the organisation each entry carries.',
    tables: ['system.activity_logs'],
  },
  {
    kind: 'activity-feed',
    handler: 'src/infrastructure/database/table-queries/query-helpers/activity-log-helpers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-009',
    reason:
      'Every entry is filed with `organizationBesideRecord`, in the organisation of its record.',
    tables: ['system.activity_logs'],
  },
  {
    kind: 'activity-feed',
    handler: 'src/infrastructure/database/table-queries/logged-creator-fragment.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-033',
    reason:
      'By its caller: a condition `server-operator-fragment.ts` places inside a read already limited.',
    tables: ['system.activity_logs'],
  },
  {
    kind: 'records-list',
    handler: 'src/infrastructure/database/table-queries/server-operator-fragment.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-DOOR-033',
    reason:
      'Conditions inside a read already limited; a table it goes through is named by `tenantRelation`.',
    tables: ['system.activity_logs'],
  },

  // ── Records linked to a record ────────────────────────────────────────────────
  {
    kind: 'record-delete',
    handler: 'src/infrastructure/database/record-cascade-closure-sql.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-049',
    reason:
      'By its caller: follows, by id, the links that take a record away with another, and answers nobody. A delete asks it only once its own record is judged.',
  },
  {
    kind: 'record-delete',
    handler: 'src/infrastructure/database/record-link-tables-sql.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-058',
    reason:
      'By its caller: ends, by id, the links to several of the records a delete takes away, and answers nobody. A delete, of one record or of several, asks it only once its own records are judged; the retention passes what its table lets go.',
  },
  {
    kind: 'record-update',
    handler: 'src/infrastructure/database/table-queries/mutation-helpers/formulas-worked-out.ts',
    coverage: 'outside',
    reason:
      'Names the table for the types of its columns, to work a formula out on values the write already holds. It reads no record.',
  },
  {
    kind: 'linked-figures',
    handler: 'src/infrastructure/database/lookup/lookup-aggregate-source.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-007',
    reason:
      'By its caller: the source of a figure, to which both its callers add `ofSameOrganization`.',
  },
  {
    kind: 'linked-figures',
    handler: 'src/infrastructure/database/lookup/lookup-base-read.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-007',
    reason: 'Keeps to linked records of the same organisation, by `ofSameOrganization`.',
  },
  {
    kind: 'linked-figures',
    handler: 'src/infrastructure/database/lookup/lookup-computed-columns.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-007',
    reason: 'Keeps to linked records of the same organisation, by `ofSameOrganization`.',
  },
  {
    kind: 'linked-figures',
    handler: 'src/infrastructure/database/lookup/lookup-self-read.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-007',
    reason: 'Keeps to linked records of the same organisation, by `ofSameOrganization`.',
  },
  {
    kind: 'linked-figures',
    handler: 'src/infrastructure/database/lookup/lookup-window-columns.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-007',
    reason: 'Keeps to linked records of the same organisation, by `ofSameOrganization`.',
  },
  {
    kind: 'linked-figures',
    handler: 'src/infrastructure/database/lookup/lookup-view-generators.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-007',
    reason:
      'Writes the triggers of the view a table with linked figures is read through: a new row carries its organisation, and a change never names it.',
  },
  {
    kind: 'linked-figures',
    handler: 'src/infrastructure/database/lookup/lookup-view-triggers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-007',
    reason: 'By its caller: sends on, by id, a statement already limited on the view.',
  },
  {
    kind: 'linked-figures',
    handler: 'src/infrastructure/database/table-queries/query-helpers/lookup-read-mask.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-007',
    reason: 'The linked records are named by `tenantRelation`.',
  },
  {
    kind: 'link-target',
    handler: 'src/infrastructure/database/table-queries/mutation-helpers/many-to-many-helpers.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-006',
    reason:
      'Both ends of a link are kept within reach by `linkedWithinReach`; who holds a record is judged in `data-source-repository-live.ts` before it is told.',
  },
  {
    kind: 'read-model',
    handler: 'src/infrastructure/database/table-queries/read-model-query-sql.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-005',
    reason: 'Every table and link is named by the statement builder.',
  },

  // ── Searches, live updates, calendars and what leaves the app ─────────────────
  {
    kind: 'search',
    handler: 'src/infrastructure/database/repositories/command-search-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-012',
    reason:
      '`andWithinReach` on the read that answers; the favourites it puts first are hers, by `ownedOrNobodys`.',
    tables: ['system.user_favorites'],
  },
  {
    kind: 'search',
    handler: 'src/infrastructure/database/table-queries/query-helpers/word-search-fragments.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-012',
    reason: 'By its caller: a condition on the words of a record, inside a read already limited.',
  },
  {
    kind: 'live-updates',
    handler: 'src/infrastructure/realtime/session-liveness-queries.ts',
    coverage: 'outside',
    reason:
      'Which of the open connections still have a session or a key that works, by id, for the server to close the others. Whose records each carries is judged beside it, by `organizationHeldSince`: APP-TABLES-ORGANIZATION-ISOLATION-013 and APP-TABLES-ORGANIZATION-DOOR-026.',
    tables: ['auth.api_key'],
  },
  {
    kind: 'calendar-feed',
    handler:
      'src/infrastructure/database/repositories/tables/calendar-feed-token-repository-live.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-016',
    reason:
      'Hers are found by `ownedWhereFiled`. One opened by its secret address says itself which organisation it is of, and the records are read in that one.',
    tables: ['system.calendar_feed_tokens'],
  },
  {
    kind: 'organisation-life',
    handler: 'src/infrastructure/database/repositories/auth/organization-export-repository-live.ts',
    coverage: 'matrix',
    criterion: 'API-ACCOUNT-ORGANIZATION-LIFECYCLE-001',
    reason:
      'By its caller: `organization-export-records.ts` hands over the ids of a page of records it has just read within the organisation being exported, and asks for their comments, files and history. An erased organisation has none left to ask for: API-ACCOUNT-ORGANIZATION-LIFECYCLE-016.',
    tables: ['system.activity_logs', 'system.record_comment_attachments', 'system.record_comments'],
  },
  {
    kind: 'webhook',
    handler: 'src/infrastructure/webhooks/webhook-outbox-queries.ts',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ORGANIZATION-ISOLATION-018',
    reason:
      'Each message is filed with the organisation of its record, and the log is read by `ownedOrNobodys`.',
    tables: ['system.webhook_outbox', 'system.webhook_outbox_subjects'],
  },
]
