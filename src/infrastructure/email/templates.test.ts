/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { buildInvitationDefaultEmail } from './auth-link-emails'
import { choosePasswordEmail } from './choose-password-email'
import { emailWordsFor, recipientEmailWords } from './email-words'
import {
  accountDeletionEmail,
  emailLayout,
  passwordResetEmail,
  emailVerificationEmail,
  type PasswordResetEmailData,
  type EmailVerificationData,
} from './templates'

describe('choosePasswordEmail', () => {
  test('asks to choose a password, never to reset one, carrying the link', () => {
    const email = choosePasswordEmail({
      appName: 'Atelier',
      userName: 'Élise',
      resetUrl: 'https://atelier.test/api/auth/reset-password/abc?callbackURL=%2Fchoose',
    })
    expect(email.subject).toBe('Choose your Atelier password')
    expect(email.text).toContain('Your Atelier account is ready. Choose a password to sign in.')
    expect(email.text).toContain('If you did not sign up for Atelier, you can ignore this email.')
    expect(email.html).toContain('Choose my password')
    expect(email.text.replace(/https?:\/\/\S+/g, '')).not.toMatch(/reset/i)
  })

  test('speaks French to a French reader', () => {
    const email = choosePasswordEmail({
      appName: 'Atelier',
      resetUrl: 'https://atelier.test/x',
      words: emailWordsFor('fr'),
    })
    expect(email.subject).toBe('Choisissez votre mot de passe Atelier')
    expect(email.html).toContain('Choisir mon mot de passe')
  })
})

describe('passwordResetEmail', () => {
  test('generates subject line', () => {
    const data: PasswordResetEmailData = {
      userName: 'Alice',
      resetUrl: 'https://sovrium.com/reset?token=abc123',
      expiresIn: '30 minutes',
    }

    const email = passwordResetEmail(data)

    expect(email.subject).toBe('Reset your Sovrium password')
  })

  test('generates HTML content with user name', () => {
    const data: PasswordResetEmailData = {
      userName: 'Alice',
      resetUrl: 'https://sovrium.com/reset?token=abc123',
      expiresIn: '30 minutes',
    }

    const email = passwordResetEmail(data)

    expect(email.html).toContain('Hi Alice')
    expect(email.html).toContain('https://sovrium.com/reset?token=abc123')
    expect(email.html).toContain('30 minutes')
  })

  test('generates plain text content with user name', () => {
    const data: PasswordResetEmailData = {
      userName: 'Alice',
      resetUrl: 'https://sovrium.com/reset?token=abc123',
      expiresIn: '30 minutes',
    }

    const email = passwordResetEmail(data)

    expect(email.text).toContain('Hi Alice')
    expect(email.text).toContain('https://sovrium.com/reset?token=abc123')
    expect(email.text).toContain('30 minutes')
  })

  test('uses default greeting when userName is undefined', () => {
    const data: PasswordResetEmailData = {
      resetUrl: 'https://sovrium.com/reset?token=abc123',
      expiresIn: '30 minutes',
    }

    const email = passwordResetEmail(data)

    expect(email.html).toContain('Hi,')
    expect(email.text).toContain('Hi,')
  })

  test('uses default expiry when expiresIn is undefined', () => {
    const data: PasswordResetEmailData = {
      userName: 'Bob',
      resetUrl: 'https://sovrium.com/reset?token=xyz789',
    }

    const email = passwordResetEmail(data)

    expect(email.html).toContain('1 hour')
    expect(email.text).toContain('1 hour')
  })

  test('includes security warning about unsolicited request', () => {
    const data: PasswordResetEmailData = {
      userName: 'Bob',
      resetUrl: 'https://sovrium.com/reset?token=xyz789',
      expiresIn: '15 minutes',
    }

    const email = passwordResetEmail(data)

    expect(email.html).toContain("didn't request")
    expect(email.html).toContain('safely ignore')
    expect(email.text).toContain("didn't request")
    expect(email.text).toContain('safely ignore')
  })

  test('includes expiry time in content', () => {
    const data: PasswordResetEmailData = {
      userName: 'Charlie',
      resetUrl: 'https://sovrium.com/reset?token=def456',
      expiresIn: '1 hour',
    }

    const email = passwordResetEmail(data)

    expect(email.html).toContain('1 hour')
    expect(email.text).toContain('1 hour')
  })
})

