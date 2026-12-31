/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findPatternRefusals,
  COMPILABLE_FILTER_OPERATORS,
  findRecordFilterRefusals,
  groupListMemberRefusal,
  isCompilableFilterOperator,
  listMemberRefusal,
  listValueRefusal,
  patternValueRefusal as refusalOf,
  uncompilableOperatorMessage,
} from './condition-validation'
import { ComparisonOperatorSchema } from './conditions'

describe('listValueRefusal', () => {
  test('accepts a list on in and notIn', () => {
    expect(listValueRefusal({ operator: 'in', value: ['a', 'b'] })).toBe(true)
    expect(listValueRefusal({ operator: 'notIn', value: [] })).toBe(true)
  })

  test('accepts a single value on any operator', () => {
    expect(listValueRefusal({ operator: 'equals', value: 'a' })).toBe(true)
    expect(listValueRefusal({ operator: 'in', value: 'a' })).toBe(true)
    expect(listValueRefusal({ operator: 'isEmpty' })).toBe(true)
  })

  test('refuses a list on an operator that compares one value, naming in and notIn', () => {
    const refusal = listValueRefusal({ operator: 'equals', value: ['a', 'b'] })
    expect(refusal).toEqual(expect.stringContaining('"equals"'))
    expect(refusal).toEqual(expect.stringContaining('"in"'))
    expect(refusal).toEqual(expect.stringContaining('"notIn"'))
  })
})

const listWhere = (name: string, operator: string) => ({
  name,
  type: 'record',
  operator: 'list',
  props: { table: 'tasks', filter: { conditions: [{ field: 'title', operator, value: 'x' }] } },
})

describe('findRecordFilterRefusals', () => {
  test('refuses matches in a record list filter, at the operator path', () => {
    const issues = findRecordFilterRefusals([listWhere('find', 'matches')])
    expect(issues).toHaveLength(1)
    expect(issues[0]?.path).toEqual(['actions', 0, 'props', 'filter', 'conditions', 0, 'operator'])
    expect(issues[0]?.issue).toContain('matches')
    expect(issues[0]?.issue).toContain("'find'")
  })

  test('refuses matches in every filtering record operator', () => {
    const operators = ['list', 'update', 'delete', 'batchDelete', 'upsert', 'aggregate']
    const actions = operators.map((operator, index) => ({
      ...listWhere(`s${String(index)}`, 'matches'),
      operator,
    }))
    expect(findRecordFilterRefusals(actions)).toHaveLength(operators.length)
  })

  test('finds a record step nested in a loop or a branch path', () => {
    const issues = findRecordFilterRefusals([
      { name: 'each', type: 'loop', props: { actions: [listWhere('inner', 'matches')] } },
      {
        name: 'route',
        type: 'path',
        operator: 'branch',
        props: {
          paths: [
            { name: 'a', actions: [] },
            { name: 'b', actions: [listWhere('deep', 'matches')] },
          ],
        },
      },
    ])
    expect(issues.map((issue) => issue.path)).toEqual([
      ['actions', 0, 'props', 'actions', 0, 'props', 'filter', 'conditions', 0, 'operator'],
      [
        'actions',
        1,
        'props',
        'paths',
        1,
        'actions',
        0,
        'props',
        'filter',
        'conditions',
        0,
        'operator',
      ],
    ])
  })

  test('leaves matches in a branch condition and other operators in a filter alone', () => {
    expect(
      findRecordFilterRefusals([
        listWhere('ok', 'contains'),
        {
          name: 'route',
          type: 'path',
          operator: 'branch',
          props: {
            paths: [
              {
                name: 'a',
                condition: { conditions: [{ field: 'x', operator: 'matches', value: '^a' }] },
                actions: [],
              },
              { name: 'b', actions: [] },
            ],
          },
        },
      ])
    ).toEqual([])
  })
})

describe('COMPILABLE_FILTER_OPERATORS', () => {
  test('is every condition operator except matches', () => {
    const declared = (ComparisonOperatorSchema.literals as readonly string[]).filter(
      (operator) => operator !== 'matches'
    )
    expect([...COMPILABLE_FILTER_OPERATORS].sort()).toEqual([...declared].sort())
  })

  test('refuses a misspelt operator, naming it and the accepted names', () => {
    expect(isCompilableFilterOperator('notEqual')).toBe(false)
    expect(isCompilableFilterOperator('notEquals')).toBe(true)
    expect(isCompilableFilterOperator(undefined)).toBe(false)
    const message = uncompilableOperatorMessage('neq')
    expect(message).toContain('"neq"')
    expect(message).toContain('notEquals')
  })
})

describe('listMemberRefusal', () => {
  test('accepts a list of plain values, null included', () => {
    expect(listMemberRefusal({ operator: 'in', value: ['a', 1, true, null] })).toBeUndefined()
  })

  test('refuses an object or a nested list, naming the operator', () => {
    expect(listMemberRefusal({ operator: 'in', value: [{ status: 'a' }, 'b'] })).toContain('"in"')
    expect(listMemberRefusal({ operator: 'notIn', value: [['a']] })).toContain('"notIn"')
  })

  test('leaves other operators and scalar values alone', () => {
    expect(listMemberRefusal({ operator: 'equals', value: [{ a: 1 }] })).toBeUndefined()
    expect(listMemberRefusal({ operator: 'in', value: 'a' })).toBeUndefined()
  })

  test('a group answers its first refused condition', () => {
    const group = {
      conditions: [
        { field: 'a', operator: 'equals', value: 'x' },
        { field: 'b', operator: 'in', value: [[1]] },
      ],
    }
    expect(groupListMemberRefusal(group)).toContain('nested list')
    expect(groupListMemberRefusal(undefined)).toBeUndefined()
  })
})

