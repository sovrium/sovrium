/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { localizeCredentialError } from './auth-form-credential-error'
import type { Languages } from '@/domain/models/app/languages'

const languages = {
  default: 'fr',
  supported: [{ code: 'fr', label: 'Français' }],
  translations: { fr: { 'login.refused': 'L’e-mail ou le mot de passe ne correspond pas.' } },
} as unknown as Languages

describe('localizeCredentialError', () => {
  test('resolves each $t: key in the page language and keeps the href as written', () => {
    expect(
      localizeCredentialError(
        { title: '$t:login.refused', recovery: { label: 'Reset', href: '/forgot-password' } },
        { lang: 'fr', languages }
      )
    ).toEqual({
      title: 'L’e-mail ou le mot de passe ne correspond pas.',
      recovery: { label: 'Reset', href: '/forgot-password' },
    })
  })

  test('draws no link when the stamped address is not a path on this site', () => {
    expect(
      localizeCredentialError(
        { title: 'Refused', recovery: { label: 'Reset', href: '//evil.example/reset' } },
        { lang: 'fr', languages }
      )
    ).toEqual({ title: 'Refused' })
    expect(
      localizeCredentialError(
        { title: 'Refused', recovery: { label: 'Reset', href: 'javascript:alert(1)' } },
        { lang: 'fr', languages }
      )
    ).toEqual({ title: 'Refused' })
  })

  test('answers undefined when the form declares no refusal', () => {
    expect(localizeCredentialError(undefined, {})).toBeUndefined()
  })
})
