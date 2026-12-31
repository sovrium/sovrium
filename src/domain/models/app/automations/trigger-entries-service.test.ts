/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  rawTriggersOf,
  entriesOfType,
  firstMatchingTrigger,
  firstTrigger,
  hasTriggerOfType,
  recordedTrigger,
  runRecordRefOf,
  runTriggerOf,
  submissionAutomationNames,
  triggerNameFilterOf,
  triggerNamedOrFirst,
  triggerOfType,
  triggerOfTypeOrFirst,
  triggersOfType,
} from './trigger-entries-service'
import type { Trigger } from './trigger'

const nightly = { name: 'nightly', type: 'cron', expression: '0 2 * * *' } as const
const weekly = { name: 'weekly', type: 'cron', expression: '0 7 * * 1' } as const
const warehouse = { name: 'warehouse', type: 'webhook', method: 'POST' } as const
const operator = { type: 'manual', requiredRole: 'admin' } as const

/** A stock sync started nightly, weekly, by the warehouse system and by hand. */
const stockSync = {
  name: 'sync-stock',
  triggers: [nightly, weekly, warehouse, operator] as ReadonlyArray<Trigger>,
}

describe('reading the entries of one type', () => {
  test('lists every entry of the type, in declaration order', () => {
    expect(triggersOfType(stockSync, 'cron').map((entry) => entry.name)).toEqual([
      'nightly',
      'weekly',
    ])
    expect(triggersOfType(stockSync, 'record')).toEqual([])
  })

  test('reads the first entry of a type, and whether there is one', () => {
    expect(triggerOfType(stockSync, 'webhook')).toEqual(warehouse)
    expect(triggerOfType(stockSync, 'form')).toBeUndefined()
    expect(hasTriggerOfType(stockSync, 'manual')).toBe(true)
    expect(hasTriggerOfType(stockSync, 'auth')).toBe(false)
  })

  test('falls back to the first entry when the type is absent', () => {
    expect(firstTrigger(stockSync)).toEqual(nightly)
    expect(triggerOfTypeOrFirst(stockSync, 'manual')).toEqual(operator)
    expect(triggerOfTypeOrFirst(stockSync, 'automation-call')).toEqual(nightly)
  })

  test('starts one run per event: the first matching entry wins', () => {
    expect(firstMatchingTrigger(stockSync, 'cron', () => true)).toEqual(nightly)
    expect(firstMatchingTrigger(stockSync, 'cron', (entry) => entry.name === 'weekly')).toEqual(
      weekly
    )
    expect(firstMatchingTrigger(stockSync, 'cron', () => false)).toBeUndefined()
  })

  test('walks the entries of a type across automations, each with its automation', () => {
    const ping = { name: 'ping', triggers: [{ type: 'webhook', method: 'POST' }] as const }
    expect(entriesOfType([stockSync, ping], 'webhook')).toEqual([
      { automation: 'sync-stock', trigger: warehouse },
      { automation: 'ping', trigger: { type: 'webhook', method: 'POST' } },
    ])
  })
})

describe('the entry a recorded run names', () => {
  test('finds the entry by name, an unnamed entry by its type', () => {
    expect(triggerNamedOrFirst(stockSync, 'weekly')).toEqual(weekly)
    expect(triggerNamedOrFirst(stockSync, 'manual')).toEqual(operator)
  })

  test('reads the first entry when the run named none or a name left the list', () => {
    expect(triggerNamedOrFirst(stockSync, null)).toEqual(nightly)
    expect(triggerNamedOrFirst(stockSync, 'renamed-since')).toEqual(nightly)
  })
})

describe('recordedTrigger', () => {
  test('reads the entry of the recorded name', () => {
    expect(recordedTrigger(stockSync, 'warehouse')).toEqual(warehouse)
  })

  test('places a run recorded before names only in a one-trigger automation', () => {
    expect(recordedTrigger({ triggers: [warehouse] }, null)).toEqual(warehouse)
    expect(recordedTrigger({ triggers: [warehouse] }, undefined)).toEqual(warehouse)
    expect(recordedTrigger(stockSync, null)).toBeUndefined()
  })

  test('never guesses another entry for a name that left the list', () => {
    expect(recordedTrigger(stockSync, 'renamed-since')).toBeUndefined()
  })
})

describe('runTriggerOf', () => {
  test('reports the recorded name and the type of its entry', () => {
    expect(runTriggerOf(stockSync, 'warehouse')).toEqual({
      triggerType: 'webhook',
      triggerName: 'warehouse',
    })
  })

  test('a run recorded before names reads as the first entry, named after its type', () => {
    expect(runTriggerOf(stockSync, null)).toEqual({ triggerType: 'cron', triggerName: 'cron' })
  })

  test('a run of an automation no longer declared keeps its name and reads as a webhook run', () => {
    expect(runTriggerOf(undefined, 'nightly')).toEqual({
      triggerType: 'webhook',
      triggerName: 'nightly',
    })
    expect(runTriggerOf(undefined, null)).toEqual({
      triggerType: 'webhook',
      triggerName: 'webhook',
    })
  })
})

