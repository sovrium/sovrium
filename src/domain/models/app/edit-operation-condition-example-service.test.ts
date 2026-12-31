/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts, type EntityPart } from './edit-operation-app-parts-service'
import { conditionListHelp, twoReadingsWords } from './edit-operation-condition-example-service'

const DEALS = readAppParts(
  Bun.YAML.parse(`tables:
  - name: deals
    fields:
      - { name: name, label: Name, type: single-line-text }
      - { name: amount, label: Amount, type: currency }
      - { name: stage, label: Stage, type: single-select, options: [Open, Won, Lost] }
      - { name: closed_on, label: Closed on, type: date }
      - { name: owner, label: Owner, type: user }
`)
).entities[0] as EntityPart

/** The conditions a refusal shows, to copy. */
const shown = (sent: unknown, personFirst = false, entity = DEALS): unknown =>
  JSON.parse(
    /"if":(\[.*\])\. Nothing/.exec(conditionListHelp(entity, sent, personFirst) ?? '')?.[1] ??
      'null'
  )

describe('conditionListHelp', () => {
  test('shows how a condition is written, and none of its own, when the one sent names no detail', () => {
    expect(conditionListHelp(DEALS, 'the late ones', false)).toBe(
      '"if" takes a list of conditions, all of which must hold, each written as in "if":[{"detail":"Name","is":"equal-to","value":…}]: a detail (Name, Amount, Stage, Closed on, Owner), a test such as "equal-to", "before" or "filled", and the value asked. Nothing was changed.'
    )
  })

  test('puts a person being "me" first for a rule that names no detail', () => {
    expect(shown('only mine', true)).toEqual([{ detail: 'Owner', is: 'equal-to', value: 'me' }])
  })

  test('keeps the detail, the test and the value sent, in the shape one takes', () => {
    expect(shown({ 'closed on': 'after 30 days ago', Stage: 'Won' })).toEqual([
      { detail: 'Closed on', is: 'after', value: '30 days ago' },
      { detail: 'Stage', is: 'equal-to', value: 'Won' },
    ])
    expect(shown({ Amount: { 'greater-than': 1000 } })).toEqual([
      { detail: 'Amount', is: 'after', value: '1000' },
    ])
    expect(shown('Stage is Won or Stage is Open')).toEqual([
      { detail: 'Stage', is: 'equal-to', value: 'Won' },
    ])
  })

  test('says how a value is said when the one sent cannot be read, with a choice the detail has', () => {
    const day = conditionListHelp(
      DEALS,
      { 'Closed on': 'the day after the fair', Stage: 'Won' },
      false
    )
    expect(day).toStartWith('Closed on is a date: say its value as "today", "in 2 days"')
    expect(day).not.toContain('"detail"')
    expect(conditionListHelp(DEALS, 'Stage is Sold or Stage is Won', false)).toBe(
      'Stage offers Open, Won and Lost, and no other choice, as in "if":[{"detail":"Stage","is":"equal-to","value":"Open"}]. Nothing was changed.'
    )
  })

  test('shows how long ago as it is read, never the other way round', () => {
    expect(shown({ 'closed on': 'over 30 days ago', Stage: 'Won' })).toEqual([
      { detail: 'Closed on', is: 'before', value: '30 days ago' },
      { detail: 'Stage', is: 'equal-to', value: 'Won' },
    ])
    for (const sent of [
      { 'Closed on': { 'greater-than': '30 days ago' } },
      { 'Closed on': '> 30 days ago', Stage: 'Won' },
      'Closed on > 30 days ago or Stage is Won',
    ])
      expect(conditionListHelp(DEALS, sent, false)).toContain('can mean two things')
  })
})

const words = (is: 'after' | 'at-least', value: string, unsure: string) =>
  twoReadingsWords({ is, value, unsure })

describe('twoReadingsWords', () => {
  test('says which test is longer ago and which is more recent', () => {
    expect(words('after', '30 days ago', 'more-than 30 days ago')).toBe(
      '"more-than 30 days ago" can mean two things: "before" is longer ago than that day, "after" is more recent. Send the one asked for as "is", with "30 days ago" as its value. Nothing was changed.'
    )
    expect(words('at-least', '30 days ago', '>= 30 days ago')).toContain(
      '"at-most" is that day or longer ago, "at-least" is that day or more recent'
    )
  })

  test('holds no call to copy, which would choose for the person', () => {
    for (const value of ['30 days ago', 'last 7 days'])
      expect(words('after', value, `> ${value}`)).not.toContain('{')
  })

  test('says how a run of days is tested', () => {
    expect(words('after', 'last 7 days', 'more-than last 7 days')).toBe(
      '"more-than last 7 days" can mean two things. For a day within that time send "equal-to" with "last 7 days"; for longer ago send "before", for more recent "after", with one day, such as "30 days ago". Nothing was changed.'
    )
  })
})
