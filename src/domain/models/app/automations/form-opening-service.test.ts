/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isAutomationOperationallyEnabled } from './automation-operational-state'
import {
  formIsOpenAt,
  formOpenedTriggerData,
  formsWatchedForOpenings,
  isFormTriggerOn,
  openingKeyOf,
  openingStepOf,
  openingIsFull,
  queuedOpeningRunRefusal,
} from './form-opening-service'
import type { App } from '@/domain/models/app'

type Form = NonNullable<App['forms']>[number]

const NOW = Date.parse('2026-11-11T12:00:00.000Z')
const form = (availability: Record<string, unknown> = {}): Form =>
  ({ id: 1, name: 'feedback', fields: [], availability }) as unknown as Form

describe('isFormTriggerOn', () => {
  test('a form trigger without event runs on submissions only', () => {
    const plain = { type: 'form', form: 'feedback' }
    expect(isFormTriggerOn(plain, 'feedback', 'submitted')).toBe(true)
    expect(isFormTriggerOn(plain, 'feedback', 'opened')).toBe(false)
  })

  test('one with event opened runs on openings only', () => {
    const opened = { type: 'form', form: 'feedback', event: 'opened' as const }
    expect(isFormTriggerOn(opened, 'feedback', 'opened')).toBe(true)
    expect(isFormTriggerOn(opened, 'feedback', 'submitted')).toBe(false)
  })
})

describe('formsWatchedForOpenings', () => {
  test('lists the forms an opened trigger names, and none when none does', () => {
    const app = {
      forms: [form(), { ...form(), name: 'other' }],
      automations: [
        { name: 'invite', triggers: [{ type: 'form', form: 'feedback', event: 'opened' }] },
        { name: 'thank', triggers: [{ type: 'form', form: 'other' }] },
      ],
    } as unknown as App
    expect(formsWatchedForOpenings(app).map((f) => f.name)).toEqual(['feedback'])
    expect(formsWatchedForOpenings(app, () => false)).toEqual([])
  })
})

describe('formIsOpenAt', () => {
  test('a draft, a form not yet open and a closed form are not open', () => {
    expect(formIsOpenAt(form({ draft: true }), NOW)).toBe(false)
    expect(formIsOpenAt(form({ opensAt: '2026-11-11T13:00:00Z' }), NOW)).toBe(false)
    expect(formIsOpenAt(form({ closesAt: '2026-11-11T11:00:00Z' }), NOW)).toBe(false)
  })

  test('a form with no bounds, or inside them, is open', () => {
    expect(formIsOpenAt(form(), NOW)).toBe(true)
    expect(
      formIsOpenAt(form({ opensAt: '2026-11-11T11:00:00Z', closesAt: '2099-01-01T00:00:00Z' }), NOW)
    ).toBe(true)
  })
})

describe('openingStepOf', () => {
  test('a form first seen open is recorded, never run', () => {
    expect(openingStepOf(form(), undefined, NOW)).toEqual({ kind: 'record', isOpen: true })
  })

  test('a form still open, or still closed, changes nothing', () => {
    const sinceMs = Date.parse('2026-11-10T00:00:00Z')
    expect(openingStepOf(form(), { isOpen: true, sinceMs }, NOW)).toEqual({ kind: 'unchanged' })
    expect(openingStepOf(form({ draft: true }), { isOpen: false, sinceMs }, NOW)).toEqual({
      kind: 'unchanged',
    })
  })

  test('a form seen closed and open now is an opening; one closing is recorded', () => {
    const sinceMs = Date.parse('2026-11-11T11:00:00Z')
    expect(
      openingStepOf(form({ opensAt: '2026-11-11T11:30:00Z' }), { isOpen: false, sinceMs }, NOW)
    ).toEqual({ kind: 'open', openingKey: 'opensAt:2026-11-11T11:30:00.000Z' })
    expect(openingStepOf(form({ draft: true }), { isOpen: true, sinceMs }, NOW)).toEqual({
      kind: 'record',
      isOpen: false,
    })
  })
})

describe('openingKeyOf', () => {
  test('a published draft is keyed by when it was last seen closed', () => {
    const sinceMs = Date.parse('2026-11-11T10:00:00Z')
    expect(openingKeyOf(form(), sinceMs)).toBe('published:2026-11-11T10:00:00.000Z')
  })

  test('the same change seen twice has the same key', () => {
    const sinceMs = Date.parse('2026-11-11T10:00:00Z')
    const opening = form({ opensAt: '2026-11-11T11:00:00Z' })
    expect(openingKeyOf(opening, sinceMs)).toBe(openingKeyOf(opening, sinceMs))
  })
})

describe('formOpenedTriggerData', () => {
  test('names the form, its address and short links on the origin, and its instants', () => {
    const data = formOpenedTriggerData(
      form({ closesAt: '2099-01-01T00:00:00.000Z' }),
      [
        { slug: 'feedback', to: '/forms/feedback' },
        { slug: 'elsewhere', to: '/pricing' },
      ] as unknown as App['links'],
      'https://forms.example.org'
    )
    expect(data).toEqual({
      form: 'feedback',
      event: 'opened',
      url: 'https://forms.example.org/forms/feedback',
      shortUrls: ['https://forms.example.org/l/feedback'],
      opensAt: null,
      closesAt: '2099-01-01T00:00:00.000Z',
    })
  })
})

describe('openingIsFull', () => {
  test('a form holding its maxSubmissions answers sends no invitation when it opens', () => {
    expect(openingIsFull(form({ maxSubmissions: 2 }), 2)).toBe(true)
    expect(openingIsFull(form({ maxSubmissions: 2 }), 3)).toBe(true)
  })

  test('a form with room left, or with no bound, opens', () => {
    expect(openingIsFull(form({ maxSubmissions: 2 }), 1)).toBe(false)
    expect(openingIsFull(form(), 10_000)).toBe(false)
  })
})

describe('queuedOpeningRunRefusal', () => {
  type Automation = NonNullable<App['automations']>[number]
  const watching = {
    name: 'invite',
    triggers: [{ type: 'form', form: 'feedback', event: 'opened' }],
    actions: [],
  } as unknown as Automation

  test('a removed automation cancels the run, saying so', () => {
    expect(queuedOpeningRunRefusal(undefined, { enabled: true, formName: 'feedback' })).toContain(
      'removed'
    )
  })

  test('a paused or disabled automation cancels the run, saying so', () => {
    const disabled = { ...watching, enabled: false } as Automation
    const cases = [
      { automation: disabled, enabled: isAutomationOperationallyEnabled(disabled, new Set()) },
      {
        automation: watching,
        enabled: isAutomationOperationallyEnabled(watching, new Set(['invite'])),
      },
    ]
    cases.forEach(({ automation, enabled }) => {
      expect(queuedOpeningRunRefusal(automation, { enabled, formName: 'feedback' })).toContain(
        'paused or disabled'
      )
    })
  })

  test('an automation no longer watching the opening cancels the run', () => {
    const moved = { ...watching, triggers: [{ type: 'form', form: 'feedback' }] } as Automation
    expect(queuedOpeningRunRefusal(moved, { enabled: true, formName: 'feedback' })).toContain(
      'no longer runs'
    )
  })

  test('an enabled automation still watching the opening runs it', () => {
    expect(
      queuedOpeningRunRefusal(watching, { enabled: true, formName: 'feedback' })
    ).toBeUndefined()
  })
})
