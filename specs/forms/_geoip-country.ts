/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * A COUNTRY DATABASE OF THE SPEC'S OWN, IN THE MAXMIND FORMAT.
 *
 * A form's country gate reads the file the operator names in
 * `GEOIP_DATABASE`. A real GeoIP file is large, licensed and changes every
 * week, so the specs write a tiny one instead: a few documentation networks
 * (RFC 5737), each placed in one country. Any address outside them is in no
 * country, which is how a private network or an unlisted address reads.
 *
 * The file is an IPv4 MaxMind DB (format 2.0): a binary search tree of 24-bit
 * records, sixteen zero bytes, a data section of `{ country: { iso_code } }`
 * maps, then the metadata marker and map. It was checked against `mmdb-lib`'s
 * own reader when written.
 */

/** The networks the specs use, and the country each is placed in. */
export const GEOIP_NETWORKS = {
  /** A visitor in the United Kingdom. */
  GB: '192.0.2.0/24',
  /** A visitor in Sweden. */
  SE: '198.51.100.0/24',
  /** A visitor in France. */
  FR: '203.0.113.0/24',
} as const

/** One address in each network, and one in none. */
export const GEOIP_ADDRESSES = {
  GB: '192.0.2.10',
  SE: '198.51.100.20',
  FR: '203.0.113.30',
  /** A private address: the database places it in no country. */
  NONE: '10.20.30.40',
} as const

const encodeUnsigned = (value: number): number[] => {
  const bytes: number[] = []
  let rest = value
  while (rest > 0) {
    bytes.unshift(rest & 0xff)
    rest = Math.floor(rest / 256)
  }
  return bytes
}

/** The control byte (and the extended type and size bytes) of a field. */
const control = (type: number, size: number): number[] => {
  const sizeBits = size < 29 ? size : 29
  const sizeBytes = size < 29 ? [] : [size - 29]
  const head = type <= 7 ? [(type << 5) | sizeBits] : [sizeBits, type - 7]
  return [...head, ...sizeBytes]
}

const encodeString = (value: string): number[] => {
  const bytes = [...new TextEncoder().encode(value)]
  return [...control(2, bytes.length), ...bytes]
}

type Value =
  | { readonly kind: 'string'; readonly value: string }
  | { readonly kind: 'uint16' | 'uint32' | 'uint64'; readonly value: number }
  | { readonly kind: 'array'; readonly items: readonly Value[] }
  | { readonly kind: 'map'; readonly entries: Readonly<Record<string, Value>> }

const UNSIGNED_TYPE = { uint16: 5, uint32: 6, uint64: 9 } as const

const encode = (value: Value): number[] => {
  switch (value.kind) {
    case 'string':
      return encodeString(value.value)
    case 'uint16':
    case 'uint32':
    case 'uint64': {
      const bytes = encodeUnsigned(value.value)
      return [...control(UNSIGNED_TYPE[value.kind], bytes.length), ...bytes]
    }
    case 'array':
      return [...control(11, value.items.length), ...value.items.flatMap(encode)]
    case 'map': {
      const keys = Object.keys(value.entries)
      return [
        ...control(7, keys.length),
        ...keys.flatMap((key) => [...encodeString(key), ...encode(value.entries[key]!)]),
      ]
    }
  }
}

const str = (value: string): Value => ({ kind: 'string', value })

type RecordSlot =
  | { readonly kind: 'empty' }
  | { readonly kind: 'node'; readonly index: number }
  | { readonly kind: 'data'; readonly offset: number }

/** Writes the database to a fresh temporary directory and returns its path. */
export function writeCountryDatabase(
  networks: Readonly<Record<string, string>> = GEOIP_NETWORKS
): string {
  const data: number[] = []
  const nodes: [RecordSlot, RecordSlot][] = [[{ kind: 'empty' }, { kind: 'empty' }]]

  for (const [iso, cidr] of Object.entries(networks)) {
    const offset = data.length
    data.push(
      ...encode({
        kind: 'map',
        entries: { country: { kind: 'map', entries: { iso_code: str(iso) } } },
      })
    )
    const [address, bitsText] = cidr.split('/')
    const bits = Number(bitsText)
    const octets = address!.split('.').map(Number)
    const ip = ((octets[0]! << 24) >>> 0) + (octets[1]! << 16) + (octets[2]! << 8) + octets[3]!
    let current = 0
    for (let depth = 0; depth < bits; depth += 1) {
      const bit = (ip >>> (31 - depth)) & 1
      const node = nodes[current]!
      if (depth === bits - 1) {
        node[bit] = { kind: 'data', offset }
        break
      }
      const slot = node[bit]!
      if (slot.kind === 'node') {
        current = slot.index
      } else {
        nodes.push([{ kind: 'empty' }, { kind: 'empty' }])
        node[bit] = { kind: 'node', index: nodes.length - 1 }
        current = nodes.length - 1
      }
    }
  }

  const nodeCount = nodes.length
  const recordValue = (slot: RecordSlot): number =>
    slot.kind === 'node'
      ? slot.index
      : slot.kind === 'empty'
        ? nodeCount
        : nodeCount + 16 + slot.offset
  const tree = nodes.flatMap(([left, right]) =>
    [recordValue(left), recordValue(right)].flatMap((value) => [
      (value >>> 16) & 0xff,
      (value >>> 8) & 0xff,
      value & 0xff,
    ])
  )

  const metadata = encode({
    kind: 'map',
    entries: {
      binary_format_major_version: { kind: 'uint16', value: 2 },
      binary_format_minor_version: { kind: 'uint16', value: 0 },
      build_epoch: { kind: 'uint64', value: 1_762_819_200 },
      database_type: str('Sovrium-Spec-Country'),
      description: { kind: 'map', entries: { en: str('Documentation networks for the specs') } },
      ip_version: { kind: 'uint16', value: 4 },
      languages: { kind: 'array', items: [str('en')] },
      node_count: { kind: 'uint32', value: nodeCount },
      record_size: { kind: 'uint16', value: 24 },
    },
  })
  const marker = [0xab, 0xcd, 0xef, ...new TextEncoder().encode('MaxMind.com')]

  const bytes = Uint8Array.from([
    ...tree,
    ...new Array(16).fill(0),
    ...data,
    ...marker,
    ...metadata,
  ])
  const path = join(mkdtempSync(join(tmpdir(), 'sovrium-geoip-')), 'country.mmdb')
  writeFileSync(path, bytes)
  return path
}
