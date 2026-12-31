/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { formGateAdmits } from '@/domain/models/app/forms/form-access-gate-service'
import { makeCountryDatabase, type CountryFileReader } from './country-database'

/** An IPv4-only database file placing each listed address in its country. */
const filesOf = (places: Readonly<Record<string, string>>): CountryFileReader => ({
  modifiedAt: () => 1,
  load: () => ({
    ipVersion: 4,
    get: (address) => {
      const country = places[address]
      return country === undefined ? null : ({ country: { iso_code: country } } as never)
    },
  }),
})

/** The bytes of a MaxMind DB field: its control byte(s), then its payload. */
const field = (type: number, payload: readonly number[], size = payload.length): number[] => [
  ...(type <= 7 ? [(type << 5) | size] : [size, type - 7]),
  ...payload,
]
const text = (value: string): number[] => field(2, [...new TextEncoder().encode(value)])
const uint16 = (value: number): number[] => field(5, [value >> 8, value & 0xff])
const map = (entries: Readonly<Record<string, number[]>>): number[] =>
  field(
    7,
    Object.entries(entries).flatMap(([key, value]) => [...text(key), ...value]),
    Object.keys(entries).length
  )

/**
 * A real IPv4-only MaxMind DB file (24-bit records) placing `198.51.100.0/24`
 * in Sweden, written to a temporary directory: the library's own reader,
 * not a stand-in, decides what an IPv6 address reads as.
 */
const writeIpv4OnlyDatabase = (): string => {
  const prefix = [198, 51, 100].flatMap((octet) =>
    Array.from({ length: 8 }, (_, bit) => (octet >> (7 - bit)) & 1)
  )
  const nodeCount = prefix.length
  const data = map({ country: map({ iso_code: text('SE') }) })
  const tree = prefix.flatMap((bit, depth) => {
    const next = depth === nodeCount - 1 ? nodeCount + 16 : depth + 1
    const pair = bit === 0 ? [next, nodeCount] : [nodeCount, next]
    return pair.flatMap((value) => [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff])
  })
  const metadata = map({
    binary_format_major_version: uint16(2),
    binary_format_minor_version: uint16(0),
    build_epoch: field(9, [0x69, 0x12, 0x2b, 0x00]),
    database_type: text('Test-Country'),
    ip_version: uint16(4),
    languages: field(11, text('en'), 1),
    node_count: field(6, [nodeCount]),
    record_size: uint16(24),
  })
  const marker = [0xab, 0xcd, 0xef, ...new TextEncoder().encode('MaxMind.com')]
  const path = join(mkdtempSync(join(tmpdir(), 'sovrium-geoip-unit-')), 'country.mmdb')
  writeFileSync(
    path,
    Uint8Array.from([...tree, ...new Array(16).fill(0), ...data, ...marker, ...metadata])
  )
  return path
}

const SWEDEN = '198.51.100.20'
const BRITAIN = '192.0.2.10'

describe('makeCountryDatabase', () => {
  test('reads an IPv4-mapped IPv6 address as its IPv4 address', () => {
    const database = makeCountryDatabase('/geo.mmdb', [], filesOf({ [SWEDEN]: 'SE' }))
    expect(database.read(`::ffff:${SWEDEN}`)).toEqual({ kind: 'read', country: 'SE' })
    expect(database.read(`::FFFF:${SWEDEN}`)).toEqual({ kind: 'read', country: 'SE' })
  })

  test('a client address that is not an IP address, or a lookup that fails, is unavailable', () => {
    const database = makeCountryDatabase('/geo.mmdb', [], filesOf({ [SWEDEN]: 'SE' }))
    expect(database.read('unknown')).toEqual({ kind: 'unavailable' })
    expect(database.read('automation:nightly-digest')).toEqual({ kind: 'unavailable' })
    const failing: CountryFileReader = {
      modifiedAt: () => 1,
      load: () => ({
        ipVersion: 6,
        get: () => {
          throw new Error('corrupt tree')
        },
      }),
    }
    expect(makeCountryDatabase('/geo.mmdb', [], failing).read(SWEDEN)).toEqual({
      kind: 'unavailable',
    })
  })

  test('a database covering only IPv4 places no IPv6 address', () => {
    const database = makeCountryDatabase(writeIpv4OnlyDatabase(), [])
    expect(database.read(SWEDEN)).toEqual({ kind: 'read', country: 'SE' })
    expect(database.read(`::ffff:${SWEDEN}`)).toEqual({ kind: 'read', country: 'SE' })
    // The library alone would read these by their first 32 bits: no country, and Sweden.
    expect(database.read('2001:db8::1')).toEqual({ kind: 'unavailable' })
    expect(database.read('c633:6414::1')).toEqual({ kind: 'unavailable' })
  })

  test("an automation's in-process request is refused by a block list and an allow list alike", () => {
    const database = makeCountryDatabase('/geo.mmdb', [], filesOf({ [SWEDEN]: 'SE' }))
    const country = () => database.read('automation:nightly-digest')
    const admits = (countries: { block?: string[]; allow?: string[] }) =>
      formGateAdmits({ countries }, { country, account: undefined, now: 0 })
    expect(admits({ block: ['SE'] })).toBe(false)
    expect(admits({ allow: ['SE'] })).toBe(false)
  })

  test('two databases in one process answer each their own country', () => {
    const first = makeCountryDatabase('/first.mmdb', [], filesOf({ [BRITAIN]: 'GB' }))
    const second = makeCountryDatabase('/second.mmdb', [], filesOf({ [BRITAIN]: 'FR' }))
    expect(first.read(BRITAIN)).toEqual({ kind: 'read', country: 'GB' })
    expect(second.read(BRITAIN)).toEqual({ kind: 'read', country: 'FR' })
  })

  test('no database, or one that cannot be read, is unavailable', () => {
    expect(makeCountryDatabase(undefined, []).read(BRITAIN)).toEqual({ kind: 'unavailable' })
    const unreadable: CountryFileReader = {
      modifiedAt: () => undefined,
      load: () => ({ ipVersion: 6, get: () => null }),
    }
    expect(makeCountryDatabase('/gone.mmdb', [], unreadable).read(BRITAIN)).toEqual({
      kind: 'unavailable',
    })
  })
})