/** A `matches` condition on the posted code, with `value` as its pattern. */
const condition = (value: string) => ({
  field: '{{trigger.data.code}}',
  operator: 'matches',
  value,
})

describe('a matches pattern written in the config is checked when the config is read', () => {
  type Refusal = (condition: {
    readonly field: string
    readonly operator: string
    readonly value?: unknown
  }) => string | undefined
  const patternValueRefusal = async (): Promise<Refusal> => {
    const module = (await import('./condition-validation')) as Record<string, unknown>
    const refusal = module['patternValueRefusal']
    if (typeof refusal !== 'function') throw new TypeError('patternValueRefusal is not exported')
    return refusal as Refusal
  }

  test('refuses a look-behind, naming the construct', async () => {
    const refuse = await patternValueRefusal()
    expect(refuse(condition(String.raw`(?<=EUR )\d+`))).toContain(
      '"matches" condition cannot be used: (?< is not read by the pattern matcher'
    )
  })

  test('refuses a back-reference with a way to rewrite it', async () => {
    const refuse = await patternValueRefusal()
    expect(refuse(condition(String.raw`(\w)\1`))).toContain(
      'Compare the two parts with a second condition instead of repeating a captured part.'
    )
  })

  test.each([
    [String.raw`(?<=EUR )\d+`, 'Match the whole text, and put what must or must not come before'],
    [String.raw`a(?=b)`, 'Match the whole text, and put what must or must not come before'],
    [String.raw`\p{L}+`, 'List the characters in a class instead, such as [A-Za-zÀ-ÿ].'],
    ['(?i:a)', 'Write both cases in a class, such as [Aa].'],
    [String.raw`a\cJb`, String.raw`Write the character as \n, \t or \x0A.`],
    [String.raw`a\qb`, String.raw`Drop the backslash, or use \d, \w or \s.`],
    [String.raw`[\d-z]`, String.raw`Put the hyphen first or last in the class, such as [-\dz].`],
    ['a'.repeat(300), 'Shorten it, or split the test into two conditions.'],
    ['a{1000}a{1000}a{100}', 'Lower the counts, or split the test into two conditions.'],
  ])('refuses %s with a way to rewrite it', (pattern, rewrite) => {
    expect(refusalOf({ operator: 'matches', value: pattern })).toContain(rewrite)
  })

  test('refuses a pattern over 256 characters', async () => {
    const refuse = await patternValueRefusal()
    expect(refuse(condition('a'.repeat(300)))).toBeDefined()
  })

  test('accepts a supported pattern and a pattern that arrives with the run', async () => {
    const refuse = await patternValueRefusal()
    expect(refuse(condition(String.raw`^[A-Z]{2}-\d{4}$`))).toBeUndefined()
    expect(refuse(condition('{{trigger.data.rule}}'))).toBeUndefined()
  })
})

describe('findPatternRefusals', () => {
  test('names the automation and the step, at any depth, and the record trigger', () => {
    const issues = findPatternRefusals({
      name: 'screen',
      trigger: {
        type: 'record',
        table: 'codes',
        events: ['create'],
        condition: { conditions: [condition(String.raw`\p{L}+`)] },
      },
      actions: [
        {
          name: 'route',
          type: 'path',
          operator: 'branch',
          props: {
            paths: [
              { name: 'a', condition: { conditions: [condition(String.raw`(\w)\1`)] } },
              {
                name: 'b',
                actions: [
                  {
                    name: 'gate',
                    type: 'filter',
                    operator: 'continue',
                    props: { condition: { conditions: [condition('^ok$')] } },
                  },
                ],
              },
            ],
          },
        },
      ],
    })
    expect(issues.map((each) => each.path)).toEqual([
      ['trigger', 'condition', 'conditions', 0, 'value'],
      ['actions', 0, 'props', 'paths', 0, 'condition', 'conditions', 0, 'value'],
    ])
    expect(issues[0]?.issue).toContain(
      String.raw`Automation 'screen', trigger 'record': the pattern`
    )
    expect(issues[1]?.issue).toContain(
      String.raw`Automation 'screen', step 'route': the pattern of a "matches" condition cannot be used: \1 is not read`
    )
  })

  test("refuses a record trigger's literal whatever it holds, a {{ included, since nothing fills it in", () => {
    expect(recordTriggerRefusals(String.raw`(?<=a)b{{x}}`).map((each) => each.issue)).toEqual([
      expect.stringContaining('(?< is not read by the pattern matcher'),
    ])
    expect(recordTriggerRefusals(String.raw`^[A-Z]{2}-\d{4}$`)).toEqual([])
  })
})

/** The refusals of a record trigger whose condition tests `value` with `matches`. */
function recordTriggerRefusals(value: string) {
  return findPatternRefusals({
    name: 'screen',
    trigger: {
      type: 'record',
      table: 'codes',
      events: ['create'],
      condition: { conditions: [condition(value)] },
    },
    actions: [],
  })
}
