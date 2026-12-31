/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  invitationConditionHolds,
  invitationTemplateOf,
  invitationVarValues,
  formatInvitationRelative,
  substituteInvitationVars,
  substituteTranslatedInvitationVars,
} from './invitation-vars-service'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles/role'

const facts = {
  inviterName: 'Inès Garnier',
  inviterImage: '',
  email: 'lucie@example.com',
  role: 'member',
  expiresAt: '2026-10-10T00:00:00.000Z',
  accountExists: false,
  status: 'pending' as const,
}

/** The page context: English, UTC, two days and a half before the deadline. */
const ctx = (workspace: string, roles: AdminRoleResolvable = {}) => ({
  workspace,
  roles,
  lang: 'en-GB',
  timeZone: 'UTC',
  now: new Date('2026-10-07T12:00:00.000Z'),
})

describe('invitation vars', () => {
  test('substitutes every reference of a found invitation', () => {
    const values = invitationVarValues(facts, ctx('Atelier Marceau'))
    expect(
      substituteInvitationVars(
        '$invitation.inviter.name invited you to $invitation.workspace',
        values
      )
    ).toBe('Inès Garnier invited you to Atelier Marceau')
    expect(substituteInvitationVars('as $invitation.role ($invitation.status)', values)).toBe(
      'as member (pending)'
    )
  })

  test('an unknown token prints nothing but its invalid status', () => {
    const values = invitationVarValues(undefined, ctx('Atelier Marceau'))
    expect(substituteInvitationVars('$invitation.inviter.name|$invitation.status', values)).toBe(
      '|invalid'
    )
  })

  test('a string with no reference is returned as it was', () => {
    expect(substituteInvitationVars('Welcome', invitationVarValues(facts, ctx('x')))).toBe(
      'Welcome'
    )
  })

  test('a condition on $invitation.* is judged against the values', () => {
    const invalid = invitationVarValues(undefined, ctx('x'))
    const pending = invitationVarValues(facts, ctx('x'))
    const isInvalid = { field: '$invitation.status', operator: 'eq', value: 'invalid' }
    expect(invitationConditionHolds(isInvalid, invalid)).toBe(true)
    expect(invitationConditionHolds(isInvalid, pending)).toBe(false)
    expect(
      invitationConditionHolds({ ...isInvalid, operator: 'neq', value: 'pending' }, pending)
    ).toBe(false)
    expect(invitationConditionHolds({ ...isInvalid, field: '$invitation.nope' }, pending)).toBe(
      false
    )
  })

  test('a boolean value never equals an invitation field, which is always text', () => {
    const values = invitationVarValues(facts, ctx('x'))
    const condition = { field: '$invitation.status', operator: 'eq', value: true } as const
    expect(invitationConditionHolds(condition, values)).toBe(false)
    expect(invitationConditionHolds({ ...condition, operator: 'neq' }, values)).toBe(true)
  })

  test('a condition on anything but $invitation.* is left to the session pass', () => {
    const values = invitationVarValues(facts, ctx('x'))
    expect(
      invitationConditionHolds({ field: '$user.role', operator: 'eq', value: 'admin' }, values)
    ).toBeUndefined()
  })

  test('the deadline reads as a long date, a relative time and the instant', () => {
    const values = invitationVarValues(facts, ctx('x'))
    expect(
      substituteInvitationVars(
        '$invitation.expiresAt|$invitation.expiresAt.relative|$invitation.expiresAt.iso.',
        values
      )
    ).toBe('10 October 2026|in 2 days|2026-10-10T00:00:00.000Z.')
    const french = invitationVarValues(facts, { ...ctx('x'), lang: 'fr-FR' })
    expect(
      substituteInvitationVars('$invitation.expiresAt, $invitation.expiresAt.relative', french)
    ).toBe('10 octobre 2026, dans 2 jours')
  })

  test('the date is printed in the operator zone', () => {
    const tokyo = invitationVarValues(
      { ...facts, expiresAt: '2026-10-09T20:00:00.000Z' },
      { ...ctx('x'), timeZone: 'Asia/Tokyo' }
    )
    expect(tokyo.expiresAt).toBe('10 October 2026')
  })

  test('the relative time counts the largest whole unit, down', () => {
    const now = new Date('2026-10-07T12:00:00.000Z')
    const at = (ms: number) => new Date(now.getTime() + ms)
    expect(formatInvitationRelative(at((3 * 24 + 2) * 3_600_000), now, 'en')).toBe('in 3 days')
    expect(formatInvitationRelative(at(-(2 * 24 + 2) * 3_600_000), now, 'en')).toBe('2 days ago')
    expect(formatInvitationRelative(at(5.5 * 3_600_000), now, 'en')).toBe('in 5 hours')
    expect(formatInvitationRelative(at(90_000), now, 'en')).toBe('in 1 minute')
    expect(formatInvitationRelative(at(1000), now, 'not a tag!')).toBe('in 0 minutes')
  })
})

