/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { abilitySentence } from './device-approval-abilities'
import { enginePageContext } from './engine-page-document-parts'
import type { App } from '@/domain/models/app'

const app = (language?: 'fr'): App =>
  ({
    name: 'workshop',
    ...(language === undefined
      ? {}
      : {
          languages: {
            default: 'fr',
            supported: [{ code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' }],
          },
        }),
    tables: [{ id: 1, name: 'jobs', label: 'Workshop jobs', fields: [] }],
    automations: [
      { name: 'send-invoices', label: 'Send the invoices', triggers: [], actions: [] },
      { name: 'close-month', label: 'Close the month', triggers: [], actions: [] },
    ],
  }) as unknown as App

const english = enginePageContext(app())
const french = enginePageContext(app('fr'))

describe('abilitySentence', () => {
  test('counts the records, and names their table as the app does', () => {
    const one = { kind: 'read-records', table: 'jobs', count: 1 } as const
    expect(abilitySentence(english, one)).toBe(
      'Read 1 record of Workshop jobs and what is linked to it'
    )
    expect(abilitySentence(english, { kind: 'change-records', table: 'jobs', count: 2 })).toBe(
      'Change 2 records of Workshop jobs and what is linked to them'
    )
  })

  test('quotes each automation as the language of the page does', () => {
    const start = { kind: 'start', automations: ['send-invoices', 'close-month'] } as const
    expect(abilitySentence(english, start)).toBe('Start “Send the invoices” and “Close the month”')
    expect(abilitySentence(french, start).replaceAll('\u00A0', ' ')).toBe(
      'Lancer « Send the invoices » et « Close the month »'
    )
  })

  test('keeps the identifier of what the app no longer has', () => {
    expect(abilitySentence(english, { kind: 'read-tables', tables: ['old_prices'] })).toBe(
      'Read old_prices'
    )
    expect(abilitySentence(english, { kind: 'start', automations: ['gone'] })).toBe('Start “gone”')
  })
})
