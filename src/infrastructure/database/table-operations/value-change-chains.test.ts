/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Two changes of kind in a row on SQLite, which starts on a value the kind between
 * cannot read and leaves it as typed: the second change keeps it, or says it goes.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { getExistingColumns } from '../sql/sql-execution'
import { buildTablePrimaryKeyTypesMap } from './column-generators'
import { generateCreateTableSQL } from './create-table-sql'
import { planStructure } from './structure-plan'
import { migrateExistingTableEffect } from './table-migrate-effects'
import type { Table } from '@/domain/models/app/tables'

/** What is typed under each kind: one record each, in a table of its own. */
const TYPED: Readonly<Record<string, readonly string[]>> = {
  'long-text': [
    'New',
    'soon',
    '42',
    '2.5',
    '2026-01-02T03:04:05Z',
    '8:05',
    '[1]',
    '["New","Won"]',
    '[]',
  ],
  'single-select': ['New', '[1]', '42', '2026-01-02T03:04:05Z', '8:05'],
  'multi-select': ['["New","42"]', '["42"]', '["2026-01-02"]'],
  integer: ['42', '7'],
  rating: ['4'],
  decimal: ['2.5', '19.99', '7'],
  checkbox: ['1', '0'],
  date: ['2026-01-02'],
  datetime: ['2026-01-02T03:04:05.000Z'],
  time: ['08:05:00'],
}
const KINDS = Object.keys(TYPED)

const OFFERED = ['New', '[1]', '42', '2.5', '2026-01-02', '2026-01-02T03:04:05Z', '8:05']

const things = (type: string, more: object = {}): Table =>
  ({
    id: 1,
    name: 'things',
    fields: [
      { id: 1, name: 'label', type: 'single-line-text' },
      {
        ...{ id: 2, name: 'detail', type },
        ...(type.endsWith('-select') ? { options: OFFERED } : {}),
        ...(type === 'rating' ? { max: 5 } : {}),
      },
    ],
    ...more,
  }) as unknown as Table

/** The database of the chain under way: a new one each time, a start that stops leaves its own as it was. */
const state = { db: new Database(':memory:') }

const heldNow = (): string | null =>
  (
    state.db.query('SELECT CAST(detail AS TEXT) AS held FROM things').get() as {
      held: string | null
    }
  ).held

/** Start the app on `after`: whether it starts, and what it says goes. */
const startedOn = async (before: Table, after: Table) => {
  const tx = sqliteTransactionLike(state.db)
  const params = {
    ...{ tx, table: after, source: 'things', physicalTableName: 'things' },
    existingColumns: await Effect.runPromise(getExistingColumns(tx, 'things')),
    previousSchema: { tables: [before] },
    tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([before]),
  }
  const { rewrites } = await Effect.runPromise(planStructure(params))
  const exit = await Effect.runPromiseExit(migrateExistingTableEffect(params))
  return { starts: Exit.isSuccess(exit), says: rewrites.losses.join('\n') }
}

/** A table of `kind` holding `held` alone. */
const typedUnder = (kind: string, held: string): Table => {
  const table = things(kind)
  state.db.close()
  state.db = new Database(':memory:')
  state.db.run(
    generateCreateTableSQL(table, {
      dialect: 'sqlite',
      tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([table]),
    })
  )
  state.db.query('INSERT INTO things (label, detail) VALUES (?, ?)').run('one', held)
  return table
}

/** The entries of a list as one text, where one is held; the text itself anywhere else. */
const entriesIn = (held: string): string =>
  held.startsWith('[') ? (JSON.parse(held) as readonly string[]).join(', ') : held

/** A value as every kind may spell it: a moment by its instant, a number by its value. */
const spellings = (text: string): readonly string[] => {
  return [
    text,
    ...(Number.isNaN(Number(text)) ? [] : [`number ${String(Number(text))}`]),
    ...(/^\d{4}-/.test(text) ? [`moment ${String(Date.parse(text))}`] : []),
    ...(/^\d?\d:\d\d/.test(text) ? [`hour ${text.padStart(5, '0').slice(0, 5)}`] : []),
  ]
}

/** Whether `held` under `last` is what was typed; a list is read where several choices held it. */
const isSame = (typed: string, held: string | null, kinds: readonly [string, string]): boolean => {
  const [between, last] = kinds
  // Several choices hold a list with no entry as nothing.
  if (between === 'multi-select' && typed === '[]') return true
  if (held === null) return false
  const read = kinds.some((kind) => kind.endsWith('-select')) ? [typed, entriesIn(typed)] : [typed]
  const shown = last === 'multi-select' ? entriesIn(held) : held
  return read.flatMap(spellings).some((each) => spellings(shown).includes(each))
}

/** Each chain whose second change starts and leaves the value as typed, then its third. */
const chained = async (first: string, between: string, last: string, allowDestructive: boolean) => {
  const seen: { readonly said: string; readonly how: string }[] = []
  for (const typed of TYPED[first] ?? []) {
    const { starts } = await startedOn(typedUnder(first, typed), things(between))
    // A value the kind between reads is written as that kind spells it: nothing was left as typed.
    if (!starts || heldNow() !== typed) continue
    const end = await startedOn(things(between), things(last, { allowDestructive }))
    const held = heldNow()
    const how = isSame(typed, held, [between, last])
      ? 'kept'
      : end.says.includes('1 row')
        ? 'said'
        : 'lost silently'
    seen.push({ how, said: `${first}, ${between}, ${last}: ${typed} becomes ${String(held)}` })
  }
  return seen
}

describe('two changes of kind in a row', () => {
  test.each(KINDS)('from %s: no value changes that is not said', async (first) => {
    const seen: Awaited<ReturnType<typeof chained>>[number][] = []
    for (const between of KINDS.filter((kind) => kind !== first))
      for (const last of KINDS.filter((kind) => kind !== between))
        for (const allowed of [false, true])
          seen.push(...(await chained(first, between, last, allowed)))
    expect(seen.filter(({ how }) => how === 'lost silently').map(({ said }) => said)).toEqual([])
    expect(seen.filter(({ how }) => how === 'kept').length).toBeGreaterThan(5)
  })

  test.each(['[1]', '["New","Won"]', '[]', '["New"]'])(
    'a text spelled %s that becomes a day then a text again is the one that was typed',
    async (typed) => {
      expect((await startedOn(typedUnder('long-text', typed), things('date'))).starts).toBe(true)
      expect(heldNow()).toBe(typed)
      expect(await startedOn(things('date'), things('long-text'))).toEqual({
        starts: true,
        says: '',
      })
      expect(heldNow()).toBe(typed)
    }
  )
})
