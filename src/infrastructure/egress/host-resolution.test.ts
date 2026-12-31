/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { guardedFetch } from './guarded-fetch'
import {
  egressProxyOption,
  hasOnlyHttpProxies,
  isProxied,
  judgeHost,
  outboundProxy,
  pinnedRequest,
  systemResolveHost,
  type ResolveHost,
} from './host-resolution'

const ORIGINAL_FETCH = globalThis.fetch
const ORIGINAL_OPT_OUT = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
const ORIGINAL_INSECURE = process.env.SOVRIUM_ALLOW_INSECURE
/** `guardedFetch` reads the proxy variables from the process: a developer's own proxy must not decide these tests. */
const PROXY_VARS = ['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'].flatMap((name) => [
  name,
  name.toUpperCase(),
])
const ORIGINAL_PROXY_VARS = PROXY_VARS.map((name) => [name, process.env[name]] as const)
/** The test-resolver hint and the posture variables that gate it. */
const HINT_VARS = ['SOVRIUM_TEST_RESOLVE_HOST', 'BASE_URL', 'SOVRIUM_BIND_HOST', 'HOSTNAME']
const ORIGINAL_HINT_VARS = HINT_VARS.map((name) => [name, process.env[name]] as const)

/** A resolver answering from a table, failing like the real one for an unknown name. */
const resolverOf =
  (table: Readonly<Record<string, readonly string[]>>): ResolveHost =>
  async (hostname) => {
    const addresses = table[hostname]
    if (addresses === undefined) throw new Error(`getaddrinfo ENOTFOUND ${hostname}`)
    return addresses
  }

const RESOLVER = resolverOf({
  'news.example.com': ['93.184.216.34'],
  'intranet.example.com': ['10.0.0.5'],
  'mixed.example.com': ['93.184.216.34', '127.0.0.1'],
  'v6-loopback.example.com': ['::1'],
  'metadata.example.com': ['169.254.169.254'],
  'short.example.com': ['93.184.216.35'],
})

beforeEach(() => {
  delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
  delete process.env.SOVRIUM_ALLOW_INSECURE
  PROXY_VARS.forEach((name) => delete process.env[name])
  HINT_VARS.forEach((name) => delete process.env[name])
})

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH
  if (ORIGINAL_OPT_OUT === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
  else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = ORIGINAL_OPT_OUT
  if (ORIGINAL_INSECURE === undefined) delete process.env.SOVRIUM_ALLOW_INSECURE
  else process.env.SOVRIUM_ALLOW_INSECURE = ORIGINAL_INSECURE
  ;[...ORIGINAL_PROXY_VARS, ...ORIGINAL_HINT_VARS].forEach(([name, value]) => {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  })
})

const NO_PROXY_ENV = {}
const judge = (address: string, env: Readonly<Record<string, string>> = NO_PROXY_ENV) =>
  judgeHost(new URL(address), RESOLVER, env)

/** A proxy for https, with `no_proxy` set to `noProxy`. */
const exempting = (noProxy: string) => ({ https_proxy: 'http://proxy', no_proxy: noProxy })

