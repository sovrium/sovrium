/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emailWordsFor } from './email-words'
import { twoFactorLockoutEmail } from './two-factor-lockout-email'

describe('twoFactorLockoutEmail', () => {
  test('tells the reader the second step is paused, for how long, and who can clear it', () => {
    const email = twoFactorLockoutEmail({ appName: 'Atelier', userName: 'Léa', minutes: 15 })
    expect(email.subject).toBe('Your two-step sign-in to Atelier is paused')
    expect(email.text).toContain('Hi Léa,')
    expect(email.text).toContain('paused for 15 minutes')
    expect(email.text).toContain('ask an administrator of Atelier')
    expect(email.html).toContain('paused for 15 minutes')
    expect(email.html).toContain('This email was sent by Atelier after failed sign-in attempts')
  })

  test('carries no link', () => {
    const email = twoFactorLockoutEmail({ appName: 'Atelier', minutes: 15 })
    expect(email.text).not.toContain('http')
    expect(email.html).not.toContain('<a ')
  })

  test('escapes the names it prints into the HTML', () => {
    const email = twoFactorLockoutEmail({
      appName: '<b>App</b>',
      userName: '<i>x</i>',
      minutes: 15,
    })
    expect(email.html).not.toContain('<b>App</b>')
    expect(email.html).not.toContain('<i>x</i>')
  })

  test('speaks the reader language', () => {
    const email = twoFactorLockoutEmail({
      appName: 'Atelier',
      minutes: 15,
      words: emailWordsFor('fr'),
    })
    expect(email.subject).toBe('Votre connexion en deux étapes à Atelier est suspendue')
    expect(email.text).toContain('pendant 15 minutes')
  })
})