describe('triggerNameFilterOf', () => {
  test('filters on the name asked for, without unnamed runs across every automation', () => {
    expect(triggerNameFilterOf([stockSync], undefined, 'cron')).toEqual({
      name: 'cron',
      orUnrecorded: false,
    })
  })

  test('keeps unnamed runs when one automation is asked for and its first entry reads as the name', () => {
    expect(triggerNameFilterOf([stockSync], 'sync-stock', 'cron')).toEqual({
      name: 'cron',
      orUnrecorded: true,
    })
    expect(triggerNameFilterOf([stockSync], 'sync-stock', 'warehouse')).toEqual({
      name: 'warehouse',
      orUnrecorded: false,
    })
  })

  test('an automation no longer declared keeps no unnamed run', () => {
    expect(triggerNameFilterOf(undefined, 'sync-stock', 'cron').orUnrecorded).toBe(false)
  })
})

describe('runRecordRefOf', () => {
  const onOrder = { name: 'on-order', type: 'record', table: 'orders', events: ['create'] }
  const onComment = { name: 'on-comment', type: 'comment', table: 'tickets' }
  const fulfil = { triggers: [onOrder, onComment, warehouse] as unknown as ReadonlyArray<Trigger> }

  test('names the table and the record of a record-triggered run, the id as a string', () => {
    expect(runRecordRefOf(fulfil, 'on-order', { record: { id: 42 } })).toEqual({
      recordTable: 'orders',
      recordId: '42',
    })
    expect(runRecordRefOf(fulfil, 'on-comment', { record: { id: 'tk-9' } })).toEqual({
      recordTable: 'tickets',
      recordId: 'tk-9',
    })
  })

  test('reads an unnamed run as the first entry, as the runs history does', () => {
    expect(runRecordRefOf(fulfil, null, { record: { id: '7' } })).toEqual({
      recordTable: 'orders',
      recordId: '7',
    })
  })

  test('is null for another trigger, a payload without an id, and an undeclared automation', () => {
    const none = { recordTable: null, recordId: null }
    expect(runRecordRefOf(fulfil, 'warehouse', { record: { id: 1 } })).toEqual(none)
    expect(runRecordRefOf(fulfil, 'on-order', { record: {} })).toEqual(none)
    expect(runRecordRefOf(fulfil, 'on-order', null)).toEqual(none)
    expect(runRecordRefOf(undefined, 'on-order', { record: { id: 1 } })).toEqual(none)
  })
})

describe('submissionAutomationNames', () => {
  const automations = [
    { name: 'ack', triggers: [{ type: 'form', form: 'contact-us' }] },
    { name: 'other-form', triggers: [{ type: 'form', form: 'newsletter' }] },
    { name: 'route', triggers: [{ type: 'record', table: 'leads', events: ['create'] }] },
    { name: 'deals', triggers: [{ type: 'record', table: 'deals', events: ['create'] }] },
    {
      name: 'both-tables',
      triggers: [
        { type: 'record', name: 'new-deal', table: 'deals', events: ['create'] },
        { type: 'record', name: 'new-lead', table: 'leads', events: ['create'] },
      ],
    },
  ] as unknown as Parameters<typeof submissionAutomationNames>[0]

  test('names the form automations, and each record trigger on the submitTo table by its entry', () => {
    expect(submissionAutomationNames(automations, 'contact-us', 'leads')).toEqual({
      form: ['ack'],
      record: [
        { automationName: 'route', triggerNames: ['record'], orUnrecorded: true },
        { automationName: 'both-tables', triggerNames: ['new-lead'], orUnrecorded: false },
      ],
    })
  })

  test('an automation triggered on two tables is narrowed to the entry on the submitTo table', () => {
    const { record } = submissionAutomationNames(automations, 'contact-us', 'deals')
    expect(record.find((source) => source.automationName === 'both-tables')).toEqual({
      automationName: 'both-tables',
      triggerNames: ['new-deal'],
      orUnrecorded: true,
    })
  })

  test('a form that writes no table starts no record automation', () => {
    expect(submissionAutomationNames(automations, 'contact-us', undefined).record).toEqual([])
    expect(submissionAutomationNames(undefined, 'contact-us', 'leads')).toEqual({
      form: [],
      record: [],
    })
  })
})

describe('rawTriggersOf', () => {
  test('reads `trigger` and every entry of `triggers`, objects only', () => {
    expect(
      rawTriggersOf({
        trigger: { type: 'manual' },
        triggers: [{ type: 'webhook' }, 'nonsense', null],
      })
    ).toEqual([{ type: 'manual' }, { type: 'webhook' }])
    expect(rawTriggersOf({})).toEqual([])
  })
})
