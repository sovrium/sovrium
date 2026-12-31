/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type IncomingMessage, type Server } from 'node:http'
import { connect, type AddressInfo, type Socket } from 'node:net'
import { afterEach, describe, expect, test } from 'bun:test'
import { startLoopbackProxy, type LoopbackProxy } from './loopback-proxy'
import type { ProxyRoute } from './proxy-hop'

/** Everything a test opened, closed after it. */
const opened: (() => void)[] = []
afterEach(() => {
  opened.splice(0).forEach((close) => close())
})

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  opened.push(() => {
    server.close()
    server.closeAllConnections()
  })
  return (server.address() as AddressInfo).port
}

/** A site that keeps every request, and echoes what a socket sends it once upgraded. */
const startSite = async (answer?: Parameters<typeof createServer>[1]) => {
  const requests: IncomingMessage[] = []
  const server = createServer((request, response) => {
    requests.push(request)
    if (answer !== undefined) return answer(request, response)
    return response.end(`${request.method} ${request.url}`)
  })
  server.on('upgrade', (request: IncomingMessage, socket: Socket) => {
    requests.push(request)
    socket.write('HTTP/1.1 101 Switching Protocols\r\n\r\n')
    socket.on('data', (chunk) => socket.write(`echo:${String(chunk)}`))
  })
  return { port: await listen(server), requests }
}

/** A proxy on `route`, with what its rules were asked and told. */
const startProxy = async (route: (target: URL) => ProxyRoute) => {
  const asked: string[] = []
  const failures: (string | undefined)[] = []
  const proxy = await startLoopbackProxy({
    route: async (target) => {
      asked.push(target.href)
      return route(target)
    },
    onFailure: (_target, _route, code) => {
      failures.push(code)
    },
  })
  opened.push(proxy.close)
  return { proxy, asked, failures }
}

const loginOf = ({ credential }: LoopbackProxy): string =>
  `Proxy-Authorization: Basic ${Buffer.from(`${credential.username}:${credential.password}`).toString('base64')}\r\n`

/** Open a raw connection, send `text`, and read until `until` shows or the connection ends. */
const talk = async (port: number, text: string, until?: RegExp) => {
  const socket = connect(port, '127.0.0.1')
  opened.push(() => socket.destroy())
  const seen = { text: '', ended: false }
  const wait = (pattern: RegExp | undefined) =>
    new Promise<string>((resolve) => {
      const check = () => {
        if (seen.ended || pattern?.test(seen.text) === true) resolve(seen.text)
      }
      socket.on('data', check)
      socket.on('close', check)
      check()
    })
  socket.on('data', (chunk) => {
    seen.text += String(chunk)
  })
  socket.on('error', () => undefined)
  socket.on('close', () => {
    seen.ended = true
  })
  socket.write(text)
  const first = await wait(until)
  return {
    first,
    ended: () => wait(undefined),
    say: (more: string, pattern: RegExp) => {
      seen.text = ''
      socket.write(more)
      return wait(pattern)
    },
  }
}

const DIRECT: ProxyRoute = { kind: 'direct', addresses: ['127.0.0.1'] }
const REFUSED: ProxyRoute = { kind: 'refused' }

