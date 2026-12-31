/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { requestReload } from './reload-request'

/** This very process stands for the server: it counts the signals it receives. */
const state: { dir: string; signals: number; onSignal: () => void } = {
  dir: '',
  signals: 0,
  onSignal: () => undefined,
}

const statusPath = (): string => join(state.dir, 'status.json')

const status = (over: object): Promise<number> =>
  Bun.write(
    statusPath(),
    JSON.stringify({
      ...{ seq: 1, state: 'serving', pid: process.pid, port: 1, configHash: '' },
      ...{ configPath: '/app/app.yaml', updatedAt: new Date().toISOString() },
      ...over,
    })
  )

const counted = (): void => {
  state.signals += 1
  state.onSignal()
}

const listening = () =>
  Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data: () => undefined } })

const lockOn = (port: number, configPath = '/app/app.yaml') => ({
  ...{ pid: process.pid, port, configHash: '', configPath },
})

/** The record of a reload that began at `began` and took `durationMs`. */
const reloaded = (began: number, durationMs: number, outcome = 'success') => ({
  ...{ at: new Date(began + durationMs).toISOString(), durationMs, outcome, findings: [] },
})

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-reload-request-unit-'))
  state.signals = 0
  state.onSignal = () => undefined
  process.on('SIGUSR1', counted)
})

afterEach(async () => {
  process.off('SIGUSR1', counted)
  await rm(state.dir, { recursive: true, force: true })
})

describe('requestReload', () => {
  test('signals the server once and answers the verdict it published since', async () => {
    const listener = listening()
    await status({ lastReload: reloaded(Date.now() - 5000, 1) })
    const seen: number[] = []
    // Begun the very millisecond the signal came: the narrowest that still counts.
    state.onSignal = () => void status({ seq: 2, lastReload: reloaded(Date.now(), 7) })
    const answer = await requestReload(lockOn(listener.port), {
      statusPath: statusPath(),
      timeoutMs: 10_000,
      beforeSignal: async () => void seen.push(state.signals),
    })
    listener.stop(true)
    expect(answer).toMatchObject({
      _tag: 'Verdict',
      status: { seq: 2, lastReload: { durationMs: 7 } },
    })
    expect([seen, state.signals]).toEqual([[0], 1])
  })

  for (const outcome of ['success', 'kept']) {
    test(`goes on waiting past the end of a reload already under way when it asked (${outcome})`, async () => {
      const listener = listening()
      await status({})
      const under = { way: Date.now() - 1 }
      const own = { began: 0 }
      state.onSignal = () => {
        // The one under way ends first, long after the signal's own instant.
        void status({ seq: 2, lastReload: reloaded(under.way, 6000, outcome) }).then(async () => {
          await Bun.sleep(250)
          own.began = Date.now()
          await status({ seq: 3, state: 'rejected', lastReload: reloaded(own.began, 3, 'kept') })
        })
      }
      const answer = await requestReload(lockOn(listener.port), {
        statusPath: statusPath(),
        timeoutMs: 10_000,
      })
      listener.stop(true)
      // Neither record names the files it read, as beside a server of 0.52.0 or older.
      expect(answer).toMatchObject({
        _tag: 'Verdict',
        status: { seq: 3, lastReload: reloaded(own.began, 3, 'kept') },
      })
    })
  }

  test('says so when the only verdict since is of a reload that began before it asked', async () => {
    const listener = listening()
    await status({})
    const under = { way: Date.now() - 1 }
    state.onSignal = () => void status({ seq: 2, lastReload: reloaded(under.way, 6000) })
    const answer = await requestReload(lockOn(listener.port), {
      statusPath: statusPath(),
      timeoutMs: 300,
    })
    listener.stop(true)
    expect(answer).toEqual({ _tag: 'NoVerdict' })
  })

  test('says so when no verdict comes in time, a verdict from before not being one', async () => {
    const listener = listening()
    await status({ lastReload: reloaded(Date.now(), 1) })
    const answer = await requestReload(lockOn(listener.port), {
      statusPath: statusPath(),
      timeoutMs: 50,
    })
    listener.stop(true)
    expect(answer).toEqual({ _tag: 'NoVerdict' })
  })

  test('never signals a process that serves nothing, or one started from no file', async () => {
    const listener = listening()
    const { port } = listener
    const asked = { statusPath: statusPath(), timeoutMs: 50 }
    expect(await requestReload(lockOn(port, ''), asked)).toEqual({ _tag: 'NoConfig' })
    listener.stop(true)
    expect(await requestReload(lockOn(port), asked)).toEqual({ _tag: 'Silent' })
    // A signal is delivered on a later turn: one sent would have been counted by then.
    await Bun.sleep(20)
    expect(state.signals).toBe(0)
  })
})
