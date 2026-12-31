/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  addressHeaderNames,
  CLIENT_IP_FALLBACK,
  carriesUndeclaredForwarding,
  clientAddressNoticeOf,
  forwardedEntryByHops,
  isForwardingHeaderName,
  parseForwardedForChain,
  relayedRequestHeaderNames,
  resolveClientAddress,
  resolveCountryGateAddress,
  toClientAddress,
  type ClientAddressSettings,
  type HeaderReader,
} from './client-ip'
import { toRateLimitKey } from './rate-limit-key'

/** A header reader over a plain record, case-insensitive as a request's is. */
const readerOf =
  (headers: Readonly<Record<string, string>>): HeaderReader =>
  (name) =>
    Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1]

const PEER = '192.0.2.1'

const settings = (hops: number, clientIpHeader?: string): ClientAddressSettings => ({
  trustedProxyHops: hops,
  clientIpHeader,
})

interface Row {
  readonly name: string
  readonly settings: ClientAddressSettings
  readonly headers: Readonly<Record<string, string>>
  readonly peer?: string | undefined
  /** The client address expected. */
  readonly client: string
  /** The vouched address expected, `undefined` when none. */
  readonly vouched: string | undefined
}

const LONG_65 = `2001:db8:${'0'.repeat(54)}:1`
const LONG_257 = `${' '.repeat(245)}198.51.100.9`

/**
 * One row per case of the precedence table; each asserts both readings.
 */
const TABLE: readonly Row[] = [
  // Hops unset or 0: the direct peer; every forwarding header ignored.
  {
    name: 'hops 0, no header: the peer',
    settings: settings(0),
    headers: {},
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'hops 0: X-Forwarded-For, X-Real-IP, CF-Connecting-IP, Forwarded all ignored',
    settings: settings(0),
    headers: {
      'X-Forwarded-For': '203.0.113.9',
      'X-Real-IP': '203.0.113.10',
      'CF-Connecting-IP': '203.0.113.11',
      Forwarded: 'for=203.0.113.12',
    },
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'no peer and nothing vouched: the constant fallback',
    settings: settings(0),
    headers: {},
    peer: undefined,
    client: CLIENT_IP_FALLBACK,
    vouched: undefined,
  },
  {
    name: 'an IPv4-mapped peer is its IPv4 address',
    settings: settings(0),
    headers: {},
    peer: '::ffff:127.0.0.1',
    client: '127.0.0.1',
    vouched: undefined,
  },
  // Hops n >= 1, no header named: the chain entry n from the right.
  {
    name: 'hops 1, a chain of exactly one entry: that entry',
    settings: settings(1),
    headers: { 'X-Forwarded-For': '198.51.100.7' },
    client: '198.51.100.7',
    vouched: '198.51.100.7',
  },
  {
    name: 'hops 1, a longer chain: the right-most entry, the one the proxy wrote',
    settings: settings(1),
    headers: { 'X-Forwarded-For': '203.0.113.9, 198.51.100.7' },
    client: '198.51.100.7',
    vouched: '198.51.100.7',
  },
  {
    name: 'hops 2, a chain of more entries: the second from the right',
    settings: settings(2),
    headers: { 'X-Forwarded-For': '203.0.113.9, 198.51.100.7, 192.0.2.50' },
    client: '198.51.100.7',
    vouched: '198.51.100.7',
  },
  {
    name: 'hops 2, a chain of fewer entries: the peer',
    settings: settings(2),
    headers: { 'X-Forwarded-For': '198.51.100.30' },
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'hops 1, no chain: the peer; X-Real-IP and CF-Connecting-IP never read',
    settings: settings(1),
    headers: { 'X-Real-IP': '203.0.113.10', 'CF-Connecting-IP': '203.0.113.11' },
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'hops 2, a shorter chain with X-Real-IP beside: the peer',
    settings: settings(2),
    headers: { 'X-Forwarded-For': '198.51.100.30', 'X-Real-IP': '203.0.113.10' },
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'hops 1, the selected entry not an address: the peer',
    settings: settings(1),
    headers: { 'X-Forwarded-For': '198.51.100.7, unknown' },
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'hops 1, Forwarded alone: never read for the address',
    settings: settings(1),
    headers: { Forwarded: 'for=198.51.100.7' },
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'blank chain entries do not shift the index',
    settings: settings(1),
    headers: { 'X-Forwarded-For': '203.0.113.9, , 198.51.100.7, ' },
    client: '198.51.100.7',
    vouched: '198.51.100.7',
  },
  // Hops n >= 1 and a header named: that header's single address.
  {
    name: 'header named: its address, the chain not read',
    settings: settings(1, 'CF-Connecting-IP'),
    headers: { 'CF-Connecting-IP': '198.51.100.40', 'X-Forwarded-For': '203.0.113.1' },
    client: '198.51.100.40',
    vouched: '198.51.100.40',
  },
  {
    name: 'header named beside a changing chain: the same address',
    settings: settings(1, 'CF-Connecting-IP'),
    headers: {
      'CF-Connecting-IP': '198.51.100.40',
      'X-Forwarded-For': '203.0.113.2, 203.0.113.3',
    },
    client: '198.51.100.40',
    vouched: '198.51.100.40',
  },
  {
    name: 'header named, matched without regard to case',
    settings: settings(1, 'x-real-ip'),
    headers: { 'X-Real-IP': '198.51.100.41' },
    client: '198.51.100.41',
    vouched: '198.51.100.41',
  },
  {
    name: 'header named and absent: the peer, the chain not read',
    settings: settings(1, 'CF-Connecting-IP'),
    headers: { 'X-Forwarded-For': '203.0.113.1' },
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'header named and blank: the peer',
    settings: settings(1, 'CF-Connecting-IP'),
    headers: { 'CF-Connecting-IP': '   ' },
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'header named holding a list: the peer',
    settings: settings(1, 'CF-Connecting-IP'),
    headers: { 'CF-Connecting-IP': '198.51.100.50, 198.51.100.51' },
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'header named holding a word: the peer',
    settings: settings(1, 'CF-Connecting-IP'),
    headers: { 'CF-Connecting-IP': 'unknown' },
    client: PEER,
    vouched: undefined,
  },
  {
    name: 'header named holding 257 characters (an address padded with spaces): the peer',
    settings: settings(1, 'CF-Connecting-IP'),
    headers: { 'CF-Connecting-IP': LONG_257 },
    client: PEER,
    vouched: undefined,
  },
]

