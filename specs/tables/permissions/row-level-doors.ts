/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The row-level door registry: every module that answers a records request
 * through the shared row-level guard, and where the proof that it answers a
 * hidden row as a missing one lives.
 *
 * Read by `row-level-door-matrix.spec.ts` (which drives every `matrix` row) and
 * by the door census gate, `scripts/drift/check-row-level-door-census.ts`.
 *
 * CONTRACT FOR THE CENSUS GATE
 * ----------------------------
 * - This file imports nothing, so a script may `import` it directly.
 * - `ROW_LEVEL_GATES` lists the shared gate modules a door is accounted
 *   against: the records guard and the business-rule gate. Another gate
 *   module joins as a new entry here, and the doors that import it as rows
 *   carrying that entry's `id` in `gate`.
 * - For each gate, every non-test `.ts` file under `src/` that imports the
 *   gate's `module` (an `import … from './row-level-guard'` or any path ending
 *   in that module's basename) appears in `ROW_LEVEL_DOORS` EXACTLY ONCE with
 *   that `gate` and its own repo-relative path as `handler`. The gate module
 *   itself and `*.test.ts` files are not doors.
 * - A row whose `handler` no longer imports its gate, or no longer exists, is
 *   stale and fails the census as an absent door does.
 * - `gate: 'outside'` rows are doors that judge row rules WITHOUT importing a
 *   listed gate (the MCP tools, page rendering, agent chat). They are listed
 *   so every road is written down; the census checks only that
 *   their `handler` exists.
 * - `coverage: 'matrix'` rows name the `criterion` whose step in the matrix
 *   spec's regression drives that door; the census may check that the id
 *   opens a `test.step` title there. `unit` and `deferred` rows carry a
 *   `reason` (and `criterion` stays unset).
 * - A gate may span several modules (`also`), count only the importers of some
 *   of a module's exports (`names`, each still declared there), and point its
 *   `matrix` rows at another spec (`matrixSpec`). The `table-read-verdict` gate
 *   does all three: its rows name steps of `password-read-grant.spec.ts`.
 */

/** One module a gate spans; with `names`, only an importer of those exports counts. */
export interface RowLevelGateSurface {
  /** Repo-relative path of the module. */
  readonly module: string
  /** The exports whose importers are doors; unset, every importer is. */
  readonly names?: readonly string[]
}

/** A shared gate module a records door is accounted against. */
export interface RowLevelGate extends RowLevelGateSurface {
  readonly id: 'row-level-guard' | 'business-rule-gate' | 'table-read-verdict' | 'outside-records'
  /** Further modules of the same gate: a door importing several is still one row. */
  readonly also?: readonly RowLevelGateSurface[]
  /** The spec whose `test.step` ids this gate's `matrix` rows name (the door matrix by default). */
  readonly matrixSpec?: string
}

export const ROW_LEVEL_GATES: readonly RowLevelGate[] = [
  { id: 'row-level-guard', module: 'src/presentation/api/tables/row-level-guard.ts' },
  {
    id: 'business-rule-gate',
    module: 'src/application/use-cases/tables/permissions/business-rule-gate.ts',
  },
  // The table read verdict (DEC-1540 A1 point 5, A3 point 2): every door asks it
  // with the caller's real signed-in state and the request's unlocks, so a
  // table's `readPassword` reaches the door. A module asking a bare evaluator
  // instead refuses the password reader, and says so in its row.
  {
    id: 'table-read-verdict',
    module: 'src/domain/models/app/auth/table-read-grant-service.ts',
    also: [
      { module: 'src/domain/models/app/auth/read-password-grant-service.ts' },
      {
        module: 'src/domain/models/app/auth/permission-evaluator-service.ts',
        names: ['hasReadPermissionForRoles', 'hasReadPermissionForCaller'],
      },
    ],
    matrixSpec: 'specs/tables/permissions/password-read-grant.spec.ts',
  },
  // The outside records programs: a table whose rows live in an outside
  // database answers through these five programs (list, read, update, delete,
  // create), each judged by the outside permission compiler
  // (`outside-query-authorisation.ts`) before a statement leaves the engine.
  // The compiler is the verdict of these doors, so they map no verb verdict of
  // the stored-records guard. The personal-data programs (export, erasure) of
  // the same tables are not accounted here.
  {
    id: 'outside-records',
    module: 'src/application/use-cases/tables/outside-record-programs.ts',
    matrixSpec: 'specs/tables/external-sources.spec.ts',
  },
] as const

