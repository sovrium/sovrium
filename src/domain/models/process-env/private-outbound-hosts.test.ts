/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { listsPrivateOutboundHost, parsePrivateOutboundHosts } from './private-outbound-hosts'

const hostsOf = (raw: string) => {
  const reading = parsePrivateOutboundHosts(raw)
  if (!reading.ok) throw new Error(reading.refusal)
  return reading.hosts
}

const lists = (raw: string, url: string): boolean =>
  listsPrivateOutboundHost(hostsOf(raw), new URL(url))

describe('SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS', () => {
  test('lists nothing when unset or blank', () => {
    expect(parsePrivateOutboundHosts(undefined)).toEqual({ ok: true, hosts: [] })
    expect(parsePrivateOutboundHosts(' , ')).toEqual({ ok: true, hosts: [] })
  })

  test('reads names, addresses and ports as the URL parser writes them', () => {
    expect(
      hostsOf('LEDGER-Sidecar.test, 10.0.4.12:8443,[fd00::5]:9000,fd00::6,bücher.test')
    ).toEqual([
      { host: 'ledger-sidecar.test' },
      { host: '10.0.4.12', port: 8443 },
      { host: '[fd00::5]', port: 9000 },
      { host: '[fd00::6]' },
      { host: 'xn--bcher-kva.test' },
    ])
  })

  test('matches a name in any case, an address in any spelling, and a port only when listed', () => {
    expect(lists('ledger-sidecar.test', 'http://LEDGER-SIDECAR.test:4300/x')).toBe(true)
    expect(lists('ledger-sidecar.test', 'http://ledger-sidecar.test.:4300/x')).toBe(false)
    expect(lists('ledger-sidecar.test', 'http://payroll.ledger-sidecar.test/x')).toBe(false)
    expect(lists('[::ffff:7f00:1]', 'http://[::ffff:127.0.0.1]/')).toBe(true)
    expect(lists('fd00:0:0::5', 'http://[fd00::5]/')).toBe(true)
    expect(lists('ledger-sidecar.test:443', 'https://ledger-sidecar.test/x')).toBe(true)
    expect(lists('ledger-sidecar.test:443', 'http://ledger-sidecar.test/x')).toBe(false)
    expect(lists('ledger-sidecar.test:1', 'http://ledger-sidecar.test:4300/x')).toBe(false)
    expect(lists('bücher.test', 'https://BÜCHER.test/')).toBe(true)
  })

  test('refuses an entry wider than one host, naming the variable and the entry', () => {
    for (const entry of [
      '*.corp.example',
      '.corp.example',
      'ledger..test',
      'ledger%2etest',
      'fe80::1%eth0',
      '10.0.0.0/8',
      'ledger.test/api',
      'ops@ledger.test',
      'ledger.test:',
      'ledger.test:0',
      'ledger.test:65536',
      'ledger.test:http',
      '[fd00::5',
      '[fd00::5]x',
    ]) {
      const reading = parsePrivateOutboundHosts(`ledger.test,${entry}`)
      expect(reading.ok, entry).toBe(false)
      if (!reading.ok) {
        expect(reading.refusal).toContain('SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS')
        expect(reading.refusal).toContain(`"${entry}"`)
      }
    }
  })

  test('accepts a private or loopback IP literal, and a name whatever it resolves to', () => {
    expect(parsePrivateOutboundHosts('ledger.test,10.0.0.5,[::1],127.0.0.1:8443').ok).toBe(true)
    expect(parsePrivateOutboundHosts('metadata.google.internal').ok).toBe(true)
  })

  test('accepts an address that carries a private or loopback address: it is judged by the network it reaches', () => {
    expect(parsePrivateOutboundHosts('[2002:a00:1::],[::ffff:0:a00:1],fec0::1').ok).toBe(true)
  })

  test('refuses a listed link-local or cloud metadata IP literal, in any spelling, naming it', () => {
    for (const entry of [
      '169.254.169.254:80',
      'fe80::1',
      '[fe80::1]',
      '100.100.100.200',
      'fd00:ec2::254',
      '[::ffff:169.254.169.254]',
      // An address that carries one is judged by the network it reaches.
      '[2002:a9fe:a9fe::]',
      '2002:6464:64c8::',
      '[64:ff9b::100.100.100.200]',
      '[2001:0:a9fe:a9fe::f7f7:f7f7]',
      '[fe80::5efe:a00:1]',
      // NAT64 local-use, whatever layout places the IPv4 address.
      '[64:ff9b:1::7f00:1]',
      '[64:ff9b:1:a9fe:a9:fe00::]',
      '64:ff9b:1:a9:fea9:fe::',
    ]) {
      const reading = parsePrivateOutboundHosts(`ledger.test,${entry}`)
      expect(reading.ok, entry).toBe(false)
      if (!reading.ok) {
        expect(reading.refusal).toBe(
          `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS: "${entry}" is never reachable (a link-local or cloud metadata address stays refused even when listed); list exact host names or IP addresses, each optionally followed by :port.`
        )
      }
    }
  })
})
