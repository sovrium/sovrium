/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { hasSystemProxy } from '@/infrastructure/process/system-proxy'
import {
  chromeEgressArgv,
  closeChromeEgress,
  openChromeEgress,
  type ChromeEgressSession,
} from './chrome-egress'

/** The variables that decide where a connection goes: a developer's own must not decide these tests. */
const VARS = [
  'SOVRIUM_ALLOW_PRIVATE_OUTBOUND',
  'SOVRIUM_ALLOW_INSECURE',
  'SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS',
  'SOVRIUM_EGRESS_PROXY',
  'SOVRIUM_TEST_RESOLVE_HOST',
  'BASE_URL',
  'SOVRIUM_BIND_HOST',
  'HOSTNAME',
  ...['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'].flatMap((name) => [
    name,
    name.toUpperCase(),
  ]),
]
const ORIGINAL = VARS.map((name) => [name, process.env[name]] as const)

const site = { port: 0, connections: 0 }
const server = createServer((_request, response) => response.end('shop'))
server.on('connection', () => {
  site.connections += 1
})

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  site.port = (server.address() as AddressInfo).port
})
afterAll(() => {
  server.close()
  server.closeAllConnections()
})

beforeEach(() => {
  VARS.forEach((name) => delete process.env[name])
  site.connections = 0
})
afterEach(() => {
  closeChromeEgress()
  ORIGINAL.forEach(([name, value]) => {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  })
})

const portOf = (argv: readonly string[]): number =>
  Number(/^--proxy-server=http:\/\/127\.0\.0\.1:(\d+)$/.exec(argv[0] ?? '')?.[1])

/** Ask the proxy for a tunnel to `authority`, and read the first line it answers. */
const tunnel = (port: number, session: ChromeEgressSession, authority: string) => {
  const { username, password } = session.credential ?? { username: '', password: '' }
  const login = Buffer.from(`${username}:${password}`).toString('base64')
  const socket = connect(port, '127.0.0.1')
  const closed = new Promise<void>((resolve) => socket.on('close', () => resolve()))
  socket.on('error', () => undefined)
  socket.write(`CONNECT ${authority} HTTP/1.1\r\nProxy-Authorization: Basic ${login}\r\n\r\n`)
  const reply = () =>
    new Promise<string>((resolve) => {
      socket.once('data', (chunk) => resolve(String(chunk)))
      socket.once('close', () => resolve(''))
    })
  const answer = reply().then((text) => text.split('\r\n')[0] ?? '')
  /** Ask the site at the other end for a page, once the tunnel is granted. */
  const visit = () => {
    const page = reply()
    socket.write('GET / HTTP/1.1\r\nHost: shop.test\r\n\r\n')
    return page
  }
  return { answer, closed, visit }
}

/** Ask the proxy for a plain `http` page of `authority`, and read the first line it answers. */
const page = async (port: number, session: ChromeEgressSession, authority: string) => {
  const { username, password } = session.credential ?? { username: '', password: '' }
  const login = Buffer.from(`${username}:${password}`).toString('base64')
  const socket = connect(port, '127.0.0.1')
  const text = await new Promise<string>((resolve) => {
    socket.on('error', () => undefined)
    socket.once('data', (chunk) => resolve(String(chunk)))
    socket.once('close', () => resolve(''))
    socket.write(
      `GET http://${authority}/ HTTP/1.1\r\nHost: ${authority}\r\nProxy-Authorization: Basic ${login}\r\n\r\n`
    )
  })
  socket.destroy()
  return text.split('\r\n')[0] ?? ''
}

const GRANTED = 'HTTP/1.1 200 Connection Established'
const REFUSED = 'HTTP/1.1 403 Forbidden'