/** What a door does with a record. */
export type RowLevelDoorKind =
  | 'records-list'
  | 'record-read'
  | 'aggregate'
  | 'view-records'
  | 'csv-export'
  | 'table-gate'
  | 'record-create'
  | 'record-update'
  | 'record-delete'
  | 'record-restore'
  | 'batch-write'
  | 'bulk-form'
  | 'upsert'
  | 'import'
  | 'unique-conflict'
  | 'attached-record'
  | 'comments'
  | 'read-state'
  | 'record-button'
  | 'activity-feed'
  | 'link-preview'
  | 'record-call'
  | 'realtime'
  | 'write-receipt'
  | 'presence'
  | 'mcp'
  | 'page-render'
  | 'agent-chat'
  | 'command-search'
  | 'record-signature'
  | 'table-list'
  | 'password-unlock'
  | 'boot-check'
  | 'form-submit'
  | 'calendar-feed'
  | 'automation'
  | 'approvals'
  | 'email-export'
  | 'link-target'
  | 'agent-config'
  | 'read-plan'
  | 'database-function'
  | 'outside-records'

/** Where the proof that the door hides what the list hides lives. */
export type RowLevelDoorCoverage = 'matrix' | 'unit' | 'deferred'

export interface RowLevelDoor {
  readonly kind: RowLevelDoorKind
  /** Repo-relative path of the module, under `src/`. */
  readonly handler: string
  /** The gate it is accounted against, or `outside` for a door that judges rows on its own. */
  readonly gate: RowLevelGate['id'] | 'outside'
  readonly coverage: RowLevelDoorCoverage
  /** The matrix criterion whose regression step drives this door (`matrix` rows). */
  readonly criterion?: string
  /** Why the door is not driven by the matrix (`unit` and `deferred` rows). */
  readonly reason?: string
}

const TABLES = 'src/presentation/api/tables'
const TABLE_USE_CASES = 'src/application/use-cases/tables'