describe('resolveClientAddress: the precedence table', () => {
  test.each(TABLE.map((row) => [row.name, row] as const))('%s', (_name, row) => {
    const reading = resolveClientAddress(
      readerOf(row.headers),
      'peer' in row ? row.peer : PEER,
      row.settings
    )
    expect(reading).toEqual({ clientAddress: row.client, vouchedAddress: row.vouched })
  })
})

/** What each shape reads as, for the chain entry and the named header alike. */
const SHAPES: readonly (readonly [string, string, string | undefined])[] = [
  ['IPv4', '198.51.100.7', '198.51.100.7'],
  ['IPv4 trimmed of spaces and tabs', ' \t198.51.100.7\t ', '198.51.100.7'],
  ['IPv4 with a leading zero', '010.0.0.1', undefined],
  ['IPv4 with a part over 255', '198.51.100.256', undefined],
  ['IPv4 with a port', '198.51.100.7:51234', '198.51.100.7'],
  ['IPv4 with the highest port', '198.51.100.7:65535', '198.51.100.7'],
  ['IPv4 with a number above any port', '198.51.100.7:65536', undefined],
  ['IPv6 compressed', '2001:db8::7', '2001:db8::7'],
  ['IPv6 upper-case, written back lower-cased', '2001:DB8::A', '2001:db8::a'],
  [
    'IPv6 written out in full',
    '2001:0DB8:0000:0000:0000:0000:0000:0007',
    '2001:0db8:0000:0000:0000:0000:0000:0007',
  ],
  ['IPv6 with an embedded IPv4 tail', '64:ff9b::198.51.100.7', '64:ff9b::198.51.100.7'],
  ['IPv6 with a leading-zero IPv4 tail', '64:ff9b::198.051.100.7', undefined],
  ['IPv4-mapped IPv6', '::ffff:198.51.100.20', '198.51.100.20'],
  ['IPv6 in brackets', '[2001:db8::7]', '2001:db8::7'],
  ['IPv6 in brackets with a port', '[2001:db8::7]:443', '2001:db8::7'],
  ['IPv6 in brackets with a number above any port', '[2001:db8::7]:99999', undefined],
  ['IPv4 in brackets', '[198.51.100.7]', undefined],
  ['a zone id', 'fe80::1%eth0', undefined],
  ['a host name', 'desk-1.harbour.example', undefined],
  ['unknown', 'unknown', undefined],
  ['an obfuscated identifier', '_hidden', undefined],
  ['blank', '', undefined],
  ['65 characters', LONG_65, undefined],
]

describe('toClientAddress: what counts as an address', () => {
  test('the long fixtures are 65 and 257 characters', () => {
    expect(LONG_65.length).toBe(65)
    expect(LONG_257.length).toBe(257)
  })

  test.each(SHAPES)('%s', (_name, value, expected) => {
    expect(toClientAddress(value)).toBe(expected)
  })

  test.each(SHAPES)('%s, as the chain entry one hop from the right', (_name, value, expected) => {
    const reading = resolveClientAddress(readerOf({ 'X-Forwarded-For': value }), PEER, settings(1))
    expect(reading).toEqual({ clientAddress: expected ?? PEER, vouchedAddress: expected })
  })

  test.each(SHAPES)('%s, as the named header', (_name, value, expected) => {
    const reading = resolveClientAddress(
      readerOf({ 'True-Client-IP': value }),
      PEER,
      settings(1, 'True-Client-IP')
    )
    expect(reading).toEqual({ clientAddress: expected ?? PEER, vouchedAddress: expected })
  })
})

