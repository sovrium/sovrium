/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The class of an outbound request's host, judged by how it is WRITTEN.
 *
 * Pure: no environment, no resolver. Whether the operator has relaxed the
 * guard, and which hosts the operator listed, is read by the outbound guard
 * (`infrastructure/egress/validate-outbound-url.ts`) in front of this
 * judgement; what a name resolves to is judged by `host-resolution.ts` with
 * the same classes. Kept here, in the domain, so the boot-time reading of the
 * listed hosts (`models/process-env/private-outbound-hosts.ts`) asks the very
 * judgement the guard applies, without importing the guard.
 *
 * The classes:
 *   - Localhost forms (`localhost`, any name under `.localhost`,
 *     `localhost.localdomain`, `127.0.0.0/8`, `::1`, `0.0.0.0`, `::`) →
 *     `'localhost'`
 *   - Link-local (169.254.0.0/16 incl. AWS metadata 169.254.169.254, IPv6
 *     fe80::/10) → `'link-local'`
 *   - RFC 1918 private IPv4 (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16),
 *     0.0.0.0/8, carrier-grade NAT 100.64.0.0/10, 198.18.0.0/15,
 *     192.0.0.0/24, multicast and reserved 224.0.0.0/3, IPv6 unique-local
 *     (fc00::/7), site-local (fec0::/10), multicast (ff00::/8) and the IPv6
 *     blocks that reach no public network (discard-only, NAT64 local-use, the
 *     IETF protocol block outside its globally reachable assignments,
 *     documentation, segment routing) → `'private-host'`
 *   - An IPv6 address that carries an IPv4 address (IPv4-mapped,
 *     IPv4-compatible, IPv4-translated, NAT64, 6to4, Teredo, ISATAP) is judged
 *     by that IPv4 address too; the strictest judgement is its class.
 *     Addresses are compared by value, so every spelling of one address gets
 *     one answer.
 */

import { parseIpv6Groups } from '@/domain/kernel/url/rate-limit-key'

/** The class of a host the outbound guard refuses; a public host has none. */
export type OutboundHostClass = 'private-host' | 'localhost' | 'link-local'

/**
 * The hostname in the one spelling the checks below read.
 *
 * Bun's URL parser (unlike WHATWG) keeps the brackets on IPv6 hostnames
 * (`[::1]`, not `::1`), so they are stripped. A single trailing dot is the
 * fully-qualified spelling of the same name — `localhost.` resolves exactly
 * where `localhost` does — so it is dropped too; URL parsing already does that
 * for an IPv4 literal (`127.0.0.1.`) but leaves a name alone. An IPv6 address
 * the resolver writes with its interface (`fe80::1%2`) is the same address, so
 * the interface is dropped and the address alone is judged.
 */
const normaliseHost = (hostname: string): string => {
  const lower = hostname.toLowerCase()
  const bare = lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower
  const unscoped = bare.includes(':') ? bare.replace(/%.*$/, '') : bare
  return unscoped.endsWith('.') ? unscoped.slice(0, -1) : unscoped
}

/**
 * Refuse by NAME what needs no resolution to know: RFC 6761 makes the whole
 * `.localhost` zone loopback, and resolvers answer it (macOS does), so any name
 * under it reaches this machine. `host` is already lower-cased with one trailing
 * dot dropped by `normaliseHost`.
 */
const classifyByName = (host: string): OutboundHostClass | undefined => {
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === 'localhost.localdomain' ||
    host === '0.0.0.0'
  ) {
    return 'localhost'
  }
  return undefined
}

/** The eight 16-bit groups of an IPv6 address, as `parseIpv6Groups` reads them. */
type Ipv6Groups = readonly number[]

/** The four octets of an IPv4 address. */
type Ipv4Octets = readonly [number, number, number, number]

/** The address held in two 16-bit groups. */
const octetsOf = (high: number, low: number): Ipv4Octets => [
  high >> 8,
  high & 0xff,
  low >> 8,
  low & 0xff,
]

const group = (groups: Ipv6Groups, index: number): number => groups[index] ?? 0

/** Whether groups `from` (inclusive) to `to` (exclusive) are all zero. */
const zeroBetween = (groups: Ipv6Groups, from: number, to: number): boolean =>
  groups.slice(from, to).every((value) => value === 0)

