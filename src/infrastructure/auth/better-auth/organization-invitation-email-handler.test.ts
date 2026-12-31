/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ENGLISH_WORDS } from '../../email/email-words'
import { createOrganizationInvitationHandler } from './organization-invitation-email-handler'
import type { SendAuthEmail } from './auth-email-handler-factory'

const URL_SENT = 'https://jobs.example/join-organization?invitation=i&token=t'

const TEMPLATE = {
  subject: '$inviterName invites you to $organizationName',
  text: '$inviterName is waiting for you: $url',
  html: '<p>$inviterName</p>',
}

/** The message sent when `shownInviterName` invites somebody to Moorside Joinery. */
const sentBy = async (shownInviterName: string | undefined) => {
  const sent: Array<Parameters<SendAuthEmail>[0]> = []
  const send = ((message) => {
    sent.push(message)
    return Promise.resolve('sent')
  }) as SendAuthEmail
  await createOrganizationInvitationHandler(TEMPLATE, 'Atelier', send, {
    wordsFor: () => ENGLISH_WORDS,
    lastsMs: 1000,
  })({
    email: 'nia@example.com',
    organizationName: 'Moorside Joinery',
    shownInviterName,
    url: URL_SENT,
  })
  return sent[0]
}

describe('createOrganizationInvitationHandler', () => {
  test('names who invites in the message the app wrote', async () => {
    const message = await sentBy('Priya Nair')
    expect(message?.subject).toBe('Priya Nair invites you to Moorside Joinery')
    expect(message?.html).toBe('<p>Priya Nair</p>')
  })

  test('names the organisation when who invites has no name to show', async () => {
    const message = await sentBy(undefined)
    expect(message?.subject).toBe('Moorside Joinery invites you to Moorside Joinery')
    expect(message?.text).toBe(`Moorside Joinery is waiting for you: ${URL_SENT}`)
    expect(message?.html).toBe('<p>Moorside Joinery</p>')
  })
})
