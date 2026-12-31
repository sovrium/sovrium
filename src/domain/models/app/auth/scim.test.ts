/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ScimConfigSchema } from './scim'
import { AuthSchema } from '.'

const decode = Schema.decodeUnknownSync(ScimConfigSchema)

describe('ScimConfigSchema', () => {
  test('accepts an $env token', () => {
    expect(decode({ token: '$env.SCIM_TOKEN' })).toEqual({ token: '$env.SCIM_TOKEN' })
  })

  test('refuses a literal token', () => {
    expect(() => decode({ token: 'scim-literal-token' })).toThrow(/\$env\. reference/)
  })

  test('refuses a missing token', () => {
    expect(() => decode({ providers: ['okta'] })).toThrow()
  })

  test('refuses providers naming an undeclared SSO provider, under auth', () => {
    expect(() =>
      Schema.decodeSync(AuthSchema)({
        strategies: [{ type: 'emailAndPassword' }],
        scim: { token: '$env.SCIM_TOKEN', providers: ['okta'] },
      })
    ).toThrow(/not an auth.sso provider id/)
  })
})
