/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How `sovrium migrate` says what it did, would do, or found.
 *
 * Split out of the command so the handler stays a sequence of decisions and the
 * wording stays reviewable in one place. Every renderer here is PURE — it takes
 * facts already read from the database and returns blocks; nothing in this file
 * touches a connection, which is what makes it safe to reason about `--check`'s
 * "writes nothing" contract by reading the command alone.
 *
 * ## Which stream each mode uses, and why it is not one stream
 *
 * A report is the command's ANSWER and goes to stdout. A refusal is not an
 * answer and goes to stderr behind `Error:` (T3/T21/T31). `--check` legitimately
 * writes BOTH on an unsafe database: the operator still gets the dialect, the
 * folder and the counts they asked for, and separately learns the upgrade is
 * blocked. Merging the two would either bury the verdict in a pipe or make
 * `sovrium migrate --check > report.txt` silently lose the reason.
 */

import { formatAccountCollisionMessage } from '@/infrastructure/database/drizzle/account-issuer-preflight'
import { formatOauthClientIdCollisionMessage } from '@/infrastructure/database/drizzle/oauth-client-id-preflight'
import { formatRowCount } from '@/infrastructure/database/schema-migration/table-classification'
import type { MigrationPreflightReport } from '@/infrastructure/database/drizzle/migrate-preflight'
import type { MigrationFolderState } from '@/infrastructure/database/drizzle/migration-folder-state'
import type { TableChange } from '@/infrastructure/database/schema/schema-dry-run'
import type { CliBlock } from '@/infrastructure/logging/cli-output'

/**
 * The migrations this database has NOT applied, in apply order.
 *
 * A SET DIFFERENCE, not a positional slice. Drizzle v1 decides what to run by
 * NAME membership, so `names.slice(appliedCount)` — correct under 0.45's
 * strictly ordered timestamp model — would now be able to name the wrong
 * migrations outright on a database that recorded them out of order, or one
 * holding a migration this build does not ship.
 */
export const pendingNames = (state: MigrationFolderState): readonly string[] => {
  const applied = new Set(state.applied)
  return state.names.filter((name) => !applied.has(name))
}

/**
 * The shipped migrations this database HAS applied, in apply order.
 *
 * Intersected with the shipped set rather than counting the rows, so a database
 * holding a migration this build does not ship cannot report more applied than
 * exist — the `N of M` line has to stay readable, and `15 of 14` is not.
 */
const appliedNames = (state: MigrationFolderState): readonly string[] => {
  const applied = new Set(state.applied)
  return state.names.filter((name) => applied.has(name))
}

/**
 * Which engine, and where the migrations are: the folder drizzle resolved, or,
 * from the compiled binary, the binary itself — the folder it unpacks them into
 * is removed when the run ends, so naming it would name nothing.
 */
export const contextBlock = (state: MigrationFolderState): CliBlock => [
  { text: `Dialect: ${state.dialect}` },
  {
    text: `Migrations: ${state.isCompiled ? 'embedded in this binary' : state.migrationsFolder}`,
  },
]

/**
 * What the migration set did, named by folder.
 *
 * The applied names are the DIFFERENCE between the before and after name sets.
 * Under 0.45 this was the slice between two counts, which was only ever correct
 * because the timestamp model made applying strictly append-only; drizzle v1
 * records a `name` per row and decides by set membership, so the difference is
 * both simpler and no longer an inference. An empty difference is reported
 * positively — "nothing pending" and "the command produced no output" have to
 * stay distinguishable, which is the distinction the silent v0.23.0 boot
 * destroyed.
 */
export const appliedBlock = (
  before: MigrationFolderState,
  after: MigrationFolderState
): CliBlock => {
  const previously = new Set(before.applied)
  const applied = appliedNames(after).filter((name) => !previously.has(name))
  const position = `${appliedNames(after).length} of ${after.names.length}`

  return applied.length === 0
    ? [{ glyph: 'ok', text: `No pending migrations. The migration set is at ${position}.` }]
    : [
        {
          glyph: 'ok',
          text: `Applied ${applied.length} pending ${
            applied.length === 1 ? 'migration' : 'migrations'
          }. The migration set is at ${position}.`,
          detail: applied,
        },
      ]
}

/**
 * What the dynamic half covered.
 *
 * Named "reconciled" rather than "created": `initializeSchema` compares a
 * checksum and may legitimately decide there is nothing to do, so claiming a
 * creation would report something that did not happen.
 */
export const configTablesBlock = (tableNames: readonly string[]): CliBlock =>
  tableNames.length === 0
    ? [{ glyph: 'ok', text: 'No config tables declared.' }]
    : [{ glyph: 'ok', text: `Config tables reconciled: ${tableNames.join(', ')}.` }]

/**
 * The line for a view rebuild. The view body is NOT printed: it is DDL on the
 * view alone, and printing it would put the base table's name on a line of a
 * plan that changes nothing about that table.
 */
