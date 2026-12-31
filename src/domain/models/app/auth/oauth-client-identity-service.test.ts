/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  connectedClientIdentity,
  displayedClientName,
  firstRedirectOrigin,
  identifyingHost,
} from './oauth-client-identity-service'

describe('identifyingHost', () => {
  test('names the host of a metadata-document client, port included', () => {
    expect(
      identifyingHost({
        clientId: 'https://claude-client.test:8443/oauth/metadata',
        clientDiscoveryId: 'https://claude-client.test:8443/oauth/metadata',
      })
    ).toBe('claude-client.test:8443')
  })

  test('names nothing for a registered client', () => {
    expect(identifyingHost({ clientId: 'abc123', clientDiscoveryId: undefined })).toBeUndefined()
    expect(
      identifyingHost({ clientId: 'https://x.test/doc', clientDiscoveryId: '' })
    ).toBeUndefined()
  })

  test('names nothing for a document address that is not https', () => {
    expect(
      identifyingHost({ clientId: 'http://x.test/doc', clientDiscoveryId: 'http://x.test/doc' })
    ).toBeUndefined()
  })
})

describe('firstRedirectOrigin', () => {
  test('reads the origin of the first redirect address', () => {
    expect(firstRedirectOrigin(['http://localhost:33418/callback', 'https://b.test/cb'])).toBe(
      'http://localhost:33418'
    )
  })

  test('answers undefined with no address, or one with no origin', () => {
    expect(firstRedirectOrigin([])).toBeUndefined()
    expect(firstRedirectOrigin(['not a url'])).toBeUndefined()
    expect(firstRedirectOrigin(['myapp:/callback'])).toBeUndefined()
  })
})

describe('connectedClientIdentity', () => {
  test('a metadata-document client is identified by its host and shows no redirect origin', () => {
    expect(
      connectedClientIdentity({
        clientId: 'https://claude.ai/doc',
        clientDiscoveryId: 'https://claude.ai/doc',
        redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
      })
    ).toEqual({ identifiedBy: 'claude.ai' })
  })

  test('a registered client shows its first redirect origin and no identifying host', () => {
    expect(
      connectedClientIdentity({
        clientId: 'abc',
        clientDiscoveryId: undefined,
        redirectUris: ['http://localhost:33418/callback'],
      })
    ).toEqual({ redirectOrigin: 'http://localhost:33418' })
  })
})

describe('displayedClientName', () => {
  test('shows a name within the bound whole, trimmed', () => {
    expect(displayedClientName('  Atelier Sync ')).toBe('Atelier Sync')
    expect(displayedClientName('a'.repeat(100))).toBe('a'.repeat(100))
  })

  test('shows a longer stored name as its first 100 code points and an ellipsis', () => {
    const stored = `Atelier Sync ${'x'.repeat(4987)}`
    expect(displayedClientName(stored)).toBe(`${stored.slice(0, 100)}…`)
    expect(displayedClientName('😀'.repeat(150))).toBe(`${'😀'.repeat(100)}…`)
  })

  test('shows no name for an absent or blank one', () => {
    expect(displayedClientName(undefined)).toBeUndefined()
    expect(displayedClientName(null)).toBeUndefined()
    expect(displayedClientName('   ')).toBeUndefined()
  })
})