describe('judgeHost', () => {
  test('a public name is pinned to the address it resolved to', async () => {
    expect(await judge('https://news.example.com/')).toEqual({
      kind: 'pinned',
      address: '93.184.216.34',
    })
  })

  test('a name with ANY private, loopback or metadata address is refused', async () => {
    const refused = { kind: 'refused', detail: 'resolved' } as const
    expect(await judge('http://intranet.example.com/')).toEqual(refused)
    expect(await judge('http://mixed.example.com/')).toEqual(refused)
    expect(await judge('http://v6-loopback.example.com/')).toEqual(refused)
    expect(await judge('http://metadata.example.com/')).toEqual(refused)
  })

  test('an address the resolver writes with its interface is judged as the address', async () => {
    const refused = { kind: 'refused', detail: 'resolved' } as const
    for (const address of ['fe80::1%2', 'fd00:ec2::254%en0', '::ffff:169.254.169.254%1']) {
      expect(
        await judgeHost(new URL('http://scoped.example.com/'), async () => [address], NO_PROXY_ENV),
        address
      ).toEqual(refused)
    }
  })

  test('a trailing dot is read as the same host', async () => {
    expect(await judge('http://intranet.example.com./')).toEqual({
      kind: 'refused',
      detail: 'resolved',
    })
  })

  test('a name the resolver cannot answer is refused when sent directly', async () => {
    expect(await judge('https://journal.example/')).toEqual({
      kind: 'refused',
      detail: 'unresolvable',
    })
  })

  test('a name the resolver cannot answer is left to an outbound proxy', async () => {
    expect(await judge('https://journal.example/', { HTTPS_PROXY: 'http://proxy:3128' })).toEqual({
      kind: 'as-is',
    })
    expect(await judge('http://journal.example/', { all_proxy: 'http://proxy:3128' })).toEqual({
      kind: 'as-is',
    })
  })

  test('a proxy for the other scheme, a blank proxy or a no_proxy exemption sends directly', async () => {
    const unresolvable = { kind: 'refused', detail: 'unresolvable' } as const
    expect(await judge('https://journal.example/', { http_proxy: 'http://proxy' })).toEqual(
      unresolvable
    )
    expect(await judge('https://journal.example/', { https_proxy: ' ' })).toEqual(unresolvable)
    expect(await judge('https://journal.example/', exempting('*'))).toEqual(unresolvable)
    expect(await judge('https://a.journal.example/', exempting('.journal.example'))).toEqual(
      unresolvable
    )
    expect(await judge('https://journal.example/', exempting('journal.example:8443'))).toEqual(
      unresolvable
    )
    expect(await judge('https://journal.example/', exempting('other.example'))).toEqual({
      kind: 'as-is',
    })
  })

  test('a proxied name resolving to a private address is still refused', async () => {
    expect(await judge('http://intranet.example.com/', { http_proxy: 'http://proxy' })).toEqual({
      kind: 'refused',
      detail: 'resolved',
    })
  })

  test('an address literal is not resolved', async () => {
    let asked = 0
    const counting: ResolveHost = async () => {
      asked += 1
      return []
    }
    expect(await judgeHost(new URL('http://93.184.216.34/'), counting, {})).toEqual({
      kind: 'as-is',
    })
    expect(await judgeHost(new URL('http://[2001:db8::1]/'), counting, {})).toEqual({
      kind: 'as-is',
    })
    expect(asked).toBe(0)
  })

  test('the guard opt-out switches the check off', async () => {
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
    expect(await judge('http://intranet.example.com/')).toEqual({ kind: 'as-is' })
  })
})

describe('pinnedRequest', () => {
  test('sends to the checked address, the name kept as Host and TLS server name', () => {
    const url = new URL('https://news.example.com:8443/a?b=1')
    const sent = pinnedRequest(
      url,
      { headers: { Accept: 'text/html' } },
      {
        kind: 'pinned',
        address: '93.184.216.34',
      }
    )
    expect(sent.target.href).toBe('https://93.184.216.34:8443/a?b=1')
    const headers = new Headers(sent.init.headers)
    expect(headers.get('host')).toBe('news.example.com:8443')
    expect(headers.get('accept')).toBe('text/html')
    expect((sent.init as { tls?: { serverName?: string } }).tls?.serverName).toBe(
      'news.example.com'
    )
  })

  test('brackets an IPv6 address and sets no TLS name over http', () => {
    const sent = pinnedRequest(
      new URL('http://news.example.com/'),
      {},
      {
        kind: 'pinned',
        address: '2001:db8::1',
      }
    )
    expect(sent.target.href).toBe('http://[2001:db8::1]/')
    expect('tls' in sent.init).toBe(false)
  })

  test('leaves any other verdict unchanged', () => {
    const url = new URL('http://news.example.com/')
    const init = {}
    expect(pinnedRequest(url, init, { kind: 'as-is' })).toEqual({ target: url, init })
  })
})