/** The IPv4 address in the last 32 bits. */
const lastThirtyTwoBits = (groups: Ipv6Groups): readonly Ipv4Octets[] => [
  octetsOf(group(groups, 6), group(groups, 7)),
]

/**
 * The IPv6 forms that carry an IPv4 address the packet is delivered to, and
 * where each holds it. One address may match several forms; every address
 * carried is judged.
 */
const CARRYING_FORMS: readonly {
  readonly holds: (groups: Ipv6Groups) => boolean
  readonly carried: (groups: Ipv6Groups) => readonly Ipv4Octets[]
}[] = [
  // IPv4-mapped `::ffff:0:0/96`.
  { holds: (g) => zeroBetween(g, 0, 5) && group(g, 5) === 0xff_ff, carried: lastThirtyTwoBits },
  // IPv4-compatible `::/96`, which holds `::` itself.
  { holds: (g) => zeroBetween(g, 0, 6), carried: lastThirtyTwoBits },
  // IPv4-translated `::ffff:0:0:0/96`.
  {
    holds: (g) => zeroBetween(g, 0, 4) && group(g, 4) === 0xff_ff && group(g, 5) === 0,
    carried: lastThirtyTwoBits,
  },
  // NAT64 well-known `64:ff9b::/96` and local-use `64:ff9b:1::/48`.
  {
    holds: (g) =>
      group(g, 0) === 0x64 &&
      group(g, 1) === 0xff_9b &&
      (zeroBetween(g, 2, 6) || group(g, 2) === 1),
    carried: lastThirtyTwoBits,
  },
  // 6to4 `2002::/16`: the second and third groups.
  { holds: (g) => group(g, 0) === 0x20_02, carried: (g) => [octetsOf(group(g, 1), group(g, 2))] },
  // Teredo `2001::/32`: the server in bits 32 to 63, the client inverted in the last 32.
  {
    holds: (g) => group(g, 0) === 0x20_01 && group(g, 1) === 0,
    carried: (g) => [
      octetsOf(group(g, 2), group(g, 3)),
      octetsOf(~group(g, 6) & 0xff_ff, ~group(g, 7) & 0xff_ff),
    ],
  },
  // ISATAP, any prefix: an interface identifier `0000:5efe`, `0100:5efe`,
  // `0200:5efe` or `0300:5efe` followed by the IPv4 address.
  {
    holds: (g) => (group(g, 4) & 0xfc_ff) === 0 && group(g, 5) === 0x5e_fe,
    carried: lastThirtyTwoBits,
  },
]

/**
 * NAT64 local-use `64:ff9b:1::/48`. Its prefix may place the IPv4 address in
 * any RFC 6052 layout, so the whole block is never reachable by a listed host.
 */
const isNat64LocalUse = (groups: Ipv6Groups): boolean =>
  group(groups, 0) === 0x64 && group(groups, 1) === 0xff_9b && group(groups, 2) === 1

/** Whether `groups` is inside the IETF protocol block's globally reachable assignments, or Teredo. */
const isReachableIetfAssignment = (groups: Ipv6Groups): boolean => {
  const second = group(groups, 1)
  const last = group(groups, 7)
  return (
    second === 0 || // Teredo, judged by the addresses it carries
    (second === 1 && zeroBetween(groups, 2, 7) && last >= 1 && last <= 3) || // 2001:1::1 to ::3
    second === 3 || // 2001:3::/32
    (second === 4 && group(groups, 2) === 0x1_12) || // 2001:4:112::/48
    (second & 0xff_f0) === 0x20 || // ORCHIDv2 2001:20::/28
    (second & 0xff_f0) === 0x30 // 2001:30::/28
  )
}

