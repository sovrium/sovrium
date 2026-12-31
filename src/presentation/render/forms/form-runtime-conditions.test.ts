/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  conditionValuesOf,
  evaluateVisibleWhen,
  type FieldValue,
} from '@/domain/models/app/forms/visible-when-evaluator'
import { buildFormRuntimeConfig } from './form-runtime'
import {
  collectFormRuntimeConditions,
  FORM_RUNTIME_CONDITION_EVALUATOR_SCRIPT,
  FORM_RUNTIME_CONDITIONS_SCRIPT,
} from './form-runtime-conditions'
import type { Form } from '@/domain/models/app/forms'
import type { VisibleWhenCondition } from '@/domain/models/app/forms/visible-when'

/** Answers as a condition reads them, on a form asking no time question. */
const answers = (values: Readonly<Record<string, FieldValue>>) => conditionValuesOf(values, [])

type BrowserEvaluator = (
  condition: VisibleWhenCondition,
  values: Readonly<Record<string, FieldValue>>
) => boolean

// Instantiate the shipped string exactly as the browser would run it, then
// hand back its `evaluateCondition`.
const browserEvaluate = new Function(
  `return (function () {${FORM_RUNTIME_CONDITION_EVALUATOR_SCRIPT}; return evaluateCondition })()`
)() as BrowserEvaluator

describe('FORM_RUNTIME_CONDITION_EVALUATOR_SCRIPT / FORM_RUNTIME_CONDITIONS_SCRIPT', () => {
  // Both fragments ship as strings inside the runtime IIFE, so neither tsc nor
  // ESLint parses them; compiling them here is what catches a syntax slip.
  test('are syntactically valid JavaScript', () => {
    expect(() => new Function(FORM_RUNTIME_CONDITION_EVALUATOR_SCRIPT)).not.toThrow()
    expect(() => new Function(FORM_RUNTIME_CONDITIONS_SCRIPT)).not.toThrow()
  })
})

describe('browser evaluator parity with evaluateVisibleWhen', () => {
  const OPERATORS = [
    'eq',
    'neq',
    'contains',
    'empty',
    'notEmpty',
    'gt',
    'gte',
    'lt',
    'lte',
    'in',
    'notIn',
  ] as const

  const FIELD_VALUES: ReadonlyArray<FieldValue> = [
    undefined,
    null,
    '',
    'calendly',
    'Calendly tour',
    '2',
    '10',
    '2026-09-24',
    '2026-09-24T10:00:00Z',
    'not a number',
    0,
    2,
    10,
    -1.5,
    true,
    false,
    [],
    ['a', 'b'],
    ['2', 'calendly'],
    [1, 2],
  ]

  const EXPECTED_VALUES: ReadonlyArray<unknown> = [
    undefined,
    '',
    'calendly',
    'tour',
    '2',
    '10',
    '2026-09-01',
    '2026-12-31T00:00:00Z',
    2,
    10,
    0,
    true,
    false,
    'on',
    ['calendly', 'zoom'],
    ['2', 'b'],
    [2, 10],
    [],
    'a,b',
  ]

  test('agrees on every operator x field value x expected value', () => {
    const mismatches = OPERATORS.flatMap((operator) =>
      FIELD_VALUES.flatMap((fieldValue) =>
        EXPECTED_VALUES.flatMap((value) => {
          const rule = { field: 'x', operator, value } as unknown as VisibleWhenCondition
          const values = { x: fieldValue }
          const server = evaluateVisibleWhen(rule, answers(values))
          const browser = browserEvaluate(rule, values)
          return server === browser ? [] : [{ operator, fieldValue, value, server, browser }]
        })
      )
    )
    expect(mismatches).toEqual([])
  })

  test('agrees on nested and / or compositions', () => {
    const rules = [
      {
        and: [
          { field: 'delivery', operator: 'eq', value: 'shipping' },
          { field: 'quantity', operator: 'gte', value: 2 },
        ],
      },
      {
        or: [
          { field: 'channel', operator: 'eq', value: 'calendly' },
          {
            and: [
              { field: 'priority', operator: 'in', value: ['high', 'urgent'] },
              { field: 'budget', operator: 'gt', value: 10_000 },
            ],
          },
        ],
      },
      { or: [] },
      { and: [] },
      { field: 'missing', operator: 'empty' },
      { field: 'channel', operator: 'unknown-operator', value: 'x' },
    ] as unknown as ReadonlyArray<VisibleWhenCondition>
    const valueSets: ReadonlyArray<Readonly<Record<string, FieldValue>>> = [
      {},
      { delivery: 'shipping', quantity: '1' },
      { delivery: 'shipping', quantity: '2' },
      { channel: 'calendly' },
      { channel: 'zoom', priority: 'high', budget: '20000' },
      { channel: 'zoom', priority: 'low', budget: 20_000 },
    ]
    const mismatches = rules.flatMap((rule) =>
      valueSets.flatMap((values) =>
        evaluateVisibleWhen(rule, answers(values)) === browserEvaluate(rule, values)
          ? []
          : [{ rule, values }]
      )
    )
    expect(mismatches).toEqual([])
  })
})

