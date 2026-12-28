/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium migrate [config] [--dry-run | --check] [--allow-destructive]`
 * `sovrium migrate [config] --encrypt-fields | --decrypt-fields` (`migrate-field-pass.ts`)
 *
 * Brings a database's schema forward WITHOUT booting the application, so a
 * deploy whose boot cannot complete still has a route to its own database — and
 * answers the two questions an operator has before they try.
 *
 * | Mode        | Question                          | Exit                  |
 * | ----------- | --------------------------------- | --------------------- |
 * | (none)      | Bring this database forward.      | 0 applied / 1 refused |
 * | `--dry-run` | What would change?                | 0 unless refused      |
 * | `--check`   | Is this database safe to upgrade? | 0 safe / 1 unsafe     |
 *
 * ## Why the command exists
 *
 * Without it, migrating and booting are the same action: `sovrium start` is the
 * only entry point, and the generated Procfile carries nothing else. That
 * coupling is invisible until a boot cannot complete — when v0.23.0 could not
 * boot over a v0.22.2 Postgres database, the one command an operator could run
 * was the one that would not run, and the databases had to be repaired by
 * executing Sovrium's own `runMigrations` over a database tunnel from a laptop.
 *
 * This command does NOT fix that ordering defect and must not be offered as its
 * remedy. It makes a broken upgrade survivable, which is a different
 * guarantee. `--check` is a pre-flight for the same reason: it reports what it
 * can prove is wrong, never that the upgrade will succeed.
 *
 * ## Both machines, in one order
 *
 * `runMigrations` (the baked Drizzle migration set) then `initializeSchema`
 * (the dynamic `app.tables[]` DDL) — never the reverse. A `type: 'user'` field
 * emits a real `FOREIGN KEY … REFERENCES auth.user(id)`, so the dynamic DDL
 * cannot precede the migrations that build `auth.user`.
 *
 * ## The invariant every import here protects
 *
 * Nothing may reach `src/infrastructure/layers/app-layer.ts`. `createAppLayer(…)`
 * sits as an ARGUMENT EXPRESSION at `src/index.ts:123`, so it performs database
 * I/O while the program value is built, before any Effect runs. That is the
 * exact v0.23.0 mechanism. Every database import below is dynamic, and
 * a CLI migrate spec pins the property behaviourally by running the command with
 * `DATABASE_URL` and nothing else.
 */

import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { refuseCommand, rethrowCliStop, withFlagsAsync } from '@/cli/runtime/run-command'
import { inflect, printDocument, printProgress } from '@/infrastructure/logging/cli-output'
import { applyDatabaseMigrations, discoverConfigFile, refuse, requireApp } from './app-prelude'
import { runFieldPass } from './migrate-field-pass'
import {
  appliedBlock,
  checkBlocks,
  checkFindingRows,
  configTableRefusalRows,
  configTablesBlock,
  contextBlock,
  dryRunBlocks,
} from './migrate-report'
import type { App } from '@/domain/models/app'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'
import type { MigrationFolderState } from '@/infrastructure/database/drizzle/migration-folder-state'
import type { CliBlock } from '@/infrastructure/logging/cli-output'

/**
 * What every mode hands the planner and the apply path alike: the one-shot
 * consent, and the table ids the author wrote (so both read the same renames).
 */
interface MigrateRunOptions {
  readonly allowDestructive: boolean
  readonly authoredTableIds: AuthoredTableIds
}

/** Everything `sovrium migrate` reads from the command line. */
export interface MigrateCommandOptions {
  readonly configFile: string | undefined
  readonly dryRun: boolean
  readonly check: boolean
  /**
   * `--allow-destructive` — the one-shot consent to drop a table the config no
   * longer declares while it still holds rows. Scoped to this invocation: the
   * boot has no equivalent, and nothing about it is remembered.
   */
  readonly allowDestructive: boolean
  /**
   * `--encrypt-fields` / `--decrypt-fields`: rewrite the stored values of the
   * write-only fields declaring `encrypted` to their envelopes, or of those no
   * longer declaring it back to plain text, instead of migrating the schema.
   */
  readonly fieldPass?: 'encrypt' | 'decrypt' | undefined
}

/** Resolve the dialect through the lazy boundary every database import crosses. */
const dialectConfig = async (): Promise<DatabaseDialectConfig> => {
  const { parseDatabaseDialectConfig } =
    await import('@/domain/models/process-env/database/database-dialect')
  return parseDatabaseDialectConfig(process.env)
}

/** Where the migration set stands, read without applying anything. */
const readFolderState = async (): Promise<MigrationFolderState> => {
  const { readMigrationFolderState } =
    await import('@/infrastructure/database/drizzle/migration-folder-state')
  const { Effect } = await import('effect')
  // Run here rather than by the command runner: every Effect module `migrate`
  // reads stays behind its lazy database import, and each mode is a Promise step.
  return Effect.runPromise(readMigrationFolderState(await dialectConfig()))
}

/**
 * The driver's own words, as far as they survive.
 *
 * Effect wraps a failed program's error in a fiber failure whose `message`
 * carries the tagged error's text — which the migrator has already enriched with
 * the `.cause` chain, so `Failed query: …` no longer arrives on its own.
 */
const describeFailure = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Refuse in the failure shape; the command exits 1. */
const fail = (headline: string, detail: readonly string[], guidance: string): never =>
  refuseCommand({ headline, detail, guidance })

/** What `--check` says of a database that cannot be upgraded. */
const failUnsafe = (rows: readonly string[]): never =>
  fail(
    'This database is not safe to migrate.',
    rows,
    'Resolve what is named above, then run sovrium migrate --check again.'
  )

/**
 * `--check`: report where the database stands, and refuse if it cannot be
 * upgraded.
 *
 * Covers BOTH machines. The two-machine `sovrium migrate` design's own table names "a type coercion over
 * populated rows" as Layer B's failure class, so a `--check` that printed
 * "Safe to migrate." while such a coercion would abort the boot would be
 * under-reporting — the thing the two-machine `sovrium migrate` design classes as a defect rather than a
 * limitation.
 *
 * ## On the "no config in reach" caveat
 *
 * the assert-data-not-exit-codes rule for upgrades flags that `runCheck` takes no `App` and asks for the Layer-B section
 * to be conditional on a config resolving. Measured rather than assumed: the
 * COMMAND already requires one. `handleMigrateCommand` calls `requireApp`
 * before dispatching to any mode, and a CLI migrate spec pins that a `migrate`
 * invocation with no discoverable config refuses with
 * `Error: File not found: ./app.yaml` before opening a connection. So an
 * operator down a database tunnel with no config never reaches this function at
 * all, and widening `--check` to Layer B widens nothing.
 *
 * The section is still conditional, because a config can resolve and declare no
 * tables — the report says so rather than staying silent.
 */
const runCheck = async (app: App, options: MigrateRunOptions): Promise<void> => {
  const { readMigrationPreflight } =
    await import('@/infrastructure/database/drizzle/migrate-preflight')
  const { planConfigTableChanges } = await import('@/infrastructure/database/schema/schema-dry-run')
  const { Effect } = await import('effect')

  const config = await dialectConfig()
  const state = await readFolderState()
  // A Promise step, like every mode: the handler rewords any failure but a refusal.
  const findings = await Effect.runPromise(readMigrationPreflight(config))
  // A server the start refuses: nothing else was read of it, so nothing else is said.
  if (findings.versionRefusal !== undefined) return failUnsafe(checkFindingRows(findings))
  // Read-only: `planConfigTableChanges` introspects and, for a changing column,
  // SELECTs its rows. It emits no DDL, which is what keeps `--check`'s
  // "writes nothing" contract true.
  const changes = await Effect.runPromise(planConfigTableChanges(app, config, options))

  // The report goes out FIRST and unconditionally: an operator asked where the
  // database stands, and a blocked upgrade does not make that question moot.
  printDocument(checkBlocks(state, findings, changes))

  const rows = [...checkFindingRows(findings), ...configTableRefusalRows(changes)]
  if (rows.length > 0) return failUnsafe(rows)
}

/** `--dry-run`: name what would change, on both machines, and write nothing. */
const runDryRun = async (app: App, options: MigrateRunOptions): Promise<void> => {
  const { planConfigTableChanges } = await import('@/infrastructure/database/schema/schema-dry-run')
  const { Effect } = await import('effect')

  const config = await dialectConfig()
  const state = await readFolderState()
  // A Promise step, like every mode: the handler rewords any failure but a refusal.
  const changes = await Effect.runPromise(planConfigTableChanges(app, config, options))

  printDocument(dryRunBlocks(state, changes))

  // A recreate is reported as unsimulated because its statements cannot be
  // rendered ahead of time. Whether it would be REFUSED is the one thing about
  // it an operator's maintenance-window decision turns on, and that IS
  // computable read-only — so a dry run that found one exits non-zero rather
  // than reading as a plan the operator can go ahead and apply.
  const refusals = configTableRefusalRows(changes)
  if (refusals.length > 0) {
    return fail(
      'This plan would be refused.',
      refusals,
      'Resolve what is named above, then run sovrium migrate --dry-run again.'
    )
  }
}

/**
 * The files of the dropped tables, removed after the drop committed: the line
 * saying so, and one warning per file the store did not remove, left owed for
 * a later retry. Never a failure: the drop is done.
 */
const removeDroppedFiles = async (keys: readonly string[]): Promise<CliBlock> => {
  if (keys.length === 0) return []
  const { removeDroppedTableFiles } =
    await import('@/infrastructure/database/schema-migration/dropped-table-files')
  const left = await removeDroppedTableFiles(keys)
  const removed = keys.length - left.length
  return [
    ...(removed > 0
      ? [
          {
            glyph: 'ok' as const,
            text: `${inflect(removed, 'file')} of the dropped tables removed.`,
          },
        ]
      : []),
    ...left.map((key) => ({
      glyph: 'warn' as const,
      text: `File ${key} was not removed from storage; it stays owed and is removed on a later retry.`,
    })),
  ]
}

/** The apply path: run both machines, then report the difference they made. */
const runApply = async (app: App, options: MigrateRunOptions): Promise<void> => {
  printProgress('Migrating')

  const before = await readFolderState()
  // Only read once the run committed: a rolled-back drop owes nothing.
  const dropped = { keys: [] as readonly string[] }
  const failure = await applyDatabaseMigrations(app, {
    ...options,
    onDroppedFiles: (keys) => {
      dropped.keys = [...dropped.keys, ...keys]
    },
  }).then(
    () => undefined,
    (error: unknown) => describeFailure(error)
  )
  if (failure !== undefined) {
    return fail(
      'The database was not migrated.',
      failure.split('\n'),
      'Resolve what the driver reported above, then run sovrium migrate again.'
    )
  }

  const after = await readFolderState()
  const files = await removeDroppedFiles(dropped.keys)
  printDocument([
    contextBlock(after),
    appliedBlock(before, after),
    configTablesBlock((app.tables ?? []).map((table) => table.name)),
    ...(files.length > 0 ? [files] : []),
  ])
}

/**
 * Handle `sovrium migrate`.
 *
 * The config is resolved before any mode runs, and before the database is
 * touched: a mistyped invocation on a production box must be inert rather than
 * half-applied. The exit is explicit in every branch because a database
 * connection can outlive the last statement and keep the process alive, and a
 * platform release phase waits on the code.
 */
export const handleMigrateCommand = async (options: MigrateCommandOptions): Promise<void> => {
  if (options.dryRun && options.check) {
    return refuse(
      'Error: --dry-run and --check cannot be combined.\n' +
        '  --check asks whether the upgrade is safe to attempt; --dry-run asks what it would do.\n' +
        '  Run them one at a time.'
    )
  }

  if (options.fieldPass !== undefined && (options.dryRun || options.check)) {
    return refuse(
      'Error: --encrypt-fields and --decrypt-fields cannot be combined with --dry-run or --check.\n' +
        '  The field pass rewrites stored values and reports each field it rewrote.'
    )
  }

  const configFile = options.configFile ?? (await discoverConfigFile())
  const { app, authoredTableIds } = await requireApp(configFile)

  // Every mode now reads `app`: `--check` covers the dynamic tables too
  // (the two-machine `sovrium migrate` design's Layer B), read-only. It still creates nothing — describing a
  // table is exactly what the mode promises to do without building it.
  const runOptions: MigrateRunOptions = {
    allowDestructive: options.allowDestructive,
    authoredTableIds,
  }
  const { fieldPass } = options
  const run = fieldPass
    ? () => runFieldPass(app, fieldPass)
    : options.check
      ? () => runCheck(app, runOptions)
      : options.dryRun
        ? () => runDryRun(app, runOptions)
        : () => runApply(app, runOptions)

  return run().catch((error: unknown) => {
    // A refusal the run already made stands; only a failure to reach the database is reworded.
    rethrowCliStop(error)
    return fail(
      'The database could not be reached.',
      describeFailure(error).split('\n'),
      'Check DATABASE_URL and that the database is reachable, then try again.'
    )
  })
}

/** Which field pass the flags ask for; both at once is refused. */
const fieldPassOf = (flags: {
  readonly encryptFields: boolean
  readonly decryptFields: boolean
}): 'encrypt' | 'decrypt' | undefined => {
  if (flags.encryptFields && flags.decryptFields) {
    return refuse('Error: --encrypt-fields and --decrypt-fields cannot be combined.')
  }
  if (flags.encryptFields) return 'encrypt'
  return flags.decryptFields ? 'decrypt' : undefined
}

/** The flags `sovrium migrate` reads beyond the shared ones. */
export const migrateFlags = defineFlags({
  allowDestructive: flag.switch('--allow-destructive'),
  encryptFields: flag.switch('--encrypt-fields'),
  decryptFields: flag.switch('--decrypt-fields'),
})

/** `sovrium migrate`, as the dispatcher runs it. */
export const migrateCommand = withFlagsAsync(migrateFlags, ({ flags, ...args }) =>
  handleMigrateCommand({
    configFile: args.configFile,
    dryRun: args.dryRun ?? false,
    check: args.check ?? false,
    allowDestructive: flags.allowDestructive,
    fieldPass: fieldPassOf(flags),
  })
)