describe('emailVerificationEmail', () => {
  test('generates subject line', () => {
    const data: EmailVerificationData = {
      userName: 'Alice',
      verifyUrl: 'https://sovrium.com/verify?token=abc123',
    }

    const email = emailVerificationEmail(data)

    expect(email.subject).toBe('Verify your Sovrium email address')
  })

  test('generates HTML content with user name', () => {
    const data: EmailVerificationData = {
      userName: 'Alice',
      verifyUrl: 'https://sovrium.com/verify?token=abc123',
    }

    const email = emailVerificationEmail(data)

    expect(email.html).toContain('Hi Alice')
    expect(email.html).toContain('https://sovrium.com/verify?token=abc123')
  })

  test('generates plain text content with user name', () => {
    const data: EmailVerificationData = {
      userName: 'Alice',
      verifyUrl: 'https://sovrium.com/verify?token=abc123',
    }

    const email = emailVerificationEmail(data)

    expect(email.text).toContain('Hi Alice')
    expect(email.text).toContain('https://sovrium.com/verify?token=abc123')
  })

  test('uses default greeting when userName is undefined', () => {
    const data: EmailVerificationData = {
      userName: undefined,
      verifyUrl: 'https://sovrium.com/verify?token=abc123',
    }

    const email = emailVerificationEmail(data)

    expect(email.html).toContain('Hi,')
    expect(email.text).toContain('Hi,')
  })

  test('uses default expiry when expiresIn is undefined', () => {
    const data: EmailVerificationData = {
      userName: 'Bob',
      verifyUrl: 'https://sovrium.com/verify?token=xyz789',
    }

    const email = emailVerificationEmail(data)

    expect(email.html).toContain('24 hours')
    expect(email.text).toContain('24 hours')
  })

  test('includes call to action for verification', () => {
    const data: EmailVerificationData = {
      userName: 'Bob',
      verifyUrl: 'https://sovrium.com/verify?token=xyz789',
    }

    const email = emailVerificationEmail(data)

    expect(email.html).toContain('Verify')
    expect(email.text).toContain('verify')
  })

  test('includes security note about account creation', () => {
    const data: EmailVerificationData = {
      userName: 'Charlie',
      verifyUrl: 'https://sovrium.com/verify?token=def456',
    }

    const email = emailVerificationEmail(data)

    expect(email.html).toContain("didn't create")
    expect(email.text).toContain("didn't create")
  })
})

describe('email template structure', () => {
  test('passwordResetEmail returns object with subject, html, and text', () => {
    const data: PasswordResetEmailData = {
      userName: 'Test',
      resetUrl: 'https://test.example',
      expiresIn: '30 minutes',
    }

    const email = passwordResetEmail(data)

    expect(email).toHaveProperty('subject')
    expect(email).toHaveProperty('html')
    expect(email).toHaveProperty('text')
    expect(typeof email.subject).toBe('string')
    expect(typeof email.html).toBe('string')
    expect(typeof email.text).toBe('string')
  })

  test('emailVerificationEmail returns object with subject, html, and text', () => {
    const data: EmailVerificationData = {
      userName: 'Test',
      verifyUrl: 'https://test.example',
    }

    const email = emailVerificationEmail(data)

    expect(email).toHaveProperty('subject')
    expect(email).toHaveProperty('html')
    expect(email).toHaveProperty('text')
    expect(typeof email.subject).toBe('string')
    expect(typeof email.html).toBe('string')
    expect(typeof email.text).toBe('string')
  })
})

