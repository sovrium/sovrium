/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { browserDocumentPolicy } from './browser-host-guard'
import { resolvedConnectableHosts } from './browser-host-resolution'

const VARS = [
  'SOVRIUM_ALLOW_PRIVATE_OUTBOUND',
  'SOVRIUM_ALLOW_INSECURE',
  'SOVRIUM_TEST_RESOLVE_HOST',
] as const
const saved = Object.fromEntries(VARS.map((name) => [name, process.env[name]]))

const restore = () => {
  for (const name of VARS) {
    const value = saved[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

/** Two names only the test resolver knows: one public, one private. */
const HINTS = 'portal.test=93.184.216.34,intranet.test=10.0.0.5'

describe('connect-src, read through the resolver', () => {
  beforeEach(() => {
    for (const name of VARS) delete process.env[name]
    process.env['SOVRIUM_TEST_RESOLVE_HOST'] = HINTS
  })
  afterEach(restore)

  test('drops an allowed host whose name resolves to a private address', async () => {
    const hosts = await resolvedConnectableHosts(['portal.test', 'intranet.test:8443'])
    expect(hosts).toEqual(['portal.test'])
    const policy = browserDocumentPolicy(hosts)
    expect(policy).toContain('wss://portal.test')
    expect(policy).not.toContain('intranet.test')
  })

  test('keeps a wildcard, which names no host to resolve', async () => {
    expect(await resolvedConnectableHosts(['*.intranet.test'])).toEqual(['*.intranet.test'])
  })

  test('keeps every entry when the operator allows private outbound calls', async () => {
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = '1'
    expect(await resolvedConnectableHosts(['portal.test', 'intranet.test'])).toEqual([
      'portal.test',
      'intranet.test',
    ])
  })
})
