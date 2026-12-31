/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildOauthServerPlugin } from './oauth-server'
import type { Auth } from '@/domain/models/app/auth'

/** The JWT plugin as the OAuth server composes it, with the options it was built with. */
const jwtPluginOf = (plugins: ReturnType<typeof buildOauthServerPlugin>) =>
  plugins.find((plugin) => (plugin as { readonly id?: string }).id === 'jwt') as
    { readonly options?: { readonly disableSettingJwtHeader?: boolean } } | undefined

describe('buildOauthServerPlugin', () => {
  test('a session lookup never signs a token, so a read never mints the signing key', () => {
    const authConfig = { strategies: [{ type: 'emailAndPassword' as const }] } as Auth
    const jwt = jwtPluginOf(buildOauthServerPlugin(authConfig))
    expect(jwt).toBeDefined()
    // The library's `/get-session` hook signs a JWT (and mints the key on an
    // empty JWKS) unless this is set: nothing in the engine reads that header.
    expect(jwt?.options?.disableSettingJwtHeader).toBe(true)
  })

  test('an app without sign-in composes no OAuth server', () => {
    expect(buildOauthServerPlugin(undefined)).toEqual([])
  })
})
