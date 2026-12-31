/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { changeEmailMailers } from './change-email-email-handler'
import type { sendEmail } from '../../email/email-service'
import type { Auth } from '@/domain/models/app/auth'

type Sent = Parameters<typeof sendEmail>[0]

/** A token shaped like Better Auth's: header.payload.signature, payload base64url JSON. */
const tokenWith = (payload: Record<string, unknown>): string =>
  `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`

const mailersCapturing = (authConfig?: Auth) => {
  const sent: Sent[] = []
  const signUps: string[] = []
  const send = (async (message: Sent) => {
    sent.push(message)
    return { success: true }
  }) as unknown as typeof sendEmail
  const mailers = changeEmailMailers(
    async (link) => {
      signUps.push(link.user.email)
    },
    authConfig,
    { name: 'Acme' },
    send
  )
  return { sent, signUps, mailers }
}

describe('changeEmailMailers', () => {
  test('the confirmation goes to the current address and names the new one', async () => {
    const { sent, mailers } = mailersCapturing()
    await mailers.confirmation({
      user: { email: 'ada@old.example', name: 'Ada' },
      newEmail: 'ada@new.example',
      url: 'https://app.example/api/auth/verify-email?token=abc&callbackURL=%2F',
      token: 'abc',
    })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.to).toBe('ada@old.example')
    expect(sent[0]?.subject).toBe('Confirm the change of your Acme email address')
    expect(sent[0]?.text).toContain('ada@new.example')
    expect(sent[0]?.text).not.toContain('Welcome')
  })

  test('the new address verification of a change is not a welcome', async () => {
    const { sent, signUps, mailers } = mailersCapturing()
    await mailers.verification({
      user: { email: 'ada@new.example', name: 'Ada' },
      url: 'https://app.example/api/auth/verify-email?token=t',
      token: tokenWith({ email: 'ada@old.example', requestType: 'change-email-verification' }),
    })
    expect(signUps).toEqual([])
    expect(sent[0]?.to).toBe('ada@new.example')
    expect(sent[0]?.subject).toBe('Verify your new Acme email address')
    expect(sent[0]?.text).not.toContain('Welcome')
  })

  test('a sign-up verification goes to the sign-up sender', async () => {
    const { sent, signUps, mailers } = mailersCapturing()
    await mailers.verification({
      user: { email: 'ada@new.example' },
      url: 'https://app.example/api/auth/verify-email?token=t',
      token: tokenWith({ email: 'ada@new.example' }),
    })
    await mailers.verification({ user: { email: 'bob@x.example' }, url: 'u', token: 'not-a-jwt' })
    expect(sent).toEqual([])
    expect(signUps).toEqual(['ada@new.example', 'bob@x.example'])
  })

  test('a declared verification template words the change too', async () => {
    const { sent, signUps, mailers } = mailersCapturing({
      emailTemplates: { verification: { subject: 'Verify', text: '$url' } },
    } as unknown as Auth)
    await mailers.verification({
      user: { email: 'ada@new.example' },
      url: 'u',
      token: tokenWith({ requestType: 'change-email-verification' }),
    })
    expect(sent).toEqual([])
    expect(signUps).toEqual(['ada@new.example'])
  })
})
