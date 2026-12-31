/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { triggerEntryName, validateTriggerList } from './trigger-list-validation'

const cron = (name?: string, expression = '0 6 * * *') => ({
  type: 'cron',
  expression,
  ...(name === undefined ? {} : { name }),
})

describe('validateTriggerList', () => {
  test('accepts a single trigger', () => {
    expect(validateTriggerList({ name: 'ping', trigger: { type: 'webhook' } })).toBe(true)
  })

  test('accepts a list of differently typed, unnamed triggers', () => {
    expect(
      validateTriggerList({
        name: 'sync-stock',
        triggers: [{ type: 'cron' }, { type: 'webhook' }, { type: 'manual' }],
      })
    ).toBe(true)
  })

  test('accepts repeated cron and record triggers when each is named', () => {
    expect(
      validateTriggerList({
        name: 'finance-digest',
        triggers: [
          cron('weekly'),
          cron('monthly'),
          { type: 'record', name: 'new-order', table: 'orders', events: ['create'] },
          { type: 'record', name: 'new-refund', table: 'refunds', events: ['create'] },
          { type: 'record', name: 'order-edit', table: 'orders', events: ['update'] },
        ],
      })
    ).toBe(true)
  })

  test('refuses both forms together', () => {
    expect(
      validateTriggerList({
        name: 'follow-up',
        trigger: { type: 'webhook' },
        triggers: [{ type: 'cron' }],
      })
    ).toBe(
      "Automation 'follow-up' declares both `trigger` and `triggers`; declare either `trigger` or `triggers`"
    )
  })

  test('refuses neither form', () => {
    expect(validateTriggerList({ name: 'follow-up' })).toBe(
      "Automation 'follow-up' has no trigger; declare either `trigger` or `triggers`"
    )
  })

  test('refuses an empty list and a list of eleven', () => {
    expect(validateTriggerList({ name: 'follow-up', triggers: [] })).toBe(
      "Automation 'follow-up' declares 0 triggers; an automation takes 1 to 10 triggers"
    )
    expect(
      validateTriggerList({
        name: 'count-shelves',
        triggers: Array.from({ length: 11 }, (_, index) => cron(`at-${index + 8}h`)),
      })
    ).toBe("Automation 'count-shelves' declares 11 triggers; an automation takes 1 to 10 triggers")
  })

  test('accepts exactly ten', () => {
    expect(
      validateTriggerList({
        name: 'count-shelves',
        triggers: Array.from({ length: 10 }, (_, index) => cron(`at-${index + 8}h`)),
      })
    ).toBe(true)
  })

  test.each([
    ['webhook', 'an automation has one webhook address'],
    ['manual', 'an automation has one manual start'],
    ['form', 'an automation has one form-action address'],
    ['automation-call', 'another automation calls this one by its name'],
  ])('refuses two %s triggers, naming both', (type, reason) => {
    const verdict = validateTriggerList({
      name: 'follow-up',
      triggers: [
        { type, name: 'first-road' },
        { type, name: 'second-road' },
      ],
    })
    expect(verdict).toContain(
      `Automation 'follow-up' has more than one ${type} trigger ('first-road', 'second-road'); ${reason}`
    )
    expect(verdict).toContain(`at most one ${type} trigger`)
  })

  test('refuses a repeated type left unnamed, listing the unnamed entries', () => {
    expect(validateTriggerList({ name: 'follow-up', triggers: [cron(), cron()] })).toBe(
      "Automation 'follow-up': the trigger type 'cron' appears more than once, so every cron trigger needs a `name`; entries 1 and 2 have none"
    )
    expect(
      validateTriggerList({
        name: 'follow-up',
        triggers: [cron('morning'), { type: 'webhook' }, cron()],
      })
    ).toBe(
      "Automation 'follow-up': the trigger type 'cron' appears more than once, so every cron trigger needs a `name`; entry 3 has none"
    )
  })

  test('refuses a repeated name, including a name equal to an unnamed entry type', () => {
    expect(
      validateTriggerList({
        name: 'follow-up',
        triggers: [cron('daily'), { type: 'webhook', name: 'daily' }],
      })
    ).toBe(
      "Automation 'follow-up' uses the trigger name 'daily' more than once; trigger names are unique within an automation"
    )
    expect(
      validateTriggerList({
        name: 'follow-up',
        triggers: [cron(), { type: 'webhook', name: 'cron' }],
      })
    ).toContain("trigger name 'cron' more than once")
  })

  test('refuses two record triggers watching the same event of the same table', () => {
    expect(
      validateTriggerList({
        name: 'follow-up',
        triggers: [
          { type: 'record', name: 'new-order', table: 'orders', events: ['create'] },
          {
            type: 'record',
            name: 'any-order-change',
            table: 'orders',
            events: ['create', 'update'],
          },
        ],
      })
    ).toBe(
      "Automation 'follow-up': table 'orders' event 'create' is watched by more than one trigger ('new-order', 'any-order-change'); one write would start two runs"
    )
  })
})

describe('triggerEntryName', () => {
  test("is the trigger's own name, else its type", () => {
    expect(triggerEntryName({ type: 'cron', name: 'nightly' })).toBe('nightly')
    expect(triggerEntryName({ type: 'cron' })).toBe('cron')
  })
})
