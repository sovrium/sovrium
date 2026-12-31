/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  allowsEgressHost,
  EGRESS_ALLOW_HOSTS_VAR,
  parseEgressAllowHosts,
} from './egress-allow-hosts'

const hostsOf = (raw: string) => {
  const reading = parseEgressAllowHosts(raw)
  if (!reading.ok) throw new Error(reading.refusal)
  if (reading.hosts === undefined) throw new Error('unexpectedly unrestricted')
  return reading.hosts
}

const allows = (raw: string, url: string): boolean => allowsEgressHost(hostsOf(raw), new URL(url))

const refusalOf = (raw: string): string => {
  const reading = parseEgressAllowHosts(raw)
  if (reading.ok) throw new Error(`"${raw}" was accepted`)
  return reading.refusal
}

describe('SOVRIUM_EGRESS_ALLOW_HOSTS', () => {
  test('restricts nothing when unset or empty', () => {
    expect(parseEgressAllowHosts(undefined)).toEqual({ ok: true, hosts: undefined })
    expect(parseEgressAllowHosts('')).toEqual({ ok: true, hosts: undefined })
  })

  test('refuses a value that lists no host at all', () => {
    expect(refusalOf(' , ')).toContain(`${EGRESS_ALLOW_HOSTS_VAR} lists no host`)
  })

  test('reads exact hosts, addresses and suffixes as the URL parser writes them', () => {
    expect(
      hostsOf('API.Stripe.com, 203.0.113.7,[2001:db8::7],2001:db8::8,*.Partner.Example,bücher.test')
    ).toEqual([
      { kind: 'exact', host: 'api.stripe.com' },
      { kind: 'exact', host: '203.0.113.7' },
      { kind: 'exact', host: '[2001:db8::7]' },
      { kind: 'exact', host: '[2001:db8::8]' },
      { kind: 'subdomains', suffix: 'partner.example' },
      { kind: 'exact', host: 'xn--bcher-kva.test' },
    ])
  })

  test('matches an exact host in any case, with a trailing dot, on any port', () => {
    expect(allows('api.stripe.com', 'https://API.STRIPE.COM/v1/charges')).toBe(true)
    expect(allows('api.stripe.com', 'https://api.stripe.com.:8443/v1')).toBe(true)
    expect(allows('api.stripe.com', 'https://stripe.com/v1')).toBe(false)
    expect(allows('api.stripe.com', 'https://api.stripe.com.evil.example/v1')).toBe(false)
  })

  test('matches every subdomain of a suffix, never the suffix itself or a look-alike', () => {
    expect(allows('*.partner.example', 'https://api.partner.example/x')).toBe(true)
    expect(allows('*.partner.example', 'https://eu.api.partner.example/x')).toBe(true)
    expect(allows('*.partner.example', 'https://partner.example/x')).toBe(false)
    expect(allows('*.partner.example', 'https://evilpartner.example/x')).toBe(false)
    expect(allows('*.partner.example', 'https://partner.example.evil.test/x')).toBe(false)
  })

  test('matches an IP address by value', () => {
    expect(allows('2001:db8::7', 'https://[2001:0db8:0:0:0:0:0:7]/x')).toBe(true)
    expect(allows('203.0.113.7', 'http://203.0.113.8/x')).toBe(false)
  })

  test('refuses every entry wider than one host or one suffix, naming it', () => {
    for (const [entry, why] of [
      ['*', 'every host'],
      ['*.com', 'a whole top-level domain'],
      ['api.*.example', 'a wildcard inside a name'],
      ['*.*.example', 'a wildcard inside a name'],
      ['10.0.0.0/8', 'a network range or a path'],
      ['https://api.stripe.com', 'a scheme'],
      ['api.stripe.com/v1', 'a network range or a path'],
      ['api.stripe.com:443', 'a port'],
      ['api.stripe.com:80', 'a port'],
      ['[2001:db8::7]:443', 'a port'],
      ['user@api.example.com', 'a user name'],
      ['api stripe.com', 'not a host name'],
    ] as const) {
      const refusal = refusalOf(`api.stripe.com,${entry}`)
      expect(refusal, entry).toContain(`"${entry}"`)
      expect(refusal, entry).toContain(why)
      expect(refusal, entry).toContain(EGRESS_ALLOW_HOSTS_VAR)
    }
  })
})
