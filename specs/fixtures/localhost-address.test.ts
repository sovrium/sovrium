/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import dns, { getDefaultResultOrder, setDefaultResultOrder } from 'node:dns'
import { join } from 'node:path'
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { awaitCliServerReady } from './cli-server-readiness'
import {
  localhostDialOrder,
  refuseSharedLocalhostPort,
  withoutAddrConfigForLocalhost,
} from './localhost-address'
import { isTransientStartupFailure } from './server-startup-signatures'
import type { ChildProcess } from 'node:child_process'

// The child below loads the Playwright package, which is slow on a loaded machine.
setDefaultTimeout(30_000)

const REPO_ROOT = join(import.meta.dir, '..', '..')

/** The loopback addresses this machine can bind: `::1` is absent on an IPv4-only one. */
const canBind = (hostname: string): boolean => {
  try {
    void Bun.serve({ hostname, port: 0, fetch: () => new Response() }).stop(true)
    return true
  } catch {
    return false
  }
}
const HAS_IPV6_LOOPBACK = canBind('::1')

/**
 * Whether `localhost` is `::1` here: the machine has that address AND its hosts file
 * gives it that name. A stock Ubuntu has the address under `ip6-localhost` only.
 */
const LOCALHOST_IS_IPV6 =
  HAS_IPV6_LOOPBACK &&
  (await dns.promises.lookup('localhost', { family: 6 }).then(
    () => true,
    () => false
  ))

/**
 * Run in a CHILD, because loading `playwright.config.ts` changes the process it is
 * loaded in (environment, resolver order), as it does in every Playwright worker.
 *
 * It starts "our" server the way the product binds by default, puts another program
 * on the SAME port of the other loopback address, and asks `http://localhost:<port>`
 * through each client a spec has.
 */
const COLLISION_CHILD = `
  await import(${JSON.stringify(join(REPO_ROOT, 'playwright.config.ts'))})
  const { request } = await import('@playwright/test')
  const http = await import('node:http')

  const ours = Bun.serve({ hostname: 'localhost', port: 0, fetch: () => new Response('ours') })
  const other = ours.address.address === '::1' ? '127.0.0.1' : '::1'
  let stranger
  try {
    stranger = Bun.serve({
      hostname: other,
      port: ours.port,
      fetch: () => new Response('stranger', { status: 404 }),
    })
  } catch {}

  const url = 'http://localhost:' + ours.port + '/api/health'
  const context = await request.newContext()
  const answers = {
    collided: stranger !== undefined,
    playwrightRequest: await (await context.get(url)).text(),
    fetch: await (await fetch(url)).text(),
    nodeHttp: await new Promise((resolve, reject) => {
      http.get(url, { agent: false }, (response) => {
        response.on('data', (data) => resolve(String(data)))
      }).on('error', reject)
    }),
  }
  console.log('ANSWERS ' + JSON.stringify(answers))
  process.exit(0)
`

