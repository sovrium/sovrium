/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import {
  basic,
  farEnd,
  outgoingRequest,
  passedHeaders,
  tookTooLong,
  type Hop,
  type ProxyRoute,
} from './proxy-hop'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'

/**
 * An HTTP proxy on this machine's loopback address, for a program the engine
 * starts and whose every connection it wants to decide (the browser).
 *
 * Each request names a host, and `route` says where the connection goes: to an
 * address already checked, through the operator's own proxy, or nowhere. A
 * plain `http` address is asked for request by request; anything over TLS and
 * every WebSocket is a tunnel (`CONNECT`), decided once and carried as bytes
 * the proxy never reads.
 *
 * It answers only the program holding its credential, drawn afresh each time it
 * starts: another program of the machine gets a `407` and no connection.
 */

/** What decides a connection, and hears of one that was let through and could not be made. */
export interface ProxyRules {
  /** Where the connection to `target` goes. Never asked for a caller without the credential. */
  readonly route: (target: URL) => Promise<ProxyRoute>
  /** `code` is the socket's own (`ECONNREFUSED`, `ETIMEDOUT`), when it gave one. */
  readonly onFailure: (target: URL, route: ProxyRoute, code: string | undefined) => void
}

/** A running proxy. */
export interface LoopbackProxy {
  readonly port: number
  readonly credential: { readonly username: string; readonly password: string }
  /** End every tunnel now open. */
  readonly cutTunnels: () => void
  /** Stop listening and end every connection. */
  readonly close: () => void
}

const CHALLENGE = 'Basic realm="sovrium"'

const sameText = (left: string, right: string): boolean => {
  const [a, b] = [Buffer.from(left), Buffer.from(right)]
  return a.length === b.length && timingSafeEqual(a, b)
}

const codeOf = (error: unknown): string | undefined => {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return typeof code === 'string' ? code : undefined
}

/** Send a plain `http` request on, and its answer back. A failure closes the connection. */
const forward = (
  message: IncomingMessage,
  response: ServerResponse,
  hop: Hop,
  rules: ProxyRules
): void => {
  const drop = () => message.socket.destroy()
  const outgoing = outgoingRequest(message, hop)
  outgoing.on('error', (error) => {
    if (!response.headersSent) rules.onFailure(hop.target, hop.route, codeOf(error))
    drop()
  })
  outgoing.on('response', (answer) => {
    // A challenge for a proxy's password is between proxies, never the browser's to answer.
    if (answer.statusCode === 407) {
      drop()
      return
    }
    // The timeout bounds reaching the host, never a page that streams its answer.
    outgoing.setTimeout(0)
    answer.on('error', drop)
    response.writeHead(
      answer.statusCode ?? 502,
      answer.statusMessage,
      passedHeaders(answer.rawHeaders)
    )
    answer.pipe(response)
  })
  outgoing.on('timeout', () => outgoing.destroy(tookTooLong()))
  response.on('close', () => outgoing.destroy())
  message.pipe(outgoing)
}

/** Carry bytes both ways until either side ends. */
const join = (near: Duplex, far: Duplex): void => {
  near.on('error', () => far.destroy())
  far.on('error', () => near.destroy())
  near.on('close', () => far.destroy())
  far.on('close', () => near.destroy())
  near.pipe(far)
  far.pipe(near)
}

/** The host a `CONNECT` names, as the address its port usually serves. */
const tunnelTarget = (authority: string | undefined): URL | null =>
  URL.parse(`${authority?.endsWith(':80') === true ? 'http' : 'https'}://${authority ?? ''}`)

/** What one running proxy answers with: its rules, its credential, the tunnels it carries. */
interface Desk {
  readonly rules: ProxyRules
  readonly authorization: string
  readonly tunnels: Set<Duplex>
}

const isAdmitted = (desk: Desk, message: IncomingMessage): boolean =>
  sameText(message.headers['proxy-authorization'] ?? '', desk.authorization)

/** Where the rules send a connection to `target`, or `undefined` when it goes nowhere. */
const hopTo = async (desk: Desk, target: URL | null): Promise<Hop | undefined> => {
  if (target === null) return undefined
  // A route that cannot be decided is no route.
  const route = await desk.rules.route(target).catch((): ProxyRoute => ({ kind: 'refused' }))
  return route.kind === 'refused' ? undefined : { target, route }
}

const answerRequest = async (
  desk: Desk,
  message: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  if (!isAdmitted(desk, message)) {
    response.writeHead(407, { 'Proxy-Authenticate': CHALLENGE, 'Content-Length': '0' }).end()
    return
  }
  const target = URL.parse(message.url ?? '')
  const hop = await hopTo(desk, target?.protocol === 'http:' ? target : null)
  // Closed without an answer: an answer would show as a page of the host asked for.
  if (hop === undefined) message.socket.destroy()
  else forward(message, response, hop, desk.rules)
}

/** Answer a `CONNECT` that gets no tunnel. */
const turnAway = (near: Duplex, status: string, header = ''): void => {
  near.end(`HTTP/1.1 ${status}\r\n${header}Content-Length: 0\r\nConnection: close\r\n\r\n`)
}

/** Open the far end of a tunnel and join both, or say it could not be opened. */
const carry = async (desk: Desk, hop: Hop, near: Duplex, head: Buffer): Promise<void> => {
  desk.tunnels.add(near)
  near.on('close', () => desk.tunnels.delete(near))
  const far = await farEnd(hop).catch((error: unknown) => {
    desk.rules.onFailure(hop.target, hop.route, codeOf(error))
    return undefined
  })
  if (far === undefined) {
    turnAway(near, '502 Bad Gateway')
    return
  }
  if (near.destroyed) {
    far.socket.destroy()
    return
  }
  near.write('HTTP/1.1 200 Connection Established\r\n\r\n')
  if (far.early.length > 0) near.write(far.early)
  if (head.length > 0) far.socket.write(head)
  join(near, far.socket)
}

const answerTunnel = async (
  desk: Desk,
  message: IncomingMessage,
  near: Duplex,
  head: Buffer
): Promise<void> => {
  near.on('error', () => near.destroy())
  if (!isAdmitted(desk, message)) {
    const challenge = `Proxy-Authenticate: ${CHALLENGE}\r\n`
    turnAway(near, '407 Proxy Authentication Required', challenge)
    return
  }
  const hop = await hopTo(desk, tunnelTarget(message.url))
  if (hop === undefined) {
    turnAway(near, '403 Forbidden')
    return
  }
  await carry(desk, hop, near, head)
}

/** Start the proxy on a free port; `rules` decide every connection. */
export const startLoopbackProxy = async (rules: ProxyRules): Promise<LoopbackProxy> => {
  const credential = {
    username: 'sovrium',
    password: randomBytes(24).toString('base64url'),
  }
  const tunnels = new Set<Duplex>()
  const desk = { rules, authorization: basic(credential.username, credential.password), tunnels }

  const server = createServer((message, response) => {
    // A request that cannot be sent on ends like one that is refused.
    answerRequest(desk, message, response).catch(() => message.socket.destroy())
  })
  server.on('connect', (message: IncomingMessage, near: Duplex, head: Buffer) => {
    answerTunnel(desk, message, near, head).catch(() => near.destroy())
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  // Never what keeps the process running.
  server.unref()
  const cutTunnels = () => {
    for (const near of tunnels) near.destroy()
    tunnels.clear()
  }
  return {
    port: (server.address() as AddressInfo).port,
    credential,
    cutTunnels,
    close: () => {
      cutTunnels()
      server.close()
      server.closeAllConnections()
    },
  }
}