/**
 * The fronts whose proxy appends to `X-Forwarded-For`: the chain as each one
 * sends it, with the hop count its guide gives, reads the visitor.
 */
describe('fronts that append to X-Forwarded-For keep their address', () => {
  const visitor = '203.0.113.77'
  const FRONTS: readonly (readonly [string, number, Readonly<Record<string, string>>])[] = [
    ['Caddy', 1, { 'X-Forwarded-For': visitor }],
    ['Traefik', 1, { 'X-Forwarded-For': visitor }],
    [
      'nginx with proxy_add_x_forwarded_for',
      1,
      { 'X-Forwarded-For': visitor, 'X-Real-IP': visitor },
    ],
    ['Scalingo', 1, { 'X-Forwarded-For': visitor, 'X-Real-IP': visitor }],
    ['Fly', 1, { 'X-Forwarded-For': visitor, 'Fly-Client-IP': visitor }],
    [
      'Cloudflare straight to the app',
      1,
      { 'X-Forwarded-For': visitor, 'CF-Connecting-IP': visitor },
    ],
    [
      'Cloudflare in front of Caddy',
      2,
      { 'X-Forwarded-For': `${visitor}, 172.70.1.2`, 'CF-Connecting-IP': visitor },
    ],
    [
      'a client sending its own X-Forwarded-For through Caddy',
      1,
      { 'X-Forwarded-For': `198.51.100.1, ${visitor}` },
    ],
  ]

  test.each(FRONTS)('%s', (_name, hops, headers) => {
    expect(resolveClientAddress(readerOf(headers), PEER, settings(hops))).toEqual({
      clientAddress: visitor,
      vouchedAddress: visitor,
    })
  })

  test('the rate-limit key of a well-formed address is the one it always had', () => {
    for (const address of ['198.51.100.7', '2001:DB8:4a1:7c0::1', '::ffff:198.51.100.20']) {
      const read = toClientAddress(address)
      expect(read).toBeDefined()
      expect(toRateLimitKey(read ?? '')).toBe(toRateLimitKey(address))
    }
  })
})

describe('parseForwardedForChain', () => {
  test('returns an empty chain when the header is absent', () => {
    expect(parseForwardedForChain(undefined)).toEqual([])
  })

  test('preserves left-to-right order, trims entries and drops blank ones', () => {
    expect(parseForwardedForChain(' 203.0.113.1 , , 198.51.100.2 ')).toEqual([
      '203.0.113.1',
      '198.51.100.2',
    ])
  })
})

describe('forwardedEntryByHops', () => {
  test('reads the entry the hops point at, counted from the right', () => {
    expect(forwardedEntryByHops('a.example, b.example, c.example', 1)).toBe('c.example')
    expect(forwardedEntryByHops('a.example, b.example, c.example', 2)).toBe('b.example')
    expect(forwardedEntryByHops('a.example, b.example, c.example', 3)).toBe('a.example')
  })

  test('a list shorter than the hops yields nothing, a single entry included', () => {
    expect(forwardedEntryByHops('a.example', 2)).toBeUndefined()
    expect(forwardedEntryByHops('a.example, b.example', 3)).toBeUndefined()
    expect(forwardedEntryByHops(undefined, 1)).toBeUndefined()
  })

  test('blank entries do not count', () => {
    expect(forwardedEntryByHops('a.example, , b.example, ', 2)).toBe('a.example')
  })

  test.each([0, -1, 1.5, Number.NaN])('a hop count of %p declares no proxy', (hops) => {
    expect(forwardedEntryByHops('a.example, b.example', hops)).toBeUndefined()
  })
})

describe('resolveCountryGateAddress', () => {
  test('hops unset, no forwarding header: the peer', () => {
    expect(resolveCountryGateAddress(readerOf({}), PEER, settings(0))).toBe(PEER)
  })

  test.each(['X-Forwarded-For', 'Forwarded', 'X-Real-IP', 'CF-Connecting-IP'])(
    'hops unset and %s present: none, the form stays closed',
    (name) => {
      expect(
        resolveCountryGateAddress(readerOf({ [name]: '203.0.113.9' }), PEER, settings(0))
      ).toBeUndefined()
    }
  )

  test('hops declared and a vouched address: that address', () => {
    expect(
      resolveCountryGateAddress(readerOf({ 'X-Forwarded-For': '198.51.100.7' }), PEER, settings(1))
    ).toBe('198.51.100.7')
  })

  test('hops declared and a short chain: none, never the peer (the proxy)', () => {
    expect(resolveCountryGateAddress(readerOf({}), PEER, settings(1))).toBeUndefined()
  })

  test('a header named and missing: none', () => {
    expect(
      resolveCountryGateAddress(
        readerOf({ 'X-Forwarded-For': '198.51.100.7' }),
        PEER,
        settings(1, 'CF-Connecting-IP')
      )
    ).toBeUndefined()
  })
})

