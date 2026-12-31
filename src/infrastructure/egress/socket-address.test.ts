/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { judgeSocketAddress } from './socket-address'

const VARIABLES = [
  'SOVRIUM_ALLOW_PRIVATE_OUTBOUND',
  'SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS',
  'SOVRIUM_ALLOW_INSECURE',
  'SOVRIUM_EGRESS_ALLOW_HOSTS',
] as const

const saved = Object.fromEntries(VARIABLES.map((name) => [name, process.env[name]]))

beforeEach(() => {
  for (const name of VARIABLES) delete process.env[name]
})

afterEach(() => {
  for (const name of VARIABLES) {
    if (saved[name] === undefined) delete process.env[name]
    else process.env[name] = saved[name]
  }
})

const resolvingTo =
  (...addresses: readonly string[]) =>
  async () =>
    addresses

/** A name that answers a private address. */
const judgeInternal = () => judgeSocketAddress('db.internal.example', 5432, resolvingTo('10.0.0.5'))

describe('judgeSocketAddress', () => {
  test('dials the first address a public name resolves to', async () => {
    expect(await judgeSocketAddress('db.example', 5432, resolvingTo('93.184.216.34'))).toEqual({
      kind: 'address',
      address: '93.184.216.34',
    })
  })

  test('refuses a name any of whose addresses is private', async () => {
    expect(
      await judgeSocketAddress('db.example', 5432, resolvingTo('93.184.216.34', '10.0.0.5'))
    ).toEqual({ kind: 'refused' })
    expect(await judgeSocketAddress('127.0.0.1', 5432)).toEqual({ kind: 'refused' })
  })

  test('tells a name that resolves to nothing from a refused one', async () => {
    expect(await judgeSocketAddress('nowhere.example', 5432, resolvingTo())).toEqual({
      kind: 'unresolved',
    })
  })

  test('reaches a private host the operator listed with its port, and no other port', async () => {
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS'] = '127.0.0.1:5432'
    expect(await judgeSocketAddress('127.0.0.1', 5432)).toEqual({
      kind: 'address',
      address: '127.0.0.1',
    })
    expect(await judgeSocketAddress('127.0.0.1', 5433)).toEqual({ kind: 'refused' })
  })
})

describe('judgeSocketAddress under SOVRIUM_EGRESS_ALLOW_HOSTS', () => {
  const PUBLIC = '93.184.216.34'
  const reached = { kind: 'address', address: PUBLIC } as const
  const judge = (host: string, port = 22) => judgeSocketAddress(host, port, resolvingTo(PUBLIC))

  test('refuses a host the list does not name, before resolving its name', async () => {
    process.env['SOVRIUM_EGRESS_ALLOW_HOSTS'] = 'api.payments.example'
    const asked: string[] = []
    const verdict = await judgeSocketAddress('sftp.carrier.example', 22, async (host) => {
      asked.push(host)
      return [PUBLIC]
    })
    expect(verdict).toEqual({ kind: 'refused' })
    expect(asked).toEqual([])
    expect(await judge(PUBLIC)).toEqual({ kind: 'refused' })
  })

  test('reaches a listed host on any port, in any case and with a trailing dot', async () => {
    process.env['SOVRIUM_EGRESS_ALLOW_HOSTS'] = 'sftp.carrier.example'
    expect(await judge('sftp.carrier.example', 22)).toEqual(reached)
    expect(await judge('sftp.carrier.example', 2222)).toEqual(reached)
    expect(await judge('SFTP.Carrier.example.')).toEqual(reached)
  })

  test('judges the declared name, never the address behind it', async () => {
    process.env['SOVRIUM_EGRESS_ALLOW_HOSTS'] = PUBLIC
    expect(await judge(PUBLIC)).toEqual(reached)
    expect(await judge('sftp.carrier.example')).toEqual({ kind: 'refused' })
  })

  test('reads a wildcard as the subdomains of a domain, never the domain itself', async () => {
    process.env['SOVRIUM_EGRESS_ALLOW_HOSTS'] = '*.carrier.example'
    expect(await judge('sftp.carrier.example')).toEqual(reached)
    expect(await judge('carrier.example')).toEqual({ kind: 'refused' })
    expect(await judge('sftp-carrier.example')).toEqual({ kind: 'refused' })
  })

  test('matches an internationalised name and an IPv6 address in any spelling', async () => {
    process.env['SOVRIUM_EGRESS_ALLOW_HOSTS'] = 'xn--mbel-5qa.example,[2606:2800:220::1]'
    expect(await judge('möbel.example')).toEqual(reached)
    expect(await judgeSocketAddress('2606:2800:0220:0:0:0:0:1', 5432)).toEqual({
      kind: 'address',
      address: '2606:2800:0220:0:0:0:0:1',
    })
  })

  test('refuses a host no URL can write, and leaves it to the resolver when no list is set', async () => {
    expect(await judgeSocketAddress('two words', 22, resolvingTo())).toEqual({ kind: 'unresolved' })
    process.env['SOVRIUM_EGRESS_ALLOW_HOSTS'] = 'api.payments.example'
    expect(await judge('two words')).toEqual({ kind: 'refused' })
  })

  test('still refuses a listed host at a private address, unless the private list names it', async () => {
    process.env['SOVRIUM_EGRESS_ALLOW_HOSTS'] = 'db.internal.example'
    expect(await judgeInternal()).toEqual({ kind: 'refused' })
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS'] = 'db.internal.example'
    expect(await judgeInternal()).toEqual({ kind: 'address', address: '10.0.0.5' })
  })

  test('holds an unlisted host back even where private addresses are open to every host', async () => {
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = 'true'
    process.env['SOVRIUM_EGRESS_ALLOW_HOSTS'] = 'api.payments.example'
    expect(await judgeSocketAddress('127.0.0.1', 5432)).toEqual({ kind: 'refused' })
    process.env['SOVRIUM_EGRESS_ALLOW_HOSTS'] = '127.0.0.1'
    expect(await judgeSocketAddress('127.0.0.1', 5432)).toEqual({
      kind: 'address',
      address: '127.0.0.1',
    })
  })
})
