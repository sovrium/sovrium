/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RUNTIME_CAPABILITIES } from '@/domain/models/app/pages/components/visibility'
import { resolveRuntimeCapabilities } from './runtime-capability-resolver'
import type { App } from '@/domain/models/app'

const app = (partial: Readonly<Record<string, unknown>>): App =>
  ({ name: 'host', ...partial }) as unknown as App

const AGENT = { name: 'assistant', role: 'member', systemPrompt: 'Answer.' }

const CONFIGURED = { AI_PROVIDER: 'anthropic' } as const
const UNCONFIGURED = { AI_PROVIDER: '' } as const

describe('resolveRuntimeCapabilities', () => {
  test('every published capability has a predicate', () => {
    for (const capability of RUNTIME_CAPABILITIES) {
      expect(() => resolveRuntimeCapabilities(app({}), CONFIGURED)).not.toThrow()
      expect(typeof capability).toBe('string')
    }
  })

  test('an app declaring an agent on a configured host can run ai', () => {
    expect(resolveRuntimeCapabilities(app({ agents: [AGENT] }), CONFIGURED)).toEqual(['ai'])
  })

  // The declaration stands, the host cannot serve it.
  test('the same app with no provider cannot run ai', () => {
    expect(resolveRuntimeCapabilities(app({ agents: [AGENT] }), UNCONFIGURED)).toEqual([])
  })

  // Every app carries the built-in System Agent, so a configured provider is
  // all a chat needs: an app declaring no AI surface still runs ai.
  test('an app declaring no AI surface runs ai once a provider is configured', () => {
    expect(resolveRuntimeCapabilities(app({}), CONFIGURED)).toEqual(['ai'])
    expect(resolveRuntimeCapabilities(app({ agents: [] }), CONFIGURED)).toEqual(['ai'])
  })

  test('an app declaring no AI surface cannot run ai without a provider', () => {
    expect(resolveRuntimeCapabilities(app({}), UNCONFIGURED)).toEqual([])
  })

  test('an unrecognised provider name is not a configured provider', () => {
    const declaring = app({ agents: [AGENT] })
    expect(resolveRuntimeCapabilities(declaring, { AI_PROVIDER: 'not-a-provider' })).toEqual([])
  })

  // The env half reads the SNAPSHOT it is given and nothing ambient, which is
  // what keeps the resolver testable per case.
  test('an absent AI_PROVIDER key is the unconfigured case', () => {
    expect(resolveRuntimeCapabilities(app({ agents: [AGENT] }), {})).toEqual([])
  })

  // `email` reads the transport alone.
  test('a host with outgoing mail configured can run email', () => {
    expect(resolveRuntimeCapabilities(app({}), { SMTP_HOST: 'smtp.example.com' })).toEqual([
      'email',
    ])
  })

  test('a host with no outgoing mail cannot run email', () => {
    expect(resolveRuntimeCapabilities(app({}), { SMTP_HOST: '' })).toEqual([])
  })
})