const viewLine = (change: TableChange): CliBlock => [
  {
    text: `would rebuild view ${change.table}`,
    detail: [
      `DROP VIEW IF EXISTS ${change.table}`,
      `CREATE VIEW ${change.table} (its lookup, rollup and count fields)`,
    ],
  },
]

/**
 * The line for a table whose formulas an older formula engine stored: they are
 * recomputed once, keeping every row and its modification time.
 */
const recomputeLine = (change: TableChange): CliBlock => [
  {
    text: `would recompute the formulas of table ${change.relation ?? change.table} (rows and their modification times kept)`,
    detail: change.statements,
  },
]

/** The line for a table the config no longer declares, with the rows a drop would delete. */
const dropLine = (change: TableChange): CliBlock => [
  {
    text:
      change.rows === undefined
        ? `would drop tables no longer in the config (not simulated)`
        : `would drop table ${change.table} (${formatRowCount(change.rows)})`,
    detail: change.statements,
  },
]

/**
 * The line for a table whose rows change relation — it gains its first, or loses
 * its last, lookup/rollup/count field. The migration moves them by RENAME, so the
 * rows, the id sequence and every foreign key pointing at the table go with them;
 * the line says so, because "would create table <name>_base" beside a populated
 * `<name>` is what an operator would otherwise read as rows left behind.
 */
const renameLine = (change: TableChange): CliBlock =>
  change.unsimulated
    ? [
        {
          text: 'would move rows between tables and their lookup views (not simulated)',
          detail: change.statements,
        },
      ]
    : [
        {
          text: `would rename table ${change.from ?? change.table} to ${
            change.relation ?? change.table
          } (rows kept)`,
          detail: change.statements,
        },
      ]

/**
 * One planned table change, as the line a `--dry-run` prints for it.
 *
 * A create, alter or rebuild names the RELATION it acts on, which for a table
 * with lookup, rollup or count fields is `<name>_base` — the name the statements
 * beneath it use.
 *
 * @public
 */
export const changeLine = (change: TableChange): CliBlock => {
  if (change.kind === 'unchanged') return []
  if (change.kind === 'view') return viewLine(change)
  if (change.kind === 'drop') return dropLine(change)
  if (change.kind === 'rename') return renameLine(change)
  if (change.kind === 'recompute') return recomputeLine(change)
  const relation = change.relation ?? change.table
  return change.unsimulated
    ? [
        {
          text: `would recreate table ${relation} and copy its rows (not simulated)`,
          detail: [
            'The statement list depends on the live column set at the moment it runs,',
            'so it cannot be rendered ahead of time. Expect a table rebuild and a full',
            'row copy — plan a maintenance window for it.',
            ...(change.lostObjects ?? []),
          ],
        },
      ]
    : [
        {
          text:
            change.kind === 'create'
              ? `would create table ${relation}`
              : `would alter table ${relation} (${change.statements.length} statement(s))`,
          detail: change.statements,
        },
      ]
}

/**
 * Every refusal the planned config-table changes would raise, as report rows.
 *
 * Shared by `--dry-run` and `--check` so the two modes cannot drift into
 * describing the same refusal differently — the formatter that produces this
 * prose is the one the boot itself uses, for the same reason the two
 * collision formatters are reached for rather than re-worded.
 *
 * @public
 */
export const configTableRefusalRows = (changes: readonly TableChange[]): readonly string[] =>
  changes.flatMap((change) => change.refusals.flatMap((refusal) => refusal.split('\n')))

/**
 * The whole `--dry-run` document.
 *
 * Follows `sovrium seed`'s convention: a `⚠` header stating nothing was written,
 * the plan itself GLYPH-LESS (a `✓` asserts something completed, and a plan has
 * completed nothing), and a closing line naming the command that would apply it.
 */
export const dryRunBlocks = (
  state: MigrationFolderState,
  changes: readonly TableChange[]
): readonly CliBlock[] => {
  const pending = pendingNames(state)
  const migrations: CliBlock =
    pending.length === 0
      ? [{ text: 'no pending migrations' }]
      : [
          {
            text: `would apply ${pending.length} pending migration(s)`,
            detail: pending,
          },
        ]

  const tables = changes.flatMap(changeLine)
  const schema: CliBlock = tables.length === 0 ? [{ text: 'no config table changes' }] : tables
  // A warning changes nothing in the plan, so it is printed whatever the change's kind.
  const warnings: CliBlock = changes.flatMap((change) =>
    (change.warnings ?? []).map((warning) => ({ glyph: 'warn' as const, text: warning }))
  )

  // A plan that would be REFUSED is not a plan, so the closing line must not
  // invite the operator to apply it.
  const refusals = configTableRefusalRows(changes)
  const closing: CliBlock =
    refusals.length > 0
      ? [{ text: 'This plan would be refused. Resolve what is named below first.' }]
      : [{ text: 'Re-run without --dry-run to apply this plan.' }]

  return [
    [{ glyph: 'warn', text: 'Dry run — nothing was written.' }],
    contextBlock(state),
    migrations,
    schema,
    ...(warnings.length === 0 ? [] : [warnings]),
    closing,
  ]
}