describe('guardedFetch with resolveHost', () => {
  const requested: string[] = []
  const stub = (routes: Readonly<Record<string, () => Response>>) => {
    requested.length = 0
    globalThis.fetch = ((input: RequestInfo | URL) => {
      const url = String(input)
      requested.push(url)
      const route = routes[url]
      return Promise.resolve(
        route === undefined ? new Response('missing', { status: 404 }) : route()
      )
    }) as typeof fetch
  }
  const options = { timeoutMs: 5000, maxBodyBytes: 1024, resolveHost: RESOLVER }

  test('a name resolving to a private address is refused before any request', async () => {
    stub({ 'http://intranet.example.com/payroll': () => new Response('secret') })
    const sent = await guardedFetch('http://intranet.example.com/payroll', {}, options)
    expect(sent.ok).toBe(false)
    if (!sent.ok) expect(sent.message).toBe('invalid_outbound_url_private-host (resolved)')
    expect(requested).toEqual([])
  })

  test('a redirect to a name resolving to a private address is refused at that hop', async () => {
    stub({
      'http://93.184.216.35/x': () =>
        new Response(null, { status: 302, headers: { Location: 'http://intranet.example.com/' } }),
      'http://intranet.example.com/': () => new Response('secret'),
    })
    const sent = await guardedFetch('http://short.example.com/x', {}, options)
    expect(sent.ok).toBe(false)
    expect(requested).toEqual(['http://93.184.216.35/x'])
  })

  test('a public name is fetched at the address that was checked', async () => {
    stub({ 'http://93.184.216.34/': () => new Response('article') })
    const sent = await guardedFetch('http://news.example.com/', {}, options)
    expect(sent.ok).toBe(true)
    expect(requested).toEqual(['http://93.184.216.34/'])
    if (sent.ok) expect(sent.response.url).toBe('http://news.example.com/')
  })

  test('a relative redirect is read against the name, not the pinned address', async () => {
    stub({
      'http://93.184.216.35/x': () =>
        new Response(null, { status: 302, headers: { Location: '/y' } }),
      'http://93.184.216.35/y': () => new Response('landed'),
    })
    const sent = await guardedFetch('http://short.example.com/x', {}, options)
    expect(sent.ok).toBe(true)
    if (sent.ok) expect(sent.response.url).toBe('http://short.example.com/y')
  })

  test('a name that cannot be resolved is refused before any request', async () => {
    stub({})
    const sent = await guardedFetch('http://journal.example/', {}, options)
    expect(sent.ok).toBe(false)
    if (!sent.ok) expect(sent.message).toBe('invalid_outbound_url_private-host (unresolvable)')
    expect(requested).toEqual([])
  })
})

describe('systemResolveHost and the test hint', () => {
  test('a hinted name answers the hinted address on a loopback deployment', async () => {
    process.env.SOVRIUM_TEST_RESOLVE_HOST = 'billing-sidecar.test=127.0.0.1'
    expect(await systemResolveHost('Billing-Sidecar.test.')).toEqual(['127.0.0.1'])
  })

  test('the hint is ignored when BASE_URL is not loopback', async () => {
    process.env.SOVRIUM_TEST_RESOLVE_HOST = 'localhost=10.0.0.5'
    process.env.BASE_URL = 'https://crm.atelier-marceau.example'
    expect(await systemResolveHost('localhost')).not.toContain('10.0.0.5')
  })

  test('the hint is ignored when the bind host is not loopback', async () => {
    process.env.SOVRIUM_TEST_RESOLVE_HOST = 'localhost=10.0.0.5'
    process.env.SOVRIUM_BIND_HOST = '0.0.0.0'
    expect(await systemResolveHost('localhost')).not.toContain('10.0.0.5')
  })

  test('a name the hint does not list asks the machine', async () => {
    process.env.SOVRIUM_TEST_RESOLVE_HOST = 'billing-sidecar.test=127.0.0.1'
    expect(await systemResolveHost('localhost')).not.toEqual([])
  })
})

