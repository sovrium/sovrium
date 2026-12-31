/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  classifyOutboundHost,
  isPrivateOutboundHost,
  isReachableByListedHost,
  type OutboundHostClass,
} from './outbound-host-class'

/** The class of a URL's host, read as the URL parser writes it. */
const classOf = (url: string): OutboundHostClass | undefined =>
  classifyOutboundHost(new URL(url).hostname)

describe('classifyOutboundHost (addresses compared by value, not by spelling)', () => {
  // An IPv6 literal that embeds an IPv4 address (mapped `::ffff:0:0/96`,
  // compatible `::/96`, NAT64 `64:ff9b::/96`) reaches that IPv4 address, so it
  // is classified as that address whatever the spelling.
  const refused: ReadonlyArray<readonly [string, OutboundHostClass]> = [
    ['http://[::ffff:127.0.0.1]/', 'localhost'],
    ['http://[::ffff:7f00:1]/', 'localhost'],
    ['http://[::127.0.0.1]/', 'localhost'],
    ['http://[::]/', 'localhost'],
    ['http://[::ffff:169.254.169.254]/', 'link-local'],
    ['http://[64:ff9b::a9fe:a9fe]/', 'link-local'],
    ['http://[::ffff:10.0.0.1]/', 'private-host'],
    ['http://[64:ff9b::7f00:1]/', 'localhost'],
    ['http://[0:0:0:0:0:ffff:127.0.0.1]/', 'localhost'],
    ['http://[0:0:0:0:0:0:0:1]/', 'localhost'],
    ['http://[FE80::1]/', 'link-local'],
    ['http://[fd00::1]/', 'private-host'],
    ['http://[ff02::1]/', 'private-host'],
    // Carrier-grade NAT, benchmarking, IETF protocol assignments, multicast, reserved.
    ['http://100.64.0.1/', 'private-host'],
    ['http://100.100.100.200/', 'private-host'],
    ['http://100.127.255.255/', 'private-host'],
    ['http://198.18.0.1/', 'private-host'],
    ['http://198.19.255.255/', 'private-host'],
    ['http://192.0.0.8/', 'private-host'],
    ['http://224.0.0.1/', 'private-host'],
    ['http://239.255.255.250/', 'private-host'],
    ['http://240.0.0.1/', 'private-host'],
    ['http://255.255.255.255/', 'private-host'],
    ['http://[::ffff:100.64.0.1]/', 'private-host'],
    ['http://[::ffff:192.168.1.1]/', 'private-host'],
    ['http://[::2]/', 'private-host'],
    // Range edges: the last address inside each block.
    ['http://127.255.255.255/', 'localhost'],
    ['http://0.1.2.3/', 'private-host'],
    ['http://192.0.0.255/', 'private-host'],
    ['http://224.0.0.0/', 'private-host'],
    ['http://[febf::1]/', 'link-local'],
    ['http://[feff::1]/', 'private-host'],
    ['http://[ff00::]/', 'private-host'],
    // Every IPv4 spelling URL parsing accepts is one address.
    ['http://2130706433/', 'localhost'],
    ['http://0x7f.1/', 'localhost'],
    ['http://0177.0.0.1/', 'localhost'],
    ['http://127.1/', 'localhost'],
    ['http://127.0.0.1./', 'localhost'],
    // The fully-qualified spelling of a name the guard refuses by name.
    ['http://localhost./', 'localhost'],
    ['http://LOCALHOST./', 'localhost'],
    // RFC 6761: the whole `.localhost` zone is loopback, refused by name.
    ['http://foo.localhost/', 'localhost'],
    ['http://Ollama.LOCALHOST:11434/', 'localhost'],
    ['http://admin.localhost./', 'localhost'],
    ['http://a.b.localhost/', 'localhost'],
    ['http://ssrf-redirect-hop.localhost:4300/', 'localhost'],
  ]
  test.each(refused)('classifies %s as %s', (url, reason) => {
    expect(classOf(url)).toBe(reason)
  })

  const accepted: string[] = [
    'http://100.63.255.255/',
    'http://100.128.0.1/',
    'http://198.17.255.255/',
    'http://198.20.0.1/',
    'http://192.0.1.1/',
    'http://223.255.255.255/',
    'http://126.255.255.255/',
    'http://128.0.0.1/',
    'http://9.255.255.255/',
    'http://11.0.0.0/',
    'http://169.253.255.255/',
    'http://169.255.0.0/',
    'http://192.167.255.255/',
    'http://192.169.0.0/',
    'http://[fbff::1]/',
    'http://[fe7f::1]/',
    'http://[2001:4860:4860::8888]/',
    'http://[::ffff:8.8.8.8]/',
    'http://[64:ff9b::808:808]/',
  ]
  test.each(accepted)('leaves %s unclassified', (url) => {
    expect(classOf(url)).toBeUndefined()
  })

  test('a name that merely contains `localhost` is not classified: hostnames are not resolved', () => {
    expect(classOf('http://notlocalhost.com/')).toBeUndefined()
    expect(classOf('http://localhost.example.com/')).toBeUndefined()
  })

  test('reads an address as a resolver writes it: no brackets, an interface, any case', () => {
    expect(classifyOutboundHost('::1')).toBe('localhost')
    expect(classifyOutboundHost('fe80::1%en0')).toBe('link-local')
    expect(classifyOutboundHost('FD00::1')).toBe('private-host')
    expect(classifyOutboundHost('10.0.0.1')).toBe('private-host')
    expect(classifyOutboundHost('93.184.216.34')).toBeUndefined()
  })
})

