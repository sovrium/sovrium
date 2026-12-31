/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findGotoTargetIssues } from './goto-target-validation'

const step = (name: string) => ({ name, type: 'state', operator: 'increment', props: {} })
const jump = (name: string, target: string) => ({
  name,
  type: 'flow',
  operator: 'goto',
  props: { step: target, condition: { conditions: [] } },
})

describe('flow/goto targets', () => {
  test('a jump back to an earlier step of the same sequence is accepted', () => {
    expect(findGotoTargetIssues([step('a'), step('b'), jump('again', 'a')])).toEqual([])
  })

  test('a forward, self or unknown target is refused, naming the jump and its target', () => {
    for (const target of ['later', 'again', 'nowhere']) {
      const issues = findGotoTargetIssues([step('a'), jump('again', target), step('later')])
      expect(issues).toHaveLength(1)
      expect(issues[0]?.path).toEqual(['actions', 1])
      expect(issues[0]?.issue).toContain("'again'")
      expect(issues[0]?.issue).toContain(`'${target}'`)
    }
  })

  test('a target in another sequence is refused, in both directions', () => {
    const loop = {
      name: 'each',
      type: 'loop',
      operator: 'each',
      props: { items: '{{x}}', actions: [step('inner'), jump('innerAgain', 'top')] },
    }
    const issues = findGotoTargetIssues([step('top'), loop, jump('again', 'inner')])
    expect(issues.map((issue) => issue.path)).toEqual([
      ['actions', 1, 'props', 'actions', 1],
      ['actions', 2],
    ])
    expect(issues[1]?.issue).toContain('another sequence')
  })

  test('a jump inside a path branch goes back within that branch', () => {
    const path = {
      name: 'route',
      type: 'path',
      operator: 'branch',
      props: { paths: [{ name: 'p', actions: [step('x'), jump('xAgain', 'x')] }] },
    }
    expect(findGotoTargetIssues([path])).toEqual([])
  })
})
