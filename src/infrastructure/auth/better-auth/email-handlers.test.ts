/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import {
  buildInvitationDefaultEmail,
  buildMagicLinkDefaultEmail,
} from '../../email/auth-link-emails'
import { substituteHtmlVariables, substituteVariables } from '../../email/template-variables'
import { createEmailHandlers, type SendAuthEmail } from './email-handlers'
import type { Auth } from '@/domain/models/app/auth'

type SentEmail = Parameters<SendAuthEmail>[0]

/** A transport that records every message instead of sending it. */
const capture = () => {
  const sent: SentEmail[] = []
  const send: SendAuthEmail = async (message) => {
    sent.push(message)
    return 'test-message-id'
  }
  return { sent, send }
}

const failingSend: SendAuthEmail = async () => {
  throw new Error('SMTP unreachable')
}

const withTemplates = (emailTemplates: Auth['emailTemplates']): Auth => ({
  strategies: [{ type: 'emailAndPassword' as const }],
  emailTemplates,
})

describe('custom templates — variables substituted through a handler', () => {
  test('$name, $url and $email reach the subject and the text part', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(
      withTemplates({
        resetPassword: { subject: 'Hello $name', text: 'Reset $email at $url' },
      }),
      'acme',
      send
    )

    await handlers.passwordReset({
      user: { email: 'user@example.com', name: 'Alice' },
      url: 'https://example.com/reset',
      token: 'test-token',
    })

    expect(sent).toEqual([
      {
        to: 'user@example.com',
        fromName: 'acme',
        subject: 'Hello Alice',
        html: undefined,
        text: 'Reset user@example.com at https://example.com/reset?token=test-token',
      },
    ])
  })

  test('a missing $name reads as nothing, and takes the space before its punctuation', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(
      withTemplates({ resetPassword: { subject: 'Hello $name,', text: 'Bonjour $name, voici' } }),
      undefined,
      send
    )

    await handlers.passwordReset({
      user: { email: 'user@example.com' },
      url: 'https://example.com/reset',
      token: 't',
    })

    expect(sent[0]?.subject).toBe('Hello,')
    expect(sent[0]?.text).toBe('Bonjour, voici')
  })

  test('the HTML part of a custom template is escaped, the subject is not', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(
      withTemplates({
        verification: { subject: 'Verify, $name', html: '<p>Hi $name, <a href="$url">go</a></p>' },
      }),
      undefined,
      send
    )

    await handlers.verification({
      user: { email: 'user@example.com', name: '<b>Dave</b>' },
      url: 'https://example.com/verify',
      token: 'tok',
    })

    expect(sent[0]?.subject).toBe('Verify, <b>Dave</b>')
    expect(sent[0]?.html).toBe(
      '<p>Hi &lt;b&gt;Dave&lt;/b&gt;, <a href="https://example.com/verify?token=tok">go</a></p>'
    )
    expect(sent[0]?.text).toBeUndefined()
  })
})

describe('action links', () => {
  test('a link that names no token gets it appended once', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(
      withTemplates({
        resetPassword: { subject: 'Reset', text: '$url' },
        magicLink: { subject: 'Sign in', text: '$url' },
      }),
      undefined,
      send
    )

    await handlers.passwordReset({
      user: { email: 'a@example.com' },
      url: 'https://example.com/reset',
      token: 'abc123',
    })
    await handlers.magicLink({
      user: { email: 'a@example.com' },
      url: 'https://example.com/magic',
      token: 'magic123',
    })

    expect(sent.map((m) => m.text)).toEqual([
      'https://example.com/reset?token=abc123',
      'https://example.com/magic?token=magic123',
    ])
  })

  test('verification keeps a URL that already carries a token, and adds one otherwise', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(
      withTemplates({ verification: { subject: 'Verify', text: '$url' } }),
      undefined,
      send
    )

    await handlers.verification({
      user: { email: 'a@example.com' },
      url: 'https://example.com/verify?token=existing-token',
      token: 'new-token',
    })
    await handlers.verification({
      user: { email: 'a@example.com' },
      url: 'https://example.com/verify',
      token: 'new-token',
    })

    expect(sent.map((m) => m.text)).toEqual([
      'https://example.com/verify?token=existing-token',
      'https://example.com/verify?token=new-token',
    ])
  })
})

