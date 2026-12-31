/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  describeCronExpression,
  describeTrigger,
  describeTriggerChoice,
  describeTriggerKind,
} from './trigger-description-service'
import type { Trigger } from './trigger'

const names = {
  tableLabel: (table: string) => (table === 'quotes' ? 'Quotes' : table),
  formLabel: (form: string) => (form === 'quote-request' ? 'Quote request' : form),
}

describe('describeCronExpression', () => {
  test('reads the common schedules in words', () => {
    expect(describeCronExpression('*/15 * * * *', 'en')).toBe('every 15 min')
    expect(describeCronExpression('0 6 * * *', 'en')).toBe('daily 06:00')
    expect(describeCronExpression('30 7 * * 1', 'en')).toBe('Mon 07:30')
    expect(describeCronExpression('0 8 * * 1-5', 'en')).toBe('weekdays 08:00')
    expect(describeCronExpression('0 9 1 * *', 'en')).toBe('monthly, day 1 09:00')
    expect(describeCronExpression('0 */2 * * *', 'en')).toBe('every 2 h')
  })

  test('writes French', () => {
    expect(describeCronExpression('0 6 * * *', 'fr')).toBe('chaque jour 06:00')
    expect(describeCronExpression('*/15 * * * *', 'fr')).toBe('toutes les 15 min')
  })

  test('an expression it cannot read stays as written', () => {
    expect(describeCronExpression('5,35 6-8 * 1 *', 'en')).toBe('5,35 6-8 * 1 *')
    expect(describeCronExpression('@daily', 'en')).toBe('@daily')
  })
})

describe('describeTrigger', () => {
  test('a schedule', () => {
    const trigger = { type: 'cron', expression: '0 6 * * *' } as Trigger
    expect(describeTrigger(trigger, 'en', names)).toBe('Schedule · daily 06:00')
  })

  test('a record trigger: a value reached, fields changed, or its events', () => {
    const reached = {
      type: 'record',
      table: 'quotes',
      events: ['update'],
      condition: { conditions: [{ field: 'status', operator: 'equals', value: 'Signed' }] },
    } as unknown as Trigger
    expect(describeTrigger(reached, 'en', names)).toBe('Quotes · status → Signed')
    const watched = {
      type: 'record',
      table: 'quotes',
      events: ['update'],
      watchFields: ['status'],
    } as unknown as Trigger
    expect(describeTrigger(watched, 'en', names)).toBe('Quotes · status changed')
    const created = { type: 'record', table: 'quotes', events: ['create'] } as unknown as Trigger
    expect(describeTrigger(created, 'en', names)).toBe('Quotes · created')
  })

  test('a form', () => {
    const trigger = { type: 'form', form: 'quote-request' } as unknown as Trigger
    expect(describeTrigger(trigger, 'en', names)).toBe('Form · Quote request')
    expect(describeTrigger(trigger, 'fr', names)).toBe('Formulaire · Quote request')
  })
})

describe('describeTrigger — field labels', () => {
  const labelled = {
    ...names,
    fieldLabel: (_table: string, field: string) =>
      ({
        lead_time_days: 'Lead time (days)',
        rating: 'Rating',
        contact_email: 'Contact email',
        kind: 'Kind',
      })[field] ?? field,
  }

  test('a watched or conditioned field reads its label, an unlabelled one its name', () => {
    const one = {
      type: 'record',
      table: 'quotes',
      events: ['update'],
      watchFields: ['lead_time_days', 'status'],
    } as unknown as Trigger
    expect(describeTrigger(one, 'en', labelled)).toBe('Quotes · Lead time (days), status changed')
    const reached = {
      type: 'record',
      table: 'quotes',
      events: ['update'],
      condition: {
        conditions: [
          { field: '{{trigger.data.record.kind}}', operator: 'equals', value: 'Dispatched' },
        ],
      },
    } as unknown as Trigger
    expect(describeTrigger(reached, 'en', labelled)).toBe('Quotes · Kind → Dispatched')
  })

  test('more than three watched fields read the first three and how many more', () => {
    const many = {
      type: 'record',
      table: 'quotes',
      events: ['update'],
      watchFields: ['lead_time_days', 'rating', 'contact_email', 'phone', 'origin', 'website'],
    } as unknown as Trigger
    expect(describeTrigger(many, 'en', labelled)).toBe(
      'Quotes · Lead time (days), Rating, Contact email and 3 more changed'
    )
    expect(describeTrigger(many, 'fr', labelled)).toBe(
      'Quotes · Lead time (days), Rating, Contact email et 3 autres modifié'
    )
  })
})

describe('describeTrigger — a named entry', () => {
  test('reads its name after the description', () => {
    const manual = { type: 'manual', name: 'on-demand' } as Trigger
    expect(describeTrigger(manual, 'en', names)).toBe('Manual · on-demand')
    const webhook = { type: 'webhook', name: 'warehouse' } as Trigger
    expect(describeTrigger(webhook, 'fr', names)).toBe('Webhook · warehouse')
  })

  test('a name equal to its type is no name', () => {
    const manual = { type: 'manual', name: 'manual' } as Trigger
    expect(describeTrigger(manual, 'en', names)).toBe('Manual')
  })
})

describe('describeTriggerKind', () => {
  test('names each kind in words, in both console languages', () => {
    expect(describeTriggerKind('cron', 'en')).toBe('Schedule')
    expect(describeTriggerKind('cron', 'fr')).toBe('Planification')
    expect(describeTriggerKind('record', 'en')).toBe('Record change')
    expect(describeTriggerKind('record', 'fr')).toBe('Changement d’enregistrement')
    expect(describeTriggerKind('comment', 'en')).toBe('Comment')
    expect(describeTriggerKind('form', 'fr')).toBe('Formulaire')
    expect(describeTriggerKind('webhook', 'en')).toBe('Webhook')
  })
})

describe('describeTriggerChoice', () => {
  test('the reading every entry of the name shares', () => {
    const entries = [
      { type: 'record' as const, label: 'Quotes · status → Signed' },
      { type: 'record' as const, label: 'Quotes · status → Signed' },
    ]
    expect(describeTriggerChoice('record', entries, 'en')).toBe('Quotes · status → Signed')
  })

  test('readings that differ fall back to the kind, with the name the author gave', () => {
    const unnamed = [
      { type: 'cron' as const, label: 'Schedule · daily 06:00' },
      { type: 'cron' as const, label: 'Schedule · every 15 min' },
    ]
    expect(describeTriggerChoice('cron', unnamed, 'en')).toBe('Schedule')
    expect(describeTriggerChoice('cron', unnamed, 'fr')).toBe('Planification')
    const named = [
      { type: 'cron' as const, label: 'Schedule · daily 06:00 · nightly' },
      { type: 'cron' as const, label: 'Schedule · daily 02:00 · nightly' },
    ]
    expect(describeTriggerChoice('nightly', named, 'en')).toBe('Schedule · nightly')
  })

  test('kinds that differ too read the name as written', () => {
    const mixed = [
      { type: 'cron' as const, label: 'Schedule · daily 06:00 · sync' },
      { type: 'webhook' as const, label: 'Webhook · sync' },
    ]
    expect(describeTriggerChoice('sync', mixed, 'en')).toBe('sync')
  })
})
