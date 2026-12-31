/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Email domains (`access.emailDomains` on a form or a page), checked against
 * the whole app.
 *
 * 1. They narrow a sign-in, so they need `access.require` to ask for one: on a
 *    form or a page everyone may open they are refused, naming it.
 * 2. Like a password, they guard the page and not the records it draws: a page
 *    limited to domains that names a table everyone, or any signed-in account,
 *    may read is refused, naming the page and the table, since those records
 *    stay readable from the records API to an account outside the domains. A
 *    table's `read` is the one it resolves to after `inherit` and `override`;
 *    every table the page names counts, wherever it is named, its placed
 *    templates included (each template read once, cycles included).
 */

import { isOpenToEveryone } from '@/domain/models/app/auth/permission-evaluation'
import { namedBy, tablesReadableByAnyone } from './shared-password-validation'
import type { PermissionValue } from '@/domain/models/app/auth/permissions'

/** The shapes this rule reads, kept structural so it costs no schema import. */
interface EmailDomainApp {
  readonly forms?: readonly {
    readonly name: string
    readonly access?: {
      readonly require?: unknown
      readonly emailDomains?: readonly string[]
    }
  }[]
  readonly pages?: readonly {
    readonly name: string
    readonly access?: unknown
    readonly components?: readonly unknown[]
  }[]
  readonly components?: readonly unknown[]
  readonly tables?: readonly { readonly name: string; readonly permissions?: unknown }[]
}

/** A page's extended `access`, when it names email domains. */
const pageDomainsOf = (page: {
  readonly access?: unknown
}): { readonly require: unknown; readonly emailDomains: readonly string[] } | undefined => {
  const { access } = page
  if (access === null || typeof access !== 'object' || Array.isArray(access)) return undefined
  const { require, emailDomains } = access as {
    readonly require?: unknown
    readonly emailDomains?: readonly string[]
  }
  return emailDomains === undefined ? undefined : { require, emailDomains }
}

/** Whether a `require` lets everyone in: absent, or `all`. */
const opensToEveryone = (require: unknown): boolean =>
  require === undefined || isOpenToEveryone(require as PermissionValue)

/** The first form or page limited to domains that everyone may open, worded as the refusal. */
const domainsWithoutSignIn = (app: EmailDomainApp): string | undefined => {
  const form = (app.forms ?? []).find(
    (candidate) =>
      candidate.access?.emailDomains !== undefined && opensToEveryone(candidate.access.require)
  )
  if (form !== undefined) {
    return `Form "${form.name}": access.emailDomains narrows a sign-in, so access.require must ask for one ("authenticated" or roles); a form everyone may open admits no domain`
  }
  const page = (app.pages ?? []).find((candidate) => {
    const gate = pageDomainsOf(candidate)
    return gate !== undefined && opensToEveryone(gate.require)
  })
  return page === undefined
    ? undefined
    : `Page "${page.name}": access.emailDomains narrows a sign-in, so access.require must ask for one ("authenticated" or roles); a page everyone may open admits no domain`
}

/** The first page limited to domains drawing a table anyone may read, worded as the refusal. */
const publicTableBehindDomains = (app: EmailDomainApp): string | undefined => {
  const publicTables = tablesReadableByAnyone(
    (app.tables ?? []) as Parameters<typeof tablesReadableByAnyone>[0]
  )
  if (publicTables.size === 0) return undefined
  const refusals = (app.pages ?? []).flatMap((page) => {
    if (pageDomainsOf(page) === undefined) return []
    const table = namedBy('table', page, app.components ?? []).find((name) =>
      publicTables.has(name)
    )
    return table === undefined
      ? []
      : [
          `Page "${page.name}": access.emailDomains guards the page, not its records, and the page names table "${table}", which everyone, or any signed-in account, may read from the records API whatever their address. Narrow the read permission of "${table}" to roles, or remove the email domains`,
        ]
  })
  return refusals[0]
}

/** Every email-domain gate of the app holds: `true`, or the first refusal. */
export const validateEmailDomains = (app: EmailDomainApp): true | string =>
  domainsWithoutSignIn(app) ?? publicTableBehindDomains(app) ?? true
