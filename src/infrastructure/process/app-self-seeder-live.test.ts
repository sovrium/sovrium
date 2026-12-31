/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AppSelfSeeder,
  type AppSelfSeedRequest,
} from '@/application/ports/services/app-self-seeder'
import {
  NO_WRITE_CONTEXT,
  WriteContext,
  WriteGenerations,
  type WriteContextShape,
  type WrittenRow,
} from '@/application/ports/services/write-context'
import { mutationIdFor } from '@/domain/models/app/tables/realtime-mutation-echo-service'
import { addChannelListener } from '@/infrastructure/realtime/channel-manager'
import { installRealtimeHub } from '@/infrastructure/realtime/current-realtime-hub'
import { makeRealtimeHubState } from '@/infrastructure/realtime/realtime-hub-live'
import { tableChannel } from '@/infrastructure/realtime/record-change-publisher'
import { WriteGenerationsLive } from '@/infrastructure/server/cache/write-generations'
import { AppSelfSeederLive, installAppSelfSeedRunner } from './app-self-seeder-live'
import type { AppSeedReport } from '@/domain/models/api/automations/steps/app-seed'
import type { App } from '@/domain/models/app'

const TABLES = ['companies', 'contacts', 'notes'] as const

const appNamed = (name: string): App =>
  ({
    name,
    tables: TABLES.map((table, index) => ({ id: index + 1, name: table, fields: [] })),
  }) as unknown as App

const REPORT = { mode: 'replace', dryRun: false, tables: [], lines: [] } as unknown as AppSeedReport

const generationsOf = (appId: string): readonly number[] =>
  Effect.runSync(
    Effect.gen(function* () {
      const generations = yield* WriteGenerations
      return yield* Effect.forEach(TABLES, (table) => generations.current(appId, table))
    }).pipe(Effect.provide(WriteGenerationsLive))
  )

/**
 * Every table moved, by one bump: the generations are drawn from one clock per
 * process, so a single bump gives each table the same new value, above all it held.
 */
const expectMovedOnce = (before: readonly number[], after: readonly number[]): void => {
  const [first] = after
  expect(after.every((value) => value === first)).toBe(true)
  expect(after.every((value, index) => value > (before[index] ?? 0))).toBe(true)
}

/** Run one `app/seed` through the live seeder, answering whether it succeeded. */
const seed = (request: AppSelfSeedRequest): Promise<boolean> =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* (yield* AppSelfSeeder).run(request)
    }).pipe(Effect.provide(AppSelfSeederLive), Effect.isSuccess)
  )

describe('AppSelfSeederLive moves the generation of every table once a run is over', () => {
  test('a run moves each table of the app once, however many rows it wrote', async () => {
    installAppSelfSeedRunner(() => Promise.resolve(REPORT))
    const app = appNamed('self-seed-done')
    const before = generationsOf(app.name)

    expect(await seed({ app, mode: 'replace', dryRun: false })).toBe(true)

    expectMovedOnce(before, generationsOf(app.name))
  })

  test('a run that failed part-way moves them too: it may have committed some of it', async () => {
    installAppSelfSeedRunner(() => Promise.reject(new Error('seed data was refused')))
    const app = appNamed('self-seed-failed')
    const before = generationsOf(app.name)

    expect(await seed({ app, mode: 'reset', dryRun: false })).toBe(false)

    expectMovedOnce(before, generationsOf(app.name))
  })

  test('a dry run wrote nothing and moves nothing', async () => {
    installAppSelfSeedRunner(() => Promise.resolve(REPORT))
    const app = appNamed('self-seed-dry')
    const before = generationsOf(app.name)

    expect(await seed({ app, mode: 'reset', dryRun: true })).toBe(true)

    expect(generationsOf(app.name)).toEqual(before)
  })
})