describe('guardedFetch resolves by default', () => {
  test('a name resolving to a private address is refused with no resolveHost passed', async () => {
    const requested: string[] = []
    globalThis.fetch = ((input: RequestInfo | URL) => {
      requested.push(String(input))
      return Promise.resolve(new Response('secret'))
    }) as typeof fetch
    process.env.SOVRIUM_TEST_RESOLVE_HOST = 'intranet.test=10.0.0.5'
    const sent = await guardedFetch(
      'http://intranet.test/payroll',
      {},
      {
        timeoutMs: 5000,
        maxBodyBytes: 1024,
      }
    )
    expect(sent.ok).toBe(false)
    if (!sent.ok) expect(sent.message).toBe('invalid_outbound_url_private-host (resolved)')
    expect(requested).toEqual([])
  })

  test('resolveHost null judges the name by its spelling alone', async () => {
    const requested: string[] = []
    globalThis.fetch = ((input: RequestInfo | URL) => {
      requested.push(String(input))
      return Promise.resolve(new Response('ok'))
    }) as typeof fetch
    process.env.SOVRIUM_TEST_RESOLVE_HOST = 'intranet.test=10.0.0.5'
    const sent = await guardedFetch(
      'http://intranet.test/payroll',
      {},
      {
        timeoutMs: 5000,
        maxBodyBytes: 1024,
        resolveHost: null, // resolve-host: off -- the test checks the opt-out itself
      }
    )
    expect(sent.ok).toBe(true)
    expect(requested).toEqual(['http://intranet.test/payroll'])
  })
})

