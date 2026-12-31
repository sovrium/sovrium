/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A refusal sent from a one-question summary reopens the question holding the
 * refused answer; when no question holds it, the summary stays as it was.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_RUNTIME_ONE_QUESTION_SETS_SCRIPT } from './form-runtime-one-question-sets'

/** A question set aside by the summary: its controls' names, and where it stood. */
const question = (names: readonly string[], inserted: string[], label: string) => {
  const node = {
    label,
    querySelectorAll: () => names.map((name) => ({ name })),
  }
  const parent = {
    insertBefore: (child: { readonly label: string }) => {
      inserted.push(child.label)
    },
  }
  return { node, parent, next: null }
}

/** The runtime's `reopenQuestionHolding`, run over two questions set aside by the summary. */
const reopenOver = () => {
  const inserted: string[] = []
  const removed: unknown[] = []
  const shown: number[] = []
  const stash = [{ stash: 'email' }, { stash: 'first_name' }]
  const setAside = [
    question(['email'], inserted, 'email question'),
    question(['first_name'], inserted, 'name question'),
  ]
  const restored = setAside.map((spot) => spot.node)
  const source = /function reopenQuestionHolding\(name\) \{[\s\S]*?\n {2}\}/.exec(
    FORM_RUNTIME_ONE_QUESTION_SETS_SCRIPT
  )![0]
  const reopen = new Function(
    'isOneQuestion',
    'setAside',
    'form',
    'removeIfPresent',
    'showQuestion',
    'getQuestions',
    `${source}; return reopenQuestionHolding`
  )(
    true,
    setAside,
    { querySelectorAll: () => stash },
    (element: unknown) => removed.push(element),
    (index: number) => shown.push(index),
    () => restored
  ) as (name: string) => Promise<unknown> | null
  return { reopen, inserted, removed, shown, restored, stash }
}

describe('reopenQuestionHolding', () => {
  test('a refusal naming a field no question holds leaves the summary as it was', () => {
    const { reopen, inserted, removed, shown } = reopenOver()
    expect(reopen('source')).toBeNull()
    expect(inserted).toEqual([])
    expect(removed).toEqual([])
    expect(shown).toEqual([])
  })

  test('a refusal naming a question brings the questions back and shows that one', async () => {
    const { reopen, inserted, removed, shown, restored, stash } = reopenOver()
    const opening = reopen('first_name')
    expect(opening).not.toBeNull()
    expect(inserted).toEqual(['name question', 'email question'])
    expect(removed).toEqual(stash)
    expect(shown).toEqual([1])
    expect(await opening).toBe(restored[1])
  })
})
