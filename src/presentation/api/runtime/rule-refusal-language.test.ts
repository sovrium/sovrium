/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  BusinessRuleViolationError,
  isBusinessRuleViolationError,
} from '@/domain/errors/business-rule-violation-error'
import { inPageLanguage, saysRulesInPageLanguage } from './rule-refusal-language'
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
} as unknown as App

const refusal = new BusinessRuleViolationError('invoices', [
  {
    rule: 'frozen',
    field: 'amount',
    message: 'A sent invoice is frozen.',
    written: '$t:frozen',
    index: 1,
  },
  { rule: 'kept', message: 'Kept.' },
])

/** What the write route answers of `error` when it is posted from the page at `referer`. */
const toldFrom = async (referer: string, error: unknown, served: App = app): Promise<unknown> => {
  const server = new Hono().use('/write', saysRulesInPageLanguage(served)).post('/write', (c) => {
    const told = inPageLanguage(c, error)
    return c.json(
      isBusinessRuleViolationError(told)
        ? { message: told.message, violations: told.violations }
        : { same: told === error }
    )
  })
  const response = await server.request('/write', { method: 'POST', headers: { referer } })
  return response.json()
}

describe('inPageLanguage', () => {
  test('says a rule in the language of the page that wrote, and never answers its key', async () => {
    expect(await toldFrom('http://x.test/fr/invoices', refusal)).toEqual({
      message: 'Une facture envoyée est figée.',
      violations: [
        { rule: 'frozen', field: 'amount', message: 'Une facture envoyée est figée.', index: 1 },
        { rule: 'kept', message: 'Kept.' },
      ],
    })
  })

  test('says it in the default language from an unprefixed page', async () => {
    const told = (await toldFrom('http://x.test/invoices', refusal)) as { message: string }
    expect(told.message).toBe('A sent invoice is frozen.')
  })

  test('leaves the refusal as it was on a route or an app that decides no language', async () => {
    const { languages: _none, ...single } = app
    const told = await toldFrom('http://x.test/fr/invoices', refusal, single as App)
    expect((told as { message: string }).message).toBe('A sent invoice is frozen.')
  })

  test('hands any other failure back unchanged', async () => {
    const other = new Error('A sent invoice is frozen.')
    expect(await toldFrom('http://x.test/fr/invoices', other)).toEqual({ same: true })
  })
})
