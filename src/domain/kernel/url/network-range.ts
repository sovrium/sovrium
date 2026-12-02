/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Network ranges as an operator writes them: an IPv4 or IPv6 address, or a
 * CIDR range (`203.0.113.0/24`, `2001:db8:42::/48`). One reader serves both the
 * `auth.networkAccess` rules of an app and `SOVRIUM_CONSOLE_ALLOWED_NETWORKS`,
 * so the two accept exactly the same spellings.
 *
 * A range is kept as its family, its address bytes and its prefix length; an
 * address alone is the range of its own family's full length. An IPv4-mapped
 * IPv6 address (`::ffff:203.0.113.7`) is read as the IPv4 address it carries,
 * on both sides, so a client reaching a dual-stack listener matches the IPv4
 * rule written for it. Host bits set beyond the prefix (`203.0.113.7/24`) are
 * refused, since they read as a single address and cover a whole network.
 * Pure: values are parameters.
 */

/** One readable range. */
export interface NetworkRange {
  readonly family: 4 | 6
  readonly bytes: readonly number[]
  readonly prefix: number
}

type RangeReading =
  { readonly ok: true; readonly range: NetworkRange } | { readonly ok: false; readonly why: string }

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

/** The four bytes of a dotted IPv4 address, or `undefined`. */
const ipv4Bytes = (text: string): readonly number[] | undefined => {
  const match = IPV4_PATTERN.exec(text)
  if (match === null) return undefined
  const bytes = match.slice(1, 5).map(Number)
  return bytes.every((byte, index) => byte <= 255 && String(byte) === match[index + 1])
    ? bytes
    : undefined
}

/** The colon-separated groups of one side of `::`. */
const groupsOf = (part: string): readonly string[] => (part === '' ? [] : part.split(':'))

/** The sixteen bytes of an IPv6 address, from the URL parser's canonical spelling, or `undefined`. */
const ipv6Bytes = (text: string): readonly number[] | undefined => {
  if (!text.includes(':') || /[[\]%]/.test(text)) return undefined
  const canonical = URL.parse(`http://[${text}]/`)?.hostname.slice(1, -1)
  if (canonical === undefined) return undefined
  const [head = '', tail] = canonical.split('::')
  const left = groupsOf(head)
  const right = tail === undefined ? [] : groupsOf(tail)
  const zeros = Array.from({ length: 8 - left.length - right.length }, () => '0')
  const groups = [...left, ...zeros, ...right]
  return groups.flatMap((group) => {
    const value = Number.parseInt(group, 16)
    return [value >> 8, value & 0xff]
  })
}

/** An IPv4-mapped IPv6 address's IPv4 bytes, or `undefined`. */
const mappedIpv4 = (bytes: readonly number[]): readonly number[] | undefined =>
  bytes.length === 16 &&
  bytes.slice(0, 10).every((byte) => byte === 0) &&
  bytes[10] === 0xff &&
  bytes[11] === 0xff
    ? bytes.slice(12)
    : undefined

/** An address's family and bytes, an IPv4-mapped IPv6 address read as IPv4; or `undefined`. */
export const readAddress = (
  text: string
): { readonly family: 4 | 6; readonly bytes: readonly number[] } | undefined => {
  const v4 = ipv4Bytes(text)
  if (v4 !== undefined) return { family: 4, bytes: v4 }
  const v6 = ipv6Bytes(text)
  if (v6 === undefined) return undefined
  const mapped = mappedIpv4(v6)
  return mapped === undefined ? { family: 6, bytes: v6 } : { family: 4, bytes: mapped }
}

/** Whether every bit of `bytes` after the first `prefix` is zero. */
const hostBitsClear = (bytes: readonly number[], prefix: number): boolean =>
  bytes.every((byte, index) => {
    const kept = Math.max(0, Math.min(8, prefix - index * 8))
    const mask = kept === 0 ? 0 : (0xff << (8 - kept)) & 0xff
    return (byte & ~mask & 0xff) === 0
  })

/** Read one written range. */
export const readNetworkRange = (written: string): RangeReading => {
  const [addressText = '', prefixText, extra] = written.trim().split('/')
  if (extra !== undefined) return { ok: false, why: 'more than one /' }
  const address = readAddress(addressText)
  if (address === undefined) return { ok: false, why: 'not an IPv4 or IPv6 address' }
  const full = address.family === 4 ? 32 : 128
  if (prefixText === undefined) return { ok: true, range: { ...address, prefix: full } }
  if (!/^\d{1,3}$/.test(prefixText) || Number(prefixText) > full) {
    return { ok: false, why: `a prefix length outside 0 to ${String(full)}` }
  }
  const prefix = Number(prefixText)
  if (!hostBitsClear(address.bytes, prefix)) {
    return { ok: false, why: 'address bits set beyond the prefix length' }
  }
  return { ok: true, range: { ...address, prefix } }
}

/** Whether `address` (as written by the client-address reader) falls in `range`. */
export const rangeContains = (range: NetworkRange, address: string): boolean => {
  const client = readAddress(address)
  if (client === undefined || client.family !== range.family) return false
  return client.bytes.every((byte, index) => {
    const kept = Math.max(0, Math.min(8, range.prefix - index * 8))
    const mask = kept === 0 ? 0 : (0xff << (8 - kept)) & 0xff
    return (byte & mask) === ((range.bytes[index] ?? 0) & mask)
  })
}
