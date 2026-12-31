/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The progress percentage is one formula: the line the server serves
 * (`percentPassed`) and the line the runtime redraws (`writeProgress`, through
 * the script source `PERCENT_PASSED_SCRIPT`) are run over one table of cases.
 */

import { describe, expect, test } from 'bun:test'
import { formTimeQuestions } from '@/domain/models/app/forms/form-field-helpers'
import { FORM_RUNTIME_MULTI_STEP_SCRIPT } from './form-runtime-multi-step'
import {
  PERCENT_PASSED_SCRIPT,
  fillProgressWords,
  percentPassed,
  stepProgressOf,
} from './form-step-progress'
import type { Form } from '@/domain/models/app/forms'

/** The runtime's formula, run as the browser runs it. */
const runtimePercentPassed = new Function(`${PERCENT_PASSED_SCRIPT}; return percentPassed`)() as (
  current: number,
  total: number
) => number

/** [current, total, percent passed]: first, middle, review page, a shrunk path, degenerate totals. */
const CASES: readonly (readonly [number, number, number])[] = [
  [1, 4, 0],
  [2, 4, 25],
  [3, 4, 50],
  [4, 4, 75],
  [5, 4, 100],
  [2, 3, 33],
  [3, 3, 66],
  [4, 3, 100],
  [7, 9, 66],
  [10, 9, 100],
  [1, 1, 0],
  [2, 1, 100],
  [1, 0, 0],
  [0, 4, 0],
  [9, 4, 100],
]

describe('percentPassed', () => {
  test.each(CASES)(
    'step %i of %i reads %i%% on the server and in the runtime',
    (current, total, percent) => {
      expect(percentPassed(current, total)).toBe(percent)
      expect(runtimePercentPassed(current, total)).toBe(percent)
    }
  )

  test("the runtime's writeProgress draws the line and the bar with that formula", () => {
    expect(FORM_RUNTIME_MULTI_STEP_SCRIPT).toContain(PERCENT_PASSED_SCRIPT)
    expect(FORM_RUNTIME_MULTI_STEP_SCRIPT).toContain('var percent = percentPassed(at, total)')
  })

  test('the words are filled with the same figure', () => {
    expect(fillProgressWords('{percent}% done', 2, 4)).toBe('25% done')
    expect(fillProgressWords('Step {current} of {total}', 2, 4)).toBe('Step 2 of 4')
  })
})

/** A condition holding from two in the afternoon on. */
const late = (field: string) => ({ field, operator: 'gte', value: '14:00' })

describe('the progress counted on a path a time question chooses', () => {
  const form = {
    name: 'stay',
    fields: [
      { kind: 'table-field', column: 'arrival' },
      { kind: 'standalone', name: 'slot', inputType: 'time' },
      { kind: 'standalone', name: 'note', inputType: 'short-text' },
    ],
    submitTo: { table: 'stays' },
    layout: 'multi-step',
    steps: [
      { id: 'when', fields: ['arrival', 'slot', 'note'] },
      { id: 'by-arrival', fields: [], visibleWhen: late('arrival') },
      { id: 'by-slot', fields: [], visibleWhen: late('slot') },
      { id: 'by-note', fields: [], visibleWhen: late('note') },
      { id: 'end', fields: [] },
    ],
  } as unknown as Form
  const clocks = formTimeQuestions(form, [
    { name: 'stays', fields: [{ name: 'arrival', type: 'time' }] },
  ])

  test('a table field over a time column and a standalone time count their steps', () => {
    expect(stepProgressOf(form, 'end', { arrival: '14:30' }, clocks)).toEqual({
      position: 3,
      total: 3,
    })
    expect(stepProgressOf(form, 'end', { arrival: '14:30', slot: '16:00' }, clocks)).toEqual({
      position: 4,
      total: 4,
    })
    expect(stepProgressOf(form, 'end', { arrival: '08:00' }, clocks)).toEqual({
      position: 2,
      total: 2,
    })
  })

  test('a text answer shaped like a time counts no step', () => {
    expect(stepProgressOf(form, 'end', { note: '14:30' }, clocks)).toEqual({
      position: 2,
      total: 2,
    })
  })
})
