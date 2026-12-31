/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { planFormBranches } from './branch-service'
import type { CanonicalForm } from '../canonical-form'

type Rule = CanonicalForm['rules'][number]

const branch = (value: string, target: string): Rule => ({
  kind: 'branch',
  source: 'q',
  when: { combinator: 'and', rules: [{ left: { question: 'q' }, operator: 'is', right: value }] },
  target,
  raw: { value, target },
})

const form = (rules: readonly Rule[]): CanonicalForm => ({
  tool: 'google-forms',
  sourceId: 'f',
  title: 'Form',
  questions: [
    {
      sourceId: 'q',
      title: 'Track',
      sourceType: 'choiceQuestion.RADIO',
      required: true,
      page: 'p2',
    },
  ],
  pages: [],
  rules,
  hiddenFields: [],
  definitionInferred: false,
  responses: [],
})

const STEPS = [
  { id: 'step-1', page: 'p1' },
  { id: 'step-2', page: 'p2' },
  { id: 'step-3', page: 'p3' },
]

const FIELDS = {
  question: (id: string) => (id === 'q' ? 'track' : undefined),
  hidden: () => undefined,
  variable: () => undefined,
}

describe('planFormBranches', () => {
  test('a forward branch becomes a goToWhen of the step its question sits on', () => {
    const planned = planFormBranches(form([branch('A', 'p3')]), STEPS, FIELDS)
    expect(planned.goToWhen.get('step-2')).toEqual([
      { when: { field: 'track', operator: 'eq', value: 'A' }, goTo: 'step-3' },
    ])
    expect(planned.todo).toEqual([])
  })

  test('a branch back, to the end, or to no step is reported quoting it', () => {
    const planned = planFormBranches(
      form([branch('A', 'p1'), branch('B', 'end'), branch('C', 'gone')]),
      STEPS,
      FIELDS
    )
    expect(planned.goToWhen.size).toBe(0)
    expect(planned.todo.map((item) => item.reason)).toEqual([
      expect.stringContaining('goes back'),
      expect.stringContaining('ends the form early'),
      expect.stringContaining('holds no question'),
    ])
    expect(planned.todo[0]?.original).toBe('{"value":"A","target":"p1"}')
  })
})
