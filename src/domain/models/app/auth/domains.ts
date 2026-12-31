/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { parseUrl } from '@/domain/kernel/url/parse-url'

/**
 * Claimed email domains (`auth.domains`).
 *
 * Each entry claims one domain for the app: a person whose address is in it
 * may sign up even while sign-up is closed, and once she has chosen her
 * password through a link mailed to the address her account holds the entry's
 * `role`. The sign-up keeps no password and grants nothing, accounts that
 * already exist are not changed, and a domain matches exactly (a subdomain is
 * another domain).
 *
 * Checked here: the domain's shape (a bare host name of at least two labels,
 * no `@`, wildcard or scheme), that it is not a public mail provider's domain,
 * and that no domain is claimed twice. Checked against the rest of the app:
 * that the role is a built-in or declared one, and not an administrator's.
 */

/**
 * Domains that belong to public mail providers. Claiming one would let anyone
 * with a free mailbox join, so it is refused. The list names the common ones;
 * it is a guard against a mistake, not a register of every provider.
 */
export const PUBLIC_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  '163.com',
  'aol.com',
  'fastmail.com',
  'free.fr',
  'gmail.com',
  'gmx.com',
  'gmx.de',
  'gmx.fr',
  'gmx.net',
  'googlemail.com',
  'hey.com',
  'hotmail.com',
  'icloud.com',
  'laposte.net',
  'live.com',
  'mac.com',
  'mail.com',
  'me.com',
  'msn.com',
  'orange.fr',
  'outlook.com',
  'pm.me',
  'proton.me',
  'protonmail.com',
  'qq.com',
  'sfr.fr',
  't-online.de',
  'tuta.io',
  'tutanota.com',
  'wanadoo.fr',
  'web.de',
  'yahoo.com',
  'yandex.com',
  'yandex.ru',
  'ymail.com',
  'zoho.com',
])

/** A host name of at least two labels, each of letters, digits and inner hyphens. */
const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/i

const domainShapeRefusal = (value: string): true | string => {
  if (DOMAIN_PATTERN.test(value)) return true
  return `auth.domains: ${JSON.stringify(value)} is not a domain. Write the part of an address after the @, such as "atelier-marceau.example", with no @, wildcard, scheme or path.`
}

const publicProviderRefusal = (value: string): true | string =>
  PUBLIC_MAIL_DOMAINS.has(value.toLowerCase())
    ? `auth.domains: ${JSON.stringify(value)} belongs to a public mail provider, so claiming it would let anyone with a free mailbox join. Claim your organisation's own domain.`
    : true

export const AuthDomainClaimSchema = Schema.Struct({
  domain: Schema.String.pipe(
    Schema.annotate({
      description:
        'The email domain the app claims: the part of an address after the @. Matched exactly and in any letter case; a subdomain is a different domain.',
      examples: ['atelier-marceau.example', 'paris.atelier-marceau.example'],
    }),
    Schema.check(Schema.makeFilter(domainShapeRefusal), Schema.makeFilter(publicProviderRefusal))
  ),
  role: Schema.String.pipe(
    Schema.annotate({
      description:
        'The role a person of this domain receives once she has chosen her password through a link mailed to her address. A built-in or declared role; never an administrator role.',
      examples: ['member', 'contributor'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
}).pipe(
  Schema.annotate({
    title: 'Claimed Domain',
    description:
      'One claimed email domain and the role its people receive when they join by signing up.',
  })
)

/** @public */
export type AuthDomainClaim = Schema.Schema.Type<typeof AuthDomainClaimSchema>

export const AuthDomainsSchema = Schema.Array(AuthDomainClaimSchema).pipe(
  Schema.annotate({
    title: 'Claimed Domains',
    description:
      'Email domains the app claims. A person with an address in one may sign up even while sign-up is closed, and joins with the claimed role once she has chosen her password through a link mailed to her address.',
    examples: [[{ domain: 'atelier-marceau.example', role: 'member' }]],
  }),
  Schema.check(
    Schema.makeFilter((claims) => {
      const keys = claims.map((claim) => claim.domain.toLowerCase())
      const repeated = claims.find((_claim, index) => keys.indexOf(keys[index] ?? '') !== index)
      return repeated === undefined
        ? true
        : `auth.domains claims ${JSON.stringify(repeated.domain)} twice. Claim each domain once, with one role.`
    })
  )
)

/** @public */
export type AuthDomains = Schema.Schema.Type<typeof AuthDomainsSchema>

/** The ASCII (`xn--`) form of a domain written with other characters, or `undefined`. */
const asciiFormOf = (value: string): string | undefined => {
  const ascii = parseUrl(`http://${value}`)?.hostname
  return ascii === undefined || ascii === value.toLowerCase() ? undefined : ascii
}

const allowedShapeRefusal = (value: string): true | string => {
  if (DOMAIN_PATTERN.test(value)) return true
  const ascii = /[^\x21-\x7e]/.test(value) ? asciiFormOf(value) : undefined
  return ascii === undefined
    ? `auth.allowedEmailDomains: ${JSON.stringify(value)} is not a domain. Write the part of an address after the @, such as "atelier-marceau.example", with no @, wildcard, scheme or path.`
    : `auth.allowedEmailDomains: ${JSON.stringify(value)} holds a character outside ASCII. Domains are compared in their ASCII form: write it as ${JSON.stringify(ascii)}.`
}

/**
 * The email domains an app's accounts must belong to (`auth.allowedEmailDomains`).
 *
 * Set, no account of any other domain is made and none opens a session, by any
 * road, and the credentials an account of another domain already holds are
 * answered as no credential. Matched as a claim is: the part after the last
 * `@`, in any letter case, exactly.
 *
 * Checked here: each entry's shape, at least one entry, and no entry twice.
 * Checked against the rest of the app: that every claimed domain is listed.
 */
export const AuthAllowedEmailDomainsSchema = Schema.Array(
  Schema.String.pipe(
    Schema.annotate({
      description:
        'An email domain whose people may hold an account: the part of an address after the @. Matched exactly and in any letter case; a subdomain is a different domain.',
      examples: ['atelier-marceau.example'],
    }),
    Schema.check(Schema.makeFilter(allowedShapeRefusal))
  )
).pipe(
  Schema.annotate({
    title: 'Allowed Email Domains',
    description:
      'The only email domains whose people may sign up and sign in. An address of any other domain gets no account and no session, administrators included, and credentials already issued to one are ignored. Every claimed domain must be listed.',
    examples: [['atelier-marceau.example', 'marceau-studio.example']],
  }),
  Schema.check(
    Schema.makeFilter((domains) =>
      domains.length > 0
        ? true
        : 'auth.allowedEmailDomains lists no domain, so nobody could sign in. List the domains your people use, or remove the key.'
    ),
    Schema.makeFilter((domains) => {
      const keys = domains.map((domain) => domain.toLowerCase())
      const repeated = domains.find((_domain, index) => keys.indexOf(keys[index] ?? '') !== index)
      return repeated === undefined
        ? true
        : `auth.allowedEmailDomains lists ${JSON.stringify(repeated)} twice. List each domain once.`
    })
  )
)

/** @public */
export type AuthAllowedEmailDomains = Schema.Schema.Type<typeof AuthAllowedEmailDomainsSchema>