describe('a link that already names its token', () => {
  test('a magic link and a reset link carry their token once, the callback left alone', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(
      withTemplates({
        resetPassword: { subject: 'Reset', text: '$url' },
        magicLink: { subject: 'Sign in', text: '$url' },
      }),
      undefined,
      send
    )

    await handlers.magicLink({
      user: { email: 'a@example.com' },
      url: 'https://example.com/api/auth/magic-link/verify?token=T1&callbackURL=%2Fespace',
      token: 'T1',
    })
    await handlers.passwordReset({
      user: { email: 'a@example.com' },
      url: 'https://example.com/api/auth/reset-password/T2?callbackURL=%2Fnew',
      token: 'T2',
    })

    expect(sent.map((m) => m.text)).toEqual([
      'https://example.com/api/auth/magic-link/verify?token=T1&callbackURL=%2Fespace',
      'https://example.com/api/auth/reset-password/T2?callbackURL=%2Fnew',
    ])
  })
})

describe('default templates', () => {
  test('with no custom template, the password reset sends the default email to the user', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(undefined, 'acme', send)

    await handlers.passwordReset({
      user: { email: 'user@example.com', name: 'Charlie' },
      url: 'https://example.com/reset',
      token: 'token456',
    })

    expect(sent).toHaveLength(1)
    expect(sent[0]?.to).toBe('user@example.com')
    expect(sent[0]?.fromName).toBe('acme')
    expect(sent[0]?.html).toContain('Charlie')
    expect(sent[0]?.text).toContain('https://example.com/reset?token=token456')
  })

  test('the default magic link is the one buildMagicLinkDefaultEmail builds, anonymous when unnamed', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(undefined, 'acme', send)

    await handlers.magicLink({
      user: { email: 'user@example.com' },
      url: 'https://example.com/magic',
      token: 'magic-no-name',
    })

    expect(sent).toEqual([
      {
        to: 'user@example.com',
        fromName: 'acme',
        ...buildMagicLinkDefaultEmail({
          actionUrl: 'https://example.com/magic?token=magic-no-name',
          appName: 'acme',
          expiresInMinutes: 15,
        }),
      },
    ])
    expect(sent[0]?.text).toMatch(/^Hi,$/m)
    expect(sent[0]?.text).not.toMatch(/\bthere\b/)
    expect(sent[0]?.text).toContain('This link will expire in 15 minutes.')
  })

  test('a removed expirationMinutes left on the config does not move the stated lifetime', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(
      {
        strategies: [{ type: 'magicLink', expirationMinutes: 30 }],
      } as unknown as Auth,
      'acme',
      send
    )

    await handlers.magicLink({
      user: { email: 'u@example.com' },
      url: 'https://x.test/m',
      token: 't',
    })

    expect(sent[0]?.text).toContain('This link will expire in 15 minutes.')
  })

  test('a subject-less custom template falls back to the default email entirely', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(
      withTemplates({ magicLink: { subject: '', text: 'never used' } }),
      undefined,
      send
    )

    await handlers.magicLink({
      user: { email: 'a@example.com', name: 'Eve' },
      url: 'https://example.com/magic',
      token: 'm',
    })

    expect(sent[0]?.subject).toBe('Sign in to Sovrium')
    expect(sent[0]?.text).not.toContain('never used')
  })
})

/** What sending an invitation to an organisation answers, through this transport. */
const mailedBy = (send: SendAuthEmail) =>
  createEmailHandlers(undefined, undefined, send).organizationInvitation({
    email: 'nora@example.com',
    organizationName: 'Larkfield Joinery',
    shownInviterName: 'Maya',
    url: 'https://example.com/join-organization',
  })

describe('delivery failures', () => {
  test('a transport failure is swallowed so the response cannot reveal the account exists', async () => {
    const handlers = createEmailHandlers(undefined, undefined, failingSend)

    await expect(
      handlers.passwordReset({
        user: { email: 'user@example.com' },
        url: 'https://example.com/reset',
        token: 't',
      })
    ).resolves.toBeUndefined()
    await expect(
      handlers.verification({
        user: { email: 'user@example.com' },
        url: 'https://example.com/verify',
        token: 't',
      })
    ).resolves.toBeUndefined()
  })

  test('an invitation to an organisation answers whether a mail server took its message', async () => {
    expect(await mailedBy(capture().send)).toBe(true)
    expect(await mailedBy(failingSend)).toBe(false)
    // What the transport answers in an app with no mail server.
    expect(await mailedBy(async () => 'noop:email-disabled')).toBe(false)
  })
})

