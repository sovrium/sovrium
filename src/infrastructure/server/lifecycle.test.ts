/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { createShutdownController, type ShutdownProcess } from './lifecycle'
import type { ServerInstance } from '@/application/ports/services/server-instance'

/**
 * The signal handlers are unit-testable ONLY through the injected process
 * seam: the real ones call `process.exit`, which inside `bun test` would end
 * the runner mid-suite. `mock.module()` is banned repo-wide (process-global
 * cache contamination), so the controller takes its capabilities as a
 * parameter instead.
 */

interface FakeTimer {
  readonly ms: number
  readonly handler: () => void
  unrefCalls: number
}

const makeHost = () => {
  const handlers = new Map<string, () => void>()
  const installedSignals: string[] = []
  const exits: number[] = []
  const timers: FakeTimer[] = []
  const stdinHandlers: Array<() => void> = []

  const host: ShutdownProcess = {
    on: (signal, handler) => {
      installedSignals.push(signal)
      handlers.set(signal, handler)
    },
    onStdinClose: (handler) => {
      stdinHandlers.push(handler)
    },
    exit: (code) => {
      exits.push(code)
    },
    schedule: (handler, ms) => {
      const timer: FakeTimer = { ms, handler, unrefCalls: 0 }
      timers.push(timer)
      return {
        unref: () => {
          timer.unrefCalls += 1
        },
      }
    },
  }

  return { host, handlers, installedSignals, exits, timers, stdinHandlers }
}

/** Minimal stand-in: the controller only ever reads `.stop`. */
const fakeServer = (stop: Effect.Effect<void>): ServerInstance =>
  ({ stop }) as unknown as ServerInstance

