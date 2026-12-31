/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { validateOutboundUrl, type OutboundUrlReason } from './validate-outbound-url'

// SSRF guarding is ALWAYS ON by default — host-classification rules
// (loopback / link-local / RFC1918) fire regardless of NODE_ENV. They relax
// ONLY under the explicit `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` opt-out (see
// security-posture.ts → isSsrfRelaxed). The default `describe` below asserts
// the block-on contract; a second `describe` toggles the opt-out and asserts
// the relaxed (accept) path. The opt-out is saved/restored per block.
const ORIGINAL_OPT_OUT = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
const ORIGINAL_INSECURE = process.env.SOVRIUM_ALLOW_INSECURE

const expectAccept = (url: string) => {
  const result = validateOutboundUrl(url)
  if (!result.ok) {
    expect.unreachable(`expected ${url} to pass but was rejected as ${result.issue.reason}`)
  }
  return result.url
}

const expectReject = (url: string, reason: OutboundUrlReason) => {
  const result = validateOutboundUrl(url)
  if (result.ok) {
    expect.unreachable(`expected ${url} to be rejected as ${reason} but it passed`)
  }
  expect(result.issue.reason).toBe(reason)
  expect(result.issue.url).toBe(url)
}

const restoreOptOut = () => {
  if (ORIGINAL_OPT_OUT === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
  else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = ORIGINAL_OPT_OUT
  if (ORIGINAL_INSECURE === undefined) delete process.env.SOVRIUM_ALLOW_INSECURE
  else process.env.SOVRIUM_ALLOW_INSECURE = ORIGINAL_INSECURE
}

describe('validateOutboundUrl (SSRF enforced — default)', () => {
  beforeAll(() => {
    // Ensure no opt-out leaks in from the harness / parent env.
    delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
    delete process.env.SOVRIUM_ALLOW_INSECURE
  })
  afterAll(restoreOptOut)

  describe('accepts public URLs', () => {
    test('https public host', () => {
      expect(expectAccept('https://api.example.com/v1/webhooks').hostname).toBe('api.example.com')
    })
    test('http public host', () => {
      expect(expectAccept('http://api.example.com/path').protocol).toBe('http:')
    })
    test('public IPv4 (TEST-NET-3)', () => {
      expect(expectAccept('http://203.0.113.4/api').hostname).toBe('203.0.113.4')
    })
    test('172.x outside RFC1918 — 172.15.0.1', () => {
      expect(expectAccept('http://172.15.0.1').hostname).toBe('172.15.0.1')
    })
    test('172.x outside RFC1918 — 172.32.0.1', () => {
      expect(expectAccept('http://172.32.0.1').hostname).toBe('172.32.0.1')
    })
  })

  describe('rejects invalid URL strings', () => {
    test('not a URL', () => expectReject('not a url', 'invalid-url'))
    test('empty string', () => expectReject('', 'invalid-url'))
    test('garbage', () => expectReject('::::', 'invalid-url'))
  })

  describe('rejects unsupported protocols', () => {
    test('file://', () => expectReject('file:///etc/passwd', 'unsupported-protocol'))
    test('ftp://', () => expectReject('ftp://example.com/x', 'unsupported-protocol'))
    test('javascript:', () => expectReject('javascript:alert(1)', 'unsupported-protocol'))
    test('data:', () => expectReject('data:text/plain,hello', 'unsupported-protocol'))
  })

  describe('rejects localhost forms', () => {
    test('localhost', () => expectReject('http://localhost', 'localhost'))
    test('localhost.localdomain', () => expectReject('http://localhost.localdomain', 'localhost'))
    test('localhost with port', () => expectReject('http://localhost:9999', 'localhost'))
    test('127.0.0.1', () => expectReject('http://127.0.0.1', 'localhost'))
    test('127.0.0.1 with path', () => expectReject('http://127.0.0.1:8080/admin', 'localhost'))
    test('IPv6 ::1', () => expectReject('http://[::1]/', 'localhost'))
    test('0.0.0.0', () => expectReject('http://0.0.0.0', 'localhost'))
  })

  describe('rejects link-local (incl. AWS metadata)', () => {
    test('AWS instance metadata 169.254.169.254', () => {
      expectReject('http://169.254.169.254/latest/meta-data/', 'link-local')
    })
    test('any 169.254.x.x', () => {
      expectReject('http://169.254.1.1', 'link-local')
    })
    test('IPv6 fe80:: link-local', () => {
      expectReject('http://[fe80::1]/', 'link-local')
    })
  })

  describe('rejects RFC 1918 private CIDRs', () => {
    test('10.0.0.1', () => expectReject('http://10.0.0.1', 'private-host'))
    test('10.255.255.254', () => expectReject('http://10.255.255.254', 'private-host'))
    test('172.16.0.1', () => expectReject('http://172.16.0.1', 'private-host'))
    test('172.31.255.1', () => expectReject('http://172.31.255.1', 'private-host'))
    test('192.168.1.1', () => expectReject('http://192.168.1.1', 'private-host'))
    test('192.168.255.255', () => expectReject('http://192.168.255.255', 'private-host'))
    test('IPv6 fc00:: unique-local', () => {
      expectReject('http://[fc00::1]/', 'private-host')
    })
    test('IPv6 fd12:3456::1 unique-local', () => {
      expectReject('http://[fd12:3456::1]/', 'private-host')
    })
  })
})

describe('validateOutboundUrl: an address is judged by the network it reaches', () => {
  beforeAll(() => {
    delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
    delete process.env.SOVRIUM_ALLOW_INSECURE
  })
  afterAll(restoreOptOut)

  test.each([
    ['IPv4-mapped', '::FFFF:7F00:1', 'localhost'],
    ['IPv4-compatible', '::127.0.0.1', 'localhost'],
    ['IPv4-translated', '::ffff:0:127.0.0.1', 'localhost'],
    ['NAT64', '64:ff9b::a9fe:a9fe', 'link-local'],
    ['NAT64 local-use', '64:ff9b:1::808:808', 'private-host'],
    ['6to4', '2002:7f00:1::', 'localhost'],
    ['6to4 metadata', '2002:a9fe:a9fe::', 'link-local'],
    ['Teredo server', '2001:0:7f00:1::f7f7:f7f7', 'localhost'],
    ['Teredo client', '2001:0:808:808::f5ff:fffe', 'private-host'],
    ['ISATAP', '2a00:1450::5efe:7f00:1', 'localhost'],
    ['ISATAP on a link-local prefix', 'fe80::5efe:127.0.0.1', 'link-local'],
    ['site-local', 'fec0::1', 'private-host'],
    ['documentation', '2001:db8::1', 'private-host'],
    ['discard-only', '100::1', 'private-host'],
    ['retired ORCHID', '2001:10::1', 'private-host'],
    ['segment routing', '5f00::1', 'private-host'],
  ] as const)('an address is judged by the network it reaches: %s', (_form, address, reason) => {
    expectReject(`http://[${address}]/`, reason)
  })

  test.each([
    ['6to4', '2002:808:808::'],
    ['NAT64', '64:ff9b::8.8.8.8'],
    ['Teredo', '2001:0:808:808::fefe:fefe'],
    ['ISATAP', '2a00:1450::200:5efe:808:808'],
    ['IETF block, globally reachable', '2001:4:112::1'],
    ['ORCHIDv2', '2001:20::1'],
  ])('an address is judged by the network it reaches: %s, all public', (_form, address) => {
    expectAccept(`https://[${address}]/`)
  })

  test('a URL host written with a zone id is not a valid URL', () => {
    expectReject('http://[fe80::1%25eth0]/', 'invalid-url')
  })
})

describe('validateOutboundUrl (SSRF relaxed via SOVRIUM_ALLOW_PRIVATE_OUTBOUND)', () => {
  // With the explicit private-outbound opt-out set, loopback / private-IP /
  // link-local hosts are accepted so local dev workflows and the E2E mock
  // server (127.0.0.1:4300) work. The unsupported-protocol and invalid-url
  // gates still fire because they don't depend on the opt-out.
  beforeAll(() => {
    delete process.env.SOVRIUM_ALLOW_INSECURE
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND = '1'
  })
  afterAll(restoreOptOut)

  test('accepts 127.0.0.1 (E2E mock server)', () => {
    expect(expectAccept('http://127.0.0.1:4300/api/test').hostname).toBe('127.0.0.1')
  })
  test('accepts localhost', () => {
    expect(expectAccept('http://localhost:9999/path').hostname).toBe('localhost')
  })
  test('accepts RFC1918 (10.0.0.1)', () => {
    expect(expectAccept('http://10.0.0.1/').hostname).toBe('10.0.0.1')
  })
  test('accepts an IPv6 address carrying a loopback address', () => {
    expectAccept('http://[2002:7f00:1::]/')
  })
  test('accepts AWS metadata host (operator beware)', () => {
    expect(expectAccept('http://169.254.169.254/latest/').hostname).toBe('169.254.169.254')
  })
  test('still rejects file:// (programmer error, opt-out-independent)', () => {
    expectReject('file:///etc/passwd', 'unsupported-protocol')
  })
  test('still rejects invalid URL strings', () => {
    expectReject('not a url', 'invalid-url')
  })
})

describe('validateOutboundUrl (SSRF relaxed via master SOVRIUM_ALLOW_INSECURE)', () => {
  beforeAll(() => {
    delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
    process.env.SOVRIUM_ALLOW_INSECURE = '1'
  })
  afterAll(restoreOptOut)

  test('master opt-out also relaxes private outbound', () => {
    expect(expectAccept('http://10.0.0.1/').hostname).toBe('10.0.0.1')
  })
})

describe('validateOutboundUrl and SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS', () => {
  const LIST = '10.20.30.40,127.0.0.1:4300,[fd00::5],localhost,[2002:a00:1::]'
  const ORIGINAL_LIST = process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
  beforeAll(() => {
    delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND
    delete process.env.SOVRIUM_ALLOW_INSECURE
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = LIST
  })
  afterAll(() => {
    restoreOptOut()
    if (ORIGINAL_LIST === undefined) delete process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
    else process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = ORIGINAL_LIST
  })

  test('a listed private or loopback address is accepted, on its listed port only', () => {
    expectAccept('http://10.20.30.40/ledger')
    expectAccept('http://127.0.0.1:4300/ledger')
    expectAccept('http://[fd00:0::5]/ledger')
    expectAccept('http://localhost:9000/')
    expectReject('http://127.0.0.1:4301/ledger', 'localhost')
    expectReject('http://10.20.30.41/ledger', 'private-host')
    expectAccept('http://[2002:0a00:0001::]/ledger')
    expectReject('http://[2002:a00:2::]/ledger', 'private-host')
  })

  test('a link-local or cloud metadata address stays refused, listed or not', () => {
    expectReject('http://169.254.169.254/latest/meta-data/', 'link-local')
    expectReject('http://100.100.100.200/latest/meta-data/', 'private-host')
    expectReject('http://[::ffff:100.100.100.200]/', 'private-host')
    expectReject('http://[fd00:ec2::254]/', 'private-host')
    expectReject('http://[2002:6464:64c8::]/', 'private-host')
    expectReject('http://[2002:a9fe:a9fe::]/', 'link-local')
    // Listing one by value is a list the boot refuses; read anyway, it lists
    // nothing, so it opens neither itself nor the valid entries beside it.
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = `${LIST},169.254.169.254,fd00:ec2::254`
    expectReject('http://169.254.169.254/latest/meta-data/', 'link-local')
    expectReject('http://[fd00:ec2::254]/', 'private-host')
    expectReject('http://10.20.30.40/ledger', 'private-host')
    process.env.SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS = LIST
  })

  test('the scheme rule is not lifted', () => {
    expectReject('ftp://10.20.30.40/export.csv', 'unsupported-protocol')
  })
})
