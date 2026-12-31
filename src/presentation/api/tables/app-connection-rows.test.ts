/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { replayOf, sinceOf } from './app-connection-rows'

/** Channels that answer every replay with `answer`, counting what they were asked. */
const channelsAnswering = (answer: readonly Readonly<Record<string, unknown>>[] | 'stale') => {
  const asked: { appId: string; table: string; since: number }[] = []
  return {
    asked,
    channels: {
      tableChangesSince: (appId: string, table: string, since: number) => {
        asked.push({ appId, table, since })
        return answer
      },
    },
  }
}

describe('what a first opening replays', () => {
  test('a reconnect names no moment, and replays nothing', () => {
    const { asked, channels } = channelsAnswering('stale')
    expect(replayOf(channels, { appId: 'a', table: 'jobs' }, undefined)).toEqual([])
    expect(asked).toEqual([])
    expect(sinceOf(undefined)).toBeUndefined()
    expect(sinceOf('soon')).toBeUndefined()
  })

  test('a first opening is sent what the channels kept for its table since its reads began', () => {
    const kept = [{ type: 'change', table: 'jobs', recordId: '1' }]
    const { asked, channels } = channelsAnswering(kept)
    expect(replayOf(channels, { appId: 'a', table: 'jobs' }, 1_700_000_000_000)).toBe(kept)
    expect(asked).toEqual([{ appId: 'a', table: 'jobs', since: 1_700_000_000_000 }])
    expect(sinceOf('1700000000000')).toBe(1_700_000_000_000)
  })

  test('a page the channels call stale reads its tables again', () => {
    const { channels } = channelsAnswering('stale')
    expect(replayOf(channels, { appId: 'a', table: 'jobs' }, 1)).toBe('stale')
  })
})
