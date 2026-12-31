/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { FileTransfer, type TransferServer } from '@/application/ports/services/file-transfer'
import { FileTransferLive } from './file-transfer-live'

/** A listener on 127.0.0.1 that accepts every connection and never writes a byte. */
const silentServer = async () => {
  const sockets = new Set<Socket>()
  const server: Server = createServer((socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => undefined)
    socket.resume()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  return {
    port: (server.address() as AddressInfo).port,
    open: () => sockets.size,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

type Silent = Awaited<ReturnType<typeof silentServer>>

const DEADLINE_MS = 600

const serverOf = (protocol: 'sftp' | 'ftp', port: number): TransferServer => ({
  connection: `silent-${protocol}`,
  protocol,
  host: '127.0.0.1',
  port,
  username: 'transfer',
  password: 'Silent-Server-4kP9wQ2',
  hostKeyFingerprint: 'SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk',
  tls: 'required',
})

const listOn = (server: TransferServer) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const transfer = yield* FileTransfer
      return yield* Effect.result(
        transfer.transfer(server, { kind: 'list', remote: '/', maxScanned: 10 }, DEADLINE_MS)
      )
    }).pipe(Effect.provide(FileTransferLive))
  )

const waitClosed = async (silent: Silent, withinMs: number): Promise<number> => {
  const started = Date.now()
  while (silent.open() > 0 && Date.now() - started < withinMs) {
    await Bun.sleep(20)
  }
  return silent.open()
}

describe('FileTransferLive: a server that accepts and never speaks', () => {
  const servers: Partial<Record<'sftp' | 'ftp', Silent>> = {}
  const previousHosts = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS']

  beforeAll(async () => {
    servers.sftp = await silentServer()
    servers.ftp = await silentServer()
    // The two loopback listeners, listed host by host as an operator would.
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS'] =
      `127.0.0.1:${String(servers.sftp.port)},127.0.0.1:${String(servers.ftp.port)}`
  })

  afterAll(async () => {
    if (previousHosts === undefined) delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS']
    else process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS'] = previousHosts
    await servers.sftp?.close()
    await servers.ftp?.close()
  })

  test.each(['sftp', 'ftp'] as const)(
    '%s: the step fails at its deadline and its socket is closed within one second more',
    async (protocol) => {
      const silent = servers[protocol] as Silent
      const started = Date.now()
      const result = await listOn(serverOf(protocol, silent.port))
      const elapsed = Date.now() - started

      expect(result._tag).toBe('Failure')
      if (result._tag !== 'Failure') return
      expect(result.failure.stage).toBe('timeout')
      expect(result.failure.message).toContain(`timed out after ${String(DEADLINE_MS)} ms`)
      expect(elapsed).toBeLessThan(DEADLINE_MS + 1000)
      expect(await waitClosed(silent, DEADLINE_MS + 1000 - elapsed)).toBe(0)
    }
  )
})
