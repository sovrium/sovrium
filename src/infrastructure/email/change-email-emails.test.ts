/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { changeEmailEmail } from './change-email-emails'
import { emailWordsFor } from './email-words'

describe('changeEmailEmail', () => {
  test('the confirmation escapes the new address in the HTML part', () => {
    const email = changeEmailEmail({
      step: 'confirm',
      appName: 'Acme',
      newEmail: '<b>x</b>@evil.example',
      actionUrl: 'https://app.example/verify?token=t',
    })
    expect(email.html).toContain('&lt;b&gt;x&lt;/b&gt;@evil.example')
    expect(email.html).not.toContain('<b>x</b>')
    expect(email.text).toContain('<b>x</b>@evil.example')
    expect(email.text).toContain('https://app.example/verify?token=t')
  })

  test('both steps speak the reader language', () => {
    const words = emailWordsFor('fr')
    const confirm = changeEmailEmail({
      step: 'confirm',
      appName: 'Acme',
      newEmail: 'a@b.example',
      actionUrl: 'u',
      words,
    })
    const verify = changeEmailEmail({
      step: 'verify',
      appName: 'Acme',
      newEmail: 'a@b.example',
      actionUrl: 'u',
      words,
    })
    expect(confirm.subject).toBe('Confirmez le changement de votre adresse e-mail Acme')
    expect(verify.subject).toBe('Vérifiez votre nouvelle adresse e-mail Acme')
    expect(verify.html).toContain('lang="fr"')
  })
})
