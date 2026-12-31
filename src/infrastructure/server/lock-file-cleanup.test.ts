/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createLockFileCleanupController, type CleanupProcess } from './lock-file-cleanup'

/**
 * The signal handlers are unit-testable ONLY through the injected process
 * seam: registering on the real `process` would leave SIGTERM/SIGINT/SIGUSR1
 * handlers installed on the `bun test` runner for the rest of the suite.
 * `mock.module()` is banned repo-wide (process-global cache contamination),
 * so the controller takes its capabilities as a parameter instead.
 */

const makeHost = () => {
  const handlers = new Map<string, () => void>()
  // Every install is appended, so a re-registration that leaked a listener
  // shows up here as a duplicate entry even though the Map would hide it.
  const installedSignals: string[] = []

  const host: CleanupProcess = {
    on: (signal, handler) => {
      installedSignals.push(signal)
      handlers.set(signal, handler)
    },
  }

  return { host, handlers, installedSignals }
}

describe('createLockFileCleanupController', () => {
  test('installs SIGTERM, SIGINT, SIGUSR1 and SIGUSR2 exactly once across repeated registers', () => {
    const { host, installedSignals } = makeHost()
    const controller = createLockFileCleanupController(host)

    controller.register()
    controller.register()
    controller.register()

    expect(installedSignals).toEqual(['SIGTERM', 'SIGINT', 'SIGUSR1', 'SIGUSR2'])
  })

  test('does not accumulate listeners across many restart-class reloads', () => {
    const { host, installedSignals } = makeHost()
    const controller = createLockFileCleanupController(host)

    // The handlers are installed once, however many reloads run.
    Array.from({ length: 13 }).forEach(() => {
      controller.register()
    })

    expect(installedSignals).toHaveLength(4)
  })

  test('SIGUSR1 runs the reload request named LAST, read at signal time', () => {
    const { host, handlers } = makeHost()
    const controller = createLockFileCleanupController(host)
    const calls: string[] = []

    controller.register()
    controller.onReloadRequest(() => calls.push('first'))
    controller.onReloadRequest(() => calls.push('second'))
    handlers.get('SIGUSR1')?.()
    handlers.get('SIGUSR1')?.()

    expect(calls).toEqual(['second', 'second'])
  })

  test('SIGUSR1 does nothing when no reload path is held', () => {
    const { host, handlers } = makeHost()
    const controller = createLockFileCleanupController(host)

    controller.register()

    expect(() => handlers.get('SIGUSR1')?.()).not.toThrow()
  })

  test('a reload request that throws never escapes the signal handler', () => {
    const { host, handlers } = makeHost()
    const controller = createLockFileCleanupController(host)

    controller.register()
    controller.onReloadRequest(() => {
      throw new Error('boom')
    })

    expect(() => handlers.get('SIGUSR1')?.()).not.toThrow()
  })

  test('SIGTERM and SIGINT share one cleanup function reference', () => {
    const { host, handlers } = makeHost()
    const controller = createLockFileCleanupController(host)

    controller.register()

    expect(handlers.get('SIGTERM')).toBe(handlers.get('SIGINT'))
  })
})

describe('SIGUSR2', () => {
  test('runs the heap snapshot it was given, and never throws when it fails', async () => {
    const { host, handlers } = makeHost()
    const calls: string[] = []
    const controller = createLockFileCleanupController(host, async () => {
      calls.push('snapshot')
      throw new Error('disk full')
    })
    controller.register()

    expect(() => handlers.get('SIGUSR2')?.()).not.toThrow()
    await Bun.sleep(0)
    expect(calls).toEqual(['snapshot'])
  })
})