/**
 * Every row of the outbound address contract: a form, its addresses, the class
 * the guard refuses it with (`undefined`: allowed), and whether one of its
 * judgements is a cloud metadata address. An address written `[...]`-free is
 * read both as a URL host and as a resolver answer; `literalOnly` marks the
 * IPv4 spellings only a URL writes.
 */
interface ContractRow {
  readonly form: string
  readonly addresses: readonly string[]
  readonly expected: OutboundHostClass | undefined
  readonly metadata?: boolean
  /** NAT64 local-use: never reachable by a listed host, whatever its layout. */
  readonly unlistable?: boolean
  readonly literalOnly?: boolean
}

const OUTBOUND_ADDRESS_CONTRACT: readonly ContractRow[] = [
  { form: 'IPv4-mapped, dotted', addresses: ['::ffff:127.0.0.1'], expected: 'localhost' },
  { form: 'IPv4-mapped, hex, upper case', addresses: ['::FFFF:7F00:1'], expected: 'localhost' },
  { form: 'IPv4-mapped, private', addresses: ['::ffff:10.0.0.1'], expected: 'private-host' },
  { form: 'IPv4-mapped, metadata', addresses: ['::ffff:169.254.169.254'], expected: 'link-local' },
  { form: 'IPv4-mapped, public', addresses: ['::ffff:8.8.8.8'], expected: undefined },
  { form: 'IPv4-compatible, loopback', addresses: ['::127.0.0.1'], expected: 'localhost' },
  { form: 'IPv4-compatible, public', addresses: ['::8.8.8.8'], expected: undefined },
  { form: 'IPv4-translated, loopback', addresses: ['::ffff:0:127.0.0.1'], expected: 'localhost' },
  { form: 'IPv4-translated, public', addresses: ['::ffff:0:808:808'], expected: undefined },
  { form: '6to4, loopback', addresses: ['2002:7f00:1::'], expected: 'localhost' },
  {
    form: '6to4, private',
    addresses: ['2002:a00:1::', '2002:c0a8:101::'],
    expected: 'private-host',
  },
  { form: '6to4, link-local metadata', addresses: ['2002:a9fe:a9fe::'], expected: 'link-local' },
  {
    form: '6to4, carrier-grade NAT metadata',
    addresses: ['2002:6464:64c8::'],
    expected: 'private-host',
    metadata: true,
  },
  { form: '6to4, public', addresses: ['2002:808:808::'], expected: undefined },
  { form: 'NAT64, loopback', addresses: ['64:ff9b::127.0.0.1'], expected: 'localhost' },
  { form: 'NAT64, link-local', addresses: ['64:ff9b::a9fe:a9fe'], expected: 'link-local' },
  { form: 'NAT64, public', addresses: ['64:ff9b::8.8.8.8'], expected: undefined },
  {
    form: 'NAT64 local-use, loopback',
    addresses: ['64:ff9b:1::7f00:1'],
    expected: 'localhost',
    unlistable: true,
  },
  {
    form: 'NAT64 local-use, public',
    addresses: ['64:ff9b:1::808:808'],
    expected: 'private-host',
    unlistable: true,
  },
  {
    form: 'NAT64 local-use, another RFC 6052 layout',
    addresses: ['64:ff9b:1:a9fe:a9:fe00::', '64:ff9b:1:a9:fea9:fe::'],
    // The last 32 bits read as 0.0.0.0; the range alone refuses it from listing.
    expected: 'localhost',
    unlistable: true,
  },
  {
    form: 'Teredo, loopback server',
    addresses: ['2001:0:7f00:1::f7f7:f7f7'],
    expected: 'localhost',
  },
  {
    form: 'Teredo, client inverted to 127.0.0.1',
    addresses: ['2001:0:808:808::80ff:fffe'],
    expected: 'localhost',
  },
  {
    form: 'Teredo, client inverted to 10.0.0.1',
    addresses: ['2001:0:808:808::f5ff:fffe'],
    expected: 'private-host',
  },
  {
    form: 'Teredo, server and client public',
    addresses: ['2001:0:808:808::fefe:fefe'],
    expected: undefined,
  },
  {
    form: 'ISATAP, link-local prefix',
    addresses: ['fe80::5efe:127.0.0.1'],
    expected: 'link-local',
  },
  {
    form: 'ISATAP, global prefix, loopback',
    addresses: ['2a00:1450::5efe:7f00:1'],
    expected: 'localhost',
  },
  {
    form: 'ISATAP, global prefix, private',
    addresses: ['2a00:1450::200:5efe:a00:1'],
    expected: 'private-host',
  },
  {
    form: 'ISATAP, global prefix, public',
    addresses: ['2a00:1450::200:5efe:808:808'],
    expected: undefined,
  },
  { form: 'unique local', addresses: ['fc00::1', 'fd12:3456::1'], expected: 'private-host' },
  {
    form: 'cloud metadata, unique local',
    addresses: ['fd00:ec2::254'],
    expected: 'private-host',
    metadata: true,
  },
  { form: 'link-local', addresses: ['fe80::1', 'FE80::1'], expected: 'link-local' },
  { form: 'site-local', addresses: ['fec0::1'], expected: 'private-host' },
  { form: 'multicast', addresses: ['ff02::1'], expected: 'private-host' },
  { form: 'unspecified', addresses: ['::', '0:0:0:0:0:0:0:0'], expected: 'localhost' },
  {
    form: 'loopback, every spelling',
    addresses: ['::1', '0:0:0:0:0:0:0:1', '0000:0000:0000:0000:0000:0000:0000:0001', '::0001'],
    expected: 'localhost',
  },
  { form: 'documentation', addresses: ['2001:db8::1', '3fff::1'], expected: 'private-host' },
  {
    form: 'discard-only and dummy prefix',
    addresses: ['100::1', '100:0:0:1::1'],
    expected: 'private-host',
  },
  { form: 'benchmarking', addresses: ['2001:2::1'], expected: 'private-host' },
  { form: 'retired ORCHID', addresses: ['2001:10::1'], expected: 'private-host' },
  { form: 'segment routing', addresses: ['5f00::1'], expected: 'private-host' },
  {
    form: 'IETF block, globally reachable',
    addresses: ['2001:1::1', '2001:3::1', '2001:4:112::1', '2001:30::1'],
    expected: undefined,
  },
  { form: 'ORCHIDv2', addresses: ['2001:20::1'], expected: undefined },
  { form: 'public IPv6', addresses: ['2a00:1450:4007::1', '2606:4700::1111'], expected: undefined },
  { form: 'IPv4 loopback', addresses: ['127.0.0.1'], expected: 'localhost' },
  {
    form: 'IPv4 loopback, every other spelling',
    addresses: ['2130706433', '0x7f000001', '0177.0.0.1', '127.1'],
    expected: 'localhost',
    literalOnly: true,
  },
  { form: 'IPv4 short private', addresses: ['10.1'], expected: 'private-host', literalOnly: true },
  { form: 'IPv4 link-local metadata', addresses: ['169.254.169.254'], expected: 'link-local' },
  {
    form: 'IPv4 carrier-grade NAT metadata',
    addresses: ['100.100.100.200'],
    expected: 'private-host',
    metadata: true,
  },
  { form: 'IPv4 any', addresses: ['0.0.0.0'], expected: 'localhost' },
  { form: 'IPv4 public', addresses: ['8.8.8.8'], expected: undefined },
]

