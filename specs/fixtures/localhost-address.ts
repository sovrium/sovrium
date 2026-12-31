/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which program answers `http://localhost:<port>`?
 *
 * `localhost` is two addresses, `127.0.0.1` and `::1`, and each has its own ports: two
 * programs can hold the same port number, one on each. It happens by itself. macOS hands
 * out free ports in sequence and looks at one address family only, so every trip round
 * the range lands once on each number an editor or another tool holds on the other
 * address. A client then reaches whichever program sits on the address it dials FIRST.
 *
 * Two rules keep that program ours:
 *
 * 1. **Dial first the address the server binds** ({@link dialLocalhostWhereServersBind},
 *    called by `playwright.config.ts`). A server told to bind `localhost` takes ONE of the
 *    two, and nobody else can hold that port there. With the opposite order, a spec reads
 *    another program's 404 as its own server's.
 * 2. **Refuse the one shape rule 1 cannot cover** ({@link refuseSharedLocalhostPort}): a
 *    server bound to an IPv4 address (`0.0.0.0`) and still addressed as `localhost` for
 *    its `Secure` cookies, on a machine that dials `::1` first.
 *
 * Which of the two a server takes is the machine's hosts file's answer, not only a matter
 * of having `::1`: macOS, a Docker container and GitHub's runners name `::1` as
 * `localhost`, a stock Ubuntu names it `ip6-localhost` only, and there the server takes
 * 127.0.0.1.
 *
 * Not covered: Chromium and spawned processes resolve on their own. Chromium and a child
 * Bun's `fetch` try `::1` first whatever the hosts file says, so on that stock Ubuntu they
 * would reach a program holding the port on `::1`.
 */

import dns, { getDefaultResultOrder, setDefaultResultOrder } from 'node:dns'
import { createConnection } from 'node:net'
import { LOCALHOST_PORT_SHARED } from './server-startup-signatures'

/**
 * The resolver order that dials first the address a `localhost` server binds HERE.
 *
 * Measured, not assumed: `Bun.serve` (what the product listens with) takes `::1` where
 * the machine has it under the name `localhost`, and 127.0.0.1 where it does not. So an
 * IPv4-only machine gets `ipv4first`, and never waits on a `::1` that nothing answers.
 * Outside Bun there is no such server to measure, and `ipv4first` is the order without a
 * possible wait.
 */
export const localhostDialOrder = (): 'ipv4first' | 'ipv6first' => {
  if (typeof Bun === 'undefined') return 'ipv4first'
  const probe = Bun.serve({ hostname: 'localhost', port: 0, fetch: () => new Response() })
  // `address` is on the running server and missing from Bun's types. The unit test
  // compares the answer with a real `::1` bind, so losing the field turns it red.
  const { address } = probe as { readonly address?: { readonly family?: string } | null }
  void probe.stop(true)
  return address?.family === 'IPv6' ? 'ipv6first' : 'ipv4first'
}

/**
 * `lookup`, without the `ADDRCONFIG` hint for the name `localhost`.
 *
 * `node:net`, and `node:http` on it, resolve every host with that hint: leave out the
 * addresses of a family this machine has no address in. glibc does not count `::1` as
 * one. So on a Linux whose only IPv6 address is `::1` (a Docker container), it answers
 * 127.0.0.1 alone for `localhost`, in any order, and the client is refused, or reaches
 * another program, while the server listens on `::1`. Loopback needs no network address.
 */
export const withoutAddrConfigForLocalhost = (lookup: typeof dns.lookup): typeof dns.lookup => {
  const forward = lookup as (hostname: string, options: unknown, callback: unknown) => void
  const wrapped = (hostname: string, options: unknown, callback: unknown): void => {
    const hints = (options as { readonly hints?: unknown } | null | undefined)?.hints
    if (hostname !== 'localhost' || typeof hints !== 'number') {
      return forward(hostname, options, callback)
    }
    return forward(hostname, { ...(options as object), hints: hints & ~dns.ADDRCONFIG }, callback)
  }
  // `util.promisify(dns.lookup)` reads a symbol property off the function.
  return Object.defineProperties(
    wrapped,
    Object.getOwnPropertyDescriptors(lookup)
  ) as unknown as typeof dns.lookup
}

/**
 * Make every client of this process dial `localhost` at the address a `localhost` server
 * binds here. Called once per process, by `playwright.config.ts`.
 */
export const dialLocalhostWhereServersBind = (): void => {
  setDefaultResultOrder(localhostDialOrder())
  // `node:net` reads `dns.lookup` off the module at each connect.
  dns.lookup = withoutAddrConfigForLocalhost(dns.lookup)
}

/** A bind that listens on IPv4 only: `0.0.0.0`, or a `127.0.0.0/8` literal. */
const isIpv4Bind = (bindHost: string | undefined): boolean =>
  /^\d{1,3}(?:\.\d{1,3}){3}$/.test(bindHost?.trim() ?? '')

/** Bound on the connect below. A connect to a loopback address answers at once. */
const CONNECT_TIMEOUT_MS = 1500

const accepts = (host: string, port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = createConnection({ host, port })
    const settle = (answer: boolean): void => {
      clearTimeout(timer)
      socket.destroy()
      resolve(answer)
    }
    const timer = setTimeout(() => settle(false), CONNECT_TIMEOUT_MS)
    socket.once('connect', () => settle(true))
    socket.once('error', () => settle(false))
  })

/**
 * Throw when `http://localhost:<port>` would reach another program than the server
 * just started on `bindHost`.
 *
 * It judges by ADDRESS, never by what an answer says: our server listens on IPv4 only,
 * so whatever accepts on `[::1]:<port>` is not ours. A real 404 from our own server can
 * therefore never be mistaken for a collision. It does nothing for a server addressed
 * otherwise, nor where 127.0.0.1 is dialled first.
 */
export const refuseSharedLocalhostPort = async (server: {
  /** The host the clients of this server address (`clientHostForServerEnv`). */
  readonly clientHost: string
  /** The bind the server was given or announced; absent or `localhost` is the default. */
  readonly bindHost: string | undefined
  readonly port: number
}): Promise<void> => {
  if (server.clientHost !== 'localhost' || !isIpv4Bind(server.bindHost)) return
  // Playwright's request client reads the same setting the same way.
  if (getDefaultResultOrder() === 'ipv4first') return
  if (!(await accepts('::1', server.port))) return
  throw new Error(
    `${LOCALHOST_PORT_SHARED} ${String(server.port)}: this server is bound to ${String(server.bindHost)}, ` +
      `and another program listens on [::1]:${String(server.port)}, the address clients dial first for ` +
      `"localhost". Requests to http://localhost:${String(server.port)} would be answered by that program. ` +
      `\`lsof -nP -iTCP:${String(server.port)} -sTCP:LISTEN\` names it.`
  )
}
