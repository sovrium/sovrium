/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { ComparisonOperatorSchema } from '@/domain/models/app/automations/conditions'
import { COMPARATORS, isEmptyComparable, patternRefusalOf } from './comparison-operators'

/**
 * The table is the single definition of what an operator MEANS, shared by
 * record triggers, `filter/continue` and `path/branch`. These tests pin the
 * semantics that are easy to break silently: the schema↔table parity, the
 * type-coercion ladder in the ordered comparators, and the fail-closed /
 * fail-open asymmetries.
 */

/** Every operator literal the schema accepts. */
const schemaOperators = (): readonly string[] =>
  (ComparisonOperatorSchema.literals as readonly string[]).slice()

describe('COMPARATORS ↔ ComparisonOperatorSchema parity', () => {
  it('implements every operator the schema accepts', () => {
    const missing = schemaOperators().filter((op) => COMPARATORS[op] === undefined)
    expect(missing).toEqual([])
  })

  it('implements no operator the schema rejects', () => {
    const declared = new Set(schemaOperators())
    const extra = Object.keys(COMPARATORS).filter((op) => !declared.has(op))
    expect(extra).toEqual([])
  })
})

describe('equality and substring operators', () => {
  it('compares via the canonical string form, so 1 equals "1"', () => {
    expect(COMPARATORS['equals']!(1, '1')).toBe(true)
    expect(COMPARATORS['equals']!(true, 'true')).toBe(true)
    expect(COMPARATORS['notEquals']!(1, '2')).toBe(true)
  })

  it('treats null and undefined as the empty string', () => {
    expect(COMPARATORS['equals']!(null, '')).toBe(true)
    expect(COMPARATORS['equals']!(undefined, '')).toBe(true)
  })

  it('serialises objects before comparing', () => {
    expect(COMPARATORS['contains']!({ a: 1 }, '"a":1')).toBe(true)
  })

  it('supports contains / notContains / startsWith / endsWith', () => {
    expect(COMPARATORS['contains']!('archived', 'chi')).toBe(true)
    expect(COMPARATORS['notContains']!('archived', 'zzz')).toBe(true)
    expect(COMPARATORS['startsWith']!('archived', 'arch')).toBe(true)
    expect(COMPARATORS['endsWith']!('archived', 'ved')).toBe(true)
  })
})

describe('ordered comparators', () => {
  it('compares numbers numerically, not lexicographically', () => {
    // The lexicographic answer would be false ('10' < '9').
    expect(COMPARATORS['greaterThan']!(10, 9)).toBe(true)
    expect(COMPARATORS['lessThan']!(9, 10)).toBe(true)
  })

  it('compares date-looking strings chronologically', () => {
    expect(COMPARATORS['greaterThan']!('2026-01-10', '2026-01-09')).toBe(true)
    expect(COMPARATORS['lessThanOrEqual']!('2026-01-09', '2026-01-09')).toBe(true)
  })

  it('accepts Date objects on either side', () => {
    expect(COMPARATORS['greaterThan']!(new Date('2026-02-01'), '2026-01-01')).toBe(true)
  })

  it('never coerces raw numbers to dates', () => {
    // Both numeric → numeric compare wins before the date branch is reached.
    expect(COMPARATORS['greaterThan']!(2, 1)).toBe(true)
  })

  it('falls back to lexicographic compare for non-numeric, non-date input', () => {
    expect(COMPARATORS['greaterThan']!('b', 'a')).toBe(true)
    expect(COMPARATORS['lessThan']!('a', 'b')).toBe(true)
  })

  it('fails CLOSED when either side is missing', () => {
    for (const op of ['greaterThan', 'greaterThanOrEqual', 'lessThan', 'lessThanOrEqual']) {
      expect(COMPARATORS[op]!(undefined, 1)).toBe(false)
      expect(COMPARATORS[op]!(1, null)).toBe(false)
    }
  })
})

