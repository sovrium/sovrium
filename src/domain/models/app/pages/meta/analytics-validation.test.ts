/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { validateAnalyticsProviders } from './analytics-validation'

const PLAUSIBLE = {
  name: 'plausible',
  scripts: [{ src: 'https://plausible.io/js/script.js', defer: true }],
} as const

describe('validateAnalyticsProviders', () => {
  test('accepts providers that carry no removed key', () => {
    expect(validateAnalyticsProviders({ providers: [PLAUSIBLE] })).toBe(true)
  })

  test('accepts a free-form object without providers', () => {
    expect(validateAnalyticsProviders({ siteId: 'abc' })).toBe(true)
    expect(validateAnalyticsProviders(undefined)).toBe(true)
  })

  test("refuses a provider's dnsPrefetch, naming the provider and its scripts", () => {
    const refusal = validateAnalyticsProviders({
      providers: [PLAUSIBLE, { ...PLAUSIBLE, dnsPrefetch: 'https://plausible.io' }],
    })
    expect(refusal).toContain('providers[1]')
    expect(refusal).toContain('`dnsPrefetch` has been removed')
    expect(refusal).toContain('`scripts`')
  })
})

/** An app whose one page loads analytics through `provider`. */
const app = (provider: object) => ({
  name: 'outdoor-shop',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', analytics: { providers: [provider] } },
      components: [],
    },
  ],
})

describe('a real config carrying a provider dnsPrefetch', () => {
  test('is refused with the sentence naming `scripts`', () => {
    const result = Schema.decodeExit(AppSchema)(
      app({ ...PLAUSIBLE, dnsPrefetch: 'https://plausible.io' })
    )
    expect(result._tag).toBe('Failure')
    expect(String(result)).toContain('`dnsPrefetch` has been removed from analytics providers')
  })

  test('validates once the key is deleted', () => {
    expect(Schema.decodeExit(AppSchema)(app(PLAUSIBLE))._tag).toBe('Success')
  })
})