describe('emailLayout', () => {
  test('heads the email with the app name, escaped', () => {
    const html = emailLayout('<p>body</p>', { appName: 'Acme <Ops>' })

    expect(html).toContain('<div class="logo">Acme &lt;Ops&gt;</div>')
    expect(html).toContain('<title>Acme &lt;Ops&gt;</title>')
    expect(html).toContain('This email was sent by Acme &lt;Ops&gt;.')
  })

  test('falls back to Sovrium only when no app name is known', () => {
    expect(emailLayout('<p>body</p>')).toContain('<div class="logo">Sovrium</div>')
    expect(emailLayout('<p>body</p>', { appName: '  ' })).toContain(
      '<div class="logo">Sovrium</div>'
    )
  })

  test('carries no vendor copyright line', () => {
    const html = emailLayout('<p>body</p>', { appName: 'invoicing' })

    expect(html).not.toContain('ESSENTIAL SERVICES')
    expect(html).not.toContain('All rights reserved')
  })

  test('uses the supplied footer instead of the requested-email notice', () => {
    const html = emailLayout('<p>body</p>', { appName: 'invoicing', footerHtml: '<p>custom</p>' })

    expect(html).toContain('<p>custom</p>')
    expect(html).not.toContain("If you didn't request this")
  })
})

describe('auth email branding', () => {
  test('password reset is headed with the app name and has no copyright text', () => {
    const email = passwordResetEmail({ appName: 'invoicing', resetUrl: 'https://x.test/r' })

    expect(email.html).toContain('<div class="logo">invoicing</div>')
    expect(email.text).not.toContain('ESSENTIAL SERVICES')
  })

  test('verification is headed with the app name and has no copyright text', () => {
    const email = emailVerificationEmail({ appName: 'invoicing', verifyUrl: 'https://x.test/v' })

    expect(email.html).toContain('<div class="logo">invoicing</div>')
    expect(email.text).not.toContain('ESSENTIAL SERVICES')
  })

  test('password reset names the app in its subject and body, never Sovrium', () => {
    const email = passwordResetEmail({ appName: 'invoicing', resetUrl: 'https://x.test/r' })

    expect(email.subject).toBe('Reset your invoicing password')
    expect(email.text).toContain('your password for your invoicing account')
    expect(`${email.subject}${email.html}${email.text}`).not.toContain('Sovrium')
  })

  test('verification names the app in its subject and body, never Sovrium', () => {
    const email = emailVerificationEmail({ appName: 'invoicing', verifyUrl: 'https://x.test/v' })

    expect(email.subject).toBe('Verify your invoicing email address')
    expect(email.text).toContain('Welcome to invoicing!')
    expect(email.text).toContain("If you didn't create an account with invoicing")
    expect(`${email.subject}${email.html}${email.text}`).not.toContain('Sovrium')
  })

  test('an app name reaches the HTML body escaped', () => {
    const email = emailVerificationEmail({ appName: 'Acme <Ops>', verifyUrl: 'https://x.test/v' })

    expect(email.html).toContain('Welcome to Acme &lt;Ops&gt;!')
    expect(email.html).not.toContain('Acme <Ops>')
    expect(email.subject).toBe('Verify your Acme <Ops> email address')
  })
})

describe('auth email escaping', () => {
  const hostileName = '<script>alert(1)</script>'
  const hostileUrl = 'https://x.test/r?token=a" onmouseover="alert(1)'

  test('password reset escapes the user name in HTML and keeps it raw in text', () => {
    const email = passwordResetEmail({ userName: hostileName, resetUrl: 'https://x.test/r' })

    expect(email.html).toContain('Hi &lt;script&gt;alert(1)&lt;/script&gt;,')
    expect(email.html).not.toContain('<script>')
    expect(email.text).toContain(`Hi ${hostileName},`)
  })

  test('password reset keeps a quote in the URL inside the href attribute', () => {
    const email = passwordResetEmail({ resetUrl: hostileUrl })

    expect(email.html).toContain('href="https://x.test/r?token=a&quot; onmouseover=&quot;alert(1)"')
    expect(email.html).not.toContain('" onmouseover="')
    expect(email.text).toContain(hostileUrl)
  })

  test('verification escapes the user name and the URL in HTML', () => {
    const email = emailVerificationEmail({ userName: hostileName, verifyUrl: hostileUrl })

    expect(email.html).toContain('Hi &lt;script&gt;alert(1)&lt;/script&gt;,')
    expect(email.html).not.toContain('<script>')
    expect(email.html).not.toContain('" onmouseover="')
    expect(email.text).toContain(`Hi ${hostileName},`)
    expect(email.text).toContain(hostileUrl)
  })
})

