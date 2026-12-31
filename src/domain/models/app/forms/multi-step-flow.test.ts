/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildConditionValueMap, formTimeQuestions } from './form-field-helpers'
import {
  collectFieldsInSkippedSteps,
  findStep,
  getVisibleSteps,
  isStepVisible,
  resolveNextStepId,
  stepPathOf,
  type FormShape,
  type FormStepShape,
} from './multi-step-flow'
import { conditionValuesOf, type FieldValue } from './visible-when-evaluator'

/** Answers as a condition reads them, on a form asking no time question. */
const answers = (values: Readonly<Record<string, FieldValue>>) => conditionValuesOf(values, [])

const buildForm = (steps: ReadonlyArray<FormStepShape>): FormShape => ({ steps })

describe('isStepVisible', () => {
  test('returns true when step has no visibleWhen', () => {
    expect(isStepVisible({ id: 's', fields: ['email'] } as FormStepShape, answers({}))).toBe(true)
  })

  test('evaluates visibleWhen against the provided values', () => {
    const step: FormStepShape = {
      id: 'priority',
      fields: ['priority'],
      visibleWhen: { field: 'wantsPriority', operator: 'eq', value: true },
    }
    expect(isStepVisible(step, answers({ wantsPriority: true }))).toBe(true)
    expect(isStepVisible(step, answers({ wantsPriority: false }))).toBe(false)
  })
})

describe('getVisibleSteps', () => {
  test('drops steps whose visibleWhen evaluates false', () => {
    const form = buildForm([
      { id: 'a', fields: ['email'] },
      {
        id: 'b',
        fields: ['priority'],
        visibleWhen: { field: 'wantsPriority', operator: 'eq', value: true },
      },
      { id: 'c', fields: ['subject'] },
    ])
    const visible = getVisibleSteps(form, answers({ wantsPriority: false }))
    expect(visible.map((s) => s.id)).toEqual(['a', 'c'])
  })
})

describe('resolveNextStepId', () => {
  test('uses first matching goToWhen rule', () => {
    const form = buildForm([
      {
        id: 'identify',
        fields: ['category'],
        goToWhen: [
          { when: { field: 'category', operator: 'eq', value: 'billing' }, goTo: 'billing-step' },
        ],
      },
      { id: 'tech-step', fields: ['subject'] },
      { id: 'billing-step', fields: ['subject'] },
    ])
    expect(resolveNextStepId(form, 'identify', answers({ category: 'billing' }))).toBe(
      'billing-step'
    )
  })

  test('falls through to linear next visible step when no rule matches', () => {
    const form = buildForm([
      {
        id: 'identify',
        fields: ['category'],
        goToWhen: [
          { when: { field: 'category', operator: 'eq', value: 'billing' }, goTo: 'billing-step' },
        ],
      },
      { id: 'tech-step', fields: ['subject'] },
      { id: 'billing-step', fields: ['subject'] },
    ])
    expect(resolveNextStepId(form, 'identify', answers({ category: 'technical' }))).toBe(
      'tech-step'
    )
  })

  test('skips invisible intermediate steps in linear flow', () => {
    const form = buildForm([
      { id: 'a', fields: ['email'] },
      {
        id: 'b',
        fields: ['priority'],
        visibleWhen: { field: 'wantsPriority', operator: 'eq', value: true },
      },
      { id: 'c', fields: ['subject'] },
    ])
    expect(resolveNextStepId(form, 'a', answers({ wantsPriority: false }))).toBe('c')
    expect(resolveNextStepId(form, 'a', answers({ wantsPriority: true }))).toBe('b')
  })

  test('returns undefined at last visible step', () => {
    const form = buildForm([
      { id: 'a', fields: ['email'] },
      { id: 'b', fields: ['subject'] },
    ])
    expect(resolveNextStepId(form, 'b', answers({}))).toBeUndefined()
  })
})

describe('collectFieldsInSkippedSteps', () => {
  test('returns the union of fields from steps whose visibleWhen is false', () => {
    const form = buildForm([
      { id: 'a', fields: ['email'] },
      {
        id: 'b',
        fields: ['priority'],
        visibleWhen: { field: 'wantsPriority', operator: 'eq', value: true },
      },
    ])
    const skipped = collectFieldsInSkippedSteps(form, answers({ wantsPriority: false }))
    expect([...skipped]).toEqual(['priority'])
  })

  test('returns an empty set when every step is visible', () => {
    const form = buildForm([
      { id: 'a', fields: ['email'] },
      { id: 'b', fields: ['subject'] },
    ])
    expect(collectFieldsInSkippedSteps(form, answers({})).size).toBe(0)
  })
})

