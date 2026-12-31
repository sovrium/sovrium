/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spawn, type ChildProcess } from 'node:child_process'
import { createServer as createHttpServer } from 'node:http'
import { createServer, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import {
  awaitMockReady,
  listenOnLoopback,
  MockReadinessError,
  readinessDeadlineMs,
  type MockAnnouncement,
} from './mock-readiness'

/**
 * Two tests here start a real process and wait for it to end.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

/** A real child that never prints anything and never listens. */
function silentChild(): ChildProcess {
  const child = spawn('bun', ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  cleanups.push(() => child.kill('SIGKILL'))
  return child
}

const exited = (child: ChildProcess): Promise<void> =>
  new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve()
    else child.once('exit', () => resolve())
  })

/** A TCP listener on 127.0.0.1 that accepts and never answers: the stalled peer. */
async function stalledListener(): Promise<number> {
  const sockets: Socket[] = []
  const server: Server = createServer((socket) => void sockets.push(socket))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => {
    for (const socket of sockets) socket.destroy()
    server.close()
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no address')
  return address.port
}

describe('awaitMockReady', () => {
  test('a child that never announces is killed and the run fails with a sentence', async () => {
    const child = silentChild()
    const never = new Promise<MockAnnouncement | undefined>(() => {})
    const waiting = awaitMockReady({
      name: 'the AI mock',
      announced: never,
      requestedPort: 4100,
      isOurs: () => true,
      kill: () => child.kill(),
      deadlineMs: 300,
    })
    await expect(waiting).rejects.toThrow(
      new MockReadinessError('the AI mock did not answer on 127.0.0.1:4100 within 0.3 s')
    )
    await exited(child)
    expect(child.killed).toBe(true)
  })

  test('a port whose listener accepts and never answers ends at the deadline', async () => {
    const child = silentChild()
    const port = await stalledListener()
    const waiting = awaitMockReady({
      name: 'the AI mock',
      announced: Promise.resolve({ port, instanceId: 'ours' }),
      requestedPort: 0,
      isOurs: () => true,
      kill: () => child.kill(),
      deadlineMs: 600,
      probeTimeoutMs: 200,
    })
    await expect(waiting).rejects.toThrow(`did not answer on 127.0.0.1:${port} within 0.6 s`)
    await exited(child)
    expect(child.killed).toBe(true)
  })

  test('a stray answering for another instance is never taken as ours', async () => {
    const server = createHttpServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ status: 'ok', instanceId: 'stray' }))
    })
    await listenOnLoopback(server, 0, 'the stray')
    cleanups.push(() => server.close())
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no address')
    const kills: string[] = []
    const waiting = awaitMockReady({
      name: 'the AI mock',
      announced: Promise.resolve({ port: address.port, instanceId: 'ours' }),
      requestedPort: 0,
      isOurs: (body, announced) =>
        (body as { instanceId?: unknown }).instanceId === announced.instanceId,
      kill: () => kills.push('killed'),
      deadlineMs: 400,
    })
    await expect(waiting).rejects.toThrow(MockReadinessError)
    expect(kills).toEqual(['killed'])
  })

  test('our own answer resolves with the announcement', async () => {
    const server = createHttpServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ status: 'ok', instanceId: 'ours' }))
    })
    await listenOnLoopback(server, 0, 'the mock')
    cleanups.push(() => server.close())
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no address')
    const announced = { port: address.port, instanceId: 'ours' }
    const ready = await awaitMockReady({
      name: 'the AI mock',
      announced: Promise.resolve(announced),
      requestedPort: 0,
      isOurs: (body, a) => (body as { instanceId?: unknown }).instanceId === a.instanceId,
      kill: () => {
        throw new Error('must not be killed')
      },
      deadlineMs: 5000,
    })
    expect(ready).toEqual(announced)
  })

  test('a child that exits before announcing fails at once', async () => {
    const waiting = awaitMockReady({
      name: 'the AI mock',
      announced: Promise.resolve(undefined),
      requestedPort: 4100,
      isOurs: () => true,
      kill: () => {},
      deadlineMs: 5000,
    })
    await expect(waiting).rejects.toThrow('the AI mock exited before announcing its port')
  })
})

describe('listenOnLoopback', () => {
  test('rejects on a port another socket holds, instead of never settling', async () => {
    const port = await stalledListener()
    const second = createHttpServer()
    cleanups.push(() => second.close())
    await expect(listenOnLoopback(second, port, 'the webhook receiver')).rejects.toThrow(
      `the webhook receiver could not listen on 127.0.0.1:${port}`
    )
  })
})

describe('readinessDeadlineMs', () => {
  test('stretches with the load per core, floored at 1x and capped at 3x', () => {
    expect(readinessDeadlineMs(20_000, 2, 14)).toBe(20_000)
    expect(readinessDeadlineMs(20_000, 28, 14)).toBe(40_000)
    expect(readinessDeadlineMs(20_000, 100, 14)).toBe(60_000)
  })
})
