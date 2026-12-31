/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium seed --remove [--yes] [--dry-run] [--report <file>]
 *   [--organization <id>]` — take the sample records and accounts a seed added
 * out of an app, for good, and nothing a person wrote.
 *
 * It reads the notes the seed left (`sample-notes.ts`), never the seed files:
 * what a file lists today says nothing of who wrote a record. It prints what
 * would go, asks once, and removes everything in one transaction. As a seed
 * does, it starts no automation and calls no webhook.
 */

import { Effect } from 'effect'
import { auditEntryFor } from '@/application/use-cases/admin/audit-log-emit'
import {
  applyDatabaseMigrations,
  discoverConfigFile,
  refuse,
  requireApp,
} from '@/cli/commands/app-prelude'
import { confirmOrFail, isInteractive } from '@/cli/runtime/confirm-prompt'
import { CliRefusal, rethrowCliStop } from '@/cli/runtime/run-command'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import {
  nothingToRemoveLines,
  removalPlanLines,
  removedLine,
} from '@/domain/models/app/tables/sample-removal-lines'
import { removesNothing } from '@/domain/models/app/tables/sample-removal-service'
import { findOrganizationStanding } from '@/infrastructure/database/repositories/auth/organization-lifecycle-repository-live'
import { planSampleRemoval, removeSamples } from '@/infrastructure/database/samples/sample-removal'
import { renderLine } from '@/infrastructure/logging/cli-output'
import { notifyWrittenTables } from '@/infrastructure/server/cache/write-generations'
import { seedDatabase } from './database'
import { NO_SEED_FLAGS, type SeedFlags } from './flags'
import { writeFailureReport, writeReportFile } from './report'
import { asWritingCommand } from './writing-command'
import type { SeedCommandOptions } from '@/cli/commands/seed'
import type { App } from '@/domain/models/app'
import type { SampleRemovalReport } from '@/domain/models/app/tables/sample-removal-service'

/** The flags of a seed that mean nothing to a removal, in the order the help lists them. */
const SEEDING_FLAGS = [
  '--dir',
  '--mode',
  '--table',
  '--as',
  '--today',
  '--request',
  '--app',
  '--remote',
] as const

const NOTHING_REMOVED = 'Nothing was removed.'

/** Refuse a flag that says how to seed, or where: a removal reads neither. */
const refuseSeedingFlags = (flags: SeedFlags): void => {
  const given = [
    ...SEEDING_FLAGS.filter((name) => flags[name].given),
    ...(flags.baseline ? ['--baseline'] : []),
  ]
  if (given.length === 0) return
  refuse(
    `Error: --remove cannot be used with ${given.join(', ')}. It takes the sample records out of the app ` +
      `on this machine, whichever file added them. ${NOTHING_REMOVED}`
  )
}

/** Refuse a run that names no organisation where it must, or one that does not exist. */
const requireOrganization = async (app: App, organizationId: string | undefined): Promise<void> => {
  if (!servesOrganizations(app)) {
    if (organizationId === undefined) return
    refuse(
      `Error: --organization names a customer organisation, and this app declares no \`auth.organizations\`. ${NOTHING_REMOVED}`
    )
  }
  if (organizationId === undefined) {
    return refuse(
      'Error: this app holds the records of customer organisations. Name the one whose sample records to remove ' +
        `with --organization <id> (\`sovrium organizations list\` prints them). ${NOTHING_REMOVED}`
    )
  }
  if ((await findOrganizationStanding(seedDatabase().client, organizationId)) === undefined) {
    refuse(
      `Error: No organisation has the id ${organizationId}. \`sovrium organizations list\` prints them. ${NOTHING_REMOVED}`
    )
  }
}

const print = (lines: readonly string[]): void => Effect.runSync(renderLine(lines.join('\n')))

/** Ask once, unless `--yes` answered: Enter keeps the records. */
const confirm = (yes: boolean): Promise<void> =>
  Effect.runPromise(
    confirmOrFail({
      yes,
      question: 'Remove them?',
      enterMeansYes: false,
      refusal: isInteractive()
        ? new CliRefusal({
            headline: 'Nothing was removed.',
            guidance: 'Answer y at the question to remove them.',
          })
        : new CliRefusal({
            headline: 'Nothing was removed: there is no terminal to ask in.',
            guidance: 'Add --yes to remove them without a question.',
          }),
    })
  )

/** What the activity log keeps of a removal: how many records per table, and how many accounts. */
const entryOf = ({ tables, accounts }: SampleRemovalReport, organizationId: string | undefined) =>
  Effect.runPromise(
    auditEntryFor({
      action: AUDIT_ACTIONS.SAMPLE_RECORDS_REMOVED,
      actor: { id: null, type: 'system', role: 'operator' },
      resourceId: organizationId ?? 'sample-records',
      severity: 'warning',
      result: 'success',
      transport: 'cli',
      metadata: {
        tables: Object.fromEntries(
          tables.filter(({ removed }) => removed > 0).map(({ table, removed }) => [table, removed])
        ),
        accounts: accounts.removed,
      },
    })
  )

const remove = async (options: SeedCommandOptions, flags: SeedFlags): Promise<void> => {
  refuseSeedingFlags(flags)
  const { app, authoredTableIds } = await requireApp(
    options.configFile ?? (await discoverConfigFile())
  )
  await applyDatabaseMigrations(app, { authoredTableIds })
  await requireOrganization(app, options.organization)
  const database = seedDatabase()
  const scope = { app, organizationId: options.organization }
  const keep = (report: SampleRemovalReport): void => {
    if (flags.report !== undefined) writeReportFile(flags.report, report)
  }

  const plan = await planSampleRemoval(database, scope)
  const shown = { ...plan.report, dryRun: options.dryRun }
  if (removesNothing(plan.report)) {
    print(nothingToRemoveLines(plan.report, plan.verdicts, plan.noted))
    return keep(shown)
  }
  print(removalPlanLines(plan.report, plan.verdicts))
  if (options.dryRun) {
    print(['Dry run: nothing was removed.'])
    return keep(shown)
  }
  await confirm(flags.yes)

  const done = await asWritingCommand(async () => {
    const report = await removeSamples(database, scope, plan, (result) =>
      entryOf(result, options.organization)
    )
    // Any table may have held a record that named one of these people.
    await Effect.runPromise(notifyWrittenTables((app.tables ?? []).map(({ name }) => name)))
    return report
  }).catch((error: unknown) => {
    rethrowCliStop(error)
    return refuse(
      `Error: the sample records could not be removed: ${error instanceof Error ? error.message : String(error)}`
    )
  })
  print([removesNothing(done) ? 'No sample records to remove.' : removedLine(done)])
  keep(done)
}

/** Handle `sovrium seed --remove`. */
export const handleSeedRemove = async (options: SeedCommandOptions): Promise<void> => {
  const flags = options.flags ?? NO_SEED_FLAGS
  return remove(options, flags).catch((error: unknown) => {
    if (flags.report !== undefined) writeFailureReport(flags.report, error)
    throw error
  })
}