/** Let the `.then` continuations attached to the stop promise run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10))

describe('createShutdownController', () => {
  test('installs SIGINT and SIGTERM exactly once across repeated installs', async () => {
    const { host, installedSignals } = makeHost()
    const controller = createShutdownController(host)

    await Effect.runPromise(controller.install(fakeServer(Effect.void)))
    await Effect.runPromise(controller.install(fakeServer(Effect.void)))

    expect(installedSignals).toEqual(['SIGINT', 'SIGTERM'])
  })

  test('a second install swaps the server that gets stopped', async () => {
    const { host, handlers } = makeHost()
    const controller = createShutdownController(host)
    const stopped: string[] = []

    await Effect.runPromise(
      controller.install(
        fakeServer(
          Effect.sync(() => {
            stopped.push('first')
          })
        )
      )
    )
    await Effect.runPromise(
      controller.install(
        fakeServer(
          Effect.sync(() => {
            stopped.push('second')
          })
        )
      )
    )

    handlers.get('SIGTERM')?.()
    await settle()

    expect(stopped).toEqual(['second'])
  })

  test('exits 0 when the stop effect succeeds', async () => {
    const { host, handlers, exits, timers } = makeHost()
    const controller = createShutdownController(host)

    await Effect.runPromise(controller.install(fakeServer(Effect.void)))
    handlers.get('SIGTERM')?.()
    await settle()

    expect(exits).toEqual([0])
    // The watchdog must be unreferenced or it holds the loop open for its
    // full window after an already-clean stop.
    expect(timers).toHaveLength(1)
    expect(timers[0]?.ms).toBe(5000)
    expect(timers[0]?.unrefCalls).toBe(1)
  })

  test('exits 1 when the stop effect fails', async () => {
    const { host, handlers, exits } = makeHost()
    const controller = createShutdownController(host)

    await Effect.runPromise(
      controller.install(fakeServer(Effect.promise(() => Promise.reject(new Error('stop boom')))))
    )
    handlers.get('SIGTERM')?.()
    await settle()

    expect(exits).toEqual([1])
  })

  test('exits 1 when the watchdog fires before the stop resolves', async () => {
    const { host, handlers, exits, timers } = makeHost()
    const controller = createShutdownController(host)

    await Effect.runPromise(
      controller.install(fakeServer(Effect.promise(() => new Promise<void>(() => {}))))
    )
    handlers.get('SIGTERM')?.()
    await settle()
    expect(exits).toEqual([])

    timers[0]?.handler()
    expect(exits).toEqual([1])
  })

  test('a second signal exits 1 immediately, without waiting for the first stop', async () => {
    const { host, handlers, exits } = makeHost()
    const controller = createShutdownController(host)
    // Never resolves: the second signal must not be queued behind it.
    const controller1Stop = Effect.promise(() => new Promise<void>(() => {}))

    await Effect.runPromise(controller.install(fakeServer(controller1Stop)))

    handlers.get('SIGTERM')?.()
    await settle()
    expect(exits).toEqual([])

    handlers.get('SIGINT')?.()
    expect(exits).toEqual([1])
  })
})

describe('shutdown on stdin close', () => {
  const saved: string | undefined = process.env.SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE

  beforeEach(() => {
    delete process.env.SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE
  })

  afterEach(() => {
    if (saved === undefined) delete process.env.SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE
    else process.env.SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE = saved
  })

  test('registers no stdin handler unless the variable asks for one', async () => {
    // The control that matters most: a server launched under `nohup`, systemd
    // or a CI step already has stdin closed, so an unconditional handler would
    // stop it the instant it booted.
    const { host, stdinHandlers } = makeHost()
    await Effect.runPromise(createShutdownController(host).install(fakeServer(Effect.void)))

    expect(stdinHandlers).toHaveLength(0)
  })

  test('registers one under SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE=1, alongside the signals', async () => {
    process.env.SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE = '1'
    const { host, stdinHandlers, installedSignals } = makeHost()
    await Effect.runPromise(createShutdownController(host).install(fakeServer(Effect.void)))

    expect(stdinHandlers).toHaveLength(1)
    // ADDS a trigger; replaces nothing.
    expect(installedSignals).toEqual(['SIGINT', 'SIGTERM'])
  })

  test('any value other than 1 leaves the trigger off', async () => {
    process.env.SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE = 'true'
    const { host, stdinHandlers } = makeHost()
    await Effect.runPromise(createShutdownController(host).install(fakeServer(Effect.void)))

    expect(stdinHandlers).toHaveLength(0)
  })

  test('EOF runs the same graceful stop and exits 0', async () => {
    process.env.SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE = '1'
    const { host, stdinHandlers, exits, timers } = makeHost()
    const stopped: string[] = []

    await Effect.runPromise(
      createShutdownController(host).install(
        fakeServer(
          Effect.sync(() => {
            stopped.push('stopped')
          })
        )
      )
    )
    stdinHandlers[0]?.()
    await settle()

    // The SHARED stop ran — a handler that merely exited would satisfy the exit
    // code and leave the lock file behind for the next start to report as a
    // stale instance.
    expect(stopped).toEqual(['stopped'])
    expect(exits).toEqual([0])
    expect(timers).toHaveLength(1)
  })

  test('a duplicated EOF event stops once rather than exiting 1', async () => {
    // `end` and `close` can both fire for a single closure. Running the second
    // one through the "a second request is an order" guard would turn one
    // clean stop into an exit 1.
    process.env.SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE = '1'
    const { host, stdinHandlers, exits, timers } = makeHost()

    await Effect.runPromise(createShutdownController(host).install(fakeServer(Effect.void)))
    stdinHandlers[0]?.()
    stdinHandlers[0]?.()
    await settle()

    expect(exits).toEqual([0])
    expect(timers).toHaveLength(1)
  })

  test('a signal arriving after an EOF stop is still an order to exit now', async () => {
    process.env.SOVRIUM_SHUTDOWN_ON_STDIN_CLOSE = '1'
    const { host, stdinHandlers, handlers, exits } = makeHost()

    await Effect.runPromise(
      createShutdownController(host).install(
        fakeServer(Effect.promise(() => new Promise<void>(() => {})))
      )
    )
    stdinHandlers[0]?.()
    await settle()
    expect(exits).toEqual([])

    handlers.get('SIGTERM')?.()
    expect(exits).toEqual([1])
  })

  test('requestStop runs the same graceful stop and exits 0, once', async () => {
    const { host, exits, handlers } = makeHost()
    const controller = createShutdownController(host)
    const stopped: string[] = []
    await Effect.runPromise(
      controller.install(fakeServer(Effect.sync(() => void stopped.push('stopped'))))
    )

    controller.requestStop('idle for 30s')
    controller.requestStop('idle for 30s')
    await settle()

    expect(stopped).toEqual(['stopped'])
    expect(exits).toEqual([0])

    // A signal after an idle stop is the "second request is an order" path.
    handlers.get('SIGTERM')?.()
    expect(exits).toEqual([0, 1])
  })

  test('requestStop before anything is installed does nothing', async () => {
    const { host, exits } = makeHost()
    const controller = createShutdownController(host)

    controller.requestStop('idle for 30s')
    await settle()

    expect(exits).toEqual([])
  })
})