/** Run one seed, listening to every table, with `context` as the starting request's. */
const seedListening = async (
  request: AppSelfSeedRequest,
  context: WriteContextShape = NO_WRITE_CONTEXT
): Promise<readonly Readonly<Record<string | symbol, unknown>>[]> => {
  const told: Readonly<Record<string | symbol, unknown>>[] = []
  const stops = TABLES.map((table) =>
    addChannelListener(tableChannel(request.app.name, table), (event) => {
      told.push(event)
    })
  )
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        return yield* (yield* AppSelfSeeder).run(request)
      }).pipe(
        Effect.provide(AppSelfSeederLive),
        Effect.provideService(WriteContext, context),
        Effect.isSuccess
      )
    )
    return told
  } finally {
    stops.forEach((stop) => stop())
  }
}

const reportOf = (tables: AppSeedReport['tables']): AppSeedReport =>
  ({ mode: 'replace', dryRun: false, tables, lines: [] }) as unknown as AppSeedReport

describe('AppSelfSeederLive tells each table it wrote or emptied, once, to be read again', () => {
  const hub: { uninstall: () => void } = { uninstall: () => undefined }
  beforeEach(() => {
    hub.uninstall = installRealtimeHub(makeRealtimeHubState())
  })
  afterEach(() => {
    hub.uninstall()
  })

  test('one row-free notice per table seeded or emptied, none for a table skipped', async () => {
    installAppSelfSeedRunner(() =>
      Promise.resolve(
        reportOf([
          { table: 'contacts', outcome: 'seeded', created: 3, updated: 0, deleted: 5 },
          { table: 'notes', outcome: 'skipped', created: 0, updated: 0, present: 2 },
        ])
      )
    )
    const told = await seedListening({
      app: appNamed('self-seed-told'),
      mode: 'if-empty',
      dryRun: false,
    })

    expect(told.map((event) => event['table'])).toEqual(['contacts'])
    expect(told[0]).toMatchObject({ type: 'resync', table: 'contacts', reason: 'bulk-change' })
    expect(Object.keys(told[0] ?? {}).toSorted()).toEqual(
      ['reason', 'rows', 'table', 'timestamp', 'type'].toSorted()
    )
  })

  test('a failed run tells every table, a dry run tells none', async () => {
    installAppSelfSeedRunner(() => Promise.reject(new Error('seed data was refused')))
    const failed = await seedListening({
      app: appNamed('self-seed-told-failed'),
      mode: 'reset',
      dryRun: false,
    })
    expect(failed.map((event) => event['table']).toSorted()).toEqual([...TABLES].toSorted())

    installAppSelfSeedRunner(() => Promise.resolve(REPORT))
    const dry = await seedListening({
      app: appNamed('self-seed-told-dry'),
      mode: 'reset',
      dryRun: true,
    })
    expect(dry).toEqual([])
  })

  test("the notice carries the starting request's mutation id to its session only, and the answer lists the table without ids", async () => {
    installAppSelfSeedRunner(() =>
      Promise.resolve(
        reportOf([{ table: 'companies', outcome: 'emptied', created: 0, updated: 0, deleted: 4 }])
      )
    )
    const noted: WrittenRow[] = []
    const context: WriteContextShape = {
      ...NO_WRITE_CONTEXT,
      mutationId: 'run-7',
      writerSessionId: () => 'session-ines',
      noteWritten: (rows) =>
        Effect.sync(() => {
          noted.push(...rows)
        }),
    }
    const told = await seedListening(
      { app: appNamed('self-seed-told-echo'), mode: 'reset', dryRun: false },
      context
    )

    expect(told).toHaveLength(1)
    expect(mutationIdFor(told[0] ?? {}, 'session-ines')).toBe('run-7')
    expect(mutationIdFor(told[0] ?? {}, 'session-other')).toBeUndefined()
    expect(noted).toEqual([
      { tableName: 'companies', wholeTable: true, generation: expect.any(Number) },
    ])
    expect(noted[0]?.generation).toBe(generationsOf('self-seed-told-echo')[0])
  })
})
