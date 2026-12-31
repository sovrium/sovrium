/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildOrganizationInvitationEmail } from './auth-link-emails'
import { emailWordsFor } from './email-words'

const HOUR = 60 * 60 * 1000

const invitation = {
  organizationName: 'Larkfield & Sons',
  inviterName: 'Priya Nair' as string | undefined,
  url: 'https://jobs.example/join-organization?invitation=i&token=t',
  lastsMs: 7 * 24 * HOUR,
  appName: 'larkfield-jobs',
}

/** The words of the HTML part, in the order a reader without styles gets them. */
const read = (html: string): string =>
  html
    .replaceAll(/<[^>]+>/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim()

/** The text part of a link that works this long, in `lang`. */
const said = (lastsMs: number, lang: string): string =>
  buildOrganizationInvitationEmail({ ...invitation, lastsMs, words: emailWordsFor(lang) }).text

describe('buildOrganizationInvitationEmail', () => {
  test('says the app, who invites, the one link and how long it works, in that order', () => {
    const { html, text } = buildOrganizationInvitationEmail(invitation)
    expect(read(html)).toBe(
      'larkfield-jobs Priya Nair invited you to join Larkfield &amp; Sons on larkfield-jobs. Accept invitation The link works once, for 7 days. If you do not know this person, ignore this email.'
    )
    expect([...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href)).toEqual([
      'https://jobs.example/join-organization?invitation=i&amp;token=t',
    ])
    expect(text).toContain('Priya Nair invited you to join Larkfield & Sons on larkfield-jobs.')
    expect(text).toContain(invitation.url)
    expect(text).toContain('The link works once, for 7 days.')
  })

  test('leaves out an inviter with no name', () => {
    const { html, text } = buildOrganizationInvitationEmail({
      ...invitation,
      inviterName: undefined,
    })
    expect(text).toContain('You are invited to join Larkfield & Sons on larkfield-jobs.')
    expect(html).not.toContain('invited you')
  })

  test('says a short life in hours or minutes, one of them in the singular', () => {
    expect(said(36 * HOUR, 'en')).toContain('for 36 hours.')
    expect(said(HOUR, 'en')).toContain('for 1 hour.')
    expect(said(HOUR / 60, 'en')).toContain('for 1 minute.')
    expect(said(7 * 24 * HOUR, 'fr')).toContain('pendant 7 jours.')
    expect(said(HOUR, 'fr')).toContain('pendant 1 heure.')
    expect(said(HOUR / 2, 'fr')).toContain('pendant 30 minutes.')
  })
})
