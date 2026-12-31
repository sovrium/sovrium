/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts, type EntityPart } from './edit-operation-app-parts-service'
import {
  conditionsOfText,
  testAndValueOf,
  testBesideValue,
} from './edit-operation-condition-text-service'

const TASKS = readAppParts(
  Bun.YAML.parse(`tables:
  - name: tasks
    fields:
      - { name: title, label: Title, type: single-line-text }
      - { name: due_on, label: Due on, type: date }
      - { name: called_at, label: Called at, type: datetime }
      - { name: owed, label: Owed, type: currency }
      - { name: status, label: Status, type: single-select, options: [To do, Not started, Done] }
`)
).entities[0] as EntityPart

const field = (name: string) => TASKS.fields.find((each) => each.display === name)!

describe('testAndValueOf', () => {
  test('reads a value opening with a test as that test and the rest', () => {
    expect(testAndValueOf(field('Due on'), 'before today')).toEqual({
      is: 'before',
      value: 'today',
    })
    expect(testAndValueOf(field('Due on'), '> 2026-01-31')).toEqual({
      is: 'after',
      value: '2026-01-31',
    })
    expect(testAndValueOf(field('Status'), 'not Done')).toEqual({
      is: 'not-equal-to',
      value: 'Done',
    })
    expect(testAndValueOf(field('Title'), 'empty')).toEqual({ is: 'empty' })
  })

  test('keeps an option as written, and reads before or after only on an ordered detail', () => {
    expect(testAndValueOf(field('Status'), 'Not started')).toEqual({
      is: 'equal-to',
      value: 'Not started',
    })
    expect(testAndValueOf(field('Title'), 'After party')).toBeUndefined()
    expect(testAndValueOf(field('Status'), 'Done')).toEqual({ is: 'equal-to', value: 'Done' })
  })
})

const ago = (said: string, name = 'Due on') => testAndValueOf(field(name), said)

describe('testAndValueOf: how long ago', () => {
  test('counts the time gone by for a quantity, on a date and on a date with an hour', () => {
    for (const name of ['Due on', 'Called at']) {
      for (const said of ['more than 30 days ago', 'over 30 days ago', 'is above 30 days ago'])
        expect(ago(said, name)).toEqual({ is: 'before', value: '30 days ago' })
      expect(ago('less than 2 weeks ago', name)).toEqual({ is: 'after', value: '2 weeks ago' })
      expect(ago('at least 30 days ago', name)).toEqual({ is: 'at-most', value: '30 days ago' })
      expect(ago('at most 30 days ago', name)).toEqual({ is: 'at-least', value: '30 days ago' })
    }
  })

  test('counts it in French too', () => {
    const value = 'il y a 30 jours'
    expect(ago(`plus de ${value}`)).toEqual({ is: 'before', value })
    expect(ago(`est moins de ${value}`)).toEqual({ is: 'after', value })
    expect(ago(`au moins ${value}`)).toEqual({ is: 'at-most', value })
    expect(ago(`au plus ${value}`)).toEqual({ is: 'at-least', value })
  })

  test('keeps the order of days, and a quantity of anything else, as they are', () => {
    expect(ago('before 30 days ago')?.is).toBe('before')
    expect(ago('apr\u00e8s il y a 30 jours')?.is).toBe('after')
    expect(ago('on-or-after 30 days ago')?.is).toBe('at-least')
    for (const day of ['today', 'yesterday', '2026-01-31', '7 days from now', 'in 7 days'])
      expect(ago(`more than ${day}`)).toEqual({ is: 'after', value: day })
    expect(ago('more than 1000', 'Owed')).toEqual({ is: 'after', value: '1000' })
  })

  test('is unsure of a symbol with how long ago, and of any quantity of a run of days', () => {
    for (const said of ['> 30 days ago', '<= 30 days ago', 'more than last 7 days', '< this month'])
      expect(ago(said)?.unsure).toBe(said)
    expect(ago('> today')).toEqual({ is: 'after', value: 'today' })
    expect(ago('before last 7 days')?.unsure).toBeUndefined()
  })
})

const beside = (word: string, value: string) => testBesideValue(field('Due on'), word, value)

describe('testBesideValue', () => {
  test('is unsure of a quantity or a symbol beside how long ago or a run of days', () => {
    for (const word of ['more-than', 'greater-than', 'less-than', '>', '<', 'plus de', 'au moins'])
      for (const value of ['30 days ago', 'il y a 30 jours', 'last 7 days'])
        expect(beside(word, value)?.unsure).toBe(`${word} ${value}`)
  })

  test('takes the listed tests as they are, and a quantity beside any other day', () => {
    for (const is of ['before', 'after', 'at-least', 'at-most'] as const)
      expect(beside(is, '30 days ago')).toEqual({ is, value: '30 days ago' })
    expect(beside('at least', '30 days ago')).toEqual({ is: 'at-least', value: '30 days ago' })
    expect(beside('more-than', 'in 7 days')).toEqual({ is: 'after', value: 'in 7 days' })
    expect(beside('soon', 'today')).toBeUndefined()
  })
})

describe('conditionsOfText', () => {
  test('keeps "on or after" an order of days, and "more than" a quantity', () => {
    expect(
      conditionsOfText(TASKS, 'Due on on or after 30 days ago and Called at more than 30 days ago')
    ).toEqual([
      { detail: 'Due on', is: 'at-least', value: '30 days ago' },
      { detail: 'Called at', is: 'before', value: '30 days ago' },
    ])
    expect(conditionsOfText(TASKS, 'Due on greater than or equal to 30 days ago')).toEqual([
      { detail: 'Due on', is: 'at-most', value: '30 days ago' },
    ])
  })

  test('reads each part joined by and, the longest detail name first, in the order written', () => {
    expect(conditionsOfText(TASKS, "Status != 'Done' AND Due on < today")).toEqual([
      { detail: 'Status', is: 'not-equal-to', value: 'Done' },
      { detail: 'Due on', is: 'before', value: 'today' },
    ])
    expect(conditionsOfText(TASKS, 'Title is filled et Due on after today')).toEqual([
      { detail: 'Title', is: 'filled' },
      { detail: 'Due on', is: 'after', value: 'today' },
    ])
  })

  test('reads a comparison said in words, and a day said alone', () => {
    expect(conditionsOfText(TASKS, 'Due on greater than or equal to today')).toEqual([
      { detail: 'Due on', is: 'at-least', value: 'today' },
    ])
    expect(conditionsOfText(TASKS, 'Due on is less than 2026-01-31')).toEqual([
      { detail: 'Due on', is: 'before', value: '2026-01-31' },
    ])
    expect(conditionsOfText(TASKS, 'Due on in 2 days')).toEqual([
      { detail: 'Due on', is: 'equal-to', value: 'in 2 days' },
    ])
    expect(conditionsOfText(TASKS, 'Due on the day after the fair')).toBeUndefined()
  })

  test('reads nothing when a part does not resolve, or the parts are joined by or', () => {
    expect(conditionsOfText(TASKS, 'Priority = High AND Due on < today')).toBeUndefined()
    expect(conditionsOfText(TASKS, 'Status = Done or Due on < today')).toBeUndefined()
    expect(conditionsOfText(TASKS, 'late')).toBeUndefined()
    expect(conditionsOfText(TASKS, 'Status Done')).toBeUndefined()
  })
})
