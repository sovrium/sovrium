/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { describeUnjudged, evaluateCondition, evaluateGroup, judgeGroup } from './condition-eval'

describe('describeUnjudged', () => {
  it('names the path, the condition and the reason, with the construct when there is one', () => {
    expect(describeUnjudged({ path: 'flagged', condition: 0, reason: 'over-budget' })).toBe(
      "condition 0 of path 'flagged' could not be judged (over-budget)"
    )
    expect(describeUnjudged({ condition: 2, reason: 'pattern-unreadable', construct: '(?<' })).toBe(
      'condition 2 could not be judged (pattern-unreadable: (?<)'
    )
  })
})

describe('judgeGroup', () => {
  const unread = { field: 'FR-2024', operator: 'matches', value: String.raw`(?<=FR-)\d+` }
  const supported = { field: 'FR-2024', operator: 'matches', value: String.raw`^[A-Z]{2}-\d{4}$` }

  it('counts a condition not judged as false and lists it with its index and construct', () => {
    expect(judgeGroup({ conditions: [supported, unread] })).toEqual({
      passed: false,
      unjudged: [{ condition: 1, reason: 'pattern-unreadable', construct: '(?<' }],
    })
  })

  it('stops reading once the answer is known, listing only what it read', () => {
    expect(judgeGroup({ logic: 'or', conditions: [supported, unread] })).toEqual({
      passed: true,
      unjudged: [],
    })
    expect(judgeGroup({ logic: 'or', conditions: [unread, supported] })).toEqual({
      passed: true,
      unjudged: [{ condition: 0, reason: 'pattern-unreadable', construct: '(?<' }],
    })
  })
})

/**
 * Shared by `filter/continue` and `path/branch`. The behaviours pinned here are
 * the ones whose drift is silent: the AND/OR combinator living under `logic`
 * (not `operator`), the empty group passing, and unknown operators failing
 * closed.
 */

describe('evaluateCondition', () => {
  it('applies the named comparator to field and value', () => {
    expect(evaluateCondition({ field: 'pro', operator: 'equals', value: 'pro' })).toBe(true)
    expect(evaluateCondition({ field: 'pro', operator: 'equals', value: 'free' })).toBe(false)
  })

  it('fails CLOSED on an unknown operator rather than passing', () => {
    // An unrecognised operator must not silently become "true" — that would
    // let a typo'd condition wave every record through the filter.
    expect(evaluateCondition({ field: 'x', operator: 'approximatelyEquals', value: 'x' })).toBe(
      false
    )
  })

  it('fails closed on a missing operator', () => {
    expect(evaluateCondition({ field: 'x', value: 'x' })).toBe(false)
    expect(evaluateCondition({})).toBe(false)
  })

  it('reads `field` as an already-resolved VALUE, not as a lookup key', () => {
    // Templates are resolved by the application-layer caller BEFORE calling in;
    // by this point `field` carries the concrete left-hand value.
    expect(evaluateCondition({ field: 42, operator: 'greaterThan', value: 7 })).toBe(true)
  })

  it('supports value-only operators that ignore the right-hand side', () => {
    expect(evaluateCondition({ field: '', operator: 'isEmpty' })).toBe(true)
    expect(evaluateCondition({ field: 'x', operator: 'isNotEmpty' })).toBe(true)
  })
})

describe('evaluateGroup', () => {
  it('defaults to AND when `logic` is absent', () => {
    const group = {
      conditions: [
        { field: 'a', operator: 'equals', value: 'a' },
        { field: 'b', operator: 'equals', value: 'ZZZ' },
      ],
    }
    expect(evaluateGroup(group)).toBe(false)
  })

  it('reads the combinator from `logic`, NOT from `operator`', () => {
    // Reading `operator` here would ignore a declared `logic: 'or'` and
    // evaluate the group as AND.
    const group = {
      logic: 'or',
      conditions: [
        { field: 'a', operator: 'equals', value: 'ZZZ' },
        { field: 'b', operator: 'equals', value: 'b' },
      ],
    }
    expect(evaluateGroup(group)).toBe(true)
  })

  it('accepts `logic` case-insensitively', () => {
    const conditions = [
      { field: 'a', operator: 'equals', value: 'ZZZ' },
      { field: 'b', operator: 'equals', value: 'b' },
    ]
    expect(evaluateGroup({ logic: 'OR', conditions })).toBe(true)
    expect(evaluateGroup({ logic: 'Or', conditions })).toBe(true)
  })

  it('requires every condition under AND', () => {
    const group = {
      logic: 'and',
      conditions: [
        { field: 'a', operator: 'equals', value: 'a' },
        { field: 'b', operator: 'equals', value: 'b' },
      ],
    }
    expect(evaluateGroup(group)).toBe(true)
  })

  it('returns false for an OR group where nothing matches', () => {
    const group = {
      logic: 'or',
      conditions: [
        { field: 'a', operator: 'equals', value: 'ZZZ' },
        { field: 'b', operator: 'equals', value: 'ZZZ' },
      ],
    }
    expect(evaluateGroup(group)).toBe(false)
  })

  it('PASSES an empty group — path/branch relies on it for the fallback branch', () => {
    expect(evaluateGroup({ conditions: [] })).toBe(true)
    expect(evaluateGroup({})).toBe(true)
    expect(evaluateGroup({ logic: 'or', conditions: [] })).toBe(true)
  })

  it('treats an unknown `logic` value as AND', () => {
    const group = {
      logic: 'xor',
      conditions: [
        { field: 'a', operator: 'equals', value: 'a' },
        { field: 'b', operator: 'equals', value: 'ZZZ' },
      ],
    }
    expect(evaluateGroup(group)).toBe(false)
  })

  it('lets one unknown operator sink an AND group but not an OR group', () => {
    const conditions = [
      { field: 'a', operator: 'bogus', value: 'a' },
      { field: 'b', operator: 'equals', value: 'b' },
    ]
    expect(evaluateGroup({ logic: 'and', conditions })).toBe(false)
    expect(evaluateGroup({ logic: 'or', conditions })).toBe(true)
  })
})
