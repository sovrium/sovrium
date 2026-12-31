/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What is asked before a change is written, and what the migrations do when the
 * app takes it, must say the same thing of which detail, and which kind of
 * thing, is which. The domain pairs them in `identity-pairing-service.ts`, the
 * migrations here: every small case is put to both.
 */

import { describe, expect, test } from 'bun:test'
import { pairDetails, pairKinds } from '@/domain/models/app/tables/identity-pairing-service'
import { detectFieldRenames, detectTableRenames } from './rename-detection'
import type { Table } from '@/domain/models/app/tables'

interface Entry {
  readonly id: number
  readonly name: string
  readonly type: string
}

const NAMES = ['a', 'b', 'c'] as const
const NUMBERS = [1, 2, 3] as const

/** Every list of up to `size` entries with no name and no number twice. */
const listsOf = (size: number): readonly (readonly Entry[])[] =>
  size === 0
    ? [[]]
    : listsOf(size - 1).flatMap((list) => [
        list,
        ...(list.length < size - 1
          ? []
          : NAMES.flatMap((name) =>
              NUMBERS.flatMap((id) =>
                list.some((entry) => entry.name === name || entry.id === id)
                  ? []
                  : [[...list, { id, name, type: 'single-line-text' }]]
              )
            )),
      ])

const LISTS = listsOf(3)

/** The name each entry of `before` has once the renames are made; nothing when it goes. */
const afterRenames = (
  before: readonly Entry[],
  after: readonly Entry[],
  renames: ReadonlyMap<string, string>
) =>
  before.map(({ name }) => (after.some((entry) => entry.name === name) ? name : renames.get(name)))

const tablesOf = (entries: readonly Entry[]) =>
  entries.map(({ id, name }) => ({ id, name, fields: [] })) as unknown as readonly Table[]

/**
 * Each list with one detail turned into the other kind. Under the name it had, the
 * table keeps nothing of it either: only a renamed detail is read here.
 */
const turned = (list: readonly Entry[]) =>
  list.map((_, turn) =>
    list.map((entry, index) => (index === turn ? { ...entry, type: 'formula' } : entry))
  )

describe('the pairing asked about and the migrations agree', () => {
  test('on every kind of thing, whichever numbers are written', () => {
    const disagreements = LISTS.flatMap((before) =>
      LISTS.flatMap((after) =>
        [new Set<number>(), new Set([1]), new Set([1, 2]), new Set([1, 2, 3])].flatMap(
          (written) => {
            const pairs = pairKinds(before, after, ({ id }) => (written.has(id) ? id : undefined))
            const paired = before.map((entry) => pairs.get(entry)?.name)
            const renames = detectTableRenames(
              tablesOf(after),
              { tables: [...tablesOf(before)] },
              written
            )
            const migrated = afterRenames(before, after, renames)
            return Bun.deepEquals(paired, migrated) ? [] : [{ before, after, paired, migrated }]
          }
        )
      )
    )
    expect(LISTS.length).toBeGreaterThan(50)
    expect(disagreements).toEqual([])
  })

  test('on every detail that holds values', () => {
    const disagreements = LISTS.flatMap((before) =>
      LISTS.flatMap((after) => {
        const pairs = pairDetails(before, after)
        const paired = before.map((entry) => pairs.get(entry)?.name)
        const renames = detectFieldRenames('clients', after as never, {
          tables: [{ name: 'clients', fields: before }],
        })
        const migrated = afterRenames(before, after, renames)
        return Bun.deepEquals(paired, migrated) ? [] : [{ before, after, paired, migrated }]
      })
    )
    expect(disagreements).toEqual([])
  })

  test('on a detail people fill in that becomes a worked-out one, and the reverse', () => {
    const cases = LISTS.flatMap((before) =>
      LISTS.flatMap((after) => [
        ...turned(after).map((list) => ({ before, after: list })),
        ...turned(before).map((list) => ({ before: list, after })),
      ])
    )
    const disagreements = cases.flatMap(({ before, after }) => {
      const pairs = pairDetails(before, after)
      const renamed = Object.fromEntries(
        before.flatMap((entry) => {
          const now = pairs.get(entry)?.name
          return now === undefined || now === entry.name ? [] : [[entry.name, now]]
        })
      )
      const migrated = Object.fromEntries(
        detectFieldRenames('clients', after as never, {
          tables: [{ name: 'clients', fields: before }],
        })
      )
      return Bun.deepEquals(renamed, migrated) ? [] : [{ before, after, renamed, migrated }]
    })
    expect(cases.length).toBeGreaterThan(1000)
    expect(disagreements).toEqual([])
  })
})
