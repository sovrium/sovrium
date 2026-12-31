/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { entry as reset } from '@/library/block/auth-password-reset'
import { entry as resetNew } from '@/library/block/auth-password-reset-new'
import { entry } from '@/library/block/navbar-simple'
import { defaultParams, describeParams, requirementParams, resolveParams } from './add-params'
import type { LibraryEntry } from '@/library/manifest/define'

const header = entry as LibraryEntry
const signInHref = (sets: readonly string[], parsed: unknown) =>
  resolveParams('block/navbar-simple', header, sets, parsed)['signInHref']

describe('resolveParams — defaultFromConfig', () => {
  test('a sign-in link follows the app’s auth.loginPage', () => {
    expect(signInHref([], { auth: { loginPage: '/account/sign-in' } })).toBe('/account/sign-in')
  })

  test('falls back to the entry default when the app names no sign-in page', () => {
    expect(signInHref([], { auth: {} })).toBe('/login')
    expect(signInHref([], undefined)).toBe('/login')
  })

  test('an explicit --set wins over the app’s sign-in page', () => {
    expect(
      signInHref(['signInHref=/partners/sign-in'], { auth: { loginPage: '/account/sign-in' } })
    ).toBe('/partners/sign-in')
  })

  test.each(['https://evil.example/login', '//evil.example', 'account/sign-in', 42])(
    'never takes a sign-in page that is not a path on this app (%p)',
    (loginPage) => {
      expect(signInHref([], { auth: { loginPage } })).toBe('/login')
    }
  )
})

describe('requirementParams', () => {
  const required = resetNew as LibraryEntry
  const requested = reset as LibraryEntry
  const resolveFor = (sets: readonly string[], parsed: unknown = undefined) =>
    requirementParams({
      requiredId: 'block/auth-password-reset-new',
      required,
      requested,
      sets,
      parsed,
    })

  test('a --set the requirement declares with the same type is passed on', () => {
    const resolved = resolveFor(['iconName=key', 'signInPath=/connexion'])
    expect(resolved.values['iconName']).toBe('key')
    expect(resolved.sources['iconName']).toBe('from --set')
  })

  test('a key the requirement does not declare is not its concern', () => {
    expect(resolveFor(['signInPath=/connexion']).values).not.toHaveProperty(
      'signInPath',
      '/connexion'
    )
  })

  test('a parameter left unset says where its value came from', () => {
    expect(describeParams(resolveFor(['iconName=key']))).toBe(
      'iconName=key (from --set), successPath=/sign-in (default)'
    )
    expect(describeParams(resolveFor([], { auth: { loginPage: '/connexion' } }))).toBe(
      'iconName=box (default), successPath=/connexion (from auth.loginPage)'
    )
  })
})

describe('defaultParams', () => {
  test('resolves every parameter as an install with no --set would', () => {
    expect(defaultParams(resetNew as LibraryEntry, { auth: { loginPage: '/connexion' } })).toEqual({
      iconName: 'box',
      successPath: '/connexion',
    })
  })

  test('has no defaults for an entry with a required parameter', () => {
    const required = {
      params: [{ name: 'table', description: 'The table.', type: 'string', required: true }],
    } as unknown as LibraryEntry
    expect(defaultParams(required, undefined)).toBeUndefined()
  })
})
