/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { checkMcpServerAddress } from './mcp-outbound-guard'

const ALLOW_HOSTS = 'SOVRIUM_EGRESS_ALLOW_HOSTS'
const saved = process.env[ALLOW_HOSTS]

afterEach(() => {
  if (saved === undefined) delete process.env[ALLOW_HOSTS]
  else process.env[ALLOW_HOSTS] = saved
})

/** A resolver answering a public address for every name, so only the list decides. */
const publicDns = async (): Promise<readonly string[]> => ['93.184.216.34']

describe('checkMcpServerAddress under SOVRIUM_EGRESS_ALLOW_HOSTS', () => {
  test('a declared server whose host the list does not name is refused, naming why', async () => {
    process.env[ALLOW_HOSTS] = 'payments.partner.example'
    const verdict = await Effect.runPromise(
      checkMcpServerAddress('https://registry.example/mcp', publicDns)
    )
    expect(verdict.ok).toBe(false)
    expect(verdict.ok === false && verdict.refused).toBe(true)
    expect(verdict.ok === false ? verdict.reason : '').toMatch(/not allowed/)
  })

  test('a listed host, and any host when the list is unset, goes on to the other checks', async () => {
    process.env[ALLOW_HOSTS] = '*.partner.example'
    expect(
      (await Effect.runPromise(checkMcpServerAddress('https://mcp.partner.example/', publicDns))).ok
    ).toBe(true)
    delete process.env[ALLOW_HOSTS]
    expect(
      (await Effect.runPromise(checkMcpServerAddress('https://registry.example/mcp', publicDns))).ok
    ).toBe(true)
  })
})
