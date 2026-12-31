/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withLocalizedRows } from './localized-rows-db'
import { judgedRows } from './record-disabled-controls'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'

const app = {
  name: 'billing',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: {
      en: { frozen: 'A sent invoice is frozen.' },
      fr: { frozen: 'Une facture envoyée est figée.' },
    },
  },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'amount', type: 'decimal' },
        { id: 2, name: 'status', type: 'single-line-text' },
      ],
      rules: [
        {
          name: 'frozen',
          kind: 'lock',
          when: { field: 'status', operator: 'eq', value: 'sent' },
          fields: ['amount'],
          message: '$t:frozen',
        },
      ],
    },
  ],
} as unknown as App

const db = {
  fetchRecords: async () => [{ id: 1, amount: '1250.00', status: 'sent' }],
} as unknown as DataSourceDb

/** Why the amount is locked on the one invoice, as a page drawn in `lang` says it. */
const reasonIn = async (lang: string): Promise<unknown> => {
  const rows = await withLocalizedRows(db, app, lang).fetchRecords('invoices')
  const [judged] = await judgedRows(app, 'invoices', async (read) => read)(rows)
  return (judged?.['_locks'] as { readonly reasons?: unknown } | undefined)?.reasons
}

describe('judgedRows', () => {
  test('a rule locks a row in the words of the page it is drawn on', async () => {
    expect(await reasonIn('fr-FR')).toEqual({ amount: 'Une facture envoyée est figée.' })
    expect(await reasonIn('en')).toEqual({ amount: 'A sent invoice is frozen.' })
  })

  test('a row read for no page says it in the default language', async () => {
    const [judged] = await judgedRows(
      app,
      'invoices',
      async (read) => read
    )(await db.fetchRecords('invoices'))
    expect(judged).toMatchObject({ _locks: { reasons: { amount: 'A sent invoice is frozen.' } } })
  })
})
