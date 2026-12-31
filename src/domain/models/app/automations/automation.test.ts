/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AutomationSchema, AutomationsSchema } from './automation'

const decodeOne = Schema.decodeUnknownSync(AutomationSchema)
const decodeAll = Schema.decodeUnknownSync(AutomationsSchema)

const automation = (name: string) => ({
  name,
  trigger: { type: 'manual' },
  actions: [
    {
      name: 'pauseBeforeRetry',
      type: 'delay',
      operator: 'wait',
      props: { duration: '30s' },
    },
  ],
})

describe('AutomationSchema', () => {
  test('should accept a kebab-case name with a trigger and an action', () => {
    // GIVEN: the minimum an automation needs to run
    // WHEN: it is decoded
    const decoded = decodeOne(automation('new-order-notification'))

    // THEN: it keeps its name and its single step
    expect(decoded.name).toBe('new-order-notification')
    expect(decoded.actions).toHaveLength(1)
  })

  test('should refuse a name that is not kebab-case', () => {
    // GIVEN: the name is used verbatim in the webhook URL, so the pattern is
    // a routing constraint rather than a style rule
    // WHEN / THEN: an upper-case name is refused
    expect(() => decodeOne(automation('NewOrderNotification'))).toThrow()
  })
})

describe('AutomationSchema notify', () => {
  test('should accept a failure-email threshold of three runs in a row', () => {
    // GIVEN: an every-minute poll that should only alert after three failures in a row
    const decoded = decodeOne({
      ...automation('pull-state'),
      notify: { afterConsecutiveFailures: 3 },
    })

    // THEN: the threshold is kept
    expect(decoded.notify?.afterConsecutiveFailures).toBe(3)
  })

  test('should leave the threshold absent when the block is omitted', () => {
    // GIVEN / WHEN: an automation without `notify`
    // THEN: nothing is defaulted in, so every final failure is emailed
    expect(decodeOne(automation('pull-state')).notify).toBeUndefined()
  })

  test('should refuse zero, a negative count and a fraction', () => {
    // GIVEN: thresholds that name no run count
    // WHEN / THEN: each is refused
    for (const afterConsecutiveFailures of [0, -2, 1.5]) {
      expect(() =>
        decodeOne({ ...automation('pull-state'), notify: { afterConsecutiveFailures } })
      ).toThrow()
    }
  })
})

describe('AutomationSchema confidential', () => {
  test('should keep confidential: true on a payroll export', () => {
    // GIVEN: an automation whose runs must keep none of their values
    // WHEN: it is decoded
    const decoded = decodeOne({ ...automation('export-payroll'), confidential: true })

    // THEN: the switch survives decoding for the run engine to read
    expect(decoded.confidential).toBe(true)
  })

  test('should leave confidential absent when it is omitted', () => {
    // GIVEN / WHEN: an automation without the switch
    // THEN: nothing is defaulted in, so its runs keep their full history
    expect(decodeOne(automation('pull-state')).confidential).toBeUndefined()
  })

  test('should refuse a confidential that is not a boolean', () => {
    // GIVEN: spellings an author might try instead of true
    // WHEN / THEN: each is refused, so a typo never silently keeps the payloads
    for (const confidential of ['yes', 1, 'redacted']) {
      expect(() => decodeOne({ ...automation('export-payroll'), confidential })).toThrow()
    }
  })
})

describe('AutomationsSchema', () => {
  test('should refuse duplicate automation names', () => {
    // GIVEN: two automations claiming one name — they would share a webhook
    // URL, so one becomes unreachable
    // WHEN / THEN: the list is refused
    expect(() => decodeAll([automation('daily-digest'), automation('daily-digest')])).toThrow(
      /unique/i
    )
  })

  test('should accept distinctly named automations', () => {
    // GIVEN: two automations with different names
    // WHEN / THEN: both survive, in order
    expect(decodeAll([automation('daily-digest'), automation('weekly-digest')])).toHaveLength(2)
  })
})

