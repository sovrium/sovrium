/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rangeContains, readNetworkRange } from '@/domain/kernel/url/network-range'
import { storedRoleNames } from './two-factor-requirement-service'
import type { NETWORK_ACCESS_SURFACES, NetworkAccessRule } from './network-access'

/**
 * Network access rules (`auth.networkAccess`), as the request gate and the
 * sign-in guard read them.
 *
 * For an account on a surface, the rules that name both apply: a rule with no
 * `roles` names every signed-in account, one with no `surfaces` names all
 * three. With none, nothing is restricted; with some, the client address must
 * fall in one of their `allow` lists. Pure: the account's stored role and the
 * client address are parameters.
 */

/** A surface a rule can name. */
export type NetworkSurface = (typeof NETWORK_ACCESS_SURFACES)[number]

const ALL_SURFACES: readonly NetworkSurface[] = ['app', 'api', 'console']

/** The rules an auth block declares, typed loosely: callers hold narrow shapes. */
export const networkRulesOf = (
  auth: { readonly networkAccess?: unknown } | undefined
): readonly NetworkAccessRule[] =>
  Array.isArray(auth?.networkAccess) ? (auth.networkAccess as readonly NetworkAccessRule[]) : []

/** Whether a rule names an account of this stored role. */
const namesRole = (rule: NetworkAccessRule, role: string | null | undefined): boolean => {
  if (rule.roles === undefined) return true
  const listed = new Set(rule.roles)
  return storedRoleNames(role).some((name) => listed.has(name))
}

/** Whether a rule names this surface. */
const namesSurface = (rule: NetworkAccessRule, surface: NetworkSurface): boolean =>
  rule.surfaces === undefined || rule.surfaces.includes(surface)

/** Whether `address` falls in one of the rule's networks. An unreadable entry allows nothing. */
const allowsAddress = (rule: NetworkAccessRule, address: string): boolean =>
  rule.allow.some((written) => {
    const reading = readNetworkRange(written)
    return reading.ok && rangeContains(reading.range, address)
  })

/**
 * Whether an account of this stored role may use `surface` from `address`.
 * An address the reader cannot read is in no network, so a covered account is
 * refused rather than let through.
 */
export const networkAllows = (
  rules: readonly NetworkAccessRule[],
  role: string | null | undefined,
  surface: NetworkSurface,
  address: string
): boolean => {
  const applying = rules.filter((rule) => namesRole(rule, role) && namesSurface(rule, surface))
  return applying.length === 0 || applying.some((rule) => allowsAddress(rule, address))
}

/**
 * Whether some rule limits `surface` for some account: one naming it, or one
 * naming no surface at all, whatever its roles.
 */
export const rulesCoverSurface = (
  rules: readonly NetworkAccessRule[],
  surface: NetworkSurface
): boolean => rules.some((rule) => namesSurface(rule, surface))

/** Whether, from `address`, the account's rules leave it no surface at all. */
export const reachesNoSurface = (
  rules: readonly NetworkAccessRule[],
  role: string | null | undefined,
  address: string
): boolean => ALL_SURFACES.every((surface) => !networkAllows(rules, role, surface, address))

/**
 * The request header the server writes the client address into for Better
 * Auth's sign-in guard, which sees headers but not the connection. The server
 * deletes any copy a client sent before writing its own, on every request, so
 * it carries only what the server decided (`TRUSTED_PROXY_HOPS` included).
 */
export const CLIENT_ADDRESS_HEADER = 'x-sovrium-client-address'
