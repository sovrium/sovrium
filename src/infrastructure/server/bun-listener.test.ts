/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { Hono } from 'hono'
import {
  selfRequestHandlerFor,
  createStopEffect,
  hasMalformedHost,
  runGraceLeft,
  withBindAddressUrl,
} from '@/infrastructure/server/bun-listener'
import {
  installSelfRequestHandler,
  makeSelfRequestSlot,
  sendToSelf,
} from '@/infrastructure/server/self-request-handler'
import type { DomainRuntime } from '@/infrastructure/server/domain-runtime'

/**
 * A stop recorder standing in for the socket and the domain runtime. Both
 * calls are recorded because the telemetry assertion below needs a positive
 * control: "the telemetry shutdown was not called" is satisfied just as well
 * by a stop sequence that did nothing at all.
 */
const fakeStop = (): {
  readonly server: ReturnType<typeof Bun.serve>
  readonly runtime: DomainRuntime
  readonly calls: string[]
} => {
  const calls: string[] = []
  return {
    server: {
      stop: (force?: boolean) => {
        calls.push(force === true ? 'server.stop(force)' : 'server.stop()')
        return Promise.resolve()
      },
    } as unknown as ReturnType<typeof Bun.serve>,
    runtime: {
      dispose: () => {
        calls.push('runtime.dispose')
        return Promise.resolve()
      },
    } as unknown as DomainRuntime,
    calls,
  }
}

/**
 * The stop sequence, and the ORDER it runs in.
 *
 * Four steps whose order is a documented contract: drain the socket, force it
 * closed, release the domain runtime's layer scope, then flush and close the
 * telemetry runtime. Each ordering constraint is load-bearing —
 * `runtime.dispose()` after the close because in-flight requests are running
 * against those services, and the telemetry flush last so anything logged
 * during teardown still has somewhere to go.
 *
 * The telemetry step is the one worth a unit test, because it is the one that
 * is not about this server. `shutdownTelemetry()` is `disposeObsRuntime()`,
 * which does `runtimes.delete('full')` on a MODULE-LEVEL map, and
 * `activeRuntime()` is `runtimes.get('full') ?? bootstrapRuntime()` with no
 * lazy re-creation. So the call is one-way for the whole process: after it,
 * every log, metric and trace falls back to the stdout-only bootstrap runtime
 * and nothing is exported again.
 *
 * That is only safe because every stop belongs to a listener that really bound.
 * A stop happening BEFORE the real listener has bound (say, a throwaway server
 * per rendered page) would take OTLP export down for the lifetime of the
 * process — silently, since `initObsRuntime()` is `void`-ed in
 * `telemetry-sink.ts`, so the only symptom is a backend that receives nothing.
 * Rendering binds no listener (`render-app.ts`), so there is no such stop to
 * guard against and the step is unconditional.
 *
 * No E2E assertion reaches any of this: it is a module-level side effect in a
 * process the spec suite shares, and the damage is the ABSENCE of export. Hence
 * a unit test, with the shutdown injected rather than mocked —
 * `mock.module()` contaminates Bun's module cache process-wide (CLAUDE.md).
 */
describe('createStopEffect — the four steps, in order', () => {
  test('a stop flushes and closes the telemetry runtime', async () => {
    const { server, runtime, calls } = fakeStop()
    const telemetry: string[] = []

    await Effect.runPromise(
      createStopEffect(server, runtime, {
        telemetryShutdown: () => {
          telemetry.push('shutdown')
          return Promise.resolve()
        },
      })
    )

    expect(telemetry).toEqual(['shutdown'])
    // The positive control: "telemetry was reached" means nothing unless the
    // rest of the sequence provably ran too.
    expect(calls).toEqual(['server.stop()', 'server.stop(force)', 'runtime.dispose'])
  })

  test('the runtime is disposed after the socket is closed, and telemetry after that', async () => {
    const { server, runtime, calls } = fakeStop()

    await Effect.runPromise(
      createStopEffect(server, runtime, {
        telemetryShutdown: () => {
          calls.push('telemetry.shutdown')
          return Promise.resolve()
        },
      })
    )

    // One timeline rather than three separate assertions, because every
    // adjacency here is part of the contract — a reordering that keeps all four
    // calls present is exactly the regression this pins.
    expect(calls).toEqual([
      'server.stop()',
      'server.stop(force)',
      'runtime.dispose',
      'telemetry.shutdown',
    ])
  })
})