/** The IPv6 ranges refused for themselves, read off the groups. */
const IPV6_RANGES: readonly {
  readonly reason: OutboundHostClass
  readonly holds: (groups: Ipv6Groups) => boolean
}[] = [
  // `::1` and `::`.
  { reason: 'localhost', holds: (g) => zeroBetween(g, 0, 7) && group(g, 7) <= 1 },
  { reason: 'link-local', holds: (g) => (group(g, 0) & 0xff_c0) === 0xfe_80 }, // fe80::/10
  { reason: 'private-host', holds: (g) => (group(g, 0) & 0xfe_00) === 0xfc_00 }, // fc00::/7
  { reason: 'private-host', holds: (g) => (group(g, 0) & 0xff_c0) === 0xfe_c0 }, // fec0::/10
  { reason: 'private-host', holds: (g) => (group(g, 0) & 0xff_00) === 0xff_00 }, // ff00::/8
  // Discard-only `100::/64` and the dummy prefix `100:0:0:1::/64`.
  {
    reason: 'private-host',
    holds: (g) => group(g, 0) === 0x1_00 && zeroBetween(g, 1, 3) && group(g, 3) <= 1,
  },
  // NAT64 local-use `64:ff9b:1::/48`.
  { reason: 'private-host', holds: (g) => isNat64LocalUse(g) },
  // The IETF protocol block `2001::/23`, benchmarking and ORCHID with it.
  {
    reason: 'private-host',
    holds: (g) => group(g, 0) === 0x20_01 && group(g, 1) < 0x2_00 && !isReachableIetfAssignment(g),
  },
  // Documentation `2001:db8::/32` and `3fff::/20`.
  { reason: 'private-host', holds: (g) => group(g, 0) === 0x20_01 && group(g, 1) === 0xd_b8 },
  {
    reason: 'private-host',
    holds: (g) => group(g, 0) === 0x3f_ff && (group(g, 1) & 0xf0_00) === 0,
  },
  { reason: 'private-host', holds: (g) => group(g, 0) === 0x5f_00 }, // segment routing 5f00::/16
]

const IPV4_PRIVATE_RANGES: readonly {
  readonly reason: OutboundHostClass
  readonly match: (a: number, b: number, c: number) => boolean
}[] = [
  { reason: 'localhost', match: (a) => a === 127 },
  { reason: 'link-local', match: (a, b) => a === 169 && b === 254 },
  { reason: 'private-host', match: (a) => a === 10 || a === 0 },
  { reason: 'private-host', match: (a, b) => a === 172 && b >= 16 && b <= 31 },
  { reason: 'private-host', match: (a, b) => a === 192 && b === 168 },
  // Carrier-grade NAT (RFC 6598): cloud and overlay networks put their own
  // internal services here — one metadata service answers at 100.100.100.200.
  { reason: 'private-host', match: (a, b) => a === 100 && b >= 64 && b <= 127 },
  // Benchmarking (RFC 2544) and IETF protocol assignments (RFC 6890).
  { reason: 'private-host', match: (a, b) => a === 198 && (b === 18 || b === 19) },
  { reason: 'private-host', match: (a, b, c) => a === 192 && b === 0 && c === 0 },
  // Multicast 224.0.0.0/4 and reserved 240.0.0.0/4, broadcast included.
  { reason: 'private-host', match: (a) => a >= 224 },
]

/** The class of an IPv4 address; `0.0.0.0` is this machine, as its name is. */
const classifyOctets = ([a, b, c, d]: Ipv4Octets): OutboundHostClass | undefined =>
  a === 0 && b === 0 && c === 0 && d === 0
    ? 'localhost'
    : IPV4_PRIVATE_RANGES.find((range) => range.match(a, b, c))?.reason

/** The four octets of a dotted IPv4 host, or `undefined` when it is not one. */
const dottedOctets = (host: string): Ipv4Octets | undefined => {
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4Match === null) return undefined
  return [Number(ipv4Match[1]), Number(ipv4Match[2]), Number(ipv4Match[3]), Number(ipv4Match[4])]
}

/** From the strictest down: the class reported when several judgements refuse. */
const STRICTEST_FIRST: readonly OutboundHostClass[] = ['link-local', 'localhost', 'private-host']

/**
 * Every judgement of one address, read once.
 *
 * An IPv6 literal is parsed to its 128-bit value (eight groups) once, whatever
 * its spelling, and judged by its own range AND by every IPv4 address it
 * carries: `[::ffff:127.0.0.1]`, `[::ffff:7f00:1]` and `[2002:7f00:1::]` all
 * reach 127.0.0.1. A dotted IPv4 host is judged as itself. A name has no
 * judgement here.
 */