describe('AutomationSchema trigger list', () => {
  const steps = automation('unused').actions
  const encode = Schema.encodeSync(AutomationSchema)

  test('decodes a single trigger into a one-entry list, unchanged', () => {
    // GIVEN: an automation written with the single `trigger`
    // WHEN: it is decoded
    const decoded = decodeOne(automation('ping'))

    // THEN: `triggers` lists it, unnamed, and no decoded `trigger` remains
    expect(decoded.triggers).toEqual([{ type: 'manual' }])
    expect(decoded).not.toHaveProperty('trigger')
  })

  test('decodes a list, keeping every entry in order', () => {
    // GIVEN: a stock sync on a schedule and a webhook
    const decoded = decodeOne({
      name: 'sync-stock',
      triggers: [
        { name: 'nightly', type: 'cron', expression: '0 2 * * *', timezone: 'Europe/Paris' },
        { name: 'warehouse', type: 'webhook', method: 'POST' },
      ],
      actions: steps,
    })

    // THEN: both entries keep their names, in order
    expect(decoded.triggers.map((trigger) => [trigger.type, trigger.name])).toEqual([
      ['cron', 'nightly'],
      ['webhook', 'warehouse'],
    ])
    expect(decoded).not.toHaveProperty('trigger')
  })

  test('encodes one entry back as `trigger` and several as `triggers`', () => {
    expect(encode(decodeOne(automation('ping')))).toMatchObject({ trigger: { type: 'manual' } })
    expect(encode(decodeOne(automation('ping')))).not.toHaveProperty('triggers')
    const several = encode(
      decodeOne({
        name: 'sync-stock',
        triggers: [{ type: 'manual' }, { type: 'webhook', method: 'POST' }],
        actions: steps,
      })
    )
    expect(several).toMatchObject({ triggers: [{ type: 'manual' }, { type: 'webhook' }] })
    expect(several).not.toHaveProperty('trigger')
  })

  test('refuses the list rules with the automation named', () => {
    expect(() =>
      decodeOne({
        name: 'follow-up',
        trigger: { type: 'manual' },
        triggers: [{ type: 'webhook', method: 'POST' }],
        actions: steps,
      })
    ).toThrow(/Automation 'follow-up' declares both `trigger` and `triggers`/)
    expect(() => decodeOne({ name: 'follow-up', actions: steps })).toThrow(
      /Automation 'follow-up' has no trigger/
    )
    expect(() =>
      decodeOne({
        name: 'follow-up',
        triggers: [
          { name: 'shop-a', type: 'webhook', method: 'POST' },
          { name: 'shop-b', type: 'webhook', method: 'PUT' },
        ],
        actions: steps,
      })
    ).toThrow(/at most one webhook trigger/)
  })

  test('accepts a name on the single trigger, and refuses a malformed one', () => {
    expect(
      decodeOne({ ...automation('ping'), trigger: { type: 'manual', name: 'operator' } }).triggers
    ).toEqual([{ type: 'manual', name: 'operator' }])
    expect(() =>
      decodeOne({ ...automation('ping'), trigger: { type: 'manual', name: 'Operator' } })
    ).toThrow(/A trigger name is kebab-case/)
  })

  test('applies the webhook signature rules to a webhook entry of the list', () => {
    expect(() =>
      decodeOne({
        name: 'intake-lead',
        triggers: [
          { type: 'manual' },
          { type: 'webhook', method: 'POST', auth: { type: 'bearer', requiredRole: 'admin' } },
        ],
        actions: steps,
      })
    ).toThrow(/'requiredRole' applies only to a webhook with auth type 'session'/)
  })
})

/** An automation importing supplier orders, with `runAs` as given. */
const importOrders = (runAs: unknown) => ({
  name: 'import-supplier-orders',
  runAs,
  trigger: { type: 'webhook', method: 'POST' },
  actions: [
    {
      name: 'fileOrder',
      type: 'record',
      operator: 'create',
      props: { table: 'orders', data: { reference: '{{trigger.data.body.reference}}' } },
    },
  ],
})

describe('AutomationSchema runAs', () => {
  const decodeAutomation = Schema.decodeUnknownSync(AutomationSchema)

  test('should accept a literal email address', () => {
    expect(decodeAutomation(importOrders('ops-bot@acme.example')).runAs).toBe(
      'ops-bot@acme.example'
    )
  })

  test('should refuse a template and a value that is not an email address', () => {
    for (const runAs of ['{{trigger.data.body.email}}', 'ops-bot', 'ops bot@acme.example']) {
      expect(() => decodeAutomation(importOrders(runAs))).toThrow()
    }
  })

  test('should refuse an address longer than 254 characters, naming runAs', () => {
    expect(() => decodeAutomation(importOrders(`${'a'.repeat(250)}@acme.example`))).toThrow(
      "an automation's runAs must be a literal account email address"
    )
  })
})

describe('AutomationSchema flood protection and rollback', () => {
  const base = {
    name: 'sync-leads',
    trigger: { type: 'webhook', method: 'POST' },
    actions: [{ name: 'halt', type: 'flow', operator: 'stop', props: {} }],
  }

  test('accepts a flood protection threshold with its window', () => {
    const result = Schema.decodeUnknownSync(AutomationSchema)({
      ...base,
      concurrency: { floodProtection: { runs: 100, withinSeconds: 600 } },
    })
    expect(result.concurrency?.floodProtection?.runs).toBe(100)
  })

  test('refuses a threshold of one run and a window under ten seconds', () => {
    expect(() =>
      Schema.decodeUnknownSync(AutomationSchema)({
        ...base,
        concurrency: { floodProtection: { runs: 1 } },
      })
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(AutomationSchema)({
        ...base,
        concurrency: { floodProtection: { runs: 50, withinSeconds: 5 } },
      })
    ).toThrow()
  })

  test('accepts onFailure rollback and refuses another word', () => {
    expect(
      Schema.decodeUnknownSync(AutomationSchema)({ ...base, onFailure: 'rollback' }).onFailure
    ).toBe('rollback')
    expect(() =>
      Schema.decodeUnknownSync(AutomationSchema)({ ...base, onFailure: 'undo' })
    ).toThrow()
  })
})

describe('AutomationSchema flood protection approvers', () => {
  const base = {
    name: 'sync-leads',
    trigger: { type: 'webhook', method: 'POST' },
    actions: [{ name: 'halt', type: 'flow', operator: 'stop', props: {} }],
  }

  test('accepts approvers named literally and refuses a template', () => {
    const accepted = Schema.decodeUnknownSync(AutomationSchema)({
      ...base,
      concurrency: { floodProtection: { runs: 10, approvers: ['ops@acme.example', 'admin'] } },
    })
    expect(accepted.concurrency?.floodProtection?.approvers).toEqual(['ops@acme.example', 'admin'])
    expect(() =>
      Schema.decodeUnknownSync(AutomationSchema)({
        ...base,
        concurrency: { floodProtection: { runs: 10, approvers: ['{{trigger.data.owner}}'] } },
      })
    ).toThrow()
  })
})
