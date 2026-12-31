/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { toVisibleWhen } from './condition-service'
import { planFormLogic, type LogicFields } from './logic-service'
import type { CanonicalForm } from '../canonical-form'

const question = (sourceId: string, sourceType = 'short_text') => ({
  sourceId,
  title: sourceId,
  sourceType,
  required: false,
})

const is = (id: string, value: unknown) => ({
  combinator: 'and' as const,
  rules: [{ left: { question: id }, operator: 'is', right: value }],
})

const FIELDS: LogicFields = {
  question: (id) => id,
  hidden: () => undefined,
  variable: () => undefined,
  numeric: (id) => id === 'n',
}

const form = (rules: CanonicalForm['rules']): CanonicalForm => ({
  tool: 'typeform',
  sourceId: 'f',
  title: 'F',
  questions: ['a', 'b', 'c', 'd'].map((id) => question(id)),
  pages: [],
  rules,
  hiddenFields: [],
  definitionInferred: false,
  responses: [],
})

describe('planFormLogic', () => {
  test('a forward jump hides the questions it skips on its condition, and only those', () => {
    const logic = planFormLogic(
      form([{ kind: 'jump', source: 'a', when: is('a', 'skip'), target: 'd', raw: {} }]),
      FIELDS
    )
    expect(toVisibleWhen(logic.visibility.get('b') ?? { kind: 'const', value: true })).toEqual({
      field: 'a',
      operator: 'neq',
      value: 'skip',
    })
    expect(logic.visibility.get('c')).toEqual(logic.visibility.get('b'))
    expect(logic.visibility.has('d')).toBe(false)
    expect(logic.todo).toEqual([])
  })

  test('the first jump that holds wins: a later jump is taken only when the earlier did not', () => {
    const logic = planFormLogic(
      form([
        { kind: 'jump', source: 'a', when: is('a', 'x'), target: 'c', raw: {} },
        { kind: 'jump', source: 'a', when: is('a', 'y'), target: 'd', raw: {} },
      ]),
      FIELDS
    )
    expect(toVisibleWhen(logic.visibility.get('c') ?? { kind: 'const', value: true })).toEqual({
      or: [
        { field: 'a', operator: 'eq', value: 'x' },
        { field: 'a', operator: 'neq', value: 'y' },
      ],
    })
  })

  test('a backward jump is a TODO and converts none of its question’s jumps', () => {
    const logic = planFormLogic(
      form([
        { kind: 'jump', source: 'c', when: is('c', 'x'), target: 'd', raw: { n: 1 } },
        { kind: 'jump', source: 'c', when: is('c', 'y'), target: 'a', raw: { n: 2 } },
      ]),
      FIELDS
    )
    expect(logic.visibility.size).toBe(0)
    expect(logic.todo.map((one) => one.original)).toEqual(['{"n":1}', '{"n":2}'])
  })

  test('a jump to another thank-you screen ends the form and says so', () => {
    const logic = planFormLogic(
      form([{ kind: 'jump', source: 'b', when: is('b', 'x'), target: 'end:other', raw: {} }]),
      FIELDS
    )
    expect(logic.visibility.has('c')).toBe(true)
    expect(logic.todo[0]?.reason).toContain('thank-you screen')
  })

  test('an unconditional calculation is a formula, a conditional one a TODO', () => {
    const logic = planFormLogic(
      {
        ...form([
          {
            kind: 'calculate',
            target: 'total',
            operation: { operator: 'set', operand: { question: 'n' } },
            raw: {},
          },
          {
            kind: 'calculate',
            target: 'score',
            when: is('a', 'x'),
            operation: { operator: 'add', operand: { constant: 2 } },
            raw: { score: true },
          },
        ]),
        questions: [question('a'), question('n', 'number')],
      },
      FIELDS
    )
    expect(logic.formulas.get('total')).toBe('{{n}}')
    expect(logic.formulas.has('score')).toBe(false)
    expect(logic.todo).toContainEqual(
      expect.objectContaining({ variable: 'score', original: '{"score":true}' })
    )
  })
})