describe('emptiness operators', () => {
  it('isEmpty treats empty string, null and undefined as empty', () => {
    expect(COMPARATORS['isEmpty']!('', undefined)).toBe(true)
    expect(COMPARATORS['isEmpty']!(null, undefined)).toBe(true)
    expect(COMPARATORS['isEmpty']!(undefined, undefined)).toBe(true)
    expect(COMPARATORS['isEmpty']!('x', undefined)).toBe(false)
  })

  it('isEmpty treats an empty list as empty, and a list holding anything as not', () => {
    expect(COMPARATORS['isEmpty']!([], undefined)).toBe(true)
    expect(COMPARATORS['isEmpty']!([{ id: 1 }], undefined)).toBe(false)
    expect(COMPARATORS['isEmpty']!([''], undefined)).toBe(false)
  })

  it('isEmpty treats an empty object as empty, and an object with any key as a value', () => {
    expect(COMPARATORS['isEmpty']!({}, undefined)).toBe(true)
    expect(COMPARATORS['isEmpty']!({ record: undefined, records: [] }, undefined)).toBe(false)
    expect(COMPARATORS['isEmpty']!({ a: { b: null, c: '' }, d: [] }, undefined)).toBe(false)
    expect(COMPARATORS['isEmpty']!({ browser: null }, undefined)).toBe(false)
    expect(COMPARATORS['isNotEmpty']!({ browser: null }, undefined)).toBe(true)
    expect(COMPARATORS['isEmpty']!([null], undefined)).toBe(false)
  })

  it('never reads a non-plain object, zero or false as empty', () => {
    expect(COMPARATORS['isEmpty']!(new Date(0), undefined)).toBe(false)
    expect(COMPARATORS['isEmpty']!(0, undefined)).toBe(false)
    expect(COMPARATORS['isEmpty']!(false, undefined)).toBe(false)
    expect(isEmptyComparable(Object.create(null) as object)).toBe(true)
  })

  it('isNull distinguishes empty string from null, unlike isEmpty', () => {
    expect(COMPARATORS['isNull']!('', undefined)).toBe(false)
    expect(COMPARATORS['isEmpty']!('', undefined)).toBe(true)
  })

  it('isNotEmpty / isNotNull are the exact negations of their siblings', () => {
    for (const value of ['', 'x', null, undefined, 0, false, [], [1], {}, { a: [] }, { a: 1 }]) {
      expect(COMPARATORS['isNotEmpty']!(value, undefined)).toBe(
        !COMPARATORS['isEmpty']!(value, undefined)
      )
      expect(COMPARATORS['isNotNull']!(value, undefined)).toBe(
        !COMPARATORS['isNull']!(value, undefined)
      )
    }
  })

  it('fails OPEN on a missing value — the asymmetry callers must compensate for', () => {
    // A condition naming a field that does not exist reads `undefined` here and
    // matches. The table cannot see a schema; only a caller that knows the
    // declared columns can refuse an unknown field name.
    expect(COMPARATORS['isEmpty']!(undefined, undefined)).toBe(true)
    expect(COMPARATORS['isNull']!(undefined, undefined)).toBe(true)
  })
})

describe('matches', () => {
  it('tests the pattern against the canonical string form', () => {
    expect(COMPARATORS['matches']!('archived', '^arch')).toBe(true)
    expect(COMPARATORS['matches']!(42, '^\\d+$')).toBe(true)
  })

  it('fails closed on an invalid pattern rather than throwing', () => {
    expect(() => COMPARATORS['matches']!('x', '([')).not.toThrow()
    expect(COMPARATORS['matches']!('x', '([')).toBe(false)
  })

  it('fails closed on a non-string pattern', () => {
    expect(COMPARATORS['matches']!('x', 42)).toBe(false)
    expect(COMPARATORS['matches']!('x', undefined)).toBe(false)
  })
})