describe('collectFormRuntimeConditions', () => {
  const form = {
    name: 'intake',
    submitTo: { table: 'campaigns' },
    fields: [
      { kind: 'table-field', column: 'title', required: true },
      {
        kind: 'table-field',
        column: 'campus',
        visibleWhen: { field: 'channel', operator: 'eq', value: 'calendly' },
      },
      {
        kind: 'standalone',
        name: 'programme',
        inputType: 'short-text',
        requiredWhen: { field: 'channel', operator: 'eq', value: 'zoom' },
      },
      {
        kind: 'table-field',
        column: 'source',
        hidden: true,
        visibleWhen: { field: 'channel', operator: 'eq', value: 'zoom' },
      },
      { kind: 'section', label: 'More', visibleWhen: { field: 'x', operator: 'empty' } },
    ],
  } as unknown as Form

  test('emits one entry per field or section carrying a rule, keyed by its submitted or item name', () => {
    expect(collectFormRuntimeConditions(form)).toEqual([
      { name: 'campus', visibleWhen: { field: 'channel', operator: 'eq', value: 'calendly' } },
      { name: 'programme', requiredWhen: { field: 'channel', operator: 'eq', value: 'zoom' } },
      { name: '.section-4', section: true, visibleWhen: { field: 'x', operator: 'empty' } },
    ])
  })

  test('leaves the config without a conditions key when no field carries a rule', () => {
    const plain = {
      ...form,
      fields: [{ kind: 'table-field', column: 'title' }],
    } as unknown as Form
    expect(buildFormRuntimeConfig(plain)).not.toHaveProperty('conditions')
    expect(buildFormRuntimeConfig(form).conditions).toHaveLength(3)
  })

  test("gives a conditional group's heading and each of its fields the group's rule", () => {
    const moves = { field: 'wants_relocation', operator: 'eq' as const, value: true }
    const grouped = {
      ...form,
      fields: [
        { kind: 'table-field', column: 'title' },
        { kind: 'standalone', name: 'country', inputType: 'short-text' },
      ],
      fieldGroups: [
        { label: 'About', fields: ['title'] },
        { label: 'Relocation', fields: ['country'], visibleWhen: moves },
      ],
    } as unknown as Form
    expect(collectFormRuntimeConditions(grouped)).toEqual([
      { name: '.group-1', section: true, visibleWhen: moves },
      { name: 'country', visibleWhen: moves },
    ])
    // A multi-step form draws no group heading: only the fields carry the rule.
    expect(
      collectFormRuntimeConditions({ ...grouped, layout: 'multi-step' } as unknown as Form)
    ).toEqual([{ name: 'country', visibleWhen: moves }])
  })
})

describe('the browser fold of a duration, as the server folds it', () => {
  type Entries = ReadonlyArray<readonly [string, string]>
  // Run the shipped fragment with a form whose posted entries are `entries`,
  // and hand back the values its conditions read.
  const conditionValuesOf = (entries: Entries): Readonly<Record<string, unknown>> => {
    const read = new Function(
      'form',
      'config',
      'namedInputs',
      'FormData',
      'withOtherAnswers',
      'optionRules',
      `${FORM_RUNTIME_CONDITIONS_SCRIPT}; return conditionValues()`
    ) as (...args: readonly unknown[]) => Readonly<Record<string, unknown>>
    function FakeFormData(this: { forEach: unknown }) {
      this.forEach = (visit: (value: string, key: string) => void) =>
        entries.forEach(([key, value]) => visit(value, key))
    }
    return read(
      {},
      {},
      () => [],
      FakeFormData,
      (values: unknown) => values,
      []
    )
  }

  test('reads whole hours and minutes as seconds', () => {
    expect(
      conditionValuesOf([
        ['d[hours]', '1'],
        ['d[minutes]', '30'],
      ])['d']
    ).toBe(5400)
  })

  test('reads no duration from decimal hours or minutes past 59, as the server refuses them', () => {
    expect(
      conditionValuesOf([
        ['d[hours]', '1.5'],
        ['d[minutes]', ''],
      ])['d']
    ).toBeUndefined()
    expect(
      conditionValuesOf([
        ['d[hours]', '1'],
        ['d[minutes]', '75'],
      ])['d']
    ).toBeUndefined()
  })

  test('reads the kept starting value while the boxes still say it', () => {
    const kept: Entries = [
      ['d[hours]', '0'],
      ['d[minutes]', '1'],
      ['d[kept]', '90'],
    ]
    expect(conditionValuesOf(kept)['d']).toBe(90)
    expect(
      conditionValuesOf([
        ['d[hours]', '0'],
        ['d[minutes]', '2'],
        ['d[kept]', '90'],
      ])['d']
    ).toBe(120)
  })
})

describe('a clock is read for a time question only, in the browser as on the server', () => {
  const later = { field: 'arrival', operator: 'gt', value: '09:00' } as VisibleWhenCondition
  const asTime = conditionValuesOf({ arrival: '14:30' }, ['arrival'])
  const asText = { arrival: '14:30' }

  test('a time question compares as a time of day', () => {
    expect(browserEvaluate(later, asTime)).toBe(true)
    expect(evaluateVisibleWhen(later, asTime)).toBe(true)
    expect(evaluateVisibleWhen({ ...later, value: '15:00' }, asTime)).toBe(false)
  })

  test('a text answer shaped like a time compares as it did before time questions', () => {
    expect(browserEvaluate(later, asText)).toBe(evaluateVisibleWhen(later, answers(asText)))
    expect(evaluateVisibleWhen({ ...later, operator: 'eq', value: '14:30' }, answers(asText))).toBe(
      true
    )
  })
})