interface AddressJudgement {
  readonly classes: readonly (OutboundHostClass | undefined)[]
  readonly carried: readonly Ipv4Octets[]
  readonly groups?: Ipv6Groups
}

const judgeAddress = (host: string): AddressJudgement => {
  const groups = host.includes(':') ? parseIpv6Groups(host) : undefined
  if (groups === undefined) {
    const octets = dottedOctets(host)
    return octets === undefined
      ? { classes: [], carried: [] }
      : { classes: [classifyOctets(octets)], carried: [octets] }
  }
  const carried = CARRYING_FORMS.filter((form) => form.holds(groups)).flatMap((form) =>
    form.carried(groups)
  )
  const ranges = IPV6_RANGES.filter((range) => range.holds(groups)).map((range) => range.reason)
  return { classes: [...ranges, ...carried.map(classifyOctets)], carried, groups }
}

const strictestOf = (
  classes: readonly (OutboundHostClass | undefined)[]
): OutboundHostClass | undefined => STRICTEST_FIRST.find((reason) => classes.includes(reason))

/**
 * Identify a private/internal host shape, or `undefined` for public hosts.
 * A name is refused by how it is written; an address by the strictest of its
 * judgements, so `[fe80::5efe:127.0.0.1]` is `'link-local'`, not `'localhost'`.
 */
const classifyNormalisedHost = (host: string): OutboundHostClass | undefined =>
  classifyByName(host) ?? strictestOf(judgeAddress(host).classes)

/**
 * The class of `hostname` — a URL's hostname, or an address a resolver
 * answered — or `undefined` for a public host. Any spelling: brackets, case,
 * one trailing dot and an IPv6 interface are read past.
 */
export const classifyOutboundHost = (hostname: string): OutboundHostClass | undefined =>
  classifyNormalisedHost(normaliseHost(hostname))

/**
 * The cloud metadata endpoints outside the link-local range: `100.100.100.200`
 * (inside carrier-grade NAT) and `fd00:ec2::254` (inside unique-local). No
 * integration needs them, so no listing lifts them, in any form that carries
 * them.
 */
const METADATA_IPV4: Ipv4Octets = [100, 100, 100, 200]
const METADATA_IPV6: Ipv6Groups = [0xfd_00, 0x0e_c2, 0, 0, 0, 0, 0, 0x02_54]

/** Whether an address's judgement names a cloud metadata address. */
const isCloudMetadataAddress = ({ carried, groups }: AddressJudgement): boolean =>
  carried.some((octets) => octets.every((octet, index) => octet === METADATA_IPV4[index])) ||
  (groups !== undefined && groups.every((value, index) => value === METADATA_IPV6[index]))

/** Whether no listing may lift an address: a metadata address, or NAT64 local-use. */
const isNeverListable = (judgement: AddressJudgement): boolean =>
  isCloudMetadataAddress(judgement) ||
  (judgement.groups !== undefined && isNat64LocalUse(judgement.groups))

/**
 * Whether a host `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists may reach
 * `address` — the listed host itself, or one its name resolved to: one whose
 * every judgement is private or loopback, never one judged link-local,
 * carrying a cloud metadata address, or under NAT64 local-use. An address the guard does not refuse at
 * all answers `true`.
 */
export const isReachableByListedHost = (address: string): boolean => {
  const host = normaliseHost(address)
  const judgement = judgeAddress(host)
  const reason = classifyByName(host) ?? strictestOf(judgement.classes)
  return reason === undefined || (reason !== 'link-local' && !isNeverListable(judgement))
}

/**
 * Whether `hostname` names a private, loopback or link-local target.
 *
 * The same classification the outbound guard applies, read WITHOUT the
 * relaxation flag in front of it. A caller can need the shape of the host
 * independently of whether the operator has opted out of the guard —
 * `sovrium init --from-url` relaxes its https-only rule for a local fixture and
 * must not relax it for a public host at the same time, and the opt-out alone
 * cannot tell those apart.
 */
export const isPrivateOutboundHost = (hostname: string): boolean =>
  classifyOutboundHost(hostname) !== undefined
