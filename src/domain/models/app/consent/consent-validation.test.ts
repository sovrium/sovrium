/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateConsentReferences } from './consent-validation'

const consent = (...ids: readonly string[]) => ({ purposes: ids.map((id) => ({ id })) })

const pageWithScript = (kind: 'externalScripts' | 'inlineScripts', purpose: string) => ({
  scripts: {
    [kind]: [
      kind === 'externalScripts'
        ? { src: 'https://chat.example.com/widget.js', consent: purpose }
        : { code: 'window.chat = true', consent: purpose },
    ],
  },
})

const choice = (purpose: string) => ({
  components: [{ type: 'container', children: [{ type: 'consent-choice', purpose }] }],
})

const providers = { meta: { analytics: { providers: [{ name: 'plausible' }] } } }

describe('validateConsentReferences', () => {
  test('reads a script declared under the external alias', () => {
    const page = { scripts: { external: [{ src: '/a.js', consent: 'support-chat' }] } }
    expect(validateConsentReferences({ pages: [page] })).toContain(
      'pages[0].scripts.external[0].consent'
    )
    expect(validateConsentReferences({ consent: consent('support-chat'), pages: [page] })).toBe(
      true
    )
  })

  test('accepts an app with no consent and no references', () => {
    expect(
      validateConsentReferences({ pages: [{ scripts: { externalScripts: [{ src: '/a.js' }] } }] })
    ).toBe(true)
  })

  test('accepts scripts naming declared purposes', () => {
    expect(
      validateConsentReferences({
        consent: consent('analytics', 'support-chat'),
        pages: [
          pageWithScript('externalScripts', 'support-chat'),
          pageWithScript('inlineScripts', 'analytics'),
        ],
      })
    ).toBe(true)
  })

  test('refuses a script purpose consent.purposes does not declare, naming where', () => {
    const verdict = validateConsentReferences({
      consent: consent('analytics'),
      pages: [pageWithScript('inlineScripts', 'support-chat')],
    })
    expect(verdict).toContain('pages[0].scripts.inlineScripts[0].consent')
    expect(verdict).toContain('"support-chat"')
  })

  test('refuses a script purpose when the app declares no consent block', () => {
    expect(
      validateConsentReferences({ pages: [pageWithScript('externalScripts', 'support-chat')] })
    ).toContain('declares no consent block')
  })

  test('accepts an analytics consent-choice with or without a consent block', () => {
    expect(validateConsentReferences({ pages: [choice('analytics')] })).toBe(true)
    expect(
      validateConsentReferences({ consent: consent('support-chat'), pages: [choice('analytics')] })
    ).toBe(true)
  })

  test('refuses a nested consent-choice naming an undeclared purpose', () => {
    expect(
      validateConsentReferences({ consent: consent('analytics'), pages: [choice('support-chat')] })
    ).toContain('"support-chat"')
    expect(
      validateConsentReferences({ pages: [], components: [choice('support-chat')] })
    ).toContain('declares no consent block')
  })

  test('refuses consent plus meta.analytics providers without an analytics purpose', () => {
    const verdict = validateConsentReferences({
      consent: consent('support-chat'),
      pages: [providers],
    })
    expect(verdict).toContain('Declare a purpose with id "analytics", or remove the providers')
  })

  test('accepts providers when an analytics purpose is declared, or when consent is absent', () => {
    expect(validateConsentReferences({ consent: consent('analytics'), pages: [providers] })).toBe(
      true
    )
    expect(validateConsentReferences({ pages: [providers] })).toBe(true)
  })
})