describe('accountDeletionEmail', () => {
  const confirmUrl =
    'https://app.test/api/auth/delete-user/callback?token=abc123&callbackURL=%2Fgoodbye'

  test('the subject names the deletion and the app', () => {
    const email = accountDeletionEmail({ appName: 'Atelier', confirmUrl })

    expect(email.subject).toBe('Confirm the deletion of your Atelier account')
  })

  test('the link is in both parts: escaped in the HTML, raw in the text', () => {
    const email = accountDeletionEmail({ confirmUrl })

    expect(email.html).toContain(`href="${confirmUrl.replaceAll('&', '&amp;')}"`)
    expect(email.text).toContain(confirmUrl)
  })

  test('it says the erasure is for good, when the link expires, and that ignoring it is safe', () => {
    const email = accountDeletionEmail({ confirmUrl })

    expect(email.text).toContain('for good')
    expect(email.text).toContain('24 hours')
    expect(email.text).toContain('ignore this email: nothing changes')
  })

  test('the user name is escaped in the HTML and kept raw in the text', () => {
    const hostileName = '<script>alert(1)</script>'
    const email = accountDeletionEmail({ userName: hostileName, confirmUrl })

    expect(email.html).not.toContain('<script>')
    expect(email.html).toContain('Hi &lt;script&gt;alert(1)&lt;/script&gt;,')
    expect(email.text).toContain(`Hi ${hostileName},`)
  })

  test('with no app name it falls back to the engine brand', () => {
    expect(accountDeletionEmail({ confirmUrl }).subject).toBe(
      'Confirm the deletion of your Sovrium account'
    )
  })
})

describe('the default emails in their reader language', () => {
  const frenchFirst = {
    default: 'fr',
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
    ],
  }

  test('an account with no stored language reads the app default, declared on <html lang>', () => {
    const words = recipientEmailWords(frenchFirst, null)
    const email = passwordResetEmail({
      appName: 'atelier',
      userName: 'Camille',
      resetUrl: 'https://x.test/r',
      expiresIn: '1 hour',
      words,
    })

    expect(email.subject).toBe('Réinitialisez votre mot de passe atelier')
    expect(email.text).toContain('Bonjour Camille,')
    expect(email.text).toContain('Ce lien expire dans 1 heure.')
    expect(email.html).toMatch(/<html lang="fr">/)
  })

  test('a stored language the app declares wins, by either spelling', () => {
    expect(recipientEmailWords(frenchFirst, 'en').lang).toBe('en')
    expect(recipientEmailWords(frenchFirst, 'en-GB').lang).toBe('en')
  })

  test('a stored language the app does not declare falls back to its default', () => {
    expect(recipientEmailWords(frenchFirst, 'de').lang).toBe('fr')
  })

  test('an app with no languages writes the English it always did', () => {
    const words = recipientEmailWords(undefined, 'fr')
    expect(words.lang).toBe('en')
    const email = emailVerificationEmail({
      appName: 'atelier',
      verifyUrl: 'https://x.test/v',
      words,
    })
    expect(email.subject).toBe('Verify your atelier email address')
    expect(email.html).toMatch(/<html lang="en">/)
  })

  test('an author rename under sovrium.email.<key> reaches the email, slots filled once', () => {
    const words = recipientEmailWords({
      ...frenchFirst,
      translations: { fr: { 'sovrium.email.invitation.subject': 'Rejoignez {app} !' } },
    })
    const email = buildInvitationDefaultEmail({
      name: '{app}',
      url: 'https://x.test/i',
      inviterName: 'Hélène',
      appName: 'atelier',
      words,
    })

    expect(email.subject).toBe('Rejoignez atelier !')
    expect(email.text).toContain('Bonjour {app},')
  })
})
