/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { GRACEFUL_STOP_TIMEOUT_MS, stopServerGracefully } from './server'
import type { ChildProcess } from 'node:child_process'

/**
 * A child that answers SIGTERM as told and always dies of SIGKILL. It has no
 * PID, so no real process is ever signalled.
 */
const fakeChild = (onTerm: (exit: (code: number) => void) => void) => {
  const signals: string[] = []
  const child = Object.assign(new EventEmitter(), {
    pid: undefined,
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    kill: (signal: NodeJS.Signals): boolean => {
      signals.push(signal)
      if (signal === 'SIGKILL') {
        child.signalCode = 'SIGKILL'
        child.emit('exit', null, 'SIGKILL')
      } else {
        onTerm((code) => {
          child.exitCode = code
          child.emit('exit', code, null)
        })
      }
      return true
    },
  })
  return { child: child as unknown as ChildProcess, signals }
}

describe('stopServerGracefully', () => {
  test('resolves on the exit itself, and sends nothing but SIGTERM', async () => {
    const state = { closed: false }
    const { child, signals } = fakeChild((exit) => {
      setTimeout(() => {
        state.closed = true
        exit(0)
      }, 20)
    })

    await stopServerGracefully(child)

    expect(state.closed).toBe(true)
    expect(signals).toEqual(['SIGTERM'])
  })

  test('throws when the server had to be killed, and says so', async () => {
    const { child, signals } = fakeChild(() => {})

    await expect(stopServerGracefully(child, 20)).rejects.toThrow(
      /did not exit within 20ms after SIGTERM.*killed/
    )
    expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
  })

  test('throws when the server gave up its own shutdown (its watchdog exits 1)', async () => {
    const { child } = fakeChild((exit) => exit(1))

    await expect(stopServerGracefully(child)).rejects.toThrow(/exit code 1/)
  })

  test('a server already gone is left alone, however it went', async () => {
    const { child, signals } = fakeChild(() => {})
    child.kill('SIGKILL')

    await stopServerGracefully(child)

    expect(signals).toEqual(['SIGKILL'])
  })

  test('outlasts the product’s own shutdown watchdog, so the server ends first', async () => {
    const lifecycle = await readFile(
      join(import.meta.dir, '../../src/infrastructure/server/lifecycle.ts'),
      'utf-8'
    )
    const watchdog = /SHUTDOWN_WATCHDOG_MS = ([\d_]+)/.exec(lifecycle)?.[1]?.replaceAll('_', '')

    expect(Number(watchdog)).toBeGreaterThan(0)
    expect(GRACEFUL_STOP_TIMEOUT_MS).toBeGreaterThan(Number(watchdog))
  })
})
