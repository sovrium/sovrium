/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findDuplicateNestedStepNames,
  findReservedNestedStepNames,
  findReservedStepNames,
} from './reserved-step-name-validation'

const now = (name: string) => ({ name, type: 'date', operator: 'now', props: {} })

describe('findReservedStepNames', () => {
  test('refuses a top-level step named loop, at its path', () => {
    const issues = findReservedStepNames([now('fetch'), { ...now('loop') }])
    expect(issues.map((issue) => issue.path)).toEqual([['actions', 1]])
    expect(issues[0]?.issue).toContain("'loop'")
    expect(issues[0]?.issue).toContain('Rename the step')
  })

  test('refuses a step named loops inside a loop body and inside a path branch', () => {
    const issues = findReservedStepNames([
      { name: 'each', type: 'loop', operator: 'each', props: { actions: [now('loops')] } },
      {
        name: 'route',
        type: 'path',
        operator: 'branch',
        props: {
          paths: [
            { name: 'a', actions: [now('ok')] },
            { name: 'b', actions: [now('loop')] },
          ],
        },
      },
    ])
    expect(issues.map((issue) => issue.path)).toEqual([
      ['actions', 0, 'props', 'actions', 0],
      ['actions', 1, 'props', 'paths', 1, 'actions', 0],
    ])
  })

  test('reaches a step two containers deep', () => {
    const inner = {
      name: 'inner',
      type: 'loop',
      operator: 'each',
      props: { actions: [now('loop')] },
    }
    const issues = findReservedStepNames([
      { name: 'outer', type: 'loop', operator: 'each', props: { actions: [inner] } },
    ])
    expect(issues.map((issue) => issue.path)).toEqual([
      ['actions', 0, 'props', 'actions', 0, 'props', 'actions', 0],
    ])
  })

  test('accepts names that merely start with loop, and malformed input', () => {
    expect(findReservedStepNames([now('loopOrders'), now('loopsCount')])).toEqual([])
    expect(findReservedStepNames(undefined)).toEqual([])
    expect(findReservedStepNames([null, { type: 'path', props: { paths: 'x' } }])).toEqual([])
  })
})

describe('findReservedNestedStepNames', () => {
  test('refuses a nested step of one action, at its path, but not the action itself', () => {
    const each = {
      name: 'loop',
      type: 'loop',
      operator: 'each',
      props: { actions: [now('loops')] },
    }
    expect(findReservedNestedStepNames(each, ['action']).map((issue) => issue.path)).toEqual([
      ['action', 'props', 'actions', 0],
    ])
  })

  test('accepts an action with no body, and malformed input', () => {
    expect(findReservedNestedStepNames(now('loop'), ['action'])).toEqual([])
    expect(findReservedNestedStepNames(undefined, ['action'])).toEqual([])
  })
})

const loopOf = (...actions: readonly unknown[]) => ({
  name: 'stampEach',
  type: 'loop',
  operator: 'each',
  props: { items: '{{trigger.data.orders}}', actions },
})

describe('findDuplicateNestedStepNames', () => {
  test('refuses a name two steps of the template body share, naming the template', () => {
    const issues = findDuplicateNestedStepNames(
      'stamp-each-order',
      loopOf(now('stamp'), now('stamp')),
      ['action']
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.path).toEqual(['action'])
    expect(issues[0]?.issue).toMatch(/duplicate/i)
    expect(issues[0]?.issue).toContain("'stamp-each-order'")
    expect(issues[0]?.issue).toContain("'stamp'")
  })

  test('finds a repeat across depths, in a path branch inside the loop', () => {
    const branch = {
      name: 'route',
      type: 'path',
      props: { paths: [{ name: 'a', actions: [now('stamp')] }] },
    }
    const issues = findDuplicateNestedStepNames('t', loopOf(now('stamp'), branch), ['action'])
    expect(issues.map((issue) => issue.issue)).toHaveLength(1)
  })

  test('accepts distinct names, and ignores the template action own name', () => {
    expect(
      findDuplicateNestedStepNames('t', loopOf(now('stampEach'), now('stampFiled')), ['action'])
    ).toEqual([])
    expect(findDuplicateNestedStepNames('t', now('stamp'), ['action'])).toEqual([])
  })
})
