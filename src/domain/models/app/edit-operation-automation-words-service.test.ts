/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { planAddAutomation } from './edit-operation-automation-plan-service'
import { automationWords, scheduleWords } from './edit-operation-automation-words-service'
import type { AddAutomationArguments } from '@/domain/models/api/config'

const TEXT = `name: studio
tables:
  - id: 1
    name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: client_email, type: email, required: true }
      - { id: 3, name: status, type: status, options: [{ value: Draft }, { value: Sent }] }
`

const said = (args: Partial<AddAutomationArguments>): string => {
  const plan = planAddAutomation(
    { text: TEXT, parts: readAppParts(Bun.YAML.parse(TEXT)), roles: [], signIn: false },
    {
      name: 'Chase',
      entity: 'Invoices',
      when: 'schedule',
      schedule: 'every weekday at 9:00',
      if: [{ detail: 'Status', is: 'equal-to', value: 'Sent' }],
      do: 'email',
      to: 'compta@atelier.example',
      subject: 'Invoice {Number}',
      message: 'A word about your invoice.',
      ...args,
    }
  )
  return plan.kind === 'write' ? plan.summary : ''
}

describe('what an automation says it does', () => {
  test('says one email leaves for each record a schedule or a run by hand finds', () => {
    expect(said({})).toBe(
      'Added the automation Chase. Every weekday at 9:00, for each invoice whose Status is Sent, it emails compta@atelier.example: one email leaves for each invoice found, never one for them all.'
    )
    expect(said({ when: 'by-hand', schedule: undefined })).toEndWith(
      ': one email leaves for each invoice found, never one for them all.'
    )
  })

  test('says nothing of it for one record, nor for a detail set', () => {
    expect(said({ when: 'added', schedule: undefined })).not.toContain('one email leaves')
    expect(
      said({ do: 'set', set: { detail: 'Status', value: 'Draft' }, to: undefined })
    ).not.toContain('one email leaves')
  })

  test('says how long it waits, then what it does', () => {
    expect(
      automationWords(
        'each time an order is added',
        { words: '2 days' },
        { words: 'it emails Ada' },
        ''
      )
    ).toBe('Each time an order is added, waits 2 days, then it emails Ada')
    expect(scheduleWords('0 6 * * *')).toBe('daily 06:00')
  })
})
