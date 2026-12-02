/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Exit, Layer, Semaphore } from 'effect'
import {
  AppSelfSeedError,
  AppSelfSeeder,
  type AppSelfSeedRequest,
  type AppSelfSeedRunner,
} from '@/application/ports/services/app-self-seeder'
import { WriteContext, type WriteContextShape } from '@/application/ports/services/write-context'
import { publishTableResyncs } from '@/infrastructure/realtime/record-change-publisher'
import { bumpWriteGenerations } from '@/infrastructure/server/cache/write-generations'
import type { AppSeedReport } from '@/domain/models/api/automations/steps/app-seed'
import type { MutationEcho } from '@/domain/models/app/tables/realtime-mutation-echo-service'

/**
 * The `AppSelfSeeder` of this process: the seeder its entry point installed.
 *
 * The seeder `app/seed` runs is the one `sovrium seed` runs, and it lives with
 * the command — a composition root, which writes rows through the table
 * programs and creates accounts through the app layer. Nothing below a
 * composition root may reach it, so the dependency is turned round: `sovrium
 * start` installs it here before the server boots, and the automation runtime
 * reads it through the port. A process that installed none — a library
 * embedding, a static build — answers every run with a refusal naming why.
 *
 * Process-local by design, like the boot instant (`server-boot-instant.ts`):
 * Sovrium runs one server per process, and the seeder is bound to the config
 * file that server was started with.
 */

let installedRunner: AppSelfSeedRunner | undefined = undefined

/** Hand the server the seeder `app/seed` runs. The last installation wins. */
export const installAppSelfSeedRunner = (runner: AppSelfSeedRunner): void => {
  installedRunner = runner
}

/**
 * One self-seed at a time in this process. A seed run is several statements
 * outside any one transaction — a reset empties every table, prunes accounts,
 * then writes the seed — so two runs started together (a cron tick and a hand
 * trigger, or two automations) would interleave their deletes and inserts and
 * leave a mix of both. The second waits for the first.
 */
const oneRunAtATime = Semaphore.makeUnsafe(1)

const NOT_INSTALLED =
  'app/seed: this process was not started by `sovrium start`, so it has no seed folder to read'

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause)

/** The tables with a relationship field to `tableName`: a delete there reaches their links. */
const linkingTables = (app: AppSelfSeedRequest['app'], tableName: string): readonly string[] =>
  (app.tables ?? [])
    .filter((table) =>
      table.fields.some(
        (field) =>
          field.type === 'relationship' &&
          'relatedTable' in field &&
          field.relatedTable === tableName
      )
    )
    .map((table) => table.name)

/**
 * The tables a finished run wrote or emptied, by its report: every table it
 * seeded or emptied and, under `replace` (whose deletes a link carries into
 * other tables), the tables linking to them. A run that failed reports
 * nothing, and may have committed part of it: every table of the app.
 */
const tablesTouched = (request: AppSelfSeedRequest, report: AppSeedReport | undefined) => {
  const every = (request.app.tables ?? []).map((table) => table.name)
  if (report === undefined) return every
  const written = report.tables
    .filter((result) => result.outcome !== 'skipped')
    .map((result) => result.table)
  const linked =
    request.mode === 'replace' ? written.flatMap((t) => linkingTables(request.app, t)) : []
  const touched = new Set([...written, ...linked])
  return every.filter((name) => touched.has(name))
}

/** The mutation echo of the request that started the run, for its own session only. */
const echoOf = (write: WriteContextShape): MutationEcho | undefined => {
  const sessionId = write.writerSessionId()
  return write.mutationId === undefined || sessionId === undefined
    ? undefined
    : { mutationId: write.mutationId, sessionId }
}

/**
 * Once a run that may have written is over, every table of the app moves its
 * write generation once, so no answer cached before the run outlives it; then
 * each table it wrote or emptied is told once, by one `resync` notice, to be
 * read again, and noted as changed as a whole in the starting request's
 * answer (`X-Sovrium-Wrote`, listed without ids).
 *
 * The run's rows announce nothing one by one (`seed/silent.ts`): a seed run is
 * one operator act on the app's state, its `replace` and `reset` deletes are
 * plain deletes not known row by row, and a reset of thousands of rows must
 * not become thousands of frames per open page. The notice names the table and
 * nothing else, reaches every reader of it, and carries the starting request's
 * mutation id to that request's own session only. A run that failed part-way
 * may have committed some of it, so it moves and tells too; a dry run wrote
 * nothing and does neither.
 */
const announceSeededTables = (
  request: AppSelfSeedRequest,
  report: AppSeedReport | undefined
): Effect.Effect<void> =>
  request.dryRun
    ? Effect.void
    : Effect.gen(function* () {
        const { app } = request
        const generations = bumpWriteGenerations(
          app.name,
          (app.tables ?? []).map((table) => table.name)
        )
        const told = tablesTouched(request, report)
        const write = yield* WriteContext
        publishTableResyncs({ appId: app.name, tableNames: told, echo: echoOf(write) })
        yield* write.noteWritten(
          told.map((tableName) => ({
            tableName,
            wholeTable: true as const,
            generation: generations.get(tableName) ?? 0,
          }))
        )
      })

export const AppSelfSeederLive = Layer.succeed(AppSelfSeeder, {
  run: (request) =>
    Effect.suspend(() => {
      const runner = installedRunner
      return runner === undefined
        ? Effect.fail(new AppSelfSeedError({ message: NOT_INSTALLED }))
        : Effect.tryPromise({
            try: () => runner(request),
            catch: (cause) => new AppSelfSeedError({ message: messageOf(cause), cause }),
          }).pipe(
            // However it ends — done, failed or interrupted — the tables are told.
            Effect.onExit((exit) =>
              announceSeededTables(request, Exit.isSuccess(exit) ? exit.value : undefined)
            )
          )
    }).pipe(oneRunAtATime.withPermits(1), Effect.withSpan('process.app-self-seed')),
})
