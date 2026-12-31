/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A form's country rule and role expiry, judged for one request.
 *
 * Called by `servedFormOf`, the one lookup every doorway to a form resolves
 * its name through, so a refused request takes the very path an unknown name
 * takes on every road: the form's address and its `path`, `?embed=true`, the
 * step fragments, advance and keep, the submissions API, drafts and autosave,
 * edit and resume links, uploads posted with an answer, the clock, the QR
 * route and the password prompt. Judged at the entrance, before anything is
 * read or written, and nothing about the visitor is kept: her country is read
 * for this request and dropped.
 *
 * Each served config opens its own country database, held for its forms
 * (never for the module), so two servers in one process read each their own.
 * Behind a proxy the operator did not declare (`TRUSTED_PROXY_HOPS` unset and
 * a forwarding header present) a form with a country rule is closed: every
 * visitor would arrive with the proxy's address, which a block list admits.
 * Behind a declared proxy, only the address the proxy vouched for is looked
 * up, and a request with none finds the form closed for the same reason.
 */

import { Effect } from 'effect'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles/role'
import { formGateAdmits } from '@/domain/models/app/forms/form-access-gate-service'
import { openCountryDatabase, type CountryDatabase } from '@/infrastructure/forms/country-database'
import { logError } from '@/infrastructure/logging/logger'
import { getRequestCountryAddress } from '@/presentation/api/middleware/client-ip'
import { resolveFormSession } from './access-gate'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** The country database each served form with a country rule reads, by the form as served. */
const countryDatabases = new WeakMap<object, CountryDatabase>()

/**
 * The visitor's country for a gated form: `unavailable` (refused) for a form no
 * served config opened a database for, for a request with no address a country
 * rule may read (behind a declared proxy, one with no vouched address; behind
 * an undeclared one, any request carrying a forwarding header), or for an
 * address the database cannot place.
 */
const countryOf = (c: Context, form: Readonly<Form>) => {
  const database = countryDatabases.get(form)
  const address = getRequestCountryAddress(c)
  if (database === undefined || address === undefined) return { kind: 'unavailable' } as const
  return database.read(address)
}

/** The roles a `require` list may admit the signed-in account by, or `undefined` for a visitor. */
const accountRoles = (c: Context, app: Readonly<App>) =>
  Effect.map(resolveFormSession(c, app), (session) =>
    session === undefined
      ? undefined
      : [session.role, ...(isAdminEquivalent(session.role, app) ? ['admin'] : [])]
  )

/**
 * Whether this request passes `form`'s country rule and role expiry. A form
 * with neither passes without reading anything; a role that cannot be read
 * fails closed.
 */
export const admittedByFormGate = (c: Context, app: Readonly<App>, form: Readonly<Form>) => {
  const { access } = form
  if (access?.countries === undefined && access?.expires === undefined) {
    return Effect.succeed(true)
  }
  const account = access.expires === undefined ? Effect.undefined : accountRoles(c, app)
  return account.pipe(
    Effect.map((roles) =>
      formGateAdmits(access, {
        country: () => countryOf(c, form),
        account: roles,
        now: Date.now(),
      })
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[forms] the role of a gated form could not be read', cause))
    ),
    // A role that cannot be read admits no one past an expiry (fails closed).
    Effect.orElseSucceed(() => false)
  )
}

/**
 * Open the country database the country rules read, for this config (a
 * warning names the forms it closes), and hand the forms back.
 */
export const openCountryDatabaseFor = <F extends Readonly<Form>>(
  forms: readonly F[]
): readonly F[] => {
  const gated = forms.filter((form) => form.access?.countries !== undefined)
  const database = openCountryDatabase(gated.map((form) => form.name))
  gated.forEach((form) => countryDatabases.set(form, database))
  return forms
}
