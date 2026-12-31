/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { resolveIdsByFilter } from './filters'
import type { App } from '@/domain/models/app'

/**
 * A condition that would leave out nothing fails a step that changes records.
 * The table is a stub that hands back every row, so a test sees that nothing is
 * listed once the condition is refused.
 */

const app = {
  name: 'desk',
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' },
        { id: 2, name: 'topics', type: 'multi-select', options: ['billing', 'access'] },
        { id: 3, name: 'watchers', type: 'user', allowMultiple: true },
        { id: 4, name: 'hours', type: 'integer' },
        { id: 5, name: 'due', type: 'date' },
        {
          ...{ id: 6, name: 'client', type: 'relationship', relatedTable: 'tickets' },
          relationType: 'many-to-one',
        },
      ],
    },
  ],
} as unknown as App

const targets = async (field: string, operator: string, value: unknown) => {
  const listed: unknown[] = []
  const layer = Layer.succeed(TableRepository, {
    listRecords: (config: { readonly filter?: unknown }) =>
      Effect.sync(() => {
        listed.push(config.filter)
        return [{ id: 1 }, { id: 2 }]
      }),
  } as unknown as TableRepository['Service'])
  const filter = { conditions: [{ field, operator, value }] }
  const answer = await Effect.runPromise(
    Effect.result(resolveIdsByFilter(app, 'tickets', filter)).pipe(
      Effect.provide(layer),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { answer, listed }
}

describe('an exclusion with nothing to leave out', () => {
  for (const [field, operator, value] of [
    ['subject', 'notIn', []],
    ['subject', 'notIn', ''],
    ['subject', 'notIn', '[]'],
    ['subject', 'notIn', ['']],
    ['subject', 'notIn', [null]],
    ['hours', 'notIn', []],
    ['client', 'notIn', []],
    ['id', 'notIn', []],
    ['topics', 'notIn', []],
    ['topics', 'notIn', ''],
    ['topics', 'notEquals', ''],
    ['topics', 'notEquals', []],
    ['watchers', 'notEquals', ' '],
    ['hours', 'notEquals', ''],
    ['due', 'notEquals', ''],
    ['client', 'notEquals', ''],
    ['id', 'notEquals', ''],
  ] as const) {
    test(`${field} ${operator} ${JSON.stringify(value)} is refused, and no record is listed`, async () => {
      const { answer, listed } = await targets(field, operator, value)
      expect(answer._tag).toBe('Failure')
      expect(String(answer._tag === 'Failure' && answer.failure.message)).toContain(
        `filter on field '${field}': the value to leave out is empty`
      )
      expect(listed).toEqual([])
    })
  }

  for (const [field, operator, value] of [
    // On a text field, `notEquals ''` reads "holds a value".
    ['subject', 'notEquals', ''],
    ['subject', 'notIn', ['', 'Closed']],
    ['topics', 'notEquals', 'billing'],
    ['hours', 'notEquals', 0],
    ['topics', 'in', []],
    ['subject', 'equals', ''],
  ] as const) {
    test(`${field} ${operator} ${JSON.stringify(value)} is read as before`, async () => {
      const { answer, listed } = await targets(field, operator, value)
      expect(answer._tag).toBe('Success')
      expect(listed).toHaveLength(1)
    })
  }
})
