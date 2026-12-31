/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { guestPlaceholderAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { withoutGuestRecipients } from './guest-recipient-guard'

const GUEST = guestPlaceholderAddress('5b9454c4-d070-4158-aed4-028acd6c475d')
const PERSON = 'odile@boite-a-recettes.example'
const BASE = { subject: 'Reset your password', html: '<p>Hello</p>' }

describe('a guest account is never mailed', () => {
  test('a message addressed only to a guest placeholder is not sent', () => {
    expect(withoutGuestRecipients({ ...BASE, to: GUEST })).toBeUndefined()
    expect(withoutGuestRecipients({ ...BASE, to: [GUEST] })).toBeUndefined()
    expect(withoutGuestRecipients({ ...BASE, to: `"Guest" <${GUEST}>` })).toBeUndefined()
    expect(
      withoutGuestRecipients({ ...BASE, to: { name: 'Guest', address: GUEST } })
    ).toBeUndefined()
    expect(withoutGuestRecipients({ ...BASE, bcc: GUEST.toUpperCase() })).toBeUndefined()
  })

  test('a message to a person and a guest reaches the person only', () => {
    expect(withoutGuestRecipients({ ...BASE, to: [PERSON, GUEST] })?.to).toEqual([PERSON])
    expect(withoutGuestRecipients({ ...BASE, to: `${PERSON}, ${GUEST}` })?.to).toEqual([PERSON])
    expect(withoutGuestRecipients({ ...BASE, to: PERSON, bcc: GUEST })).toMatchObject({
      to: PERSON,
      bcc: undefined,
    })
  })

  test('no address on the reserved .invalid domain is mailed: a wallet account has none', () => {
    const wallet = '2c7536e3605d9c16a7a3d7b1898e529396a65c23@wallet.sovrium.invalid'
    expect(withoutGuestRecipients({ ...BASE, to: wallet })).toBeUndefined()
    expect(withoutGuestRecipients({ ...BASE, to: [PERSON, 'x@y.invalid'] })?.to).toEqual([PERSON])
  })

  test('a message with no guest recipient is passed as it was', () => {
    const options = { ...BASE, to: PERSON, cc: ['x@atelier.example'] }
    expect(withoutGuestRecipients(options)).toBe(options)
  })
})

/**
 * Every road that sends mail to an account reaches the transport through the
 * one `deliver` of `email-service.ts`, where the guard runs: a verification, a
 * password reset, a magic link, an email code, an invitation, an approval or
 * access-request mail, a breach or security notice, an automation's `email`
 * step, the weekly digest and the notifications. A transport call anywhere
 * else would be a road the guard does not see, and fails this census.
 */
describe('census: the guard is the only way mail leaves', () => {
  const ROOT = join(import.meta.dir, '..', '..', '..')
  const SOURCES = join(ROOT, 'src')
  const TRANSPORT_CALLS = ['.sendMail(', 'sendThroughEmailApi(']
  const ALLOWED = new Set([
    'src/infrastructure/email/email-service.ts',
    // Its usage example, in the JSDoc of `getTransporter`.
    'src/infrastructure/email/nodemailer.ts',
  ])

  const sourceFiles = (dir: string): readonly string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return sourceFiles(path)
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
    })

  test('no file but the email service calls a transport', () => {
    const offenders = sourceFiles(SOURCES)
      .map((path) => relative(ROOT, path))
      .filter((path) => !ALLOWED.has(path) && !path.includes('.generated.'))
      .filter((path) => {
        const text = readFileSync(join(ROOT, path), 'utf8')
        return TRANSPORT_CALLS.some((call) => text.includes(call))
      })
    expect(offenders).toEqual([])
  })

  test('the email service sends every message through the guard', () => {
    const service = readFileSync(join(SOURCES, 'infrastructure/email/email-service.ts'), 'utf8')
    expect(service).toContain('withoutGuestRecipients(options)')
  })
})
