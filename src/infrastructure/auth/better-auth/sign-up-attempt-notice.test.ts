/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emailWordsFor } from '../../email/email-words'
import { lateSignUpAttemptNotice, sendSignUpAttemptNotice } from './sign-up-attempt-notice'
import type { sendEmail } from '../../email/email-service'

type Sent = Parameters<typeof sendEmail>[0]

/** A notice context whose mailer records what it was handed. */
const recording = (fail = false) => {
  const sent: Sent[] = []
  const send = ((message: Sent) => {
    if (fail) return Promise.reject(new Error('smtp down'))
    sent.push(message)
    return Promise.resolve({ success: true })
  }) as unknown as typeof sendEmail
  return {
    sent,
    context: {
      appName: 'Atelier Reliure',
      loginPage: '/connexion',
      send,
      wordsFor: (stored?: string | null) => emailWordsFor(stored === 'fr' ? 'fr' : 'en'),
    },
  }
}

const lea = { user: { email: 'lea@example.org', name: 'Léa Martin', language: 'fr' } }

describe('sendSignUpAttemptNotice', () => {
  test('mails the owner, in her language, the way to the sign-in page', async () => {
    const { sent, context } = recording()
    await sendSignUpAttemptNotice(lea, 'https://atelier.example', context)
    expect(sent).toHaveLength(1)
    const [mail] = sent
    expect(mail?.to).toBe('lea@example.org')
    expect(mail?.subject).toContain('Atelier Reliure')
    expect(mail?.text).toContain('https://atelier.example/connexion')
    expect(mail?.html).toContain('lang="fr"')
  })

  test('carries no token and no password', async () => {
    const { sent, context } = recording()
    await sendSignUpAttemptNotice(lea, 'https://atelier.example', context)
    const content = `${sent[0]?.html ?? ''}${sent[0]?.text ?? ''}`
    expect(content).not.toContain('token=')
    expect(content).not.toMatch(/verif/i)
  })

  test('an account without an address is mailed nothing', async () => {
    const { sent, context } = recording()
    await sendSignUpAttemptNotice({ user: { name: 'Nobody' } }, 'https://a.example', context)
    expect(sent).toHaveLength(0)
  })

  test('a mail that could not be sent never throws', async () => {
    const { context } = recording(true)
    await expect(
      sendSignUpAttemptNotice(lea, 'https://atelier.example', context)
    ).resolves.toBeUndefined()
  })
})

describe('lateSignUpAttemptNotice', () => {
  test('sends nothing before the instance is bound', async () => {
    const notice = lateSignUpAttemptNotice(undefined, 'Atelier', undefined)
    await expect(notice.notify(lea)).resolves.toBeUndefined()
  })
})