describe('a pattern is judged by the kernel matcher within a step budget', () => {
  type Judgement =
    { readonly matched: boolean } | { readonly notJudged: string; readonly construct?: string }
  type JudgePattern = (text: string, pattern: string, maxSteps?: number) => Judgement
  const judgePattern = async (): Promise<JudgePattern> => {
    const module = (await import('./comparison-operators')) as Record<string, unknown>
    const judge = module['judgePattern']
    if (typeof judge !== 'function') throw new TypeError('judgePattern is not exported')
    return judge as JudgePattern
  }

  it('keeps a supported pattern matching as before', () => {
    expect(COMPARATORS['matches']!('FR-2024', String.raw`^[A-Z]{2}-\d{4}$`)).toBe(true)
    expect(COMPARATORS['matches']!('fr-2024', String.raw`^[A-Z]{2}-\d{4}$`)).toBe(false)
  })

  it('answers a judgement for a supported pattern', async () => {
    const judge = await judgePattern()
    expect(judge('FR-2024', String.raw`^[A-Z]{2}-\d{4}$`)).toEqual({ matched: true })
  })

  it('judges an amount with up to two decimals, a group repeating around a repeat', async () => {
    const judge = await judgePattern()
    const amount = String.raw`^\d+(\.\d{1,2})?$`
    for (const text of ['12', '12.5', '12.50'])
      expect(judge(text, amount)).toEqual({ matched: true })
    for (const text of ['12.505', '12.', 'abc'])
      expect(judge(text, amount)).toEqual({ matched: false })
  })

  it('answers over-budget once the steps it was given are spent', async () => {
    const judge = await judgePattern()
    expect(judge('a'.repeat(100), '[0-9]+x', 10)).toEqual({ notJudged: 'over-budget' })
  })

  it('names the construct the matcher does not read', async () => {
    const judge = await judgePattern()
    expect(judge('Élodie', String.raw`\p{L}+`)).toEqual({
      notJudged: 'pattern-unreadable',
      construct: String.raw`\p{L}`,
    })
  })

  it('does not read a text past 32,768 code points', async () => {
    const judge = await judgePattern()
    expect(judge('a'.repeat(32_769), 'a')).toEqual({ notJudged: 'text-too-long' })
  })

  it('names a fixed phrase, never the pattern, when the shape check refuses what the matcher reads', () => {
    const pattern = String.raw`Q7\\1Z9`
    const refusal = patternRefusalOf(pattern)
    expect(refusal?.notJudged).toBe('pattern-unreadable')
    expect(refusal?.construct).not.toContain('Q7')
    expect(refusal?.construct).not.toContain('Z9')
  })

  it('reads a count over a repeated group however it is spelled', () => {
    expect(patternRefusalOf('(a+){2}')).toBeUndefined()
    expect(patternRefusalOf(`(a+){${'0'.repeat(60)}2}`)).toBeUndefined()
  })

  it('answers no match for a look-behind the JavaScript engine would match', () => {
    expect(COMPARATORS['matches']!('FR-2024', String.raw`(?<=FR-)\d+`)).toBe(false)
  })
})

describe('purity', () => {
  it('does not mutate its arguments', () => {
    const lhs = { a: 1 }
    const expected = { a: 1 }
    COMPARATORS['equals']!(lhs, expected)
    expect(lhs).toEqual({ a: 1 })
    expect(expected).toEqual({ a: 1 })
  })
})

describe('in / notIn', () => {
  it('in keeps a value that is one of the list', () => {
    expect(COMPARATORS['in']!('urgent', ['urgent', 'low'])).toBe(true)
    expect(COMPARATORS['in']!('normal', ['urgent', 'low'])).toBe(false)
  })

  it('notIn keeps a value that is none of the list', () => {
    expect(COMPARATORS['notIn']!('normal', ['urgent', 'low'])).toBe(true)
    expect(COMPARATORS['notIn']!('low', ['urgent', 'low'])).toBe(false)
  })

  it('a single value is a list of one', () => {
    expect(COMPARATORS['in']!('normal', 'normal')).toBe(true)
    expect(COMPARATORS['notIn']!('normal', 'normal')).toBe(false)
  })

  it('a missing or null value is in no list and outside none', () => {
    for (const missing of [undefined, null]) {
      expect(COMPARATORS['in']!(missing, ['a', null])).toBe(false)
      expect(COMPARATORS['notIn']!(missing, ['a'])).toBe(false)
    }
  })

  it('compares on the canonical string form, as equals does', () => {
    expect(COMPARATORS['in']!(3, ['3', '4'])).toBe(true)
  })

  it('an empty list matches nothing for in and every present value for notIn', () => {
    expect(COMPARATORS['in']!('a', [])).toBe(false)
    expect(COMPARATORS['notIn']!('a', [])).toBe(true)
  })
})
