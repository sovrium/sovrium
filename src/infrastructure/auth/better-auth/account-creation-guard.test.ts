/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { guestPlaceholderAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import {
  applyChosenAccountIdRequestGuard,
  guardCreatedAccount,
  refusePlaceholderAddressUpdate,
  refuseReservedAccountId,
  refuseUnreachableAccount,
} from './account-creation-guard'
import { applyDisplayNameGuard } from './display-name-guard'
import type { Languages } from '@/domain/models/app/languages/language'

const LANGUAGES = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English' },
    { code: 'fr', locale: 'fr-FR', label: 'Français' },
  ],
} as unknown as Languages

const OTP = { path: '/sign-in/email-otp' }
const LINK = { path: '/magic-link/verify' }
const BASE = { email: 'ann@example.com', emailVerified: true, name: 'Ann' }

const refusal = (run: () => unknown): APIError => {
  try {
    run()
  } catch (error) {
    expect(error).toBeInstanceOf(APIError)
    return error as APIError
  }
  throw new Error('expected a refusal')
}

describe('guardCreatedAccount', () => {
  test('a creation outside any request passes unchanged', () => {
    const user = { ...BASE, name: '<b>Ann</b>', image: 'https://cdn.example/a.png' }
    expect(guardCreatedAccount(user, null, LANGUAGES)).toBe(user)
  })

  test('a code or link sign-up stores the name as plain text', () => {
    expect(
      guardCreatedAccount({ ...BASE, name: '<b>Ann</b><script>x</script>' }, OTP, LANGUAGES)
    ).toMatchObject({ name: 'Ann' })
    expect(guardCreatedAccount({ ...BASE, name: '<i>Bo</i>' }, LINK, LANGUAGES)).toMatchObject({
      name: 'Bo',
    })
  })

  test('a code sign-up carrying an avatar is refused with a 400', () => {
    const error = refusal(() =>
      guardCreatedAccount({ ...BASE, image: 'https://evil.example/x.png' }, OTP, LANGUAGES)
    )
    expect(error.status).toBe('BAD_REQUEST')
    expect(error.message).toContain('profile image cannot be set directly')
  })

  test('an avatar from an identity provider is kept', () => {
    const user = { ...BASE, image: 'https://idp.example/a.png' }
    expect(guardCreatedAccount(user, { path: '/callback/:id' }, LANGUAGES)).toMatchObject(user)
    expect(
      guardCreatedAccount(user, { path: '/sso/callback/:providerId' }, LANGUAGES)
    ).toMatchObject(user)
  })

  test('a null avatar is no avatar', () => {
    expect(guardCreatedAccount({ ...BASE, image: null }, OTP, LANGUAGES)).toMatchObject({
      image: null,
    })
  })

  test('a declared language passes, an undeclared one is refused', () => {
    expect(guardCreatedAccount({ ...BASE, language: 'fr' }, OTP, LANGUAGES)).toMatchObject({
      language: 'fr',
    })
    const error = refusal(() => guardCreatedAccount({ ...BASE, language: 'xx' }, OTP, LANGUAGES))
    expect(error.message).toContain('not one this app declares')
  })

  test('an operator-email switch away from its default is refused', () => {
    const error = refusal(() =>
      guardCreatedAccount({ ...BASE, notifyWeeklyDigest: false }, OTP, LANGUAGES)
    )
    expect(error.message).toContain('Notification preferences')
    expect(() =>
      guardCreatedAccount(
        { ...BASE, notifyAutomationAlerts: 'no' },
        { path: '/sign-up/email' },
        LANGUAGES
      )
    ).toThrow(APIError)
  })

  test('the default switch value, and the administrators door, pass', () => {
    expect(
      guardCreatedAccount(
        { ...BASE, notifyWeeklyDigest: true, notifyAutomationAlerts: true },
        OTP,
        LANGUAGES
      )
    ).toMatchObject({ notifyWeeklyDigest: true })
    expect(
      guardCreatedAccount(
        { ...BASE, notifyWeeklyDigest: false },
        { path: '/admin/create-user' },
        LANGUAGES
      )
    ).toMatchObject({ notifyWeeklyDigest: false })
  })

  test('a name typed as escaped markup is stored as that text, by password and by code', () => {
    const typed = '&lt;b&gt;Eve&lt;/b&gt;'
    // The password road: the request guard cleans it, then the creation hook runs.
    const passwordPath = '/sign-up/email'
    const body = { ...BASE, name: typed }
    applyDisplayNameGuard({ path: passwordPath, body } as unknown as Parameters<
      typeof applyDisplayNameGuard
    >[0])
    expect(guardCreatedAccount(body, { path: passwordPath }, LANGUAGES)).toMatchObject({
      name: '<b>Eve</b>',
    })
    // The code road: the creation hook is the only pass.
    expect(guardCreatedAccount({ ...BASE, name: typed }, OTP, LANGUAGES)).toMatchObject({
      name: '<b>Eve</b>',
    })
  })
})

