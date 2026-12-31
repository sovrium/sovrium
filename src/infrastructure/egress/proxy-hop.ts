/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect as tcpConnect, isIP, type LookupFunction } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { systemResolveHost, type ResolveHost } from './host-resolution'
import type { Duplex } from 'node:stream'

/**
 * How a connection the loopback proxy (`loopback-proxy.ts`) let through leaves
 * this machine: at the address it was checked at, or through the operator's
 * own proxy.
 */

/** Where one connection goes. */
export type ProxyRoute =
  | { readonly kind: 'refused' }
  /** Straight to the host: at `addresses`, the ones its name was checked at, or where it resolves. */
  | { readonly kind: 'direct'; readonly addresses: readonly string[] | undefined }
  | { readonly kind: 'proxy'; readonly proxy: URL }

/** A connection the rules let through, and where it goes. */
export interface Hop {
  readonly target: URL
  readonly route: Exclude<ProxyRoute, { readonly kind: 'refused' }>
}

/** How long reaching the other side may take before the connection is given up. */
const CONNECT_TIMEOUT_MS = 30_000

/** The most an upstream proxy may write before its answer to a `CONNECT` is complete. */
const MAX_CONNECT_ANSWER_BYTES = 16_384

/** Headers that belong to one connection, never passed on. */
const HOP_HEADERS: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/** The header value of a login, as a proxy reads it. */
export const basic = (username: string, password: string): string =>
  `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`

/** The headers of a message as sent, spelling and repeats kept, without the connection's own. */
export const passedHeaders = (raw: readonly string[]): Record<string, string[]> => {
  const headers: Record<string, string[]> = {}
  for (let index = 0; index + 1 < raw.length; index += 2) {
    const name = raw[index] ?? ''
    if (HOP_HEADERS.has(name.toLowerCase())) continue
    headers[name] = [...(headers[name] ?? []), raw[index + 1] ?? '']
  }
  return headers
}

/** Text as typed in an address: a `%` that escapes nothing stands for itself. */
const unescaped = (text: string): string =>
  text.replace(/(?:%[\da-f]{2})+/gi, (escape) =>
    Buffer.from(escape.replaceAll('%', ''), 'hex').toString()
  )

/** The credential an upstream proxy's address carries, as the header it reads. */
const upstreamAuthorization = (proxy: URL): string | undefined =>
  proxy.username === '' ? undefined : basic(unescaped(proxy.username), unescaped(proxy.password))

/** A connection given up on: the code a socket gives when the system itself does so. */
export const tookTooLong = (): Error =>
  Object.assign(new Error('the connection took too long'), { code: 'ETIMEDOUT' })

const portOf = (url: URL): number =>
  url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)

/** A host as a socket takes it: no IPv6 brackets. */
const socketHost = (hostname: string): string => hostname.replace(/^\[|\]$/g, '')

/**
 * Where a direct connection to `target` goes. The checked addresses stand in
 * for the name's lookup, so it is never asked again; a name with none is looked
 * up by the engine's own resolver. A socket's own lookup leaves out the
 * addresses of a family the machine has no network address in, `::1` too, so a
 * server on `localhost` could not be reached in a container without IPv6. The
 * runtime tries the addresses in turn, a short moment each, so a family this
 * machine cannot reach costs little.
 */
const directTo = (target: URL, addresses: readonly string[] | undefined) => {
  const resolve: ResolveHost =
    addresses === undefined ? systemResolveHost : () => Promise.resolve(addresses)
  // Never called for an address literal.
  const lookup: LookupFunction = (hostname, options, callback) => {
    resolve(hostname).then(
      (answer) => {
        const found = answer.map((address) => ({ address, family: isIP(address) }))
        if (options.all === true) callback(null, found)
        else callback(null, found[0]?.address ?? '', found[0]?.family)
      },
      (error: NodeJS.ErrnoException) => callback(error, '')
    )
  }
  return {
    host: socketHost(target.hostname),
    port: portOf(target),
    lookup,
    autoSelectFamily: true,
  }
}

/** The request a plain `http` message becomes on its route. */
export const outgoingRequest = (
  message: IncomingMessage,
  { target, route }: Hop
): ClientRequest => {
  const headers = { ...passedHeaders(message.rawHeaders), Host: target.host }
  const options = { method: message.method, agent: false as const, timeout: CONNECT_TIMEOUT_MS }
  if (route.kind === 'direct') {
    return httpRequest({
      ...options,
      ...directTo(target, route.addresses),
      path: `${target.pathname}${target.search}`,
      headers,
    })
  }
  const { proxy } = route
  const authorization = upstreamAuthorization(proxy)
  const send = proxy.protocol === 'https:' ? httpsRequest : httpRequest
  return send({
    ...options,
    host: socketHost(proxy.hostname),
    port: portOf(proxy),
    path: target.href,
    headers: {
      ...headers,
      ...(authorization === undefined ? {} : { 'Proxy-Authorization': authorization }),
    },
  })
}

/** Open a socket, or reject when it is refused or takes too long. */
const opened = (socket: Duplex, event: 'connect' | 'secureConnect'): Promise<Duplex> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy()
      reject(tookTooLong())
    }, CONNECT_TIMEOUT_MS)
    socket.once(event, () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
  })

/** Read an upstream proxy's answer to a `CONNECT`: the bytes past it, or a rejection. */
const connectAnswer = (socket: Duplex): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    // Mutable on purpose: what the proxy has answered so far.
    const read = { bytes: Buffer.alloc(0) }
    const fail = () => {
      socket.destroy()
      reject(new Error('the outbound proxy refused the connection'))
    }
    const timer = setTimeout(fail, CONNECT_TIMEOUT_MS)
    const onData = (chunk: Buffer) => {
      read.bytes = Buffer.concat([read.bytes, chunk])
      const end = read.bytes.indexOf('\r\n\r\n')
      if (end === -1 && read.bytes.length <= MAX_CONNECT_ANSWER_BYTES) return
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('close', fail)
      if (!/^HTTP\/1\.[01] 2\d\d\b/.test(read.bytes.toString('latin1', 0, 16))) {
        fail()
        return
      }
      socket.pause()
      resolve(read.bytes.subarray(end + 4))
    }
    socket.on('data', onData)
    socket.once('close', fail)
  })

/** The far end of a tunnel to `target`, with any byte it already sent. */
export const farEnd = async ({
  target,
  route,
}: Hop): Promise<{ readonly socket: Duplex; readonly early: Buffer }> => {
  if (route.kind === 'direct') {
    const socket = tcpConnect(directTo(target, route.addresses))
    return { socket: await opened(socket, 'connect'), early: Buffer.alloc(0) }
  }
  const { proxy } = route
  const at = { host: socketHost(proxy.hostname), port: portOf(proxy) }
  const socket =
    proxy.protocol === 'https:'
      ? await opened(
          tlsConnect({ ...at, ...(isIP(at.host) === 0 ? { servername: at.host } : {}) }),
          'secureConnect'
        )
      : await opened(tcpConnect(at), 'connect')
  const authorization = upstreamAuthorization(proxy)
  const authority = `${target.hostname}:${String(portOf(target))}`
  socket.write(
    `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n${
      authorization === undefined ? '' : `Proxy-Authorization: ${authorization}\r\n`
    }\r\n`
  )
  return { socket, early: await connectAnswer(socket) }
}