describe('localhost, when another program holds the same port on the other loopback address', () => {
  test('every client of the suite reaches the server that was started', async () => {
    const child = Bun.spawn([process.execPath, '-e', COLLISION_CHILD], {
      cwd: REPO_ROOT,
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const [stdout, stderr] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    const answers = /^ANSWERS (.*)$/m.exec(stdout)?.[1]
    if (answers === undefined) throw new Error(`The child answered nothing:\n${stdout}\n${stderr}`)

    expect(JSON.parse(answers)).toEqual({
      // Without an IPv6 loopback there is no second address to collide on.
      collided: HAS_IPV6_LOOPBACK,
      playwrightRequest: 'ours',
      fetch: 'ours',
      nodeHttp: 'ours',
    })
  })
})

describe('localhostDialOrder', () => {
  test('puts first the address family a localhost server binds on this machine', () => {
    expect(localhostDialOrder()).toBe(LOCALHOST_IS_IPV6 ? 'ipv6first' : 'ipv4first')
  })
})

const done = (): void => undefined

// The collision above shows this one only where `::1` is the sole IPv6 address, a Docker
// container for one. Here a stand-in resolver shows it on every machine.
describe('withoutAddrConfigForLocalhost', () => {
  const asked: unknown[] = []
  const standIn = ((hostname: string, options: unknown) => {
    asked.push([hostname, options])
  }) as unknown as typeof dns.lookup
  const lookup = withoutAddrConfigForLocalhost(standIn) as (...args: unknown[]) => void

  test('drops the hint that hides ::1, for localhost alone, and keeps the rest', () => {
    const { ADDRCONFIG, V4MAPPED } = dns
    lookup('localhost', { all: true, hints: ADDRCONFIG | V4MAPPED }, done)
    lookup('mail.example.com', { all: true, hints: ADDRCONFIG }, done)
    lookup('localhost', { family: 4 }, done)
    lookup('localhost', done)
    expect(asked).toEqual([
      ['localhost', { all: true, hints: V4MAPPED }],
      ['mail.example.com', { all: true, hints: ADDRCONFIG }],
      ['localhost', { family: 4 }],
      ['localhost', done],
    ])
  })
})

// The shape left open: a server on every IPv4 address, still addressed as `localhost`.
// It needs a `::1` to collide on, which an IPv4-only machine does not have.
describe.skipIf(!HAS_IPV6_LOOPBACK)('refuseSharedLocalhostPort', () => {
  const servers: ReturnType<typeof Bun.serve>[] = []
  const order = getDefaultResultOrder()

  afterEach(async () => {
    setDefaultResultOrder(order)
    await Promise.all(servers.splice(0).map((server) => server.stop(true)))
  })

  const listen = (hostname: string, port = 0): number => {
    const server = Bun.serve({
      hostname,
      port,
      fetch: () => new Response(null, { status: 404 }),
    })
    servers.push(server)
    return server.port as number
  }

  test('refuses a 0.0.0.0 server whose port another program holds on ::1, naming both', async () => {
    setDefaultResultOrder('ipv6first')
    const port = listen('0.0.0.0')
    listen('::1', port)

    const refusal = await refuseSharedLocalhostPort({
      clientHost: 'localhost',
      bindHost: '0.0.0.0',
      port,
    }).then(
      () => undefined,
      (error: Error) => error
    )

    expect(refusal?.message).toContain(`bound to 0.0.0.0`)
    expect(refusal?.message).toContain(`another program listens on [::1]:${String(port)}`)
    // A spawned boot is worth a second attempt: it gets another port.
    expect(isTransientStartupFailure(refusal!)).toBe('localhost-port-shared')
  })

  test('says nothing of a server alone on its port, even one that answers 404', async () => {
    setDefaultResultOrder('ipv6first')
    const port = listen('0.0.0.0')
    await refuseSharedLocalhostPort({ clientHost: 'localhost', bindHost: '0.0.0.0', port })
  })

  test('leaves alone the servers whose address no other program can answer', async () => {
    setDefaultResultOrder('ipv6first')
    const wildcard = listen('0.0.0.0')
    listen('::1', wildcard)
    // Addressed by its IPv4 address, not by name.
    await refuseSharedLocalhostPort({
      clientHost: '127.0.0.1',
      bindHost: '0.0.0.0',
      port: wildcard,
    })
    // On the default bind the listener at ::1 IS our server.
    for (const bindHost of [undefined, '', 'localhost']) {
      await refuseSharedLocalhostPort({ clientHost: 'localhost', bindHost, port: wildcard })
    }
    // Where 127.0.0.1 is dialled first, ::1 is never asked.
    setDefaultResultOrder('ipv4first')
    await refuseSharedLocalhostPort({
      clientHost: 'localhost',
      bindHost: '0.0.0.0',
      port: wildcard,
    })
  })

  test('the CLI readiness wait refuses it at once instead of taking the 404 for ready', async () => {
    setDefaultResultOrder('ipv6first')
    const port = listen('0.0.0.0')
    listen('::1', port)
    const child = { exitCode: null, signalCode: null, pid: 4242 } as unknown as ChildProcess
    await expect(
      awaitCliServerReady({
        child,
        output: () => `[server] listening on http://0.0.0.0:${String(port)}\n`,
        host: 'localhost',
        timeoutMs: 10_000,
      })
    ).rejects.toThrow(/Another program answers localhost on port/)
  })
})