describe('refuseUnreachableAccount', () => {
  test('refuses an account without an address its owner can reach', () => {
    for (const email of [undefined, '', '42@twitter.placeholder.invalid']) {
      expect(refuseUnreachableAccount({ ...BASE, email })).toBe(false)
    }
  })

  test('lets an account with a reachable address through', () => {
    expect(refuseUnreachableAccount(BASE)).toBeUndefined()
  })
})

describe('an account update writing a placeholder address', () => {
  test('is refused EMAIL_UNREACHABLE', () => {
    expect(() =>
      refusePlaceholderAddressUpdate({ email: guestPlaceholderAddress('7f3a') })
    ).toThrow('This address cannot receive mail.')
  })

  test('leaves any other update as it is', () => {
    expect(() => refusePlaceholderAddressUpdate({ email: 'odile@example.com' })).not.toThrow()
    expect(() => refusePlaceholderAddressUpdate({ name: 'Odile' })).not.toThrow()
  })
})

const admitted = async () => true
const refusedCaller = async () => false

const idRefusal = async (path: string, body: unknown, admits = admitted) =>
  applyChosenAccountIdRequestGuard({ path, body }, admits).then(
    () => undefined,
    (error: unknown) => error
  )

describe('an account id given by the caller', () => {
  test('is refused with 400 naming `id` on an administrator creation or change', async () => {
    for (const path of ['/admin/create-user', '/admin/update-user']) {
      const error = await idRefusal(path, { userId: 'u1', data: { id: 'reception-desk-7' } })
      expect(error, path).toBeInstanceOf(APIError)
      expect((error as APIError).statusCode, path).toBe(400)
      expect((error as APIError).message, path).toMatch(/\bid\b/)
    }
  })

  test('is refused whatever its value, a null included', async () => {
    expect(await idRefusal('/admin/create-user', { data: { id: null } })).toBeInstanceOf(APIError)
  })

  test('lets a request with no id in its data, or no data, through', async () => {
    expect(await idRefusal('/admin/create-user', { data: { emailVerified: true } })).toBeUndefined()
    expect(await idRefusal('/admin/create-user', { email: 'a@example.com' })).toBeUndefined()
  })

  test('leaves a caller the endpoint refuses to the endpoint, and other roads alone', async () => {
    expect(
      await idRefusal('/admin/create-user', { data: { id: 'x' } }, refusedCaller)
    ).toBeUndefined()
    expect(await idRefusal('/update-user', { data: { id: 'x' } })).toBeUndefined()
  })
})

describe('an account about to be stored under a reserved id', () => {
  test('is refused with 400, on any road', () => {
    for (const id of ['system', 'guest']) {
      expect(() => refuseReservedAccountId({ ...BASE, id }), id).toThrow(APIError)
    }
  })

  test('passes when the engine has not chosen the id yet, or chose another', () => {
    expect(() => refuseReservedAccountId(BASE)).not.toThrow()
    expect(() => refuseReservedAccountId({ ...BASE, id: 'k2Lq9wPz' })).not.toThrow()
  })
})