describe('createStopEffect — the close of its own runs', () => {
  test('closes its own runs once the socket is closed and before the runtime is released', async () => {
    const { server, runtime, calls } = fakeStop()
    const graces: number[] = []

    await Effect.runPromise(
      createStopEffect(server, runtime, {
        telemetryShutdown: () => Promise.resolve(),
        closeOwnRuns: (graceMs) =>
          Effect.sync(() => {
            graces.push(graceMs)
            calls.push('close own runs')
          }),
      })
    )

    expect(calls).toEqual([
      'server.stop()',
      'server.stop(force)',
      'close own runs',
      'runtime.dispose',
    ])
    // A run still executing gets a short grace, never more than
    // BACKGROUND_RUN_GRACE_MS: closing it needs the rest of the stop.
    expect(graces[0]).toBeLessThanOrEqual(150)
  })

  test('the grace of the runs counts from the stop’s start: a drain that used it leaves none', async () => {
    const { server, runtime } = fakeStop()
    // A connection that never closes on its own: the drain waits its whole 150 ms.
    const lingering = {
      stop: (force?: boolean) => (force === true ? server.stop(true) : new Promise<void>(() => {})),
    } as unknown as ReturnType<typeof Bun.serve>
    const graces: number[] = []

    await Effect.runPromise(
      createStopEffect(lingering, runtime, {
        telemetryShutdown: () => Promise.resolve(),
        closeOwnRuns: (graceMs) => Effect.sync(() => void graces.push(graceMs)),
      })
    )

    // The runs ran through the drain: interrupted at once, so their close has
    // the rest of the shutdown watchdog to land.
    expect(graces[0]).toBeLessThanOrEqual(5)
    expect(runGraceLeft(0)).toBe(150)
    expect(runGraceLeft(100)).toBe(50)
    expect(runGraceLeft(400)).toBe(0)
  })

  test('a close that fails is logged and the stop still releases the runtime', async () => {
    const { server, runtime, calls } = fakeStop()
    const logged: string[] = []

    await Effect.runPromise(
      createStopEffect(server, runtime, {
        telemetryShutdown: () => Promise.resolve(),
        logFailure: (message) => {
          logged.push(message)
        },
        closeOwnRuns: () => Effect.fail('the database went away'),
      })
    )

    expect(logged).toEqual(["[server] this server's runs were not closed"])
    expect(calls.at(-1)).toBe('runtime.dispose')
  })
})

/**
 * The telemetry flush FAILING, which is the one path with no other witness.
 *
 * The rejection is absorbed on purpose — the socket is closed and the runtime
 * released by the time it happens, so failing would only keep a process alive
 * because its telemetry backend was unreachable. Standing rule E6 is about the
 * other half: absorbed is not the same as silent, and this failure is the one
 * nobody else can report, because the subsystem that died is the one that ships
 * logs. Nothing downstream sees it; the log line is the whole of the evidence.
 *
 * Both assertions are load-bearing and neither implies the other. A "fix" that
 * lets the rejection through satisfies the log assertion and breaks the stop; a
 * revert to `.catch(() => {})` satisfies the completion assertion and breaks the
 * log. The sink is injected for the same reason the shutdown is —
 * `mock.module()` contaminates Bun's module cache process-wide (CLAUDE.md).
 */
describe('createStopEffect — a telemetry flush that fails', () => {
  test('is logged with its cause, and does not stop the stop', async () => {
    const { server, runtime, calls } = fakeStop()
    const failure = new Error('OTLP exporter unreachable')
    const logged: { readonly message: string; readonly cause: unknown }[] = []

    await Effect.runPromise(
      createStopEffect(server, runtime, {
        telemetryShutdown: () => {
          calls.push('telemetry.shutdown')
          return Promise.reject(failure)
        },
        logFailure: (message, cause) => {
          logged.push({ message, cause })
        },
      })
    )

    // Logged: the message names the subsystem, and the CAUSE is the rejection
    // itself rather than a stringified wrapper — a wrapper alone names the
    // operation and never the reason.
    expect(logged).toHaveLength(1)
    expect(logged[0]?.message).toBe('[server] the telemetry runtime did not flush cleanly')
    expect(logged[0]?.cause).toBe(failure)

    // Completed: `runPromise` resolving above is already half of it. This is the
    // other half — the flush was genuinely reached and genuinely rejected, so
    // the stop ran THROUGH the failure rather than around it.
    expect(calls).toEqual([
      'server.stop()',
      'server.stop(force)',
      'runtime.dispose',
      'telemetry.shutdown',
    ])
  })

  test('a flush that succeeds logs nothing', async () => {
    const { server, runtime } = fakeStop()
    const logged: unknown[] = []

    await Effect.runPromise(
      createStopEffect(server, runtime, {
        telemetryShutdown: () => Promise.resolve(),
        logFailure: (message, cause) => {
          logged.push({ message, cause })
        },
      })
    )

    // The negative control: "a failure is logged" is worth nothing beside a
    // sink that fires on every stop regardless.
    expect(logged).toEqual([])
  })
})