describe('the loopback proxy', () => {
  test('answers 407 to a caller without its credential, and decides nothing for it', async () => {
    const site = await startSite()
    const { proxy, asked } = await startProxy(() => DIRECT)
    const get = `GET http://shop.test:${site.port}/ HTTP/1.1\r\nHost: shop.test\r\n\r\n`
    const wrong = 'Proxy-Authorization: Basic c292cml1bTp3cm9uZw==\r\n'
    const tunnel = `CONNECT shop.test:${site.port} HTTP/1.1\r\n`

    expect((await talk(proxy.port, get, /\r\n\r\n/)).first).toStartWith('HTTP/1.1 407')
    expect((await talk(proxy.port, `${tunnel}\r\n`)).first).toStartWith('HTTP/1.1 407')
    expect((await talk(proxy.port, `${tunnel}${wrong}\r\n`)).first).toStartWith('HTTP/1.1 407')
    expect(asked).toEqual([])
    expect(site.requests).toHaveLength(0)
  })

  test('draws another credential each time it starts', async () => {
    const [one, two] = [await startProxy(() => REFUSED), await startProxy(() => REFUSED)]
    expect(one.proxy.credential.password).not.toBe(two.proxy.credential.password)
  })

  test('sends a request to the address checked, whatever the name resolves to', async () => {
    const site = await startSite()
    // Nothing resolves this name: the connection can only come from the address given.
    const { proxy, asked } = await startProxy(() => DIRECT)
    const { first } = await talk(
      proxy.port,
      `GET http://shop.invalid:${site.port}/a?b=1 HTTP/1.1\r\nHost: shop.invalid:${site.port}\r\n${loginOf(proxy)}X-Kept: Yes\r\nConnection: close\r\n\r\n`
    )
    expect(first).toStartWith('HTTP/1.1 200')
    expect(first).toContain('GET /a?b=1')
    expect(asked).toEqual([`http://shop.invalid:${site.port}/a?b=1`])
    expect(site.requests[0]?.headers.host).toBe(`shop.invalid:${site.port}`)
    expect(site.requests[0]?.rawHeaders).toContain('X-Kept')
    expect(site.requests[0]?.headers['proxy-authorization']).toBeUndefined()
  })

  test('decides each request of one connection on its own', async () => {
    const site = await startSite()
    const { proxy } = await startProxy((target) =>
      target.hostname === 'shop.test' ? DIRECT : REFUSED
    )
    const get = (host: string) =>
      `GET http://${host}:${site.port}/ HTTP/1.1\r\nHost: ${host}\r\n${loginOf(proxy)}\r\n`
    const connection = await talk(proxy.port, get('shop.test'), /GET \//)
    expect(connection.first).toStartWith('HTTP/1.1 200')
    expect(await connection.say(get('other.test'), /HTTP/)).toBe('')
    expect(site.requests).toHaveLength(1)
  })

  test('hands an answer back as the site gave it', async () => {
    const site = await startSite((_request, response) => {
      response.writeHead(200, [
        ['Content-Encoding', 'gzip'],
        ['Set-Cookie', 'a=1'],
        ['Set-Cookie', 'b=2'],
      ] as never)
      response.end(Bun.gzipSync('compressed'))
    })
    const { proxy } = await startProxy(() => DIRECT)
    const { first } = await talk(
      proxy.port,
      `GET http://shop.test:${site.port}/ HTTP/1.1\r\nHost: shop.test\r\n${loginOf(proxy)}Connection: close\r\n\r\n`
    )
    expect(first).toContain('Content-Encoding: gzip')
    expect(first).toContain('Set-Cookie: a=1')
    expect(first).toContain('Set-Cookie: b=2')
    expect(first).not.toContain('compressed')
  })

  test('carries a tunnel both ways, and refuses one off the rules', async () => {
    const site = await startSite()
    const { proxy, asked } = await startProxy((target) =>
      target.hostname === 'shop.test' ? DIRECT : REFUSED
    )
    const to = (host: string) =>
      `CONNECT ${host} HTTP/1.1\r\nHost: ${host}\r\n${loginOf(proxy)}\r\n`

    const tunnel = await talk(proxy.port, to(`shop.test:${site.port}`), /\r\n\r\n/)
    expect(tunnel.first).toStartWith('HTTP/1.1 200')
    const upgrade = `GET /live HTTP/1.1\r\nHost: shop.test\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`
    expect(await tunnel.say(upgrade, /101/)).toContain('101')
    expect(await tunnel.say('hello', /echo/)).toBe('echo:hello')

    const refused = await talk(proxy.port, to(`other.test:${site.port}`))
    expect(refused.first).toStartWith('HTTP/1.1 403')
    expect((await talk(proxy.port, to('other.test:80'))).first).toStartWith('HTTP/1.1 403')
    // Port 80 is read as `http`, so an entry naming a host alone covers its plain sockets.
    expect(asked).toEqual([
      `https://shop.test:${site.port}/`,
      `https://other.test:${site.port}/`,
      'http://other.test/',
    ])
    expect(site.requests).toHaveLength(1)
  })

  test('cuts the tunnels it carries when asked', async () => {
    const site = await startSite()
    const { proxy } = await startProxy(() => DIRECT)
    const tunnel = await talk(
      proxy.port,
      `CONNECT shop.test:${site.port} HTTP/1.1\r\n${loginOf(proxy)}\r\n`,
      /\r\n\r\n/
    )
    proxy.cutTunnels()
    expect(await tunnel.ended()).toStartWith('HTTP/1.1 200')
  })

  test('tells its rules a connection it could not make, and closes the request unanswered', async () => {
    const site = await startSite()
    const { proxy, failures } = await startProxy(() => DIRECT)
    opened.splice(0, 1).forEach((close) => close())
    const { first } = await talk(
      proxy.port,
      `GET http://shop.test:${site.port}/ HTTP/1.1\r\nHost: shop.test\r\n${loginOf(proxy)}\r\n`
    )
    expect(first).toBe('')
    const tunnel = await talk(
      proxy.port,
      `CONNECT shop.test:${site.port} HTTP/1.1\r\n${loginOf(proxy)}\r\n`
    )
    expect(tunnel.first).toStartWith('HTTP/1.1 502')
    expect(failures).toEqual(['ECONNREFUSED', 'ECONNREFUSED'])
  })

  test('refuses a rule that throws, and an address that is no http one', async () => {
    const { proxy, asked } = await startProxy(() => {
      throw new Error('undecided')
    })
    const ask = (url: string) =>
      talk(proxy.port, `GET ${url} HTTP/1.1\r\nHost: shop.test\r\n${loginOf(proxy)}\r\n`)
    expect((await ask('http://shop.test/')).first).toBe('')
    expect((await ask('/')).first).toBe('')
    expect((await ask('ftp://shop.test/')).first).not.toContain('200')
    expect(asked).toEqual(['http://shop.test/'])
  })

  test('goes on through an upstream proxy, with its login', async () => {
    const site = await startSite()
    const logins: (string | undefined)[] = []
    const upstream = createServer((request, response) => {
      logins.push(request.headers['proxy-authorization'])
      response.end(`through ${request.url}`)
    })
    upstream.on('connect', (request: IncomingMessage, near: Socket) => {
      logins.push(request.headers['proxy-authorization'])
      const far = connect(site.port, '127.0.0.1', () => {
        near.write('HTTP/1.1 200 OK\r\n\r\n')
        near.pipe(far)
        far.pipe(near)
      })
    })
    const port = await listen(upstream)
    const { proxy } = await startProxy(() => ({
      kind: 'proxy',
      proxy: new URL(`http://egress:50%s%40cret@127.0.0.1:${port}`),
    }))

    const plain = await talk(
      proxy.port,
      `GET http://shop.test/a HTTP/1.1\r\nHost: shop.test\r\n${loginOf(proxy)}Connection: close\r\n\r\n`
    )
    expect(plain.first).toContain('through http://shop.test/a')
    const tunnel = await talk(
      proxy.port,
      `CONNECT shop.test:443 HTTP/1.1\r\n${loginOf(proxy)}\r\n`,
      /\r\n\r\n/
    )
    expect(await tunnel.say('GET /in HTTP/1.1\r\nHost: shop.test\r\n\r\n', /GET \/in/)).toContain(
      'GET /in'
    )
    const login = `Basic ${Buffer.from('egress:50%s@cret').toString('base64')}`
    expect(logins).toEqual([login, login])
  })

  test('never shows an upstream challenge for a login', async () => {
    const upstream = createServer((_request, response) => {
      response.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="other"' }).end()
    })
    const port = await listen(upstream)
    const { proxy } = await startProxy(() => ({
      kind: 'proxy',
      proxy: new URL(`http://127.0.0.1:${port}`),
    }))
    const { first } = await talk(
      proxy.port,
      `GET http://shop.test/ HTTP/1.1\r\nHost: shop.test\r\n${loginOf(proxy)}\r\n`
    )
    expect(first).toBe('')
  })
})
