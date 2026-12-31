/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A TCP relay a spec puts before a real PostgreSQL server: to take the database
 * away and bring it back, or to have the server tell another version than its own.
 */

import { connect, createServer, type Server, type Socket } from 'node:net'
import { Transform } from 'node:stream'

/** The database relay: not listening is a database that refuses; listening again is it coming back. */
export interface DatabaseRelay {
  readonly url: string
  readonly refuse: () => Promise<void>
  readonly accept: () => Promise<void>
  readonly close: () => Promise<void>
}

/** The version a {@link startDatabaseRelay} relay answers in place of the server's own: 14.12. */
export const POSTGRES_14 = '140012'

/** What precedes the version on the wire: one row, of one text column, of six bytes. */
const ROW_OF_SIX_BYTES = Buffer.from([0x44, 0, 0, 0, 16, 0, 1, 0, 0, 0, 6])

/**
 * The answers of the server, the version `SHOW server_version_num` tells
 * replaced: no server that old is needed to be told of one. Six digits opening
 * 15 to 19 are the version of a server of today.
 */
const answeringAs = (version: string): Transform =>
  new Transform({
    transform: (chunk: Buffer, _encoding, done) => {
      const answer = Buffer.from(chunk)
      const row = answer.indexOf(ROW_OF_SIX_BYTES)
      const at = row + ROW_OF_SIX_BYTES.length
      if (row >= 0 && /^1[5-9]\d{4}$/.test(answer.toString('latin1', at, at + 6))) {
        answer.write(version, at, 'latin1')
      }
      done(null, answer)
    },
  })

export async function startDatabaseRelay(
  upstreamUrl: string,
  version?: string
): Promise<DatabaseRelay> {
  const upstream = new URL(upstreamUrl)
  const sockets = new Set<Socket>()
  const server: Server = createServer((client) => {
    const target = connect(Number(upstream.port || 5432), upstream.hostname)
    sockets.add(client)
    sockets.add(target)
    client.pipe(target)
    const answers = version === undefined ? target : target.pipe(answeringAs(version))
    answers.pipe(client)
    const teardown = (): void => {
      client.destroy()
      target.destroy()
      sockets.delete(client)
      sockets.delete(target)
    }
    client.on('close', teardown)
    target.on('close', teardown)
    client.on('error', teardown)
    target.on('error', teardown)
  })
  const listen = (port: number): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
  await listen(0)
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('relay has no TCP address')
  const port = address.port

  const relayed = new URL(upstreamUrl)
  relayed.hostname = '127.0.0.1'
  relayed.port = String(port)

  const refuse = async (): Promise<void> => {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
      for (const socket of sockets) socket.destroy()
    })
  }

  return {
    url: relayed.toString(),
    refuse,
    accept: () => listen(port),
    close: () => (server.listening ? refuse() : Promise.resolve()),
  }
}
