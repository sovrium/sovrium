/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { AGENT_EMBED_VARIABLE, agentEmbedOriginsOf, parseAgentEmbedOrigins } from './agent-embed'

describe('parseAgentEmbedOrigins', () => {
  test('unset and empty name no origin', () => {
    expect(parseAgentEmbedOrigins(undefined)).toEqual({ _tag: 'Unset' })
    expect(parseAgentEmbedOrigins('  ')).toEqual({ _tag: 'Unset' })
  })

  test('a comma-separated list of origins, blanks ignored, duplicates dropped', () => {
    expect(
      parseAgentEmbedOrigins('https://shop.example, http://127.0.0.1:4799,https://shop.example')
    ).toEqual({ _tag: 'Origins', origins: ['https://shop.example', 'http://127.0.0.1:4799'] })
  })

  test('a host name where an origin belongs refuses, quoting it', () => {
    expect(parseAgentEmbedOrigins('https://shop.example,shop.bakery.example')).toEqual({
      _tag: 'Refused',
      message:
        "SOVRIUM_AGENT_EMBED_ORIGINS must list origins such as https://shop.example, separated by commas: 'shop.bakery.example' is not one.",
    })
  })

  test('a wildcard, a path and plain http to another host refuse', () => {
    expect(parseAgentEmbedOrigins('*')._tag).toBe('Refused')
    expect(parseAgentEmbedOrigins('https://*.example')._tag).toBe('Refused')
    expect(parseAgentEmbedOrigins('https://shop.example/help')._tag).toBe('Refused')
    expect(parseAgentEmbedOrigins('http://shop.example')._tag).toBe('Refused')
    expect(parseAgentEmbedOrigins('https://a.example,,https://b.example')._tag).toBe('Refused')
  })
})

describe('agentEmbedOriginsOf', () => {
  test('reads the variable, and names none for a refused value', () => {
    expect(agentEmbedOriginsOf({ [AGENT_EMBED_VARIABLE]: 'https://shop.example' })).toEqual([
      'https://shop.example',
    ])
    expect(agentEmbedOriginsOf({ [AGENT_EMBED_VARIABLE]: 'shop.example' })).toEqual([])
    expect(agentEmbedOriginsOf({})).toEqual([])
  })
})