const withHost = (host: string): Request =>
  new Request('http://localhost/', { headers: { Host: host } })

describe('hasMalformedHost', () => {
  test('a host name, with or without a port, is not malformed', () => {
    expect(hasMalformedHost(withHost('app.example.com'))).toBe(false)
    expect(hasMalformedHost(withHost('localhost:3000'))).toBe(false)
    expect(hasMalformedHost(withHost('[::1]:3000'))).toBe(false)
    expect(hasMalformedHost(withHost('app.example.com.'))).toBe(false)
    expect(hasMalformedHost(withHost('localhost:1'))).toBe(false)
    expect(hasMalformedHost(withHost('localhost:65535'))).toBe(false)
  })

  test.each([
    ['a port above 65535', 'x:99999'],
    ['the first port out of range', 'x:65536'],
    ['port 0', 'x:0'],
    ['an empty port', 'x:'],
    ['a non-numeric port', 'x:abc'],
    ['a negative port', 'x:-1'],
    ['an IPv6 literal with a port above 65535', '[::1]:99999'],
  ])('a Host with %s is malformed', (_label, host) => {
    // Bun builds `request.url` from the Host verbatim: most of these leave a URL no
    // parser reads, and port 0 and an empty port name no address a client could reach.
    expect(hasMalformedHost(withHost(host))).toBe(true)
  })

  test('a Host carrying a path, userinfo or markup is malformed', () => {
    expect(hasMalformedHost(withHost('evil.example/admin'))).toBe(true)
    expect(hasMalformedHost(withHost('intruder@evil.example'))).toBe(true)
    expect(hasMalformedHost(withHost('evil.example/<img src=x onerror=alert(1)>'))).toBe(true)
  })

  test('a comma-joined list is malformed even when its first entry is a host', () => {
    // Bun hands the handler a RELATIVE url for this Host, so Hono misreads the path.
    expect(hasMalformedHost(withHost('app.example.com,evil.example/x'))).toBe(true)
    expect(hasMalformedHost(withHost('app.example.com, other.example'))).toBe(true)
  })

  test('a request with no Host is left to the handler', () => {
    // A constructed Request carries no Host header of its own.
    expect(hasMalformedHost(new Request('http://localhost/'))).toBe(false)
  })
})

describe('the handler a request to the app own origin meets', () => {
  test('refuses a malformed Host a step set, as the listener refuses an outside one', async () => {
    let reached = 0
    const app = new Hono().all('*', (c) => {
      reached += 1
      return c.text('ok')
    })
    const slot = makeSelfRequestSlot()
    installSelfRequestHandler(slot, selfRequestHandlerFor(app, 1024))
    const url = new URL('https://app.invalid/hook')
    const refused = await sendToSelf(
      slot,
      url,
      { headers: { Host: 'app.invalid/admin' } },
      { callDepth: 1 }
    )
    expect(refused.status).toBe(400)
    expect(reached).toBe(0)
    const served = await sendToSelf(
      slot,
      url,
      { headers: { Host: 'app.invalid' } },
      { callDepth: 1 }
    )
    expect(served.status).toBe(200)
    expect(reached).toBe(1)
  })
})

describe('withBindAddressUrl', () => {
  test('rebuilds a request with no Host on the bound address, path and query kept', () => {
    const rebuilt = withBindAddressUrl(new Request('http://ignored.test/robots.txt?x=1'), {
      hostname: '127.0.0.1',
      port: 4321,
    })
    expect(rebuilt.url).toBe('http://127.0.0.1:4321/robots.txt?x=1')
  })

  test('brackets an IPv6 bind address', () => {
    const rebuilt = withBindAddressUrl(new Request('http://ignored.test/'), {
      hostname: '::1',
      port: 8080,
    })
    expect(rebuilt.url).toBe('http://[::1]:8080/')
  })

  test('keeps a request that carries a Host, and its method', () => {
    const request = new Request('http://a.example/', { headers: { Host: 'a.example' } })
    expect(withBindAddressUrl(request, { hostname: '0.0.0.0', port: 1 })).toBe(request)
    const options = withBindAddressUrl(new Request('http://x.test/', { method: 'OPTIONS' }), {
      hostname: 'localhost',
      port: 3000,
    })
    expect(options.method).toBe('OPTIONS')
  })
})
