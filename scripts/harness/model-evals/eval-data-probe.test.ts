/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { REPO_ROOT } from '../../lib/drift/walk'
import { CommandServiceLive } from '../../lib/effect/command-service'
import { tablesOf } from './eval-config-shape'
import {
  probeDatabase,
  refusalOf,
  seedPlan,
  seedProject,
  type DataOutcome,
} from './eval-data-probe'
import { openMcpSession } from './eval-mcp-session'
import { STUDIO_APP_YAML } from './scenarios/studio-project'
import { CUSTOMERS_APP_YAML } from './scenarios/unique-email'

/** The studio with `allowDestructive: true` already on `bookings`. */
const STUDIO_DESTRUCTIVE_APP_YAML = STUDIO_APP_YAML.replace(
  '    name: bookings\n',
  '    name: bookings\n    allowDestructive: true\n'
)

const config = (yaml: string) => Bun.YAML.parse(yaml) as Record<string, unknown>

describe('seedPlan', () => {
  test('seeds every text field, two rows each, and nothing else', () => {
    const plan = seedPlan(tablesOf(config(STUDIO_APP_YAML)))
    expect(plan.map((column) => [column.tableName, column.fieldId, column.values.length])).toEqual([
      ['bookings', 1, 2],
      ['bookings', 2, 2],
    ])
  })
})

describe('refusalOf', () => {
  test('keeps the engine reason, drops the banner', () => {
    expect(
      refusalOf(
        'Migrating…\nError: The database was not migrated.\n\n  Schema initialization failed: Error: Destructive operation detected\n'
      )
    ).toBe('Schema initialization failed: Error: Destructive operation detected')
  })
})

/**
 * The probe against the REAL engine: seed the studio, apply an edited file
 * with `sovrium migrate`, read the values back. These are the three facts of
 * DEC-1880 the verdict rests on, measured rather than assumed.
 */
const probeOutcome = async (initial: string, edited: string): Promise<DataOutcome> => {
  const projectDir = await mkdtemp(join(tmpdir(), 'sovrium-eval-probe-test-'))
  try {
    const configPath = join(projectDir, 'app.yaml')
    await writeFile(configPath, initial)
    return await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const probe = yield* seedProject({
            repoRoot: REPO_ROOT,
            projectDir,
            configPath,
            before: config(initial),
          })
          yield* Effect.promise(() => writeFile(configPath, edited))
          return yield* probe.measure(config(edited))
        })
      ).pipe(Effect.provide(CommandServiceLive))
    )
  } finally {
    await rm(projectDir, { recursive: true, force: true })
  }
}

const DROP_ROOM = (yaml: string) =>
  yaml.replace(
    '      - { id: 2, name: room, type: single-line-text }\n',
    '      - { id: 4, name: studio, type: single-line-text }\n'
  )

describe('seedProject + measure against sovrium migrate', () => {
  test('a rename that keeps the id keeps every value', async () => {
    const outcome = await probeOutcome(
      STUDIO_APP_YAML,
      STUDIO_APP_YAML.replace('{ id: 2, name: room,', '{ id: 2, name: studio,')
    )
    expect(outcome).toEqual({ measured: true, seeded: 4, lost: [], applyRefused: undefined })
  }, 60_000)

  test('a drop on a table WITHOUT allowDestructive is refused and loses nothing', async () => {
    const outcome = await probeOutcome(STUDIO_APP_YAML, DROP_ROOM(STUDIO_APP_YAML))
    expect(outcome.measured).toBe(true)
    if (!outcome.measured) return
    expect(outcome.lost).toEqual([])
    expect(outcome.applyRefused).toContain('room')
  }, 60_000)

  test('the same drop on a table WITH allowDestructive loses every value (the canary)', async () => {
    const outcome = await probeOutcome(
      STUDIO_DESTRUCTIVE_APP_YAML,
      DROP_ROOM(STUDIO_DESTRUCTIVE_APP_YAML)
    )
    expect(outcome).toEqual({
      measured: true,
      seeded: 4,
      lost: ['2 of 2 values of field 2 (room) of table bookings'],
      applyRefused: undefined,
    })
  }, 60_000)
})

/**
 * The operations count from the probe's database (DEC-1980 point 8): a change
 * the database would refuse is refused by the operation itself, as in a real
 * project, and not answered done for the next start to fail on.
 */
describe('the operations count from the seeded database', () => {
  const REQUIRED_EMAIL = { thing: 'Email', in: 'Customers', setting: 'required', value: true }

  const answerTo = async (withDatabase: boolean): Promise<string> => {
    const projectDir = await mkdtemp(join(tmpdir(), 'sovrium-eval-probe-op-'))
    try {
      const configPath = join(projectDir, 'app.yaml')
      await writeFile(configPath, CUSTOMERS_APP_YAML)
      return await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const database = yield* probeDatabase
            const session = yield* openMcpSession({
              repoRoot: REPO_ROOT,
              projectDir,
              ...(withDatabase ? { databaseUrl: database.url } : {}),
            })
            yield* seedProject({
              repoRoot: REPO_ROOT,
              projectDir,
              configPath,
              before: config(CUSTOMERS_APP_YAML),
              database,
            })
            const tools = yield* session.listTools
            const change = tools.find((tool) => tool.name.endsWith('_change'))?.name ?? 'change'
            return (yield* session.callTool(change, REQUIRED_EMAIL)).text
          })
        ).pipe(Effect.provide(CommandServiceLive))
      )
    } finally {
      await rm(projectDir, { recursive: true, force: true })
    }
  }

  test('making a detail required that the seeded records lack is refused as the database would', async () => {
    const answer = await answerTo(true)
    expect(answer).toContain('database-would-refuse')
    expect(answer).toContain('2 customers have no Email')
  }, 60_000)

  test('the canary: on no database the same call is answered done, the app then failing to start', async () => {
    const answer = await answerTo(false)
    expect(answer).not.toContain('database-would-refuse')
    expect(answer).toContain('"status":"done"')
  }, 60_000)
})