describe('judgeHost and SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS', () => {
  const ORIGINAL_LIST = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
  afterEach(() => {
    if (ORIGINAL_LIST === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
    else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = ORIGINAL_LIST
  })

  test('a listed name reaches the private or loopback address it resolves to', async () => {
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = 'INTRANET.example.com,mixed.example.com:80'
    expect(await judge('http://intranet.example.com/')).toEqual({
      kind: 'pinned',
      address: '10.0.0.5',
    })
    expect(await judge('http://mixed.example.com/')).toEqual({
      kind: 'pinned',
      address: '93.184.216.34',
    })
  })

  test('the listing is per host and per port, and never reaches a metadata address', async () => {
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = 'metadata.example.com,mixed.example.com:8080'
    const refused = { kind: 'refused', detail: 'resolved' } as const
    expect(await judge('http://metadata.example.com/')).toEqual(refused)
    expect(await judge('http://mixed.example.com/')).toEqual(refused)
    expect(await judge('http://intranet.example.com/')).toEqual(refused)
  })
})

/** A resolver answering every name with `addresses`. */
const answering =
  (...addresses: readonly string[]): ResolveHost =>
  async () =>
    addresses

const verdictFor = (resolve: ResolveHost) =>
  judgeHost(new URL('https://relay.example.com/'), resolve, NO_PROXY_ENV)

describe('judgeHost: an address is judged by the network it reaches', () => {
  const refused = { kind: 'refused', detail: 'resolved' } as const

  test.each([
    ['IPv4-translated', '::ffff:0:7f00:1'],
    ['6to4', '2002:7f00:1::'],
    ['NAT64 local-use', '64:ff9b:1::808:808'],
    ['Teredo server', '2001:0:7f00:1::f7f7:f7f7'],
    ['Teredo client', '2001:0:808:808::f5ff:fffe'],
    ['ISATAP', '2a00:1450::200:5efe:a00:1'],
    ['site-local', 'fec0::1'],
    ['documentation', '3fff::1'],
    ['discard-only', '100::1'],
    ['benchmarking', '2001:2::1'],
    ['segment routing', '5f00::1'],
    ['6to4 with a zone', '2002:a9fe:a9fe::%eth0'],
  ])('an address is judged by the network it reaches: %s', async (_form, address) => {
    expect(await verdictFor(answering(address))).toEqual(refused)
  })

  test.each([
    ['6to4', '2002:808:808::'],
    ['Teredo', '2001:0:808:808::fefe:fefe'],
    ['ISATAP', '2a00:1450::200:5efe:808:808'],
    ['ORCHIDv2', '2001:20::1'],
  ])('an address is judged by the network it reaches: %s, all public', async (_form, address) => {
    expect(await verdictFor(answering(address))).toEqual({ kind: 'pinned', address })
  })

  test('a name whose answers mix a public address with a refused one is refused, in any order', async () => {
    expect(await verdictFor(answering('93.184.216.34', '2002:a00:1::'))).toEqual(refused)
    expect(await verdictFor(answering('2002:a00:1::', '93.184.216.34'))).toEqual(refused)
    expect(await verdictFor(answering('2606:4700::1111', '2001:db8::1'))).toEqual(refused)
  })

  test('the global lift lifts it', async () => {
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
    expect(await verdictFor(answering('2002:7f00:1::'))).toEqual({ kind: 'as-is' })
  })

  test('a listed name reaches such an address, unless it is link-local or metadata', async () => {
    const original = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = 'relay.example.com'
    try {
      expect(await verdictFor(answering('2002:a00:1::'))).toEqual({
        kind: 'pinned',
        address: '2002:a00:1::',
      })
      expect(await verdictFor(answering('2002:a9fe:a9fe::'))).toEqual(refused)
      expect(await verdictFor(answering('2002:6464:64c8::'))).toEqual(refused)
      expect(await verdictFor(answering('64:ff9b::100.100.100.200'))).toEqual(refused)
    } finally {
      if (original === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
      else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = original
    }
  })
})

describe('the declared egress proxy (SOVRIUM_EGRESS_PROXY)', () => {
  const declared = { SOVRIUM_EGRESS_PROXY: 'http://egress:pw@proxy.internal:3128' }
  const target = new URL('https://api.partner.example/v1')

  test('routes every request through it, whatever NO_PROXY exempts', () => {
    const env = { ...declared, NO_PROXY: '*', no_proxy: '*' }
    expect(isProxied(target, env)).toBe(true)
    expect(egressProxyOption(target, env)).toEqual({
      proxy: { url: 'http://egress:pw@proxy.internal:3128/', respectNoProxy: false },
    })
  })

  test('takes precedence over HTTP_PROXY and HTTPS_PROXY', () => {
    const env = { ...declared, HTTPS_PROXY: 'http://other.internal:8080' }
    const option = egressProxyOption(target, env).proxy
    expect(typeof option === 'object' && option !== null && 'url' in option && option.url).toBe(
      'http://egress:pw@proxy.internal:3128/'
    )
  })

  test('leaves the *_proxy variables in charge when none is declared', () => {
    expect(egressProxyOption(target, {})).toEqual({})
    expect(isProxied(target, { https_proxy: 'http://p.internal:1' })).toBe(true)
    expect(isProxied(target, {})).toBe(false)
  })

  test('throws on a value the boot refuses, rather than sending directly', () => {
    expect(() => egressProxyOption(target, { SOVRIUM_EGRESS_PROXY: 'socks5://p:1' })).toThrow(
      'SOVRIUM_EGRESS_PROXY'
    )
  })
})

describe('the proxy a caller opening its own connection goes through', () => {
  const shop = new URL('https://shop.example.com/')

  test('is read as every request reads it: declared, else the *_proxy variables', () => {
    const env = { https_proxy: 'http://corp:3128', no_proxy: 'bank.example.com' }
    expect(outboundProxy(shop, {})).toBeUndefined()
    expect(outboundProxy(shop, env)?.href).toBe('http://corp:3128/')
    expect(outboundProxy(new URL('http://shop.example.com/'), env)).toBeUndefined()
    expect(outboundProxy(new URL('https://bank.example.com/'), env)).toBeUndefined()
    expect(outboundProxy(shop, { ALL_PROXY: 'corp:3128' })?.href).toBe('http://corp:3128/')
    expect(
      outboundProxy(shop, { ...env, no_proxy: '*', SOVRIUM_EGRESS_PROXY: 'http://egress:8080' })
        ?.href
    ).toBe('http://egress:8080/')
  })

  test('can be gone through only when it is an HTTP one', () => {
    expect(hasOnlyHttpProxies({})).toBe(true)
    expect(hasOnlyHttpProxies({ HTTP_PROXY: 'corp:3128', https_proxy: 'https://corp' })).toBe(true)
    expect(hasOnlyHttpProxies({ ALL_PROXY: 'socks5://corp:1080' })).toBe(false)
    expect(
      hasOnlyHttpProxies({
        ALL_PROXY: 'socks5://corp:1080',
        SOVRIUM_EGRESS_PROXY: 'http://egress:8080',
      })
    ).toBe(true)
  })
})
