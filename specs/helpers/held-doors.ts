/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, request as forward } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * HOLD A WRITE OPEN ON EITHER DATABASE, AT A MOMENT THE SPEC CHOOSES.
 *
 * A write that needs something from outside the database before it commits (a
 * file put in the object store, an answer from another service) is held there,
 * not in the database: the outside service is the spec's own, and it keeps the
 * request until the spec lets it go. The write is then certain to be under way,
 * its caller already admitted, when the spec does the thing it must overlap, on
 * PostgreSQL and on SQLite alike. Nothing sleeps: `arrived` settles on the
 * request itself, and `release` is a call.
 */
export interface HeldDoor {
  /** The address the server under test is given. */
  readonly url: string
  /** Keep every request the door is meant to hold, from now until {@link release}. */
  readonly hold: () => void
  /** Settles once a request is being kept: the write under test is under way. */
  readonly arrived: () => Promise<void>
  /** How many requests are being kept now. */
  readonly kept: () => number
  /** How many of the requests it is meant to hold have come, kept or not. */
  readonly asked: () => number
  /** Let every kept request through, and those that follow. */
  readonly release: () => void
  readonly close: () => Promise<void>
}

type Answer = (req: IncomingMessage, res: ServerResponse) => void

const heldDoor = async (
  holds: (req: IncomingMessage) => boolean,
  answer: Answer
): Promise<HeldDoor> => {
  let gate = Promise.withResolvers<void>()
  let seen = Promise.withResolvers<void>()
  let holding = false
  let kept = 0
  let asked = 0
  const server: Server = createServer((req, res) => {
    if (!holds(req)) return answer(req, res)
    asked += 1
    if (!holding) return answer(req, res)
    kept += 1
    seen.resolve()
    void gate.promise.then(() => answer(req, res))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    hold: () => {
      gate = Promise.withResolvers<void>()
      seen = Promise.withResolvers<void>()
      holding = true
    },
    arrived: () => seen.promise,
    kept: () => kept,
    asked: () => asked,
    release: () => {
      holding = false
      kept = 0
      gate.resolve()
    },
    close: () => {
      gate.resolve()
      server.closeAllConnections()
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}

/** A service that answers `200 {"ok":true}` to anything, once it is let go. */
export const openHeldService = (): Promise<HeldDoor> =>
  heldDoor(
    () => true,
    (req, res) => {
      req.resume()
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
    }
  )

/**
 * A door in front of one of the test's own services: every request goes through
 * as it came (its host included, which a storage signature covers), and those
 * of `method` are held.
 */
const openHeldProxy = (endpoint: string, method: 'POST' | 'PUT' | 'DELETE'): Promise<HeldDoor> => {
  const service = new URL(endpoint)
  return heldDoor(
    (req) => req.method === method,
    (req, res) => {
      const onward = forward(
        {
          host: service.hostname,
          port: service.port,
          method: req.method,
          path: req.url,
          headers: req.headers,
        },
        (stored) => {
          res.writeHead(stored.statusCode ?? 502, stored.headers)
          stored.pipe(res)
        }
      )
      onward.on('error', () => res.destroy())
      req.pipe(onward)
    }
  )
}

/** The test's object store, the storing of a file held. */
export const openHeldStore = (endpoint: string): Promise<HeldDoor> => openHeldProxy(endpoint, 'PUT')

/** The test's object store, the deletion of a file held. */
export const openHeldStoreDeletes = (endpoint: string): Promise<HeldDoor> =>
  openHeldProxy(endpoint, 'DELETE')

/** The test's model, its answers held. */
export const openHeldModel = (endpoint: string): Promise<HeldDoor> =>
  openHeldProxy(new URL(endpoint).origin, 'POST')

/** An answer whose sending the spec has begun and not ended. */
export interface HalfSentAnswer {
  /** Send the rest, and read what the server says. */
  readonly finish: () => Promise<{ readonly status: number; readonly body: string }>
}

/**
 * Begin sending a form's answers as a page does (`multipart/form-data`), its
 * length unsaid, and stop inside the first one. The server admits the request
 * on what has arrived, its sender's session included, and then waits for the
 * rest: the write is under way on either database until `finish`.
 */
export const beginSendingAnswers = (
  address: string,
  answers: Readonly<Record<string, string>>,
  cookie: string
): HalfSentAnswer => {
  const boundary = '----answers-sent-in-two'
  const body = [
    ...Object.entries(answers).map(
      ([name, value]) =>
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
    ),
    `--${boundary}--\r\n`,
  ].join('')
  const answered = Promise.withResolvers<{ readonly status: number; readonly body: string }>()
  const sending = forward(
    address,
    {
      method: 'POST',
      headers: {
        cookie,
        accept: 'application/json',
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'transfer-encoding': 'chunked',
      },
    },
    (res) => {
      const read: Buffer[] = []
      res.on('data', (part: Buffer) => read.push(part))
      res.on('end', () =>
        answered.resolve({
          status: res.statusCode ?? 0,
          body: Buffer.concat(read).toString('utf8'),
        })
      )
    }
  )
  sending.on('error', answered.reject)
  sending.write(body.slice(0, boundary.length))
  return {
    finish: () => {
      sending.end(body.slice(boundary.length))
      return answered.promise
    },
  }
}