export const ROW_LEVEL_DOORS: readonly RowLevelDoor[] = [
  // ── Reads ────────────────────────────────────────────────────────────────
  {
    kind: 'records-list',
    handler: `${TABLES}/row-level-read-helpers.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-001',
  },
  {
    kind: 'table-gate',
    handler: `${TABLES}/readable-table-gate.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-001',
  },
  {
    kind: 'record-read',
    handler: `${TABLES}/record-read-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-002',
  },
  {
    kind: 'aggregate',
    handler: `${TABLES}/aggregate-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-003',
  },
  {
    kind: 'view-records',
    handler: `${TABLES}/view-records-handler.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-004',
  },
  {
    kind: 'aggregate',
    handler: `${TABLES}/aggregate-view-read.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-027',
  },
  {
    kind: 'view-records',
    handler: `${TABLES}/table-read-caller.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-004',
  },
  {
    kind: 'table-gate',
    handler: `${TABLES}/table-read-gate.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-004',
  },
  {
    kind: 'csv-export',
    handler: `${TABLES}/export-read.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-005',
  },
  {
    kind: 'csv-export',
    handler: `${TABLES}/table-routes.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-005',
  },

  // ── Single-record writes ─────────────────────────────────────────────────
  {
    kind: 'record-update',
    handler: `${TABLES}/record-write-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-007',
  },
  {
    kind: 'record-update',
    handler: `${TABLES}/record-write-gates.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-007',
  },
  {
    kind: 'record-create',
    handler: `${TABLES}/record-duplicate-handler.ts`,
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason:
      'Duplicates a record through the single read gate (checkGetReadGate + readRuleAdmits on the stored row) and the create gates; a source a row rule hides answers exactly the missing one 404, which specs/records-api/crud-operations/duplicate-a-record.spec.ts asserts (API-TABLES-RECORDS-DUPLICATE-004), and child rows are listed through buildListFilter as the list is.',
  },
  {
    kind: 'record-create',
    handler: `${TABLES}/record-template-create.ts`,
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason:
      "Creates a record from a template through the create gates the single create runs on the record itself (checkCreateGate + checkCreatePredicate, and checkGetReadGate on the echo); each child table is held to checkCreateGate, and each child record to its table's checkCreatePredicate, so a child table the caller may not create in, or a child its row-level create rule refuses her, answers the missing one 404, which specs/tables/record-templates.spec.ts asserts (API-TABLES-RECORD-TEMPLATES-004, API-TABLES-RECORD-TEMPLATES-010).",
  },
  {
    kind: 'record-delete',
    handler: `${TABLES}/record-delete-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-008',
  },
  {
    kind: 'record-delete',
    handler: `${TABLES}/record-delete-gate.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-008',
  },

  // ── Many-record writes ───────────────────────────────────────────────────
  {
    kind: 'batch-write',
    handler: `${TABLES}/batch-routes.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-010',
  },
  {
    kind: 'batch-write',
    handler: `${TABLES}/batch-write-guards.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-010',
  },
  {
    kind: 'bulk-form',
    handler: `${TABLES}/bulk-form-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-012',
  },
  {
    kind: 'upsert',
    handler: `${TABLES}/upsert-row-gate.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-013',
  },
  {
    kind: 'upsert',
    handler: `${TABLES}/upsert-helpers.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-013',
  },
  {
    kind: 'import',
    handler: `${TABLES}/record-import-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-014',
  },
  {
    // Judges the caller's row read rule itself (`resolveRowRuleCaller`), and is
    // asked by the records API's mask (`unique-conflict-mask.ts`) and the AI chat.
    kind: 'unique-conflict',
    handler: `${TABLE_USE_CASES}/unique-conflict-caller.ts`,
    gate: 'outside',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-015',
  },

  // ── Doors attached to one record ─────────────────────────────────────────
  {
    kind: 'attached-record',
    handler: `${TABLES}/record-read-gate.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-016',
  },
  {
    kind: 'comments',
    handler: `${TABLES}/comment-handler-shared.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-017',
  },
  {
    kind: 'read-state',
    handler: `${TABLES}/read-state-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-018',
  },
  {
    kind: 'record-signature',
    handler: `${TABLES}/record-signature-handler.ts`,
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason:
      'Signs one signature field through the same update gates the single update runs (guardForTable + updateGates, driven by the matrix for PATCH); a hidden row answers the missing one 404, which specs/pages/form-controls/signature-pad.spec.ts asserts for a field the caller may not write.',
  },
  {
    kind: 'record-update',
    handler: `${TABLES}/cell-colors-write-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason:
      'Sets hand colours through the same update gates the single update runs (guardForTable + updateGates, driven by the matrix for PATCH), for each record a colour-only batch names; a hidden row answers the missing one 404 and stores no colour, which specs/tables/views/color-scales-and-hand-colors.spec.ts asserts for a row the write rule keeps from the writer.',
  },
  {
    kind: 'record-update',
    handler: `${TABLES}/sheet-operations-handler.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-026',
  },
  {
    kind: 'record-update',
    handler: `${TABLES}/proposal-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason:
      'Asks for and dismisses the proposals of a reviewed AI field on 1 to 100 records named in the body. Each id is first resolved to its live row under guardForTable and the update gates (updateGates), and the request also needs read on the field and every source and write on the field; a missing, trashed or malformed id, or one the row rule hides, answers 404 for the whole request before any model call. specs/tables/field-types/ai/ai-review.spec.ts asserts it (APP-TABLES-FIELD-AI-REVIEW-005, APP-TABLES-FIELD-AI-REVIEW-014, and APP-TABLES-FIELD-AI-REVIEW-018 for the row rule).',
  },
  {
    kind: 'record-button',
    handler: `${TABLES}/record-button-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-019',
  },
  {
    kind: 'activity-feed',
    handler: `${TABLES}/activity-table-plan.ts`,
    gate: 'row-level-guard',
    coverage: 'matrix',
    criterion: 'APP-TABLES-ROW-LEVEL-DOOR-020',
  },
  {
    kind: 'link-preview',
    handler: `${TABLES}/link-preview-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason:
      'Answers only for a table a page declares a link-preview component on; it reads the record through the single read gate (checkGetReadGate + readRuleAdmits) the matrix drives in -002.',
  },
  {
    kind: 'record-call',
    handler: `${TABLES}/record-call-handler.ts`,
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason:
      "Answers only while VIDEO_ROOM_URL names a video service and the field is a call button; it reads the record through the single read gate (checkGetReadGate + readRuleAdmits) the matrix drives in -002, and the approvals list of a record reads it through this module's same helper. specs/automations/connections/office-suites.spec.ts asserts the 404 for a record the caller may not read and one that does not exist.",
  },

  // ── Streams ──────────────────────────────────────────────────────────────
  {
    kind: 'realtime',
    handler: `${TABLES}/subscription-grant.ts`,
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason:
      'A server-sent-event or WebSocket stream, not a request with one answer; its row filtering is driven by specs/records-api/real-time-subscriptions/subscription-filtering.spec.ts.',
  },
  {
    // Reaches the guard through subscription-grant.ts (subscriptionGrantOf, resolveCaller), not by
    // importing it, so the row stands `outside` the gate.
    kind: 'write-receipt',
    handler: `${TABLES}/write-receipt-judges.ts`,
    gate: 'outside',
    coverage: 'deferred',
    reason:
      'Names in a write answer’s X-Sovrium-Wrote header the ids of the rows a write touched that the caller may read, judged by the row read rule as realtime judges a subscriber; not a request that answers a record, so there is no missing-record answer to compare. Its row rule is driven by specs/pages/data-loading/write-refresh.spec.ts (API-TABLES-WRITE-RECEIPT-006: a row hidden before and after gives no id, and a table with no visible written row is left out; -005, -007, -014: tables and visitors).',
  },
  {
    kind: 'presence',
    handler: `${TABLES}/presence-record-gate.ts`,
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason:
      'Gates a record page’s presence channel over a WebSocket, keyed off a page’s single-record binding; no request/answer door to compare with a missing record.',
  },

  // ── Doors that judge row rules outside the records guard ─────────────────
  {
    kind: 'mcp',
    handler: 'src/presentation/api/mcp/caller-row-context.ts',
    gate: 'outside',
    coverage: 'deferred',
    reason:
      'The MCP record tools judge rules through their own context; driven by specs/ai/mcp/server-rbac.spec.ts (APP-AI-MCP-RBAC-014, -015). MCP_ENABLED is latched at boot, so a matrix step would need a spawned boot of its own.',
  },
  {
    kind: 'mcp',
    handler: 'src/presentation/api/mcp/row-level-write-gate.ts',
    gate: 'outside',
    coverage: 'deferred',
    reason:
      'The MCP update and delete tools; driven by specs/ai/mcp/server-rbac.spec.ts (APP-AI-MCP-RBAC-014 to -017).',
  },
  {
    kind: 'page-render',
    handler: 'src/presentation/render/resolve/record-read-gate.ts',
    gate: 'outside',
    coverage: 'deferred',
    reason: 'Server-rendered record pages judge the read rule themselves, as the page is drawn.',
  },
  {
    kind: 'agent-chat',
    handler: 'src/presentation/api/agents/chat-read-scope.ts',
    gate: 'outside',
    coverage: 'deferred',
    reason: 'An agent chat’s record reads are scoped here, by the read rule of whoever asks.',
  },
  {
    kind: 'command-search',
    handler: 'src/application/use-cases/search/record-search-scope.ts',
    gate: 'outside',
    coverage: 'deferred',
    reason:
      'The command palette’s record search is scoped here, by the read rule of whoever searches.',
  },
  // ── Doors accounted against the business-rule gate ───────────────────────
  // The rules gate is called by the application write orchestrations, which
  // every write road converges on (records API, forms, import, MCP, AI chat,
  // automations), so its doors are those orchestrations, not the API modules.
  // The matrix drives the row-level guard only; each row names the
  // business-rules spec that drives its door.
  {
    kind: 'record-create',
    handler: `${TABLE_USE_CASES}/record-create-orchestration.ts`,
    gate: 'business-rule-gate',
    coverage: 'deferred',
    reason:
      'Judges the rules on a single create; driven by specs/tables/business-rules/validate-rules.spec.ts (APP-TABLES-RULES-016, -018) and transition-rules.spec.ts (APP-TABLES-RULES-013), not by this row-level matrix.',
  },
  {
    kind: 'record-create',
    handler: 'src/application/use-cases/auth/organization-opening-record.ts',
    gate: 'business-rule-gate',
    coverage: 'deferred',
    reason:
      'Judges the rules on the record given with a new organisation, before the organisation or the record is written; driven by specs/authentication/tenant-organizations.spec.ts (API-AUTH-TENANT-ORGANIZATIONS-033), not by this row-level matrix.',
  },
  {
    kind: 'record-update',
    handler: `${TABLE_USE_CASES}/record-update-orchestration.ts`,
    gate: 'business-rule-gate',
    coverage: 'deferred',
    reason:
      'Judges the rules on a single update; driven by specs/tables/business-rules/lock-rules.spec.ts (APP-TABLES-RULES-001 to -008), not by this row-level matrix.',
  },
  {
    kind: 'record-delete',
    handler: `${TABLE_USE_CASES}/record-delete-orchestration.ts`,
    gate: 'business-rule-gate',
    coverage: 'deferred',
    reason:
      'Judges a delete lock on a single delete; driven by specs/tables/business-rules/lock-rules.spec.ts (APP-TABLES-RULES-004), not by this row-level matrix.',
  },
  {
    kind: 'record-restore',
    handler: `${TABLE_USE_CASES}/record-restore-orchestration.ts`,
    gate: 'business-rule-gate',
    coverage: 'deferred',
    reason:
      'Judges a delete lock and the update validations on a single restore, after the route has answered a hidden row 404; driven by specs/tables/business-rules/lock-rules.spec.ts (APP-TABLES-RULES-044) and validate-rules.spec.ts (APP-TABLES-RULES-045), not by this row-level matrix.',
  },
  {
    kind: 'record-update',
    handler: `${TABLE_USE_CASES}/cell-colors-programs.ts`,
    gate: 'business-rule-gate',
    coverage: 'deferred',
    reason:
      'Judges the record-state locks on colours set by hand, each colour as a write of its field, after the route has answered a record the writer may not update as a field write there; driven by specs/tables/views/color-scales-and-hand-colors.spec.ts (APP-TABLES-VIEW-COLOURS-017, -018), not by this row-level matrix.',
  },
  {
    kind: 'record-update',
    handler: `${TABLES}/record-version-handlers.ts`,
    gate: 'row-level-guard',
    coverage: 'deferred',
    reason:
      "Restores or names a version of a record behind the record's own read gate (checkRecordReadGate) and the update gates (updateGates, with no change and then with the restore's change), every refusal funnelled into the missing-record 404; specs/records-api/record-history/record-versions-restored-and-named.spec.ts asserts that a record the row rule hides answers exactly the missing one 404 (API-TABLES-RECORDS-VERSIONS-003), not this row-level matrix.",
  },
  {
    kind: 'batch-write',
    handler: `${TABLE_USE_CASES}/batch-business-rules.ts`,
    gate: 'business-rule-gate',
    coverage: 'deferred',
    reason:
      'Judges the rules for batch create, update, delete and upsert (called by record-batch-orchestration.ts); driven by specs/tables/business-rules/write-paths.spec.ts (APP-TABLES-RULES-023, -024), not by this row-level matrix.',
  },

  // ── Doors accounted against the table read verdict ───────────────────────
  // Each asks the one read verdict, so a table's `readPassword` reaches it, and a
  // `matrix` row names the password-grant step that drives it. A `deferred` row
  // asks a bare evaluator and fails closed: it refuses the password reader.
  // The records API asks the verdict through the verb verdicts.
  {
    kind: 'records-list',
    handler: 'src/application/use-cases/tables/permissions/authorize-record-verbs.ts',
    gate: 'table-read-verdict',
    coverage: 'matrix',
    criterion: 'APP-TABLES-PASSWORD-READ-002',
  },
  // Reads the unlocks a page password set into the request.
  {
    kind: 'password-unlock',
    handler: 'src/presentation/api/middleware/read-password-unlocks.ts',
    gate: 'table-read-verdict',
    coverage: 'matrix',
    criterion: 'APP-TABLES-PASSWORD-READ-002',
  },
  // Pages: a visitor by the visitor verdict, an account by her roles (A3 point 2).
  {
    kind: 'read-plan',
    handler: 'src/domain/models/app/tables/read-access-plan-service.ts',
    gate: 'table-read-verdict',
    coverage: 'matrix',
    criterion: 'APP-TABLES-PASSWORD-READ-003',
  },
  // Server-rendered pages and hosted forms ask the verdict through the caller-record gate.
  {
    kind: 'page-render',
    handler: 'src/domain/models/app/tables/caller-record-gate-service.ts',
    gate: 'table-read-verdict',
    coverage: 'matrix',
    criterion: 'APP-TABLES-PASSWORD-READ-003',
  },
  {
    kind: 'page-render',
    handler: 'src/domain/models/app/tables/views/view-grant-service.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `Reads no row: decides only which views' field names a page may name for its reader, a view without a grant of its own judged by its table's read verdict; the rows are read through the view records route, whose own gate judges them. It asks the verdict without the request's unlocks, so it fails closed: a reader who unlocked a table's password has no field of that table's inheriting views named in her page. Roles and visitors are held end to end by APP-PAGES-DATATABLE-VIEWBIND-001, the verdict by view-grant-service.test.ts.`,
  },
  // The export question beside the verdict.
  {
    kind: 'csv-export',
    handler: 'src/presentation/api/tables/export-read.ts',
    gate: 'table-read-verdict',
    coverage: 'matrix',
    criterion: 'APP-TABLES-PASSWORD-READ-011',
  },
  // One customer organisation as one ZIP, for its owner or the operator.
  {
    kind: 'csv-export',
    handler: 'src/application/use-cases/auth/organization-export-records.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `Judges each table by the read verdict and the export question as the owner herself, then reads its pages through the records program, which applies her row rules. The request carries no unlock, so it fails closed: a table only a password opens is not in the archive. The archive is held end to end by API-ACCOUNT-ORGANIZATION-LIFECYCLE-001.`,
  },
  // What an unlock opened is never stored and varies with the cookie.
  {
    kind: 'csv-export',
    handler: 'src/presentation/api/middleware/read-password-cache-headers.ts',
    gate: 'table-read-verdict',
    coverage: 'matrix',
    criterion: 'APP-TABLES-PASSWORD-READ-011',
  },
  // Which tables a record search may read for one reader: the palette, the
  // grouped search endpoint and the records search box on the page all ask this
  // one predicate (`recordSearchTableOpen`), which asks the table read verdict
  // with the reader's roles (assignment roles where the table has row rules) or,
  // for a visitor, the read passwords she typed. `record-search-scope.ts` calls
  // it and imports no gate itself, so the door is accounted here. The page side
  // (only the tables she may read are named) is pinned by APP-SEARCH-GROUPED-002
  // and -008 in specs/pages/search/index/search-several-tables-grouped-by-table.spec.ts.
  {
    kind: 'command-search',
    handler: 'src/domain/models/app/pages/record-search-box-service.ts',
    gate: 'table-read-verdict',
    coverage: 'matrix',
    criterion: 'APP-TABLES-PASSWORD-READ-009',
  },
  // The 12-character floor of a table password at start.
  {
    kind: 'boot-check',
    handler: 'src/application/use-cases/server/validate-boot-environment.ts',
    gate: 'table-read-verdict',
    coverage: 'matrix',
    criterion: 'APP-TABLES-PASSWORD-READ-013',
  },
  {
    kind: 'table-list',
    handler: 'src/application/use-cases/tables/table-operations.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason:
      'Asks the verdict (tableReadAdmits) for the table list, the table definition and the views without a grant of their own.',
  },
  {
    kind: 'form-submit',
    handler: 'src/application/use-cases/forms/submit-form-taken-value.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. A form answers a taken value according to who submits it, so a visitor holding the unlock is answered as any visitor: the field's takenMessage, or the form's generic refusal (DEC-1540 A4 point 1).`,
  },
  {
    kind: 'calendar-feed',
    handler: 'src/application/use-cases/tables/calendar-feed.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. The calendar feed of a table: its address is minted by a signed-in reader and fetched by a calendar application that carries no cookie, so like the RSS feed it never takes the unlock (DEC-1540 A4 point 1).`,
  },
  {
    kind: 'calendar-feed',
    handler: 'src/domain/models/app/tables/calendar-feed-service.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. Draws a page's subscribe button only for a signed-in person who may hold the table's feed; the press mints through the address route, whose own check answers every other caller.`,
  },
  {
    kind: 'comments',
    handler: 'src/application/use-cases/tables/comment-mention-picker-programs.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. Mentions need a signed-in commenter.`,
  },
  {
    kind: 'comments',
    handler: 'src/domain/models/app/tables/comment-readers-service.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: the comment audience (mentions, recipients, the comment gate, an automation comment step acting as a person) asks the bare evaluator, not the verdict. Mentions need a signed-in commenter, and an automation comments as its run-as account, never as a visitor.`,
  },
  {
    kind: 'comments',
    handler: 'src/domain/models/app/tables/comment-rights-service.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: the comments API's post rule and a page's comment box (who may read a table's comments and who may post in them) ask the bare evaluator, not the verdict, as the comment gate does. Reading a thread needs a session, as the comment handler's row says, and posting is a write, which the password never grants. The role rule itself is held by APP-PAGES-COMMENTS-049 to -051.`,
  },
  {
    kind: 'link-target',
    handler: 'src/application/use-cases/tables/link-key-admission.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. A link written to another table is a write, which the password never grants.`,
  },
  {
    kind: 'link-target',
    handler: 'src/application/use-cases/tables/offered-records-scope.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict, and the write gate. The records a link's selection offers (\`offeredFor\`) are answered only to a caller who may write the link, which the password never grants.`,
  },
  {
    kind: 'record-read',
    handler: 'src/application/use-cases/tables/permissions/caller-read-authority.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. The caller-aware evaluator, which leaves the password out.`,
  },
  {
    kind: 'agent-config',
    handler: 'src/domain/models/app/agents/agent-gate-validation.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. An agent reads with a session (A1 point 2).`,
  },
  {
    kind: 'read-plan',
    handler: 'src/domain/models/app/tables/read-audience-service.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. Computes which roles, or a visitor without the unlock, read a table, for files that are the same for everyone who receives them, so the password reader is no audience of them (DEC-1540 A4 point 1).`,
  },
  {
    kind: 'record-read',
    handler: 'src/domain/models/app/tables/record-access-service.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. Record access for each role and each named person, drawn in the console's Permissions tab; a visitor holding the unlock is neither (DEC-1540 A4 point 1).`,
  },
  {
    kind: 'record-read',
    handler: 'src/domain/models/app/tables/related-field-read-service.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. A related table read through a link field: a record of another table is answered alike to every visitor of that table, so the values it shows through a link are those a visitor without the unlock may read (DEC-1540 A4 point 1).`,
  },
  {
    kind: 'automation',
    handler: 'src/application/use-cases/automations/run-record-reach.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. An automation run reaches records as its run-as account.`,
  },
  {
    kind: 'mcp',
    handler: 'src/presentation/api/runtime/table-tool-authority.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. It is the one table judgement of the MCP tools, whose read tools admit only a session (A1 point 2), and of the OAuth consent screen, which names exactly the tables whose tools the signed-in account is offered (its list's row admission included) and reads no record; the screen needs a session, so a password reader never reaches it.`,
  },
  {
    kind: 'comments',
    handler: 'src/presentation/api/tables/comment-handler-shared.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. A comment thread needs a session.`,
  },
  {
    kind: 'read-state',
    handler: 'src/presentation/api/tables/read-state-handlers.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. Read state belongs to an account.`,
  },
  {
    kind: 'import',
    handler: 'src/presentation/api/tables/record-import-handlers.ts',
    gate: 'table-read-verdict',
    coverage: 'matrix',
    criterion: 'APP-TABLES-PASSWORD-READ-016',
  },
  // The Import button of a page, and the tables its links name: closed to the
  // password reader as the road above is.
  {
    kind: 'import',
    handler: 'src/presentation/render/resolve/open-import-gate.ts',
    gate: 'table-read-verdict',
    coverage: 'matrix',
    criterion: 'APP-TABLES-PASSWORD-READ-016',
  },
  {
    kind: 'record-read',
    handler: 'src/presentation/api/tables/record-read-handlers.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. The history of a record stays closed to a visitor (APP-TABLES-PASSWORD-READ-007).`,
  },
  {
    kind: 'approvals',
    handler: 'src/presentation/api/tables/table-approvals-handler.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. Approvals belong to an account.`,
  },
  {
    kind: 'agent-chat',
    handler: 'src/presentation/render/resolve/open-ai-action-gate.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. Draws a page's AI summary and drafts buttons only for a signed-in person, never on a page a password opened; their routes answer 404 before anything without a session, and the summary reads the export as that account, never with the page's unlocks.`,
  },
  {
    kind: 'email-export',
    handler: 'src/presentation/render/resolve/open-email-export-gate.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. The gate of an export sent by email: the file goes to the caller's account address, and a visitor has none (DEC-1540 A4 point 1).`,
  },
  {
    kind: 'page-render',
    handler: 'src/presentation/render/resolve/reader-field-judge.ts',
    gate: 'table-read-verdict',
    coverage: 'unit',
    reason: `Reads no row: judges from the declarations which filters and which steps writing a field a page draws for its reader. The records are read under the page's own read gate and the records routes, and a step's write is answered by its route, each judging her. The filters hand it the table passwords she typed. A step is offered on a table that declares a password, and the route answering the press judges her. reader-field-judge.test.ts pins the table's read grant, a share, and a password typed, another table's, none and unknown.`,
  },
  {
    kind: 'csv-export',
    handler: 'src/presentation/render/resolve/open-print-gate.ts',
    gate: 'table-read-verdict',
    coverage: 'deferred',
    reason: `refuses the password reader: asks the bare evaluator, not the verdict. Draws a page's print button only for a signed-in person; the print document it links to is read through the export download's own gate (readExportRows), which answers every other caller.`,
  },

  {
    kind: 'database-function',
    handler: 'src/domain/models/app/tables/function-reach-service.ts',
    gate: 'table-read-verdict',
    coverage: 'unit',
    reason: `The tables a database function's role reads through views: a table only when the verdict admits the app role alone (no group, no unlock) and no row rule binds it, so the database never shows a function a row the records list would hide from that role. function-reach-service.test.ts pins the verdict and the row rule; specs/tables/table-advanced/database-functions.spec.ts (APP-TABLES-DATABASE-FUNCTIONS-004) proves a row-ruled table answers the function nothing.`,
  },

  // ── Doors of an outside table, accounted against its records programs ────
  // One module answers the five records doors of an outside table: the list
  // (-001), a record, an update (-004), a delete, and a create (-020, a refused
  // create never reveals a hidden row); -003 drives the verdict before the
  // source for all of them.
  {
    kind: 'outside-records',
    handler: 'src/presentation/api/tables/outside-table-routes.ts',
    gate: 'outside-records',
    coverage: 'matrix',
    criterion: 'API-TABLES-EXTERNAL-SOURCES-003',
  },
  {
    kind: 'page-render',
    handler: 'src/presentation/api/pages/outside-page-reader.ts',
    gate: 'outside-records',
    coverage: 'matrix',
    criterion: 'API-TABLES-EXTERNAL-SOURCES-023',
  },
] as const
