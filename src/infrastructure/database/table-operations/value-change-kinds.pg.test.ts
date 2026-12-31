/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Every change of kind that may keep only part of a value, on SQLite and on
 * PostgreSQL: what stops a table that allows no loss, what a table that allows
 * it announces, and what each record holds then.
 */

import { SQL } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Cause, Effect, Exit } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { heldTextExpression } from '../sql/held-value-text'
import { getExistingColumns, postgresTransactionLike } from '../sql/sql-execution'
import { buildTablePrimaryKeyTypesMap } from './column-generators'
import { generateCreateTableSQL } from './create-table-sql'
import { planStructure } from './structure-plan'
import { migrateExistingTableEffect } from './table-migrate-effects'
import type { TransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'value-change-kinds.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const NUMBERS = ['decimal', 'currency', 'percentage']
const WHOLE = ['integer', 'rating', 'progress', 'duration']
const TEXTS = ['single-line-text', 'long-text', 'rich-text', 'email', 'url', 'phone-number']
const CHOICES: ReadonlySet<string> = new Set(['single-select', 'status', 'multi-select'])

/** What a record of a detail of `type` holds when `one` is typed: a list of one, for several choices. */
const typedIn = (type: string, one: string): string =>
  type === 'multi-select' ? JSON.stringify([one]) : one

/** What each kind needs beside its name, `held` being the choices it offers. */
const settingsOf = (type: string, held: readonly string[]): object => {
  if (type === 'multi-select') return { options: held.map((one) => JSON.parse(one)[0]) }
  if (CHOICES.has(type)) return { options: held }
  if (type === 'rating') return { max: 5 }
  return type === 'currency' ? { currency: 'EUR' } : {}
}

const things = (type: string, held: readonly string[], allowDestructive = false): Table =>
  ({
    id: 1,
    name: 'things',
    fields: [
      { id: 1, name: 'label', type: 'single-line-text' },
      { id: 2, name: 'detail', type, ...settingsOf(type, held) },
    ],
    ...(allowDestructive ? { allowDestructive } : {}),
  }) as unknown as Table

/** One database a case runs in: its table made afresh, then read as text. */
interface Engine {
  readonly tx: () => TransactionLike
  readonly fresh: (create: string, held: readonly string[]) => Promise<void>
  readonly held: () => Promise<readonly (string | null)[]>
}

/** What the start does with a changed detail: what it announces, what stops it, what is held then. */
const startedOn = async (
  engine: Engine,
  [before, after]: readonly [before: Table, after: Table],
  held: readonly string[]
) => {
  const tx = engine.tx()
  const keyTypes = buildTablePrimaryKeyTypesMap([before])
  await engine.fresh(
    generateCreateTableSQL(before, { dialect: tx.dialect, tablePrimaryKeyTypes: keyTypes }),
    held
  )
  const params = {
    ...{ tx, table: after, source: 'things', physicalTableName: 'things' },
    existingColumns: await Effect.runPromise(getExistingColumns(tx, 'things')),
    previousSchema: { tables: [before] },
    tablePrimaryKeyTypes: keyTypes,
  }
  const plan = await Effect.runPromise(planStructure(params))
  const exit = await Effect.runPromiseExit(migrateExistingTableEffect(params))
  return {
    losses: plan.rewrites.losses,
    refusals: [...plan.refusals, ...plan.rewrites.refusals],
    stopped: Exit.isSuccess(exit) ? undefined : String(Cause.squash(exit.cause)),
    held: await engine.held(),
  }
}

/** The same for a change of kind, the choices offered being those held. */
const started = (
  engine: Engine,
  pair: readonly [from: string, to: string],
  held: readonly string[],
  allowDestructive: boolean
) => startedOn(engine, [things(pair[0], held), things(pair[1], held, allowDestructive)], held)

const pairs = (from: readonly string[], to: readonly string[]) =>
  from.flatMap((one) => to.map((other) => [one, other] as const))

/** Each change that keeps part of a value: what is typed, the one cut, and what is held after a yes. */
const KEPT_IN_PART = [
  ...pairs(NUMBERS, WHOLE).map((pair) => ({
    pair,
    typed: ['2.5', '4'],
    cut: '2.5',
    becomes: ['3', '4'],
  })),
  {
    pair: ['datetime', 'time'] as const,
    typed: ['2026-01-02T03:04:05.000Z'],
    cut: '2026-01-02T03:04:05.000Z',
    becomes: ['03:04:05'],
  },
  {
    pair: ['datetime', 'date'] as const,
    typed: ['2026-01-02T03:04:05.000Z', '2026-01-05T00:00:00.000Z'],
    cut: '2026-01-02T03:04:05.000Z',
    becomes: ['2026-01-02', '2026-01-05'],
  },
  ...pairs([...TEXTS, ...CHOICES], ['date']).map((pair) => ({
    pair,
    typed: ['2026-01-02T03:04:05Z', '2026-01-05', '2026-01-06T00:00:00Z'],
    cut: '2026-01-02T03:04:05Z',
    becomes: ['2026-01-02', '2026-01-05', '2026-01-06'],
  })),
  ...pairs(['long-text', ...CHOICES], ['time']).map((pair) => ({
    pair,
    typed: ['08:05:30.123456', '8:05'],
    cut: '08:05:30.123456',
    becomes: ['08:05:30.123', '08:05:00'],
  })),
  ...pairs(['long-text', ...CHOICES], ['datetime']).map((pair) => ({
    pair,
    typed: ['2026-01-02T03:04:05.123456Z', '2026-01-05'],
    cut: '2026-01-02T03:04:05.123456Z',
    becomes: ['2026-01-02T03:04:05.123Z', '2026-01-05T00:00:00.000Z'],
  })),
]

const matrixOn = (dialect: string, engineOf: () => Engine): void => {
  test.each(KEPT_IN_PART.map((each) => [each.pair.join(' to '), each] as const))(
    `${dialect}: %s stops, then keeps the nearest value once allowed`,
    async (_, { pair, typed: said, cut: gone, becomes }) => {
      const typed = said.map((one) => typedIn(pair[0], one))
      const cut = typedIn(pair[0], gone)
      const refused = await started(engineOf(), pair, typed, false)
      expect(refused.refusals.join()).toContain('it can hold only part of the value')
      expect(refused.refusals.join()).toMatch(/holds in 1 row: `/)
      expect(refused.refusals.join()).toContain(cut)
      expect(refused.stopped).toContain(refused.refusals.join())
      expect(refused.held.map(String).map((each) => each.replace(/\.?0+$/, ''))).toEqual(
        typed.map((each) => each.replace(/\.?0+$/, ''))
      )

      const allowed = await started(engineOf(), pair, typed, true)
      expect(allowed.stopped).toBeUndefined()
      expect(allowed.losses).toHaveLength(1)
      expect(allowed.losses[0]).toContain(
        `would change \`things.detail\` in 1 row to the nearest value ${pair[1]} can hold: \`${cut}`
      )
      expect(allowed.held).toEqual(becomes)
    }
  )

  test.each(
    pairs([...TEXTS, ...CHOICES], ['time']).map((pair) => [pair.join(' to '), pair] as const)
  )(`${dialect}: %s reads an hour alone, never one after a day`, async (_, pair) => {
    const typed = ['2026-01-02 08:05', '8:05'].map((one) => typedIn(pair[0], one))
    const [untouched] = (await started(engineOf(), pair, typed, false)).held
    expect(untouched).toBe(typed[0])

    const allowed = await started(engineOf(), pair, typed, true)
    expect(allowed.losses.join()).toContain('would clear `things.detail` in 1 row')
    expect(allowed.held).toEqual([null, '08:05:00'])
  })

  test(`${dialect}: a choice spelled like a list is kept, made a text or when another choice goes`, async () => {
    const held = ['[1]', '[2]']
    const before = things('single-select', [...held, 'a'])
    for (const after of [
      ...[things('long-text', []), things('single-select', held)],
      ...[things('long-text', [], true), things('single-select', held, true)],
    ])
      expect(await startedOn(engineOf(), [before, after], held)).toEqual({
        ...{ losses: [], refusals: [], stopped: undefined, held },
      })
  })

  test(`${dialect}: a moment written out as a text keeps its last digit`, async () => {
    const typed = ['2026-01-02T03:04:05.123456Z', '2026-01-02T03:04:05.250Z']
    const written = await started(engineOf(), ['datetime', 'long-text'], typed, false)
    expect(written).toEqual({ losses: [], refusals: [], stopped: undefined, held: typed })
  })
}

describe('a change of kind that keeps part of a value', () => {
  const db = new Database(':memory:')
  matrixOn('SQLite', () => ({
    tx: () => sqliteTransactionLike(db),
    fresh: async (create, held) => {
      db.run('DROP TABLE IF EXISTS things')
      db.run(create)
      for (const each of held)
        db.query('INSERT INTO things (label, detail) VALUES (?, ?)').run('one', each)
    },
    held: async () =>
      (
        db.query('SELECT CAST(detail AS TEXT) AS held FROM things ORDER BY id').all() as {
          readonly held: string | null
        }[]
      ).map((row) => row.held),
  }))
})

describe.skipIf(!dockerReachable)('the same changes on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri(), { max: 1 })
    await client.unsafe("SET TIME ZONE 'UTC'")
  }, 120_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  matrixOn('PostgreSQL', () => ({
    tx: () => postgresTransactionLike(client),
    fresh: async (create, held) => {
      await client.unsafe('DROP TABLE IF EXISTS things CASCADE')
      await client.unsafe(create)
      for (const each of held)
        await client.unsafe(
          `INSERT INTO things (label, detail) VALUES ('one', '${each.replace(/^\[(".*)\]$/, '{$1}')}')`
        )
    },
    held: async () => {
      const [column] = await client.unsafe(
        "SELECT data_type AS type FROM information_schema.columns WHERE table_name = 'things' AND column_name = 'detail'"
      )
      const rows: readonly { readonly held: string | null }[] = await client.unsafe(
        `SELECT ${heldTextExpression('postgres', 'detail', column.type)} AS held FROM things ORDER BY id`
      )
      return rows.map((row) => row.held)
    },
  }))
})
