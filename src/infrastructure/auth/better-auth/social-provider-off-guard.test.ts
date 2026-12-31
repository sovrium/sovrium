/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applySocialProviderOffGuard,
  buildSocialProviderOffPlugin,
} from './social-provider-off-guard'
import type { Auth } from '@/domain/models/app/auth'

const auth = {
  strategies: [{ type: 'oauth' as const, providers: ['google', 'github'] as const }],
} as Auth
const callback = (id: string) => ({ path: '/callback/:id', params: { id } })
const ENV = {
  GOOGLE_CLIENT_ID: 'google-id',
  GOOGLE_CLIENT_SECRET: '  ',
  GITHUB_CLIENT_ID: 'github-id',
  GITHUB_CLIENT_SECRET: 'github-secret',
}

describe('applySocialProviderOffGuard', () => {
  test('answers 404 on the callback of a listed provider that is off', () => {
    expect(() => applySocialProviderOffGuard(callback('google'), auth, ENV)).toThrow()
  })

  test('lets the callback of a provider that is on through', () => {
    expect(() => applySocialProviderOffGuard(callback('github'), auth, ENV)).not.toThrow()
  })

  test('leaves a provider the strategy does not list to the library', () => {
    expect(() => applySocialProviderOffGuard(callback('sovrium-cloud'), auth, {})).not.toThrow()
  })

  test('reads no other route', () => {
    expect(() =>
      applySocialProviderOffGuard({ path: '/sign-in/social', params: {} }, auth, {})
    ).not.toThrow()
  })
})

describe('buildSocialProviderOffPlugin', () => {
  test('adds nothing for an app listing no social provider', () => {
    expect(
      buildSocialProviderOffPlugin({ strategies: [{ type: 'emailAndPassword' }] } as Auth)
    ).toEqual([])
  })
})