describe('$invitation.role.isAdminTier', () => {
  const studio: AdminRoleResolvable = {
    auth: {
      roles: [
        { name: 'studio-lead', level: 80 },
        { name: 'apprentice', level: 20 },
      ],
    },
  }

  test('reads true for a custom role that reaches the console, false for one that does not', () => {
    const lead = invitationVarValues({ ...facts, role: 'studio-lead' }, ctx('Studio', studio))
    const apprentice = invitationVarValues({ ...facts, role: 'apprentice' }, ctx('Studio', studio))
    expect(lead['role.isAdminTier']).toBe('true')
    expect(apprentice['role.isAdminTier']).toBe('false')
  })

  test('reads true for the built-in admin and empty for a token that names no invitation', () => {
    expect(invitationVarValues({ ...facts, role: 'admin' }, ctx('x'))['role.isAdminTier']).toBe(
      'true'
    )
    expect(invitationVarValues(undefined, ctx('x'))['role.isAdminTier']).toBe('')
  })

  test('is substituted whole, not read as the role followed by text', () => {
    const values = invitationVarValues({ ...facts, role: 'studio-lead' }, ctx('Studio', studio))
    expect(
      substituteInvitationVars('$invitation.role / $invitation.role.isAdminTier', values)
    ).toBe('studio-lead / true')
  })
})

/** A stand-in encoder: escapes `<` only, enough to tell a value from its template. */
const escapeLt = (value: string) => value.replaceAll('<', '&lt;')

describe('$invitation.* inside a translated value', () => {
  const values = invitationVarValues(facts, ctx('Atelier Marceau'))
  const dictionary: Readonly<Record<string, string>> = {
    '$t:inv.lead': '$invitation.inviter.name vous a invitée en tant que $invitation.email.',
    '$t:inv.plain': 'Bienvenue',
  }
  const translate = (text: string) => dictionary[text] ?? text

  test('fills the references the translation carries', () => {
    expect(substituteTranslatedInvitationVars('$t:inv.lead', values, translate)).toBe(
      'Inès Garnier vous a invitée en tant que lucie@example.com.'
    )
  })

  test('leaves a key whose translation names no invitation value to the translation pass', () => {
    expect(substituteTranslatedInvitationVars('$t:inv.plain', values, translate)).toBe(
      '$t:inv.plain'
    )
  })

  test('passes each value, never the template, through the encoder', () => {
    const named = invitationVarValues(
      { ...facts, inviterName: '<b>Inès</b>' },
      ctx('Atelier Marceau')
    )
    expect(
      substituteTranslatedInvitationVars(
        '<p>$invitation.inviter.name</p>',
        named,
        translate,
        escapeLt
      )
    ).toBe('<p>&lt;b>Inès&lt;/b></p>')
  })

  test('names the translation as the template only when it carries an invitation value', () => {
    expect(invitationTemplateOf('$t:inv.lead', translate)).toBe(
      '$invitation.inviter.name vous a invitée en tant que $invitation.email.'
    )
    expect(invitationTemplateOf('$t:inv.plain', translate)).toBe('$t:inv.plain')
    expect(invitationTemplateOf('<p>$invitation.role</p>', translate)).toBe(
      '<p>$invitation.role</p>'
    )
  })

  test('fills a literal value as it is written, without translating it', () => {
    expect(substituteTranslatedInvitationVars('Rôle : $invitation.role', values, translate)).toBe(
      'Rôle : member'
    )
  })
})

describe('formatInvitationRelative — memoised formatter matches a per-call one', () => {
  const now = new Date('2026-10-07T12:00:00.000Z')
  const offsetsMs = [
    -3 * 86_400_000,
    -5 * 3_600_000,
    -90_000,
    0,
    90_000,
    5 * 3_600_000,
    4 * 86_400_000,
  ]
  test.each(['en-GB', 'fr-FR', 'de-DE', 'ja-JP', 'not a tag'])('reads alike in %s', (lang) => {
    for (const offset of offsetsMs) {
      const diff = offset
      const magnitude = Math.abs(diff)
      const [unit, size] =
        magnitude >= 86_400_000
          ? (['day', 86_400_000] as const)
          : magnitude >= 3_600_000
            ? (['hour', 3_600_000] as const)
            : (['minute', 60_000] as const)
      const whole = Math.floor(magnitude / size)
      const count = whole === 0 ? 0 : Math.sign(diff) * whole
      const tag = lang === 'not a tag' ? 'en' : lang
      const expected = new Intl.RelativeTimeFormat(tag, { numeric: 'always' }).format(count, unit)
      for (const _ of [0, 1]) {
        expect(formatInvitationRelative(new Date(now.getTime() + offset), now, lang)).toBe(expected)
      }
    }
  })
})