// A machine whose own settings name a proxy starts none (the last test says so on any machine).
describe.skipIf(await hasSystemProxy())('the way out of the process’s Chrome', () => {
  test('is one proxy, taking back Chrome’s exemption for the machine’s own addresses', async () => {
    const argv = await chromeEgressArgv()
    expect(portOf(argv)).toBeGreaterThan(0)
    expect(argv[1]).toBe('--proxy-bypass-list=<-loopback>')
    expect(await chromeEgressArgv()).toEqual(argv)
  })

  test('reaches the hosts of the open session only, and none once it ended', async () => {
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
    const port = portOf(await chromeEgressArgv())
    const shop = `127.0.0.1:${site.port}`
    const session = await openChromeEgress([shop])
    const granted = tunnel(port, session, shop)
    expect(await granted.answer).toBe(GRANTED)
    expect(await granted.visit()).toStartWith('HTTP/1.1 200')
    expect(await tunnel(port, session, `localhost:${site.port}`).answer).toBe(REFUSED)
    session.end()
    expect(await tunnel(port, session, shop).answer).toBe(REFUSED)
    expect(site.connections).toBe(1)
  })

  test('serves one session at a time, the connections of the last one cut', async () => {
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
    const port = portOf(await chromeEgressArgv())
    const first = await openChromeEgress([`127.0.0.1:${site.port}`])
    const left = tunnel(port, first, `127.0.0.1:${site.port}`)
    expect(await left.answer).toBe(GRANTED)
    await expect(openChromeEgress(['other.test'])).rejects.toThrow('another browser session')

    first.end()
    const second = await openChromeEgress(['other.test'])
    await left.closed
    // A session ending twice does not end the one after it.
    first.end()
    await expect(openChromeEgress([])).rejects.toThrow('another browser session')
    second.end()
  })

  test('refuses a listed host that is private, by its address or by its name', async () => {
    process.env.SOVRIUM_TEST_RESOLVE_HOST = 'intranet.test=127.0.0.1'
    const port = portOf(await chromeEgressArgv())
    const hosts = [`127.0.0.1:${site.port}`, `intranet.test:${site.port}`]
    const session = await openChromeEgress(hosts)
    for (const host of hosts) expect(await tunnel(port, session, host).answer).toBe(REFUSED)
    session.end()

    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = `intranet.test:${site.port}`
    const allowed = await openChromeEgress(hosts)
    // Nothing but the hint resolves the name: the connection went to the address checked.
    const granted = tunnel(port, allowed, `intranet.test:${site.port}`)
    expect(await granted.answer).toBe(GRANTED)
    expect(await granted.visit()).toStartWith('HTTP/1.1 200')
    allowed.end()
    expect(site.connections).toBe(1)
  })

  test('reaches a name at the addresses the engine’s own resolver gives, private outbound allowed', async () => {
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
    // Nothing but the hint resolves the name: a socket left to look it up itself finds nothing.
    process.env.SOVRIUM_TEST_RESOLVE_HOST = 'intranet.test=127.0.0.1'
    const port = portOf(await chromeEgressArgv())
    const [listed, unlisted] = [`intranet.test:${site.port}`, `other.test:${site.port}`]
    const session = await openChromeEgress([listed, 'nowhere.invalid'])
    const granted = tunnel(port, session, listed)
    expect(await granted.answer).toBe(GRANTED)
    expect(await granted.visit()).toStartWith('HTTP/1.1 200')
    expect(await page(port, session, listed)).toBe('HTTP/1.1 200 OK')
    expect(await tunnel(port, session, unlisted).answer).toBe(REFUSED)
    // A name nothing answers is let through, and fails as the connection it could not make.
    expect(await tunnel(port, session, 'nowhere.invalid:80').answer).toBe(
      'HTTP/1.1 502 Bad Gateway'
    )
    expect(await page(port, session, 'nowhere.invalid')).toBe('')
    session.end()
    expect(site.connections).toBe(2)
  })

  test('names a failure as Chrome does when it makes the connection itself', async () => {
    const port = portOf(await chromeEgressArgv())
    const session = await openChromeEgress(['nowhere.invalid', 'shop.test'])
    expect(await tunnel(port, session, 'nowhere.invalid:443').answer).toBe(REFUSED)
    const seen = 'net::ERR_TUNNEL_CONNECTION_FAILED'
    expect(session.explain('https://nowhere.invalid/a', seen)).toBe('net::ERR_NAME_NOT_RESOLVED')
    expect(session.explain('https://shop.test/', seen)).toBe(seen)
    expect(session.explain('https://nowhere.invalid/', 'net::ERR_CERT_DATE_INVALID')).toBe(
      'net::ERR_CERT_DATE_INVALID'
    )
    session.end()
  })

  test('is left to Chrome where the environment names a proxy that is not HTTP', async () => {
    process.env.ALL_PROXY = 'socks5://127.0.0.1:1080'
    expect(await chromeEgressArgv()).toEqual([])
    const session = await openChromeEgress(['shop.test'])
    expect(session.credential).toBeUndefined()
    session.end()
  })
})

describe('a declared outbound proxy', () => {
  test('is always gone through by the engine’s own', async () => {
    process.env.SOVRIUM_EGRESS_PROXY = 'http://127.0.0.1:9'
    process.env.ALL_PROXY = 'socks5://127.0.0.1:1080'
    const port = portOf(await chromeEgressArgv())
    const session = await openChromeEgress(['shop.invalid'])
    // Nothing listens there, and the connection never goes around it.
    expect(await tunnel(port, session, 'shop.invalid:443').answer).toBe('HTTP/1.1 502 Bad Gateway')
    expect(session.explain('https://shop.invalid/', 'net::ERR_TUNNEL_CONNECTION_FAILED')).toBe(
      'net::ERR_PROXY_CONNECTION_FAILED'
    )
    session.end()
  })
})