/** An address as a URL writes its host: bracketed when it is IPv6. */
const asUrl = (address: string): string =>
  address.includes(':') ? `http://[${address}]/` : `http://${address}/`

describe('an address is judged by the network it reaches', () => {
  const cases = OUTBOUND_ADDRESS_CONTRACT.flatMap((row) =>
    row.addresses.map((address) => ({ ...row, address }))
  )

  test.each(cases)('$form: $address as a URL host', ({ address, expected }) => {
    expect(classOf(asUrl(address))).toBe(expected)
  })

  test.each(cases.filter((row) => row.literalOnly !== true))(
    '$form: $address as a resolver answer',
    ({ address, expected }) => {
      expect(classifyOutboundHost(address)).toBe(expected)
    }
  )

  test.each(cases.filter((row) => row.literalOnly !== true))(
    '$form: $address reached by a listed host',
    ({ address, expected, metadata, unlistable }) => {
      const reachable = expected !== 'link-local' && metadata !== true && unlistable !== true
      expect(isReachableByListedHost(address)).toBe(reachable)
      expect(isReachableByListedHost(`[${address}]`)).toBe(reachable)
    }
  )

  test('a resolver answer with a zone is judged as the address', () => {
    expect(classifyOutboundHost('fe80::1%en0')).toBe('link-local')
    expect(classifyOutboundHost('2002:7f00:1::%eth0')).toBe('localhost')
  })

  test('the strictest judgement is the class reported', () => {
    // link-local range carrying a loopback address
    expect(classifyOutboundHost('fe80::5efe:7f00:1')).toBe('link-local')
    // NAT64 local-use range carrying a loopback address
    expect(classifyOutboundHost('64:ff9b:1::7f00:1')).toBe('localhost')
    // Teredo whose server is private and client link-local
    expect(classifyOutboundHost('2001:0:a00:1::5601:5601')).toBe('link-local')
  })

  test('a malformed address is no address and is judged as a name', () => {
    for (const value of [
      '2002:7f00:1:::',
      '1:2:3:4:5:6:7:8:9',
      '12345::1',
      '::ffff:1.2.3',
      ':1::',
    ]) {
      expect(classifyOutboundHost(value), value).toBeUndefined()
    }
  })
})

