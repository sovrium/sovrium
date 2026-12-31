/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { readNetworkRange } from '@/domain/kernel/url/network-range'

/**
 * Network access rules (`auth.networkAccess`).
 *
 * Each rule lists the networks (`allow`) from which the accounts of the named
 * `roles` (omitted: every signed-in account) may use the named `surfaces`
 * (omitted: the app's pages, its API and the operator console). For an account
 * on a surface, the rules naming both apply; with none, nothing is restricted;
 * with some, the client address must fall in one of their networks. From
 * anywhere else the account's credential is ignored, and the request is
 * answered as the same request without one would be.
 *
 * Checked here: each network's spelling, and that no list is empty or repeats
 * a surface. Checked against the rest of the app: that each role is known.
 */

export const NETWORK_ACCESS_SURFACES = ['app', 'api', 'console'] as const

const networkRefusal = (value: string): true | string => {
  const reading = readNetworkRange(value)
  return reading.ok
    ? true
    : `auth.networkAccess: ${JSON.stringify(value)} is not a network (${reading.why}). Write an IPv4 or IPv6 address, or a CIDR range such as "203.0.113.0/24".`
}

const nonEmpty =
  (what: string) =>
  (values: readonly unknown[]): true | string =>
    values.length > 0 ? true : `auth.networkAccess: ${what} is empty. ${emptyHint(what)}`

const emptyHint = (what: string): string =>
  what === 'allow'
    ? 'List at least one network; to keep a role out entirely, remove its access instead.'
    : `Leave ${what} out to cover them all.`

export const NetworkAccessRuleSchema = Schema.Struct({
  allow: Schema.Array(
    Schema.String.pipe(
      Schema.annotate({
        description: 'An IPv4 or IPv6 address, or a CIDR range',
        examples: ['203.0.113.0/24', '2001:db8:42::/48', '198.51.100.7'],
      }),
      Schema.check(Schema.makeFilter(networkRefusal))
    )
  ).pipe(
    Schema.annotate({
      description:
        'The networks from which the rule lets its accounts in. A request from anywhere else is answered as if it carried no credential.',
    }),
    Schema.check(Schema.makeFilter(nonEmpty('allow')))
  ),
  roles: Schema.optional(
    Schema.Array(
      Schema.String.pipe(
        Schema.annotate({ description: 'A role the rule applies to' }),
        Schema.check(Schema.isMinLength(1))
      )
    ).pipe(
      Schema.annotate({
        description:
          'The roles the rule applies to. Omitted, it applies to every signed-in account.',
        defaultNote: 'every signed-in account',
      }),
      Schema.check(Schema.makeFilter(nonEmpty('roles')))
    )
  ),
  surfaces: Schema.optional(
    Schema.Array(
      Schema.Literals(NETWORK_ACCESS_SURFACES).pipe(
        Schema.annotate({
          description:
            'app: the pages and forms; api: the HTTP API and the MCP endpoint; console: the operator console',
        })
      )
    ).pipe(
      Schema.annotate({
        description: 'Where the rule applies: app, api, console. Omitted, it applies to all three.',
        defaultNote: 'app, api and console',
      }),
      Schema.check(
        Schema.makeFilter(nonEmpty('surfaces')),
        Schema.makeFilter((surfaces) =>
          new Set(surfaces).size === surfaces.length
            ? true
            : 'auth.networkAccess: a rule names the same surface twice.'
        )
      )
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Network Access Rule',
    description:
      'The networks from which the accounts of some roles may use some surfaces of the app.',
  })
)

/** @public */
export type NetworkAccessRule = Schema.Schema.Type<typeof NetworkAccessRuleSchema>

export const AuthNetworkAccessSchema = Schema.Array(NetworkAccessRuleSchema).pipe(
  Schema.annotate({
    title: 'Network Access',
    description:
      'Address rules per role and surface. An account outside its networks is treated as signed out there, and cannot sign in from where it could reach nothing.',
    examples: [[{ roles: ['admin'], surfaces: ['console', 'api'], allow: ['203.0.113.0/24'] }]],
  }),
  Schema.check(
    Schema.makeFilter((rules) =>
      rules.length > 0
        ? true
        : 'auth.networkAccess is empty. Leave it out when no network rule applies.'
    )
  )
)

/** @public */
export type AuthNetworkAccess = Schema.Schema.Type<typeof AuthNetworkAccessSchema>
