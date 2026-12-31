/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { connectPerson, isPersonOnline, onlinePeopleOf } from './app-connections'
import { installRealtimeHub } from './current-realtime-hub'
import { makeRealtimeHubState } from './realtime-hub-live'

/** Each test runs against its own server hub, as each server boot does. */
const hub: { uninstall: () => void } = { uninstall: () => undefined }

beforeEach(() => {
  hub.uninstall = installRealtimeHub(makeRealtimeHubState())
})

afterEach(() => {
  hub.uninstall()
})

describe('app connections', () => {
  test('a person is online from her first connection until her last closes', () => {
    expect(isPersonOnline('studio', 'theo')).toBe(false)
    const first = connectPerson('studio', 'theo')
    const second = connectPerson('studio', 'theo')
    expect(first.first).toBe(true)
    expect(second.first).toBe(false)
    expect(second.disconnect()).toBe(false)
    // Counted out once: a second disconnect of the same connection changes nothing.
    expect(second.disconnect()).toBe(false)
    expect(isPersonOnline('studio', 'theo')).toBe(true)
    expect(first.disconnect()).toBe(true)
    expect(isPersonOnline('studio', 'theo')).toBe(false)
  })

  test('two apps in one process never share a person', () => {
    connectPerson('studio', 'lea')
    expect(isPersonOnline('atelier', 'lea')).toBe(false)
  })

  test("lists an app's online people only, and no one once they have left", () => {
    const people = [
      connectPerson('gallery', 'mia'),
      connectPerson('gallery', 'noe'),
      connectPerson('gallery-annex', 'zoe'),
    ]
    expect([...onlinePeopleOf('gallery')].toSorted()).toEqual(['mia', 'noe'])
    people.forEach((person) => person.disconnect())
    expect(onlinePeopleOf('gallery')).toEqual([])
  })
})
