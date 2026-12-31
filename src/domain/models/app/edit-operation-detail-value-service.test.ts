/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts, type EntityPart, type FieldPart } from './edit-operation-app-parts-service'
import {
  choicesGiven,
  isOrdered,
  isPerson,
  readingOf,
  valueSaid,
  waysToSay,
} from './edit-operation-detail-value-service'

const PEOPLE = readAppParts(
  Bun.YAML.parse(`tables:
  - name: people
    fields:
      - { name: name, label: Name, type: single-line-text }
      - { name: due, label: Due, type: date }
      - { name: added, label: Added, type: created-at }
      - { name: last_news, label: Last news, type: formula, formula: x, resultType: date }
      - { name: owed, label: Owed, type: formula, formula: x, resultType: number }
      - { name: late, label: Late, type: formula, formula: x, resultType: boolean }
      - { name: refused, label: Refused, type: checkbox }
      - { name: stage, label: Stage, type: single-select, options: [Open, Won] }
      - { name: owner, label: Owner, type: user }
      - { name: company, label: Company, type: relationship, relatedTable: companies, relationType: many-to-one }
      - { name: trade, label: Trade, type: lookup, relationshipField: company, relatedField: trade }
      - { name: opens, label: Opens, type: time }
      - { name: photo, label: Photo, type: single-attachment }
  - name: companies
    fields:
      - { name: trade, label: Trade, type: single-select, options: [Bakery, Florist] }
`)
).entities[0] as EntityPart

const detail = (name: string): FieldPart => PEOPLE.fields.find((field) => field.name === name)!

describe('readingOf', () => {
  test('a worked out detail reads as what it gives', () => {
    expect(
      ['last_news', 'owed', 'late', 'trade', 'added', 'company'].map((name) =>
        readingOf(detail(name))
      )
    ).toEqual(['date', 'number', 'yes-no', 'choice', 'moment', 'link'])
    expect(choicesGiven(detail('trade'))).toEqual(['Bakery', 'Florist'])
    expect(choicesGiven(detail('name'))).toEqual([])
  })

  test('numbers, days and hours are in an order, a name and a person are not', () => {
    expect(['due', 'owed', 'opens'].every((name) => isOrdered(detail(name)))).toBe(true)
    expect(['name', 'stage', 'late', 'owner'].some((name) => isOrdered(detail(name)))).toBe(false)
    expect(isPerson(detail('owner'))).toBe(true)
  })
})

const owed = (said: string) => valueSaid(detail('owed'), said)?.value

describe('valueSaid', () => {
  test('an amount is read as a number, one written two ways in two countries is not', () => {
    expect(['1000', '1 200 €', '12,50', '-3', '20 %'].map(owed)).toEqual([1000, 1200, 12.5, -3, 20])
    expect(['1,200', 'a lot', '', '12 or so'].map(owed)).toEqual(Array(4).fill(undefined))
  })

  test('a yes or a no is read in English and in French, worked out or not', () => {
    for (const name of ['late', 'refused']) {
      expect(['Yes', 'oui', 'true'].map((said) => valueSaid(detail(name), said)?.value)).toEqual([
        true,
        true,
        true,
      ])
      expect(valueSaid(detail(name), 'non')?.value).toBe(false)
      expect(valueSaid(detail(name), 'maybe')).toBeUndefined()
    }
  })

  test('a date takes the days it names, and an hour only where one is held', () => {
    expect(valueSaid(detail('last_news'), '1 month ago')).toMatchObject({ value: '30 days ago' })
    expect(valueSaid(detail('due'), '2026-01-31T10:00:00Z')).toMatchObject({ value: '2026-01-31' })
    expect(valueSaid(detail('added'), '2026-01-31T10:00:00Z')?.days).toBeUndefined()
    expect(valueSaid(detail('due'), 'late')).toBeUndefined()
  })

  test('a choice is one it offers, a person is "me", and a link or a file takes no value', () => {
    expect(valueSaid(detail('stage'), 'won')?.value).toBe('Won')
    expect(valueSaid(detail('stage'), 'Lost')).toBeUndefined()
    expect(valueSaid(detail('owner'), 'Me')?.value).toBe('me')
    expect(valueSaid(detail('owner'), 'Alice')).toBeUndefined()
    expect(valueSaid(detail('company'), 'Lefort')).toBeUndefined()
    expect(valueSaid(detail('photo'), 'x')).toBeUndefined()
  })
})

describe('waysToSay', () => {
  test('names the detail and how its value is said', () => {
    expect(waysToSay(detail('last_news'))).toContain('Last news is a date')
    expect(waysToSay(detail('photo'))).toContain('"empty" or "filled"')
  })
})
