/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, test } from 'bun:test'
import { awaitCliServerReady, readListenerState } from './cli-server-readiness'
import type { ChildProcess } from 'node:child_process'

describe('readListenerState', () => {
  test('reads the port from the real listening line', () => {
    expect(readListenerState('[server] listening on http://127.0.0.1:41234\n')).toEqual({
      servingPort: 41_234,
      servingHost: '127.0.0.1',
      holding: false,
    })
  })

  test('accepts the journal prefixes a log format puts in front of the record', () => {
    const line = '[2026-10-19T06:00:00.000Z] [INFO] [server] listening on http://localhost:3000'
    expect(readListenerState(line).servingPort).toBe(3000)
  })

  test('ignores an unrelated URL printed earlier in the boot', () => {
    const output = [
      '[ai] provider ollama at http://localhost:11434',
      '  → http://127.0.0.1:5123',
      '[server] listening on http://127.0.0.1:5123',
    ].join('\n')
    expect(readListenerState(output).servingPort).toBe(5123)
  })

  test('a degraded holding line is never a serving port', () => {
    const output = '[server] listening on http://127.0.0.1:3000 (degraded: database unreachable)\n'
    expect(readListenerState(output)).toEqual({
      servingPort: null,
      servingHost: null,
      holding: true,
    })
  })

  test('after a recovery, the LAST real announcement wins — even on another port', () => {
    const output = [
      '[server] listening on http://127.0.0.1:3000 (degraded: database unreachable)',
      '[server] Port 3000 in use; using an OS-assigned port (see URL below).',
      '  → http://127.0.0.1:52001',
      '[server] listening on http://127.0.0.1:52001',
    ].join('\n')
    expect(readListenerState(output)).toEqual({
      servingPort: 52_001,
      servingHost: '127.0.0.1',
      holding: false,
    })
  })

  test('falls back to the banner URL only when no listening record exists', () => {
    expect(readListenerState('  → http://localhost:3000\n  → Admin console: x').servingPort).toBe(
      3000
    )
    expect(readListenerState('see http://localhost:3000 for docs').servingPort).toBeNull()
  })

  test('nothing announced yet', () => {
    expect(readListenerState('')).toEqual({
      servingPort: null,
      servingHost: null,
      holding: false,
    })
  })
})

/** A child stand-in: alive until `exitCode` is set. */
const fakeChild = (): ChildProcess =>
  Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    pid: 4242,
  }) as unknown as ChildProcess

describe('awaitCliServerReady', () => {
  const servers: ReturnType<typeof Bun.serve>[] = []

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.stop(true)))
  })

  /** A listener whose `/api/health` answers `status()` at the time of the call. */
  const listen = (status: () => number): number => {
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => new Response('x', { status: status() }),
    })
    servers.push(server)
    return server.port as number
  }

  test('resolves with the announced port once /api/health answers', async () => {
    const port = listen(() => 200)
    const ready = await awaitCliServerReady({
      child: fakeChild(),
      output: () => `[server] listening on http://127.0.0.1:${port}\n`,
      host: '127.0.0.1',
      timeoutMs: 2000,
    })
    expect(ready).toBe(port)
  })

  test('a server stuck in holding mode fails loudly, naming the mode and carrying the output', async () => {
    const port = listen(() => 503)
    const output = `[server] listening on http://127.0.0.1:${port} (degraded: database unreachable)\n`
    const promise = awaitCliServerReady({
      child: fakeChild(),
      output: () => output,
      host: '127.0.0.1',
      timeoutMs: 400,
      pollMs: 20,
    })
    await expect(promise).rejects.toThrow(/degraded holding mode/)
    await expect(promise).rejects.toThrow(output.trim())
  })

  test('a real announcement answering 503 is not ready', async () => {
    // The 503 is answered in-process, not over a socket: with a real listener the probe
    // would race the 300 ms budget on a loaded machine and could time out before the
    // 503 arrives. An injected answer resolves on the first poll, whatever the load, so
    // the only way this test can fail is the readiness code reading a 503 as ready.
    const calls: { readonly url: string; readonly redirect: RequestRedirect | undefined }[] = []
    const answer503 = async (url: string, init: RequestInit): Promise<Response> => {
      calls.push({ url, redirect: init.redirect })
      return new Response('x', { status: 503 })
    }
    await expect(
      awaitCliServerReady({
        child: fakeChild(),
        output: () => '[server] listening on http://127.0.0.1:41234\n',
        host: '127.0.0.1',
        timeoutMs: 300,
        pollMs: 20,
        fetch: answer503,
      })
    ).rejects.toThrow(/port 41234: GET \/api\/health answered 503/)
    expect(calls.length).toBeGreaterThan(0)
    expect(calls[0]).toEqual({ url: 'http://127.0.0.1:41234/api/health', redirect: 'manual' })
  })

  test('waits through a holding phase and follows the recovered port', async () => {
    const holdingPort = listen(() => 503)
    const realPort = listen(() => 200)
    const lines = [
      `[server] listening on http://127.0.0.1:${holdingPort} (degraded: database unreachable)`,
    ]
    setTimeout(() => lines.push(`[server] listening on http://127.0.0.1:${realPort}`), 150)
    const ready = await awaitCliServerReady({
      child: fakeChild(),
      output: () => lines.join('\n'),
      host: '127.0.0.1',
      timeoutMs: 2000,
      pollMs: 20,
    })
    expect(ready).toBe(realPort)
  })

  test('a child that exits first rejects with its output, without waiting out the budget', async () => {
    const child = fakeChild()
    Object.assign(child, { exitCode: 1 })
    const startedAt = Date.now()
    await expect(
      awaitCliServerReady({
        child,
        output: () => 'Error: boom',
        host: '127.0.0.1',
        timeoutMs: 5000,
      })
    ).rejects.toThrow(/exited \(code 1.*Error: boom/s)
    expect(Date.now() - startedAt).toBeLessThan(1000)
  })
})