describe('findStep', () => {
  test('returns the matching step or undefined', () => {
    const form = buildForm([{ id: 'identify', fields: ['email'] }])
    expect(findStep(form, 'identify')?.id).toBe('identify')
    expect(findStep(form, 'ghost')).toBeUndefined()
  })
})

describe('stepPathOf', () => {
  const team = {
    steps: [
      {
        id: 'about',
        fields: ['role'],
        goToWhen: [
          { when: { field: 'role', operator: 'eq' as const, value: 'Observer' }, goTo: 'contact' },
        ],
      },
      { id: 'team', fields: ['team_size'] },
      { id: 'contact', fields: ['email'] },
    ],
  }

  test('walks every step when no rule jumps', () => {
    expect(stepPathOf(team, answers({}))).toEqual(['about', 'team', 'contact'])
  })

  test('leaves out the step a goToWhen jumps over', () => {
    expect(stepPathOf(team, answers({ role: 'Observer' }))).toEqual(['about', 'contact'])
  })

  test('ends before a hidden step', () => {
    const panel = {
      steps: [
        { id: 'about', fields: ['role'] },
        {
          id: 'interview',
          fields: ['email'],
          visibleWhen: { field: 'wants', operator: 'eq' as const, value: true },
        },
      ],
    }
    expect(stepPathOf(panel, answers({ wants: false }))).toEqual(['about'])
    expect(stepPathOf(panel, answers({ wants: true }))).toEqual(['about', 'interview'])
  })
})

describe('a step chosen by a time question', () => {
  const late = (field: string) => ({ field, operator: 'gte' as const, value: '14:00' })
  const booking = {
    fields: [
      { kind: 'table-field' as const, column: 'arrival' },
      { kind: 'standalone' as const, name: 'slot', inputType: 'time' },
      { kind: 'standalone' as const, name: 'note', inputType: 'short-text' },
    ],
    submitTo: { table: 'stays' },
    steps: [
      {
        id: 'when',
        fields: ['arrival', 'slot', 'note'],
        goToWhen: [
          { when: late('arrival'), goTo: 'late-arrival' },
          { when: late('slot'), goTo: 'late-slot' },
          { when: late('note'), goTo: 'late-note' },
        ],
      },
      { id: 'early', fields: [] },
      { id: 'late-arrival', fields: [], visibleWhen: late('arrival') },
      { id: 'late-slot', fields: [], visibleWhen: late('slot') },
      { id: 'late-note', fields: [], visibleWhen: late('note') },
    ],
  }
  const clocks = formTimeQuestions(booking, [
    { name: 'stays', fields: [{ name: 'arrival', type: 'time' }] },
  ])
  const read = (body: Readonly<Record<string, unknown>>) =>
    buildConditionValueMap(booking, body, clocks)

  test('jumps on a table field over a time column and on a standalone time', () => {
    expect(resolveNextStepId(booking, 'when', read({ arrival: '14:30' }))).toBe('late-arrival')
    expect(resolveNextStepId(booking, 'when', read({ slot: '15:00' }))).toBe('late-slot')
    expect(resolveNextStepId(booking, 'when', read({ arrival: '09:00' }))).toBe('early')
  })

  test('counts the path the time answers take', () => {
    expect(stepPathOf(booking, read({ arrival: '14:30' }))).toEqual(['when', 'late-arrival'])
    expect(stepPathOf(booking, read({ arrival: '14:30', slot: '15:00' }))).toEqual([
      'when',
      'late-arrival',
      'late-slot',
    ])
    expect(stepPathOf(booking, read({ arrival: '09:00' }))).toEqual(['when', 'early'])
  })

  test('a text answer shaped like a time compares as text', () => {
    expect(resolveNextStepId(booking, 'when', read({ note: '14:30' }))).toBe('early')
    expect(stepPathOf(booking, read({ note: '14:30' }))).toEqual(['when', 'early'])
  })
})
