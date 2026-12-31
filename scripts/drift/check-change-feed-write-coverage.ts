/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Change Feed Write Coverage — census of writes to user tables that move no
 * write generation, enforcing while {@link ENFORCING} is set.
 *
 * WHY
 * ---
 * A read cache keyed by write generations is only as good as the writers that
 * move them: a row written where nothing moves its table's generation leaves a
 * cached answer stale with nothing to say so. The record write road is already
 * shut at two layers (`eslint/record-writes.config.ts`: the raw write programs
 * and the repository write methods), and every program on it runs inside the
 * announcing scope (`announceRecordWrites`, in
 * `src/application/use-cases/tables/record-change-announcement.ts`), which
 * bumps. What that road cannot see is SQL written by hand against a user table
 * outside it: a retention sweep, a reset, a purge, a backfill. This census
 * finds those.
 *
 * WHAT IT COUNTS
 * --------------
 * 1. **User-table writers.** A non-test `src/` file holding an `INSERT INTO`,
 *    `UPDATE` or `DELETE FROM` whose target is a user table's identifier built
 *    at run time: `${tableIdentifier(…)}`, `${tenantTarget(…)}` (the builder of a
 *    caller's statements) or `${sql.identifier(<a variable>)}`.
 *    A system or auth table (`systemTableRef`, `authTableRef`, a quoted name)
 *    is not a user table and is not counted. A call of a link-table writer
 *    (`writeManyToManyLinksInTransaction`, `removeManyToManyLinksInTransaction`)
 *    counts the same: a record's links are part of the record, so the module
 *    that calls one writes the source table. Each writer is then:
 *    - **announced**: the file reports its rows itself (`reportCommittedRows`,
 *      `logCommittedRowChanges`, `publishRecordChange`, `announceRecordWrites`);
 *    - **moves the generation**: the file moves its tables' write generation
 *      itself and publishes nothing (`bumpWriteGenerations`,
 *      `WriteGenerations.bump`) — what an erasure or a backfill does by design —
 *      or calls a function that a module of {@link GENERATION_WRAPPER_MODULES}
 *      exports and that moves the generation, resolved through the import and
 *      not by name (the erasure calls `announceErasedTables`, exported by
 *      `account-purge-generations.ts`; derived in the sibling
 *      `check-change-feed-write-coverage-movers.ts`). A rename of
 *      that function therefore changes nothing here; a call that reaches it
 *      only through a barrel `index.ts` is not followed and reads as not moving
 *      the generation, which fails closed;
 *    - **behind a covering module**: a module that announces or moves the
 *      generation reaches it through its imports, static or `import()`,
 *      without passing through a composition root ({@link COMPOSITION_ROOT_DIR});
 *    - **covered by its caller**: a row of {@link WRITER_EXCEPTIONS} names the
 *      module that announces for it across a port (an application use-case
 *      calls the repository that holds the SQL, so no import joins them), and
 *      that module is checked to announce or move the generation;
 *    - **exempt**: a row of {@link WRITER_EXCEPTIONS} with a reason and no
 *      caller: the writer runs only in another process, where the cache's
 *      cross-process rule covers it, not a generation this process moves;
 *    - **unannounced**: none of these. These are the census.
 *    A row of the exception map is itself checked: a file that is gone, that
 *    no longer writes a user table, or that is now covered on its own (it
 *    announces or moves the generation itself) is a STALE row and fails the
 *    check in every mode, like a broken instrument.
 * 2. **Publishers of a record change, and whether each bumps the generation.**
 *    A module that calls `publishRecordChange(s)` or announces through
 *    `RecordChangeFeed` is a publisher; one that does not bump leaves every
 *    cached read of that table stale while the live views update. The
 *    publishing point and the feed's live layer are transports
 *    ({@link PUBLISH_TRANSPORTS}).
 * 3. **Write routes reaching an unannounced writer** within
 *    {@link ROUTE_REACH_HOPS} import hops (barrel `index.ts` files not
 *    followed). An import is reach, not a call.
 * 4. **The blind spots, measured.** A write whose target is interpolated by
 *    variable (`DELETE FROM ${ref}`) is not classified by the patterns above;
 *    every module holding one is listed in {@link VARIABLE_TARGET_REVIEWED} with
 *    the table it writes, and a module that is not is a finding. A Drizzle
 *    builder write (`.insert(table)`) needs a table object, and a user table
 *    would need one built at run time (`pgTable(<a variable>, …)`): those are
 *    counted, and there are none. Dynamic `import()` is followed (item 1).
 *
 * 5. **The paths of a write, not only its file.** A file that reports its rows
 *    can still hold a road that does not. Every function running an outbox
 *    helper (`tryTransactionWithOutbox`, `withOutboxTransaction`) is read for a
 *    `return` between the commit and the report, a report under a condition, no
 *    report at all, and a `changesOf` that answers `[]`; the last two kinds
 *    pass only as a reviewed row naming the exact condition. Rules, review map
 *    and what a syntactic read cannot see: the sibling
 *    `check-change-feed-write-coverage-paths.ts`.
 *
 * NOT COVERED: an identifier built in another module and interpolated here is
 * listed, not traced (the review row says which table it is); whether a
 * reached writer is CALLED by the module that reaches it, which can hide a
 * real gap; a writer whose SQL is assembled from fragments no pattern above
 * reads.
 *
 * ENFORCING ({@link ENFORCING}): an unannounced writer, a publisher that does
 * not bump, an unreviewed variable target, a run-time Drizzle table or an
 * unreviewed path finding fails the check. ON (ADR-070). In both modes a
 * broken instrument FAILS: the corpus floor, the canaries and a stale exception
 * or review row.
 *
 * Skip flag: `--skip-change-feed-write-coverage`.
 */

import { readFileSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { assertFloor, censusLine } from '../lib/drift/floors'
import { REPO_ROOT, walkSync } from '../lib/drift/walk'
import { toPosixPath } from '../lib/posix-path'
import { resolveImportSpecifier } from '../lib/ts-ast-reader'
import {
  coverageCanaryCensus,
  runCoverageCanaries,
} from './check-change-feed-write-coverage-canaries'
import {
  bumpingExports,
  bumpsGeneration,
  generationMovers,
} from './check-change-feed-write-coverage-movers'
import {
  describePathFinding,
  pathCensusOf,
  scanPaths,
  type PathCensus,
} from './check-change-feed-write-coverage-paths'
import type { DriftOutcome } from '../lib/drift-types'

const CHECK = 'Change Feed Write Coverage'

/**
 * Whether the census fails on what it counts. The read-set cache relies on it
 * (ADR-070); `--report-only` on the command line reads the census without failing.
 */
export const ENFORCING = true

/** A write statement whose target is a user table's run-time identifier. */
const USER_TABLE_WRITE =
  /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+\$\{\s*(?:tableIdentifier\(|tenantTarget\(|sql\.identifier\(\s*(?!['"`])[^)]*\))/

/**
 * A call of a link-table writer. A record's many-to-many links are part of the
 * record: the module that calls one writes the source table, whatever SQL it holds.
 */
const LINK_TABLE_WRITE = /\b(?:write|remove)ManyToManyLinksInTransaction\s*\(/

/** A write statement whose target is interpolated by variable: no pattern says what it is. */
const VARIABLE_TARGET_WRITE =
  /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+\$\{\s*[A-Za-z_$][\w$.]*\s*\}/

/** A Drizzle table built at run time, the only way a builder write could reach a user table. */
const RUNTIME_DRIZZLE_TABLE = /\b(?:pgTable|sqliteTable)\s*\(\s*(?![\s'"`])/
const DRIZZLE_CORE_IMPORT = /from\s+['"]drizzle-orm\/(?:pg|sqlite)-core['"]/

/** A file that announces the rows it writes. */
const ANNOUNCES =
  /\b(?:reportCommittedRows|logCommittedRowChanges|publishRecordChanges?|announceRecordWrites|announceColourWrites)\s*\(/

/** A call publishing a record change, or an announcement through the record change feed. */
const PUBLISHES = /\bpublishRecordChanges?\s*\(|\bRecordChangeFeed\b[\s\S]*\.announce\s*\(/

/** Repo-relative modules that carry a change rather than publish one, and why. */
export const PUBLISH_TRANSPORTS: Readonly<Record<string, string>> = {
  'src/infrastructure/realtime/record-change-publisher.ts':
    'the publishing point: it defines publishRecordChange(s), so its callers are the publishers',
  'src/infrastructure/realtime/record-change-feed-live.ts':
    "the feed's live layer: announce() forwards to the publishing point; the announcer bumps",
}

/** A writer the import graph cannot place, and what covers it. */
export interface WriterException {
  /** The module that announces (or moves the generation) for it; checked to do so. */
  readonly coveredBy?: string
  readonly reason: string
}

/**
 * Writers covered across a port or by another process, one reason each. A row
 * whose file is gone, no longer writes a user table or is covered on its own
 * fails the check: the map never outlives what it describes.
 */
export const WRITER_EXCEPTIONS: Readonly<Record<string, WriterException>> = {
  'src/infrastructure/database/repositories/tables/cell-colors-repository-live.ts': {
    // The use-case that makes the call, never the module defining the announcement: that one
    // announces whoever calls it, so the row would still pass once the call was gone.
    coveredBy: 'src/application/use-cases/tables/cell-colors-programs.ts',
    reason:
      'reached through the cell-colour repository port, by writeCellColorsProgram alone, which hands every row it coloured to announceColourWrites',
  },
  'src/infrastructure/database/automation-run-write-undo.ts': {
    coveredBy: 'src/application/use-cases/automations/run/undo-run-writes.ts',
    reason:
      'reached through the run-write journal repository port; the use-case wraps every undo in announceRecordWrites',
  },
  'src/infrastructure/database/signature-request-queries.ts': {
    coveredBy: 'src/application/use-cases/signatures/signature-request-effects.ts',
    reason:
      'the signing status cell it writes is announced by announceStatusCell, reached through the signature repository ports',
  },
  'src/infrastructure/database/seed-reset-accounts.ts': {
    coveredBy: 'src/infrastructure/process/app-self-seeder-live.ts',
    reason:
      'inside the server an app/seed run moves the generation of every table once it ends; from `sovrium seed` it runs in another process, which the cross-process rule covers (DEC-1676 points 5 and 6)',
  },
  'src/cli/commands/seed/table-rows.ts': {
    coveredBy: 'src/infrastructure/process/app-self-seeder-live.ts',
    reason:
      'the seed runner the server installs for app/seed, whose run moves every table generation once it ends; from `sovrium seed`, another process, the cross-process rule covers it (DEC-1676 points 5 and 6)',
  },
  'src/infrastructure/database/samples/sample-accounts-sql.ts': {
    reason:
      'runs only from `sovrium seed --remove`, in its own process, which ends with notifyWrittenTables over every table: the cross-process rule covers it (DEC-1676 points 5 and 6)',
  },
  'src/infrastructure/database/samples/sample-removal.ts': {
    reason:
      'runs only from `sovrium seed --remove`, in its own process, which ends with notifyWrittenTables over every table: the cross-process rule covers it (DEC-1676 points 5 and 6)',
  },
  'src/infrastructure/database/table-queries/encrypted-field-migration.ts': {
    reason:
      'runs only from `sovrium migrate`, in its own process, and rewrites only write-only fields, which no records read returns',
  },
}

/**
 * Every module writing a target interpolated by variable, and the table it
 * writes. A module that gains such a write joins here with its table; a row
 * whose module no longer holds one is stale and fails.
 */
export const VARIABLE_TARGET_REVIEWED: Readonly<Record<string, string>> = {
  'src/infrastructure/auth/better-auth/phone-code-store.ts':
    'system: the phone code and send tables',
  'src/infrastructure/database/notification-signature.ts': 'system: the notification key table',
  'src/infrastructure/database/seed-reset-clear.ts':
    'USER tables, emptied by a seed reset: covered as seed-reset-accounts.ts is (WRITER_EXCEPTIONS)',
  'src/infrastructure/database/ai-status-orphans.ts': 'system: the AI status and memory tables',
  'src/infrastructure/database/generators/trigger-generators.ts':
    "trigger bodies: the row a user write just inserted, inside that write's own statement and announcement",
  'src/infrastructure/database/generators/ai-field-triggers.ts': 'system: the pending-mark table',
  'src/infrastructure/database/dropped-data-copy.ts':
    "USER tables: the values a going back puts back in the records, written by the builder's own process (`src/cli/commands/app-prelude-dropped-data.ts`, its only caller), which ends each table written with notifyWrittenTables; on SQLite the running app sees the commit in data_version",
  'src/infrastructure/database/seed-reset-baseline-restore.ts': 'auth: the user table',
  'src/infrastructure/database/table-operations/migration-utils.ts':
    "a schema migration's temporary copy, before the table is served again",
  'src/infrastructure/database/table-operations/sqlite-date-normalisation.ts':
    'USER tables, rewritten once when the schema is initialised, before the server serves a read',
  'src/infrastructure/database/table-retention.ts':
    'system: automation runs and signature requests',
  'src/infrastructure/database/account-purge-verification.ts': 'auth: the verification table',
  'src/infrastructure/database/restored-uploads.ts': 'system: the file catalogue',
  'src/infrastructure/database/sqlite-to-postgres-uuid-references.ts':
    'system: the engine tables its census lists (the `system` schema only, never an app table), rewritten inside a cross-dialect `sovrium restore`, which refuses while a server runs on the data directory, so no process holds a generation or a cached answer for them',
  'src/infrastructure/database/account-purge-runs.ts': 'system: the run-write journal',
  'src/infrastructure/database/organizations/organization-erasure-files.ts':
    'system: signature requests',
  'src/infrastructure/database/organizations/organization-erasure-records.ts':
    'USER tables: a customer organisation erased for good (organization-erasure.ts) or its kept records past their years (organization-keep-sweep.ts), both ending with announceErasedTableNames; and `sovrium seed --organization` replacing its rows, covered as seed/table-rows.ts is',
  'src/infrastructure/database/organizations/organization-erasure-rows.ts':
    'engine tables only: the fixed OWNED_ENGINE_TABLES and RECORD_ENGINE_TABLES lists, never an app table',
  'src/infrastructure/database/form-submission-reserve-queries.ts':
    'system: the form submission ledger',
  'src/infrastructure/database/record-translation-memory-sql.ts':
    'system: the record translation memory',
  'src/infrastructure/database/account-purge-held-runs.ts': 'system: automation runs',
  'src/infrastructure/database/automation-run-index-place.ts': 'system: automation run refs',
  'src/infrastructure/database/automation-run-participant-removal.ts':
    'system: automation runs, their steps and approval requests, and the admin search index',
  'src/infrastructure/database/account-purge-form-submissions.ts':
    'system: form submission events and ledger',
  'src/infrastructure/database/account-purge-inbound-emails.ts': 'system: the inbound email ledger',
  'src/infrastructure/database/account-purge-record-locks.ts':
    'system: run writes, signature requests and automation runs',
  'src/infrastructure/database/account-purge-share-entries.ts': 'system: the activity log',
  'src/infrastructure/database/formula/formula-trigger-generators.ts':
    "trigger bodies: the row a user write just touched, inside that write's own statement and announcement",
  'src/infrastructure/database/guest-account-sweep.ts': 'auth: the user table',
  'src/infrastructure/database/lookup/admin-search-fts-ddl.ts': 'system: the admin search index',
  'src/infrastructure/database/lookup/lookup-view-triggers.ts':
    "trigger bodies: a write to a view-backed table lands in its base table inside that write's statement and announcement",
  'src/infrastructure/database/repositories/admin-search-query.ts':
    'system: the admin search content',
  'src/infrastructure/database/repositories/automations/automation-run-write-journal-repository-live.ts':
    'system: the run-write journal',
  'src/infrastructure/database/repositories/tables/record-share-repository-live.ts':
    'system: the activity log',
  'src/infrastructure/database/repositories/tables/user-entity-list-repository-live.ts':
    'system: recent items',
  'src/infrastructure/database/schema-migration/column-detection.ts':
    "USER tables: a new column's default backfilled by a schema migration, before the table is served again",
  'src/infrastructure/database/schema/ai-status-prune.ts': 'system: the AI compute status',
  'src/infrastructure/database/schema/postgres-objects-record.ts':
    'system: the PostgreSQL objects record',
  'src/infrastructure/database/schema/translation-memory-step.ts':
    'system: the record translation memory',
  'src/infrastructure/database/schema-migration/field-activity-entries.ts':
    'system: the activity log, whose entries follow the fields a schema migration renames, removes or adds, in its transaction',
  'src/infrastructure/database/schema-migration/table-name-carriers.ts':
    "system: the fixed `TABLE_NAME_CARRIERS` list of records naming an app table (shares, grants, comments, read marks…) plus the engine's public `_webhook_deliveries` log, never an app table; moved, deleted, unlinked or given a retention by a schema migration's rename or drop, in its transaction",
  'src/infrastructure/database/schema-migration/frozen-carrier-drops.ts':
    "system: the frozen `TABLE_NAME_CARRIERS` entries (signing requests), given a retention by a schema migration's drop in its transaction, never an app table",
  'src/infrastructure/database/seed-reset-organisation.ts': 'auth: members and teams',
  'src/infrastructure/database/seed-reset-record-locks.ts':
    'system: signature requests and automation runs',
  'src/infrastructure/database/samples/sample-notes-sql.ts': 'system: the notes of sample records',
  'src/infrastructure/database/samples/sample-removal.ts':
    'system: the notes of sample records, by variable; its user-table writes are its WRITER_EXCEPTIONS row',
  'src/infrastructure/database/table-queries/batch/batch-delete.ts':
    'USER tables, on the record write road: its programs run inside announceRecordWrites',
  'src/infrastructure/database/table-queries/mutation-helpers/delete-helpers.ts':
    'USER tables, on the record write road: its programs run inside announceRecordWrites',
}

/** Whether a module's code publishes a record change. */
export const publishesRecordChange = (code: string): boolean => PUBLISHES.test(code)

/** A route registration that writes. */
const WRITE_ROUTE = /\.(?:post|put|patch|delete)\(\s*['"`]\//

/** The text with line and block comments removed, so a documented example is not a finding. */
export const codeOnly = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

/** Whether a module's code writes a user table: by run-time identifier, or through a link-table writer. */
export const writesUserTable = (code: string): boolean =>
  USER_TABLE_WRITE.test(code) || LINK_TABLE_WRITE.test(code)

/** Whether a module's code writes a target interpolated by variable. */
export const writesVariableTarget = (code: string): boolean => VARIABLE_TARGET_WRITE.test(code)

/** Whether a module builds a Drizzle table at run time. */
export const buildsRuntimeDrizzleTable = (code: string): boolean =>
  DRIZZLE_CORE_IMPORT.test(code) && RUNTIME_DRIZZLE_TABLE.test(code)

/** Whether a module's code announces what it writes. */
export const announces = (code: string): boolean => ANNOUNCES.test(code)

/** Whether a module registers a write route. */
export const registersWriteRoute = (code: string): boolean => WRITE_ROUTE.test(code)

const IMPORT_SPECIFIER = /(?:^|\n)\s*(?:import|export)\b[^'"`;]*?from\s*['"]([^'"]+)['"]/g
const DYNAMIC_IMPORT_SPECIFIER = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g

/** Static `import … from` and `export … from` specifiers of a module. */
export const importSpecifiers = (code: string): readonly string[] =>
  [...code.matchAll(IMPORT_SPECIFIER)].map((match) => match[1] ?? '').filter(Boolean)

/** `import('…')` specifiers of a module, written as literals. */
export const dynamicImportSpecifiers = (code: string): readonly string[] =>
  [...code.matchAll(DYNAMIC_IMPORT_SPECIFIER)].map((match) => match[1] ?? '').filter(Boolean)

/**
 * The modules whose generation-moving exports count when another module calls
 * them, one reason each. The MODULE is the anchor, never a function name: which
 * of its exports move the generation is derived (`bumpingExports`), so a
 * rename inside it changes nothing here, while a module that is gone or no
 * longer exports such a function is a stale row and fails in every mode.
 *
 * A list rather than every module that bumps: crediting the callers of every
 * wrapper reaches composition modules (`cli/commands/start.ts` calls the seed
 * runner's installer, `startup-database.ts` the attachment backfill), and the
 * import closure of a covering module is then most of the server, which would
 * cover every writer by accident.
 */
export const GENERATION_WRAPPER_MODULES: Readonly<Record<string, string>> = {
  'src/infrastructure/database/account-purge-generations.ts':
    "an erasure's one announcement: an account erasure (account-purge.ts) and a signer erasure (signature-evidence-repository-live.ts) write inside their transaction, then call it to move every reached table's generation and send a row-free resync",
}

/**
 * The composition roots: each one provides every Live layer of an area, so a
 * covering module that imports one (`sovrium seed`'s `create-rows.ts` runs its
 * units through `table-layer.ts`) would "reach" every repository and query file
 * of the server and cover their writes by accident. The signing status cell in
 * `signature-request-queries.ts`, for one, is covered by the use-case across
 * the signature port, not by a chain of layers ({@link WRITER_EXCEPTIONS}). The
 * import closure of a covering module does not enter this directory.
 */
export const COMPOSITION_ROOT_DIR = 'src/infrastructure/layers/'

export type WriterStatus =
  | 'announced'
  | 'moves-generation'
  | 'behind-covering-module'
  | 'covered-by-caller'
  | 'exempt'
  | 'unannounced'

export type PublisherStatus = 'bumps' | 'no-bump'

export interface CoverageCensus {
  readonly filesScanned: number
  readonly writers: ReadonlyMap<string, WriterStatus>
  /** Every publisher of a record change outside {@link PUBLISH_TRANSPORTS}. */
  readonly publishers: ReadonlyMap<string, PublisherStatus>
  readonly writeRoutes: number
  readonly routesReachingUnannounced: ReadonlyMap<string, readonly string[]>
  /** Modules writing a variable-interpolated target, and whether a review row names them. */
  readonly variableTargets: ReadonlyMap<string, 'reviewed' | 'unreviewed'>
  readonly runtimeDrizzleTables: readonly string[]
  /** Stale or broken rows of the exception and review maps: an instrument failure. */
  readonly staleRows: readonly string[]
  /** Modules moving the generation only through an imported wrapper (`generationMovers`). */
  readonly movingThroughImport: ReadonlySet<string>
}

export interface CensusOptions {
  /** Repo-relative path of a module, posix separators. */
  readonly relativeOf?: (path: string) => string
  readonly exceptions?: Readonly<Record<string, WriterException>>
  readonly reviewed?: Readonly<Record<string, string>>
  readonly wrapperModules?: Readonly<Record<string, string>>
}

/** The import graph of a corpus, static and literal `import()` edges. */
const importGraph = (
  modules: ReadonlyMap<string, string>
): ReadonlyMap<string, readonly string[]> => {
  const has = (path: string): boolean => modules.has(path)
  return new Map(
    [...modules].map(([path, code]) => [
      path,
      [...importSpecifiers(code), ...dynamicImportSpecifiers(code)]
        .map((specifier) => resolveImportSpecifier(path, specifier, has))
        .filter((resolved): resolved is string => resolved !== undefined),
    ])
  )
}

/** The census over a corpus of modules (absolute path -> code without comments). */
export const censusOf = (
  modules: ReadonlyMap<string, string>,
  options: CensusOptions = {}
): CoverageCensus => {
  const relativeOf =
    options.relativeOf ?? ((path: string) => toPosixPath(relative(REPO_ROOT, path)))
  const exceptions = options.exceptions ?? WRITER_EXCEPTIONS
  const reviewed = options.reviewed ?? VARIABLE_TARGET_REVIEWED
  const importsOf = importGraph(modules)
  const byRelative = new Map([...modules.keys()].map((path) => [relativeOf(path), path]))
  const isCompositionRoot = (path: string): boolean =>
    relativeOf(path).startsWith(COMPOSITION_ROOT_DIR)
  /**
   * Modules reachable from `start` within `maxDepth` hops, barrels not followed.
   * A COVER does not cross a composition root ({@link COMPOSITION_ROOT_DIR});
   * a route's REACH does, since a gap found through one is still a gap.
   */
  const closureOf = (
    start: string,
    maxDepth = Number.POSITIVE_INFINITY,
    crossRoots = true
  ): ReadonlySet<string> => {
    const seen = new Set<string>([start])
    let frontier = [start]
    for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
      const next: string[] = []
      for (const module of frontier) {
        for (const imported of importsOf.get(module) ?? []) {
          if (seen.has(imported) || /index\.tsx?$/.test(basename(imported))) continue
          if (!crossRoots && isCompositionRoot(imported)) continue
          seen.add(imported)
          next.push(imported)
        }
      }
      frontier = next
    }
    return seen
  }
  const wrapperModules = options.wrapperModules ?? GENERATION_WRAPPER_MODULES
  const movers = generationMovers(modules, (path) => wrapperModules[relativeOf(path)] !== undefined)
  const moves = (path: string): boolean => movers.all.has(path)
  /** Whether a module announces what it writes or moves its tables' generation. */
  const covers = (path: string): boolean => announces(modules.get(path) ?? '') || moves(path)
  const covering = [...modules.keys()].filter(covers)
  const behind = new Set(
    covering.flatMap((path) => [...closureOf(path, Number.POSITIVE_INFINITY, false)])
  )
  const staleRows: string[] = []
  const wrappersFound = bumpingExports(modules)
  for (const file of Object.keys(wrapperModules)) {
    const path = byRelative.get(file)
    if (path === undefined) staleRows.push(`${file}: no such module (GENERATION_WRAPPER_MODULES)`)
    else if (!wrappersFound.has(path))
      staleRows.push(
        `${file}: exports no function moving the generation (GENERATION_WRAPPER_MODULES)`
      )
  }
  const ownStatus = (path: string, code: string): WriterStatus => {
    if (announces(code)) return 'announced'
    if (moves(path)) return 'moves-generation'
    return behind.has(path) ? 'behind-covering-module' : 'unannounced'
  }
  const writers = new Map<string, WriterStatus>()
  for (const [path, code] of modules) {
    if (!writesUserTable(code)) continue
    const status = ownStatus(path, code)
    const row = exceptions[relativeOf(path)]
    if (row === undefined || status !== 'unannounced') {
      if (row !== undefined) staleRows.push(`${relativeOf(path)}: covered on its own (${status})`)
      writers.set(path, status)
      continue
    }
    const caller = row.coveredBy === undefined ? undefined : byRelative.get(row.coveredBy)
    if (row.coveredBy !== undefined && caller === undefined)
      staleRows.push(`${relativeOf(path)}: its caller ${row.coveredBy} does not exist`)
    const callerCovers = caller !== undefined && covers(caller)
    writers.set(
      path,
      row.coveredBy === undefined ? 'exempt' : callerCovers ? 'covered-by-caller' : 'unannounced'
    )
  }
  for (const file of Object.keys(exceptions)) {
    const path = byRelative.get(file)
    if (path === undefined) staleRows.push(`${file}: no such module`)
    else if (!writers.has(path)) staleRows.push(`${file}: writes no user table`)
  }

  const variableTargets = new Map<string, 'reviewed' | 'unreviewed'>(
    [...modules]
      .filter(([, code]) => writesVariableTarget(code))
      .map(([path]) => [path, reviewed[relativeOf(path)] === undefined ? 'unreviewed' : 'reviewed'])
  )
  for (const file of Object.keys(reviewed)) {
    const path = byRelative.get(file)
    if (path === undefined || !variableTargets.has(path))
      staleRows.push(`${file}: holds no write to a variable target`)
  }

  const unannounced = new Set(
    [...writers].filter(([, status]) => status === 'unannounced').map(([path]) => path)
  )
  const routes = [...modules].filter(
    ([path, code]) =>
      relativeOf(path).startsWith('src/presentation/api/') && registersWriteRoute(code)
  )
  const routesReachingUnannounced = new Map<string, readonly string[]>()
  for (const [route] of routes) {
    const reached = [...closureOf(route, ROUTE_REACH_HOPS)].filter((path) => unannounced.has(path))
    if (reached.length > 0) routesReachingUnannounced.set(route, reached)
  }
  const publishers = new Map<string, PublisherStatus>(
    [...modules]
      .filter(
        ([path, code]) => publishesRecordChange(code) && !PUBLISH_TRANSPORTS[relativeOf(path)]
      )
      .map(([path]) => [path, moves(path) ? 'bumps' : 'no-bump'] as const)
  )
  return {
    filesScanned: modules.size,
    writers,
    publishers,
    writeRoutes: routes.length,
    routesReachingUnannounced,
    variableTargets,
    runtimeDrizzleTables: [...modules]
      .filter(([, code]) => buildsRuntimeDrizzleTable(code))
      .map(([path]) => path),
    staleRows,
    movingThroughImport: movers.throughImport,
  }
}

/**
 * How many import hops a route may be from a writer and still count as its
 * door. Unbounded, every write route reaches every writer through the server's
 * composition modules, which says nothing; three hops is a route, its handler
 * and the use-case or query module it calls.
 */
const ROUTE_REACH_HOPS = 3

/** Fewer modules than this under `src/` means the walk is broken, not that the tree shrank. */
const MIN_SOURCE_FILES = 1000

/** Fewer outbox-helper calls than this means the path read went blind, not that the roads closed. */
const MIN_OUTBOX_SITES = 5

const CENSUS_LIMIT = 40

/** The enforcing findings of a census: what fails once {@link ENFORCING} is on. */
export const enforcingFindings = (
  census: CoverageCensus,
  relativeOf: (p: string) => string,
  paths?: PathCensus
) => [
  ...(paths?.findings ?? [])
    .filter((finding) => !finding.reviewed)
    .map((finding) => `write path ${describePathFinding(finding)}`),
  ...[...census.writers]
    .filter(([, status]) => status === 'unannounced')
    .map(([path]) => `unannounced writer ${relativeOf(path)}`),
  ...[...census.publishers]
    .filter(([, status]) => status === 'no-bump')
    .map(([path]) => `publisher not moving the generation ${relativeOf(path)}`),
  ...[...census.variableTargets]
    .filter(([, status]) => status === 'unreviewed')
    .map(([path]) => `unreviewed variable write target ${relativeOf(path)}`),
  ...census.runtimeDrizzleTables.map((path) => `run-time Drizzle table ${relativeOf(path)}`),
]

export const runChangeFeedWriteCoverage = (
  options: { readonly root?: string; readonly enforcing?: boolean } = {}
): DriftOutcome => {
  const root = options.root ?? REPO_ROOT
  const enforcing = options.enforcing ?? ENFORCING
  const relativeOf = (path: string): string => toPosixPath(relative(root, path))
  runCoverageCanaries(CHECK, {
    writesUserTable,
    publishesRecordChange,
    bumpsGeneration,
    writesVariableTarget,
    generationMovers,
    scanPaths,
  })
  const files = walkSync({
    root: join(root, 'src'),
    extensions: ['.ts', '.tsx'],
    excludeTests: true,
  })
  assertFloor({
    check: CHECK,
    name: 'source module(s) under src/',
    actual: files.length,
    min: MIN_SOURCE_FILES,
    why: 'the walk found too few modules to census; a near-empty corpus reports no unannounced write by reading nothing',
  })
  const texts = new Map(files.map((path) => [path, readFileSync(path, 'utf8')]))
  const modules = new Map([...texts].map(([path, text]) => [path, codeOnly(text)]))
  const census = censusOf(modules, { relativeOf })
  const paths = pathCensusOf(texts, relativeOf)
  assertFloor({
    check: CHECK,
    name: 'outbox transaction call(s) read for their paths',
    actual: paths.sites,
    min: MIN_OUTBOX_SITES,
    why: 'every record write commits through tryTransactionWithOutbox or withOutboxTransaction; near zero means a rename took the path read off the write road, and it would report no early return by reading nothing',
  })
  assertFloor({
    check: CHECK,
    name: 'module(s) moving the generation through an imported wrapper',
    actual: census.movingThroughImport.size,
    min: 1,
    why: 'an account erasure moves its tables through announceErasedTables, exported by account-purge-generations.ts; zero means the derivation went dead on the real tree, and every purge writer would read as unannounced or be covered by accident',
  })
  const count = (status: WriterStatus) =>
    [...census.writers].filter(([, value]) => value === status).length
  const unannounced = [...census.writers]
    .filter(([, status]) => status === 'unannounced')
    .map(([path]) => relativeOf(path))
    .toSorted()
  const publishers = [...census.publishers]
    .map(([path, status]) => [relativeOf(path), status] as const)
    .toSorted(([a], [b]) => a.localeCompare(b))
  const notBumping = publishers.filter(([, status]) => status === 'no-bump')
  const unreviewed = [...census.variableTargets].filter(([, s]) => s === 'unreviewed')
  const findings = enforcingFindings(census, relativeOf, paths)
  const unreviewedPaths = paths.findings.filter((finding) => !finding.reviewed)
  const staleRows = [...census.staleRows, ...paths.staleRows]

  censusLine(CHECK, [
    `${census.filesScanned} src/ module(s)`,
    `${census.writers.size} user-table writer(s): ${count('announced')} announced, ` +
      `${count('moves-generation')} moving the generation, ` +
      `${count('behind-covering-module')} behind a covering module, ` +
      `${count('covered-by-caller')} covered by their caller, ${count('exempt')} exempt, ` +
      `${unannounced.length} unannounced`,
    `${publishers.length} record-change publisher(s): ${publishers.length - notBumping.length} bump the write generation, ${notBumping.length} do not`,
    `${census.writeRoutes} write-route module(s), ${census.routesReachingUnannounced.size} reaching an unannounced writer`,
    `${census.variableTargets.size} module(s) writing a variable target (${unreviewed.length} unreviewed), ` +
      `${census.runtimeDrizzleTables.length} run-time Drizzle table(s)`,
    `${census.movingThroughImport.size} module(s) moving the generation through an imported wrapper`,
    `${paths.sites} outbox transaction call(s) read: ${paths.findings.length} path finding(s), ` +
      `${paths.findings.length - unreviewedPaths.length} reviewed, ${unreviewedPaths.length} unreviewed, ` +
      `${paths.untraced} changesOf answer(s) not traced`,
    coverageCanaryCensus(),
    'not covered: a target built in another module (reviewed, not traced), reach vs call, a path left by a throw or a failed Effect',
    enforcing ? 'ENFORCING' : 'REPORT-ONLY (--report-only)',
  ])
  const lines = [
    ...(staleRows.length > 0
      ? [
          `${CHECK}: ${staleRows.length} stale row(s) in WRITER_EXCEPTIONS, VARIABLE_TARGET_REVIEWED, GENERATION_WRAPPER_MODULES or PATH_REVIEWED:`,
          ...staleRows.map((row) => `  ${row}`),
        ]
      : []),
    `${CHECK} (${enforcing ? 'enforcing' : 'report-only'}): ${unannounced.length} user-table writer(s) outside the announcing scope:`,
    ...unannounced.slice(0, CENSUS_LIMIT).map((path) => `  ${path}`),
    ...(unannounced.length > CENSUS_LIMIT
      ? [`  … and ${unannounced.length - CENSUS_LIMIT} more`]
      : []),
    `${publishers.length} record-change publisher(s), ${notBumping.length} not bumping the write generation:`,
    ...publishers.map(
      ([path, status]) => `  ${status === 'bumps' ? 'bumps  ' : 'NO BUMP'} ${path}`
    ),
    `${census.routesReachingUnannounced.size} write-route module(s) reach one of them:`,
    ...[...census.routesReachingUnannounced]
      .map(([route, reached]) => `  ${relativeOf(route)} -> ${reached.length} writer(s)`)
      .toSorted()
      .slice(0, CENSUS_LIMIT),
    ...unreviewed.map(([path]) => `  unreviewed variable write target: ${relativeOf(path)}`),
    ...census.runtimeDrizzleTables.map((path) => `  run-time Drizzle table: ${relativeOf(path)}`),
    `${paths.sites} outbox transaction call(s), ${unreviewedPaths.length} unreviewed path finding(s):`,
    ...paths.findings.map(
      (finding) =>
        `  ${finding.reviewed ? 'reviewed  ' : 'UNREVIEWED'} ${describePathFinding(finding)}`
    ),
  ]
  const ok = staleRows.length === 0 && (!enforcing || findings.length === 0)
  return { ok, report: lines.join('\n') }
}

if (import.meta.main) {
  const rootFlag = Bun.argv.indexOf('--root')
  const outcome = runChangeFeedWriteCoverage({
    ...(rootFlag > 0 && Bun.argv[rootFlag + 1] !== undefined && { root: Bun.argv[rootFlag + 1] }),
    ...(Bun.argv.includes('--report-only') && { enforcing: false }),
  })
  console.log(outcome.report)
  process.exit(outcome.ok ? 0 : 1)
}