/**
 * The `--check` report, on stdout, regardless of the verdict.
 *
 * These are the three facts nobody could obtain during the v0.23.0 outage
 * without opening a database tunnel by hand: which engine, which folder, and
 * where the migration set actually stands — plus what the config would change
 * in its own tables, since "current" has to mean both machines are.
 */
export const checkBlocks = (
  state: MigrationFolderState,
  findings: MigrationPreflightReport,
  configTableChanges: readonly TableChange[]
): readonly CliBlock[] => {
  const pending = pendingNames(state)
  const counts: CliBlock = [
    ...contextBlock(state),
    { text: `Applied: ${appliedNames(state).length} of ${state.names.length}` },
    { text: `Pending: ${pending.length}` },
  ]

  const listing: CliBlock =
    pending.length === 0 ? [] : [{ text: 'Pending migrations:', detail: pending }]

  // The Layer-B section, and it is deliberately NOT `configTablesBlock`: that
  // one says "reconciled", which is a claim about something having happened.
  // `--check` reconciles nothing, and a `✓` beside a table it merely inspected
  // would be the kind of over-claim this command exists to replace. Conditional
  // on the config declaring tables — silence there would leave the operator
  // unable to tell "nothing to check" from "not checked".
  // Only the tables the config DECLARES were inspected; a drop, a view rebuild
  // or a topology rename is part of the plan, and its refusal (if any) counts
  // below. A rename sits beside its table's own change, so counting it would
  // inspect that table twice.
  const inspected = configTableChanges.filter(
    (change) => change.kind !== 'drop' && change.kind !== 'view' && change.kind !== 'rename'
  )
  const configTables: CliBlock =
    inspected.length === 0
      ? [{ text: 'Config tables: none declared.' }]
      : [
          {
            text: `Config tables inspected: ${inspected.length}`,
            detail: inspected.map((change) => change.table),
          },
        ]

  // What the config would change in its own tables, with the rows `--dry-run`
  // prints for them. A database whose engine migrations are current but whose
  // config tables are behind the config is NOT at the current schema, so these
  // count toward the verdict's wording below as pending engine migrations do.
  const planned = configTableChanges.filter((change) => change.kind !== 'unchanged')
  const plannedChanges: CliBlock =
    planned.length === 0
      ? []
      : [
          { text: `Pending config table changes: ${planned.length}` },
          ...planned.flatMap(changeLine),
        ]

  // Layer B counts toward the verdict. The two-machine `sovrium migrate` design names "a type coercion over
  // populated rows" as the dynamic migrator's failure class, so printing
  // "Safe to migrate." over one would be the under-reporting that decision
  // classes as a defect rather than a limitation.
  const blocked =
    findings.accountCollisions.length > 0 ||
    findings.oauthClientCollisions.length > 0 ||
    findings.hashDrift.length > 0 ||
    configTableRefusalRows(configTableChanges).length > 0

  const verdict: CliBlock = blocked
    ? []
    : pending.length === 0 && planned.length === 0
      ? [{ glyph: 'ok', text: 'No pending migrations. This database is at the current schema.' }]
      : [{ glyph: 'ok', text: 'Safe to migrate.' }]

  return [counts, listing, configTables, plannedChanges, verdict]
}

/**
 * The refusal rows for an unsafe database, one per finding class.
 *
 * The two collision formatters already produce operator-facing prose, so their
 * multi-line output is SPLIT rather than rewritten: a second wording of the same
 * refusal is a second thing to keep true. Both modules are leaves with no
 * imports of their own, so reaching for them costs the CLI cold path nothing.
 *
 * Hash drift has no formatter yet because nothing has ever surfaced it — this is
 * the first caller, so the wording lives here until a second one needs it.
 */
export const checkFindingRows = (findings: MigrationPreflightReport): readonly string[] => [
  ...(findings.versionRefusal === undefined ? [] : [findings.versionRefusal]),
  ...(findings.accountCollisions.length > 0
    ? formatAccountCollisionMessage(findings.accountCollisions).split('\n')
    : []),
  ...(findings.oauthClientCollisions.length > 0
    ? formatOauthClientIdCollisionMessage(findings.oauthClientCollisions).split('\n')
    : []),
  ...(findings.hashDrift.length > 0
    ? [
        `${findings.hashDrift.length} released migration(s) no longer match the file this build ships:`,
        '',
        ...findings.hashDrift.map(
          (drift) =>
            `    ${drift.name}: stored ${drift.storedHash.slice(0, 12)}…, shipped ${drift.expectedHash.slice(0, 12)}…`
        ),
        '',
        'Drizzle decides what to apply by name and never re-reads the hash it stored,',
        'so a rewritten released migration is invisible to it and fatal to every',
        'database that already applied the original. On a database that has not yet',
        'booted a v1 build it is worse: the hash is what names a legacy row whose',
        'timestamp matches nothing, so an edited file can make the upgrade refuse to',
        'start at all. Restore the file this release shipped rather than editing the',
        'stored hash: the hash is the only evidence that the rewrite happened.',
      ]
    : []),
]
