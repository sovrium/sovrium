/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findCommitStepIssues } from './commit-step-validation'

const commit = { name: 'keepInvoice', type: 'flow', operator: 'commit', props: {} }

describe('findCommitStepIssues', () => {
  test('a commit step in an automation with onFailure rollback is accepted', () => {
    expect(findCommitStepIssues({ onFailure: 'rollback', actions: [commit] })).toEqual([])
  })

  test('a commit step without onFailure rollback is refused, naming the step at its path', () => {
    const issues = findCommitStepIssues({ actions: [{ name: 'a', type: 'http' }, commit] })
    expect(issues).toHaveLength(1)
    expect(issues[0]?.path).toEqual(['actions', 1])
    expect(issues[0]?.issue).toContain('keepInvoice')
    expect(issues[0]?.issue).toContain('onFailure')
  })

  test('a commit step inside a loop is found at its own path', () => {
    const issues = findCommitStepIssues({
      onFailure: 'keep',
      actions: [{ name: 'each', type: 'loop', props: { actions: [commit] } }],
    })
    expect(issues[0]?.path).toEqual(['actions', 0, 'props', 'actions', 0])
  })

  test('an automation with no commit step has no issue', () => {
    expect(findCommitStepIssues({ actions: [{ name: 'a', type: 'http' }] })).toEqual([])
  })
})