describe('isReachableByListedHost', () => {
  test('a private or loopback address may be reached by a listed host', () => {
    for (const address of ['10.0.0.5', '127.0.0.1', '::1', '[fd00::5]', '192.168.1.1']) {
      expect(isReachableByListedHost(address), address).toBe(true)
    }
  })

  test('a public address is not refused at all', () => {
    expect(isReachableByListedHost('93.184.216.34')).toBe(true)
  })

  test('a link-local or cloud metadata address never is, in any spelling', () => {
    for (const address of [
      '169.254.169.254',
      'fe80::1',
      '[fe80::1]',
      '100.100.100.200',
      'fd00:ec2::254',
      '[fd00:ec2:0:0:0:0:0:254]',
      '::ffff:100.100.100.200',
      '[::ffff:169.254.169.254]',
    ]) {
      expect(isReachableByListedHost(address), address).toBe(false)
    }
  })
})

describe('isPrivateOutboundHost', () => {
  test('answers whether the host has a class, whatever the operator relaxed', () => {
    expect(isPrivateOutboundHost('localhost')).toBe(true)
    expect(isPrivateOutboundHost('[::1]')).toBe(true)
    expect(isPrivateOutboundHost('169.254.169.254')).toBe(true)
    expect(isPrivateOutboundHost('example.com')).toBe(false)
  })
})