describe('carriesUndeclaredForwarding', () => {
  test('counts the named header too', () => {
    expect(
      carriesUndeclaredForwarding(
        readerOf({ 'Fly-Client-IP': '203.0.113.9' }),
        settings(0, 'Fly-Client-IP')
      )
    ).toBe(true)
  })

  test('is false once a proxy is declared', () => {
    expect(
      carriesUndeclaredForwarding(readerOf({ 'X-Forwarded-For': '203.0.113.9' }), settings(1))
    ).toBe(false)
  })

  test('ignores a blank header', () => {
    expect(carriesUndeclaredForwarding(readerOf({ 'X-Real-IP': ' ' }), settings(0))).toBe(false)
  })
})

describe('clientAddressNoticeOf', () => {
  test('hops unset and a forwarding header: undeclared-proxy', () => {
    expect(clientAddressNoticeOf(readerOf({ Forwarded: 'for=x' }), settings(0))).toEqual({
      kind: 'undeclared-proxy',
    })
  })

  test('hops unset and nothing forwarded: none', () => {
    expect(clientAddressNoticeOf(readerOf({}), settings(0))).toBeUndefined()
  })

  test('a short chain with X-Real-IP: short-chain naming X-Real-IP', () => {
    expect(clientAddressNoticeOf(readerOf({ 'X-Real-IP': '203.0.113.1' }), settings(1))).toEqual({
      kind: 'short-chain',
      header: 'X-Real-IP',
      hops: 1,
    })
  })

  test('a short chain with both: CF-Connecting-IP first', () => {
    expect(
      clientAddressNoticeOf(
        readerOf({
          'X-Forwarded-For': '198.51.100.1',
          'X-Real-IP': '203.0.113.1',
          'CF-Connecting-IP': '203.0.113.2',
        }),
        settings(2)
      )
    ).toEqual({ kind: 'short-chain', header: 'CF-Connecting-IP', hops: 2 })
  })

  test('a chain as long as the hops: none, even with X-Real-IP', () => {
    expect(
      clientAddressNoticeOf(
        readerOf({ 'X-Forwarded-For': '198.51.100.1', 'X-Real-IP': '203.0.113.1' }),
        settings(1)
      )
    ).toBeUndefined()
  })

  test('a short chain with neither single-value header: none', () => {
    expect(clientAddressNoticeOf(readerOf({}), settings(1))).toBeUndefined()
  })

  test('a header named and holding no single address: no-named-address', () => {
    expect(
      clientAddressNoticeOf(readerOf({ 'X-Real-IP': 'a, b' }), settings(1, 'X-Real-IP'))
    ).toEqual({ kind: 'no-named-address', header: 'X-Real-IP' })
  })

  test('a header named and holding an address: none', () => {
    expect(
      clientAddressNoticeOf(readerOf({ 'X-Real-IP': '198.51.100.7' }), settings(1, 'X-Real-IP'))
    ).toBeUndefined()
  })
})

describe('the header-name lists', () => {
  test('a request the server makes to itself strips every forwarding header and the named one', () => {
    for (const name of [
      'Forwarded',
      'X-Forwarded-For',
      'X-Forwarded-Host',
      'X-Forwarded-Proto',
      'X-Real-IP',
      'CF-Connecting-IP',
      'Fly-Client-IP',
    ]) {
      expect(isForwardingHeaderName(name, 'fly-client-ip'), name).toBe(true)
    }
    expect(isForwardingHeaderName('Fly-Client-IP', undefined)).toBe(false)
    expect(isForwardingHeaderName('cookie', 'Fly-Client-IP')).toBe(false)
  })

  test('the borrowed address headers add the named one', () => {
    expect(addressHeaderNames(undefined)).toEqual([
      'x-forwarded-for',
      'x-real-ip',
      'cf-connecting-ip',
    ])
    expect(addressHeaderNames('True-Client-IP')).toContain('true-client-ip')
  })

  test('the relayed-request headers are the four and the named one', () => {
    expect(relayedRequestHeaderNames('Fly-Client-IP')).toEqual([
      'forwarded',
      'x-forwarded-for',
      'x-real-ip',
      'cf-connecting-ip',
      'fly-client-ip',
    ])
  })
})
