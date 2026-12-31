/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { detachPageFromServer, isOnServer, parkingUrlFor } from './page-detach'
import type { DetachablePage } from './page-detach'

const OLD = 'http://127.0.0.1:40001'
const NEXT = 'http://127.0.0.1:40002'

/** A page whose `goto` replays scripted outcomes: a URL it lands on, or an error. */
const fakePage = (
  initialUrl: string,
  outcomes: ReadonlyArray<{ readonly landsOn: string; readonly error?: string }>
) => {
  const state = { url: initialUrl, calls: [] as string[] }
  const page: DetachablePage = {
    url: () => state.url,
    isClosed: () => false,
    goto: async (url) => {
      const outcome = outcomes[state.calls.length] ?? { landsOn: url }
      state.calls.push(url)
      state.url = outcome.landsOn
      if (outcome.error !== undefined) throw new Error(outcome.error)
    },
  }
  return { page, state }
}

describe('isOnServer', () => {
  test('matches on origin, so the port tells two servers apart', () => {
    expect(isOnServer(`${OLD}/_admin/design-system/voice`, OLD)).toBe(true)
    expect(isOnServer('http://127.0.0.1:40002/_admin', OLD)).toBe(false)
  })

  test('is false for a blank page, an error page and an unset server', () => {
    expect(isOnServer('about:blank', OLD)).toBe(false)
    expect(isOnServer('chrome-error://chromewebdata/', OLD)).toBe(false)
    expect(isOnServer(`${OLD}/`, '')).toBe(false)
  })
})

describe('parkingUrlFor', () => {
  test('is the replacement server health document when one is up', () => {
    expect(parkingUrlFor(NEXT)).toBe(`${NEXT}/api/health`)
    expect(parkingUrlFor(`${NEXT}/`)).toBe(`${NEXT}/api/health`)
  })

  test('falls back to about:blank when there is no replacement yet', () => {
    expect(parkingUrlFor(undefined)).toBe('about:blank')
    expect(parkingUrlFor('')).toBe('about:blank')
  })
})

describe('detachPageFromServer', () => {
  test('parks the page on the replacement server, keeping a real origin', async () => {
    const { page, state } = fakePage(`${OLD}/_admin`, [])
    expect(await detachPageFromServer(page, OLD, parkingUrlFor(NEXT))).toBe(true)
    expect(state.calls).toEqual([`${NEXT}/api/health`])
  })

  test('refuses to park the page on the server it is leaving', async () => {
    const { page, state } = fakePage(`${OLD}/_admin`, [])
    await expect(detachPageFromServer(page, OLD, parkingUrlFor(OLD))).rejects.toThrow(
      /that is the server being left/
    )
    expect(state.calls).toEqual([])
  })

  test('moves a page showing the outgoing server to about:blank', async () => {
    const { page, state } = fakePage(`${OLD}/_admin`, [])
    expect(await detachPageFromServer(page, OLD)).toBe(true)
    expect(state.calls).toEqual(['about:blank'])
    expect(state.url).toBe('about:blank')
  })

  test('leaves a page that is not on the outgoing server alone', async () => {
    for (const url of ['about:blank', 'http://127.0.0.1:40002/_admin']) {
      const { page, state } = fakePage(url, [])
      expect(await detachPageFromServer(page, OLD)).toBe(false)
      expect(state.calls).toEqual([])
    }
  })

  test('tries again when the old document navigated itself and won the race', async () => {
    // The old document reloads in the same instant: our move is aborted and
    // the page is still on the outgoing server, so it is moved again.
    const { page, state } = fakePage(`${OLD}/_admin`, [
      { landsOn: `${OLD}/_admin`, error: 'net::ERR_ABORTED' },
    ])
    expect(await detachPageFromServer(page, OLD)).toBe(true)
    expect(state.calls).toEqual(['about:blank', 'about:blank'])
  })

  test('counts an aborted move as done when the page has left the server anyway', async () => {
    const { page, state } = fakePage(`${OLD}/_admin`, [
      { landsOn: 'chrome-error://chromewebdata/', error: 'net::ERR_ABORTED' },
    ])
    expect(await detachPageFromServer(page, OLD)).toBe(true)
    expect(state.calls).toHaveLength(1)
  })

  test('throws, naming the server, when the page never leaves it', async () => {
    const stuck = { landsOn: `${OLD}/_admin`, error: 'net::ERR_ABORTED' }
    const { page } = fakePage(`${OLD}/_admin`, [stuck, stuck, stuck])
    await expect(detachPageFromServer(page, OLD)).rejects.toThrow(
      /Could not move the page off http:\/\/127\.0\.0\.1:40001/
    )
  })
})
