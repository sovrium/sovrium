/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formulasReadInUtc } from './formula-session-zone'
import { generateVolatileFormulaTriggerFunction } from './formula-trigger-generators'
import type { Fields } from '@/domain/models/app/tables/fields'

const base = [
  { id: 1, name: 'due', type: 'date' },
  { id: 2, name: 'met', type: 'date' },
  { id: 3, name: 'added_on', type: 'created-at' },
  { id: 4, name: 'quantity', type: 'integer' },
  {
    id: 5,
    name: 'items',
    type: 'relationship',
    relatedTable: 'items',
    relationType: 'one-to-many',
  },
  { id: 6, name: 'item_count', type: 'count', relationshipField: 'items' },
]

const computed = (name: string, text: string, id = 20) => ({
  id,
  name,
  type: 'formula',
  formula: text,
  resultType: 'string',
})

const tableOf = (...formulas: readonly ReturnType<typeof computed>[]) =>
  [...base, ...formulas] as unknown as readonly Fields[number][]

const PINS = "SET TimeZone TO 'UTC'"

describe('the session zone of a table whose trigger reads a date an expression gives', () => {
  const chosen = computed('day', 'CAST(COALESCE(due, met) AS TEXT)')

  test('is UTC when the date is what sends the formula to the trigger', () => {
    const fields = tableOf(chosen)
    expect(formulasReadInUtc([chosen], fields)).toBe(true)
    expect(generateVolatileFormulaTriggerFunction('visits', fields)).toContain(PINS)
  })

  test('is UTC for every formula of that table, as its one trigger function is', () => {
    const doubled = computed('doubled', 'quantity * 2', 21)
    expect(formulasReadInUtc([doubled], tableOf(chosen, doubled))).toBe(true)
  })

  test('is left as deployed when the trigger already computed the formula for another reason', () => {
    const deployed = [
      // Read by another formula.
      tableOf(chosen, computed('label', "UPPER(day) || ' x'", 21)),
      // A function PostgreSQL marks stable.
      tableOf(computed('day', "CONCAT('Due ', COALESCE(due, met))")),
      // A cast the engine always computes by the trigger.
      tableOf(computed('day', "CAST(COALESCE(due, met) AS TEXT) || TO_CHAR(quantity, '99')")),
    ]
    for (const fields of deployed) {
      const written = generateVolatileFormulaTriggerFunction('visits', fields)
      expect(written).toBeDefined()
      expect(written).not.toContain(PINS)
    }
  })

  test('is not decided by a formula the view computes', () => {
    const inView = computed('summary', "COALESCE(due, met) || ' ' || CAST(item_count AS TEXT)")
    const random = computed('draw', 'RANDOM()', 21)
    expect(formulasReadInUtc([random], tableOf(inView, random))).toBe(false)
  })
})
