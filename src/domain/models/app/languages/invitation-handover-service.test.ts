/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { invitationHandover } from './invitation-handover-service'

const LINK = 'https://studio.example/accept-invitation?token=abc-123'
const issued = { email: 'paul@example.com', mailed: false, link: LINK }

describe('invitationHandover', () => {
  test('an administrator is handed the link when no email left, in her language', () => {
    expect(invitationHandover(issued, { administrator: true, language: 'en' }, undefined)).toEqual({
      link: LINK,
      notice: `No email could be sent to paul@example.com. Pass this link on: ${LINK}`,
    })
    expect(
      invitationHandover(issued, { administrator: true, language: 'fr' }, undefined).notice
    ).toBe(
      `Aucun e-mail n’a pu partir vers paul@example.com. Voici le lien à transmettre : ${LINK}`
    )
  })

  test('somebody who may only invite is told whom to ask, and nothing of the link', () => {
    for (const language of ['en', 'fr']) {
      const answer = invitationHandover(issued, { administrator: false, language }, undefined)
      expect(answer.link).toBeUndefined()
      expect(answer.notice).toContain('paul@example.com')
      expect(JSON.stringify(answer)).not.toContain('token')
    }
  })

  test('an email that left carries the link, and the answer does not', () => {
    const answer = invitationHandover(
      { ...issued, mailed: true },
      { administrator: true, language: 'en' },
      undefined
    )
    expect(answer).toEqual({ notice: 'Invitation sent to paul@example.com.' })
  })

  test('the sentence reads as the app rewords it', () => {
    const languages = {
      default: 'en',
      supported: [{ code: 'en', locale: 'en-US', label: 'English' }],
      translations: { en: { 'sovrium.invitations.sent': '{email} has mail.' } },
    }
    expect(
      invitationHandover(
        { ...issued, mailed: true },
        { administrator: true, language: 'en' },
        languages
      ).notice
    ).toBe('paul@example.com has mail.')
  })
})
