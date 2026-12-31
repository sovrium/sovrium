/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MUTATION_ECHO_KEY,
  mutationIdFor,
  withMutationEcho,
} from './realtime-mutation-echo-service'

const change = { type: 'change', event: 'update', table: 'orders', recordId: '2' }
const echo = { mutationId: 'm-rename-studio-vidal', sessionId: 'session-ines-tab' }

describe('withMutationEcho', () => {
  test('attaches the echo under a symbol, which JSON never carries to the wire', () => {
    const published = withMutationEcho(change, echo)
    expect((published as Readonly<Record<symbol, unknown>>)[MUTATION_ECHO_KEY]).toEqual(echo)
    expect(JSON.parse(JSON.stringify(published))).toEqual(change)
  })

  test('leaves an event of a write that sent no id as it is', () => {
    expect(withMutationEcho(change, undefined)).toBe(change)
  })
})

describe('mutationIdFor', () => {
  const published = withMutationEcho(change, echo)

  test("gives the id to a connection opened with the writer's session", () => {
    expect(mutationIdFor(published, 'session-ines-tab')).toBe('m-rename-studio-vidal')
  })

  test('gives nothing to another session, a visitor, or an event carrying no echo', () => {
    expect(mutationIdFor(published, 'session-ines-tablet')).toBeUndefined()
    expect(mutationIdFor(published, undefined)).toBeUndefined()
    expect(mutationIdFor(change, 'session-ines-tab')).toBeUndefined()
  })

  test('survives the spreads a subscription makes before it judges the event', () => {
    expect(mutationIdFor({ ...published }, 'session-ines-tab')).toBe('m-rename-studio-vidal')
  })
})