describe('HTML escaping of user-controlled values', () => {
  const hostileName = '<script>alert(1)</script>'
  const hostileUrl = 'https://x.test/accept?token=a" onmouseover="alert(1)'

  test('the default invitation escapes both names and the link in HTML only', () => {
    const email = buildInvitationDefaultEmail({
      name: hostileName,
      inviterName: '<b>Mallory</b>',
      url: hostileUrl,
    })

    expect(email.html).toContain('Hi &lt;script&gt;alert(1)&lt;/script&gt;,')
    expect(email.html).toContain('&lt;b&gt;Mallory&lt;/b&gt; invited you')
    expect(email.html).not.toContain('<script>')
    expect(email.html).not.toContain('" onmouseover="')
    expect(email.text).toContain(`Hi ${hostileName},`)
    expect(email.text).toContain('<b>Mallory</b> invited you')
    expect(email.text).toContain(hostileUrl)
  })

  test('the default magic link escapes the name and the link in HTML only', () => {
    const email = buildMagicLinkDefaultEmail({
      userName: hostileName,
      actionUrl: hostileUrl,
      expiresInMinutes: 15,
    })

    expect(email.html).toContain('Hi &lt;script&gt;alert(1)&lt;/script&gt;,')
    expect(email.html).not.toContain('<script>')
    expect(email.html).not.toContain('" onmouseover="')
    expect(email.text).toContain(`Hi ${hostileName},`)
    expect(email.text).toContain(hostileUrl)
  })

  test('the HTML part of a custom template receives escaped values', () => {
    const html = substituteHtmlVariables('<p>Hi $name</p><a href="$url">go</a>', {
      name: hostileName,
      url: hostileUrl,
      email: 'a@b.test',
    })

    expect(html).toContain('<p>Hi &lt;script&gt;alert(1)&lt;/script&gt;</p>')
    expect(html).not.toContain('" onmouseover="')
  })
})

describe('substituteVariables — one pass, values inserted verbatim', () => {
  test('a value holding $url, $& or $` is inserted as it is, never re-read', () => {
    const out = substituteVariables('Hi $name, go to $url', {
      name: '$url $& $` x',
      url: 'https://x.test/r',
      email: 'a@b.test',
    })

    expect(out).toBe('Hi $url $& $` x, go to https://x.test/r')
  })

  test('the HTML variant escapes each value once and does not re-substitute', () => {
    const out = substituteHtmlVariables('<p>$name</p><a href="$url">go</a>', {
      name: '$url $& <b>x</b>',
      url: 'https://x.test/r',
      email: 'a@b.test',
    })

    expect(out).toBe('<p>$url $&amp; &lt;b&gt;x&lt;/b&gt;</p><a href="https://x.test/r">go</a>')
  })

  test('$appName is the app name, and falls back to Sovrium when unknown', () => {
    expect(substituteVariables('Welcome to $appName', { email: 'a@b.test', appName: 'acme' })).toBe(
      'Welcome to acme'
    )
    expect(substituteVariables('Welcome to $appName', { email: 'a@b.test' })).toBe(
      'Welcome to Sovrium'
    )
  })

  test('unsupplied variables read as their documented defaults', () => {
    expect(
      substituteVariables('$name $inviterName $organizationName [$otp]', { email: 'a@b.test' })
    ).toBe(' Someone the organization []')
  })

  test('a longer identifier is not a variable', () => {
    expect(substituteVariables('$names', { email: 'a@b.test', name: 'Ada' })).toBe('$names')
  })
})

describe('default emails speak under the app name', () => {
  test('the invitation names the app in its subject and body', () => {
    const email = buildInvitationDefaultEmail({
      name: 'Ada',
      inviterName: 'Grace',
      url: 'https://x.test/a',
      appName: 'acme',
    })

    expect(email.subject).toBe('You are invited to join acme')
    expect(email.text).toContain('Grace invited you to join acme.')
    expect(email.html).toContain('Grace invited you to join acme.')
  })

  test('the magic link names the app, and Sovrium only when it is unknown', () => {
    expect(
      buildMagicLinkDefaultEmail({
        actionUrl: 'https://x.test/m',
        appName: 'acme',
        expiresInMinutes: 15,
      }).subject
    ).toBe('Sign in to acme')
    expect(
      buildMagicLinkDefaultEmail({ actionUrl: 'https://x.test/m', expiresInMinutes: 15 }).subject
    ).toBe('Sign in to Sovrium')
  })
})

describe('the app name in an account email', () => {
  test('reaches the sender and the subject without its display controls', async () => {
    const { sent, send } = capture()
    const handlers = createEmailHandlers(
      withTemplates({ emailOtp: { subject: '$appName code', text: '$otp' } }),
      'Acme\u202E\u0000 Bank',
      send
    )
    await handlers.emailOtp({ email: 'user@example.com', otp: '123456', type: 'sign-in' })
    const defaults = createEmailHandlers(undefined, 'Acme\u2066 Bank\u2069', send)
    await defaults.emailOtp({ email: 'user@example.com', otp: '123456', type: 'sign-in' })
    expect(sent.map((mail) => [mail.fromName, mail.subject])).toEqual([
      ['Acme Bank', 'Acme Bank code'],
      ['Acme Bank', 'Your Acme Bank verification code'],
    ])
  })
})
