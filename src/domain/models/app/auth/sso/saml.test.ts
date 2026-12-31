/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SsoSamlConfigSchema } from './saml'

const decode = Schema.decodeUnknownSync(SsoSamlConfigSchema)

describe('SsoSamlConfigSchema', () => {
  test('accepts the entity id, entry point and certificate triple with an attribute mapping', () => {
    const decoded = decode({
      entityId: 'https://idp.acme.test/metadata',
      entryPoint: 'https://idp.acme.test/sso',
      cert: '$env.ACME_SAML_CERT',
      attributeMapping: { email: 'mail', firstName: 'givenName', lastName: 'sn' },
    })
    expect(decoded.attributeMapping?.lastName).toBe('sn')
  })

  test('accepts metadata alone (the triple rule lives on the provider)', () => {
    expect(decode({ metadata: '$env.ACME_SAML_METADATA' }).metadata).toBe('$env.ACME_SAML_METADATA')
  })

  test('refuses an entry point that is not an http(s) URL', () => {
    expect(() => decode({ entryPoint: 'idp.acme.test/sso' })).toThrow()
  })
})
