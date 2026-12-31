/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result } from 'effect'
import { createAll, type CreateRowsInput, type TableUnitRunner } from './create-rows'
import { emptyKeyIndex, withKey, type SeedKeyIndex, type SeedResolveContext } from './resolve'
import { SeedWriteError } from './write-error'
import type { PlannedSeedTable } from '@/application/use-cases/seed/seed-plan'

/**
 * A table's writes are handed to the unit runner as ONE program for all of its
 * rows, and ONE for its many-to-many links — never one per row. The runner is
 * a test double: it records each program it is handed and answers the index
 * every row would have been given, so no database is involved.
 */

const literal = (value: unknown) => ({ kind: 'literal' as const, value })
const ref = (table: string, key: string) => ({ kind: 'ref' as const, ref: { table, key } })
const refs = (table: string, keys: readonly string[]) => ({
  kind: 'refs' as const,
  refs: keys.map((key) => ({ table, key })),
})

const KEYS = ['a', 'b', 'c', 'd', 'e'] as const

/** `contacts`, five rows, each linked to a company through a many-to-many field. */
const contacts = (withLinks: boolean): PlannedSeedTable => ({
  name: 'contacts',
  fileName: 'contacts.yaml',
  mergeOn: [],
  manyToManyFields: withLinks ? ['companies'] : [],
  inScope: true,
  records: KEYS.map((key) => ({
    key,
    fields: {
      name: literal(`Contact ${key}`),
      ...(withLinks ? { companies: refs('companies', ['acme']) } : {}),
    },
  })),
})

const context = {
  plan: { tables: [] },
  tables: [{ name: 'contacts', fields: [{ name: 'name', type: 'single-line-text' }] }],
  seedDir: '/seed',
  accounts: new Map(),
  storeAssets: false,
} as unknown as SeedResolveContext

/** The run, written through `run`; the record programs are never reached by a double. */
const inputWith = (run: TableUnitRunner): CreateRowsInput =>
  ({
    app: { name: 'crm', tables: [] },
    tables: context.tables,
    session: { userId: 'system' },
    programs: { create: () => undefined, update: () => undefined },
    run,
  }) as unknown as CreateRowsInput

/** The index once the companies and every contact exist. */
const written: SeedKeyIndex = KEYS.reduce(
  (index, key, position) => withKey(index, 'contacts', key, position + 1),
  withKey(emptyKeyIndex, 'companies', 'acme', 1)
)

/** A runner that counts the units it is handed and answers {@link written}. */
const countingRunner = () => {
  const units: unknown[] = []
  const run: TableUnitRunner = async <A>(program: unknown) => {
    units.push(program)
    // The double answers what the rows unit would; the links unit's answer is unread.
    return Result.succeed(written as unknown as A)
  }
  return { run, units }
}

const REFUSAL = new SeedWriteError('contacts.yaml (key "c"): UNIQUE constraint failed')
const refusing: TableUnitRunner = async () => Result.fail(REFUSAL)
const locked: TableUnitRunner = async () => Result.fail(new Error('database is locked'))

describe('createAll', () => {
  test('five rows are written as one unit, and their links as one more', async () => {
    const { run, units } = countingRunner()
    const rows = await createAll(inputWith(run), context, emptyKeyIndex, contacts(true))
    expect(units).toHaveLength(1)
    expect(rows.index).toBe(written)

    const finished = await rows.finish(rows.index)
    expect(units).toHaveLength(2)
    expect(finished.value).toEqual(['contacts: created 5 records'])
  })

  test('a table with no many-to-many link opens no second unit', async () => {
    const { run, units } = countingRunner()
    const rows = await createAll(inputWith(run), context, emptyKeyIndex, contacts(false))
    await rows.finish(rows.index)
    expect(units).toHaveLength(1)
  })

  test('an empty table opens no unit at all', async () => {
    const { run, units } = countingRunner()
    const empty = { ...contacts(false), records: [] }
    const rows = await createAll(inputWith(run), context, emptyKeyIndex, empty)
    await rows.finish(rows.index)
    expect(units).toHaveLength(0)
    expect(rows.index).toBe(emptyKeyIndex)
  })

  test("the unit's refusal is the run's error, as the unit raised it", async () => {
    await expect(
      createAll(inputWith(refusing), context, emptyKeyIndex, contacts(false))
    ).rejects.toBe(REFUSAL)
  })

  test('a failure that is not a refusal still names the file', async () => {
    await expect(
      createAll(inputWith(locked), context, emptyKeyIndex, contacts(false))
    ).rejects.toThrow('contacts.yaml: database is locked')
  })

  test('a reference to an unknown row is refused before any unit opens', async () => {
    const { run, units } = countingRunner()
    const dangling = {
      ...contacts(false),
      records: [{ key: 'a', fields: { company: ref('companies', 'nowhere') } }],
    }
    await expect(createAll(inputWith(run), context, emptyKeyIndex, dangling)).rejects.toThrow(
      'nowhere'
    )
    expect(units).toHaveLength(0)
  })
})
