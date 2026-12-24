/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The account half of a seed run's checks, shared by `sovrium seed` and the
 * in-server seeder an `app/seed` step runs: each refuses on the errors in its
 * own way (the command exits, the step fails).
 */

import { commentAuthorRefusals } from '@/application/use-cases/seed/seed-comments-plan'
import { rejectsBreachedPasswords } from '@/domain/models/app/auth/breached-password-service'
import { isUnreachableAddress } from '@/domain/models/app/auth/strategies/oauth/provider-address-service'
import type { AccountIndex, AccountPlan } from './accounts'
import type { SeedPlan } from '@/application/use-cases/seed/seed-plan'
import type { App } from '@/domain/models/app'
import type { SeedAccount } from '@/domain/models/seed'

/**
 * Every account question for the run, with the errors that refuse it: the
 * plan against the accounts that exist (`index`, read live when absent) and the
 * pending invitees, plus every grant the files carry and every comment author.
 * Writes nothing.
 */
export const settleAccountPlan = async (input: {
  readonly app: Readonly<App>
  readonly accounts: readonly SeedAccount[]
  readonly plan: SeedPlan
  readonly actingAs: string | undefined
  readonly index?: AccountIndex
  readonly pendingInvitees?: ReadonlySet<string>
}): Promise<AccountPlan> => {
  const { collectAccountReferences } = await import('@/application/use-cases/seed/seed-checks')
  const { planAccounts } = await import('./accounts')
  const { readAccountIndex, readPendingInvitees } = await import('./account-reads')
  const { seedDatabase } = await import('./database')
  const database = seedDatabase()
  const { checkSeedGrants } = await import('./grants')
  const index = input.index ?? (await readAccountIndex(database))
  const planned = planAccounts({
    app: input.app,
    accounts: input.accounts,
    index,
    references: collectAccountReferences(input.plan.tables),
    actingAs: input.actingAs,
    fallbackPassword: Bun.env.SOVRIUM_SEED_PASSWORD,
    pendingInvitees: input.pendingInvitees ?? (await readPendingInvitees(database)),
  })
  return {
    ...planned,
    errors: [
      ...planned.errors,
      ...checkSeedGrants(input.app, input.plan, input.accounts),
      ...commentAuthorRefusals(input.plan.comments ?? [], knownEmails(index, input.accounts)),
      ...unreachableSeedAccounts(planned.toCreate),
      ...(await breachedSeedPasswords(input.app, planned.toCreate)),
    ],
  }
}

/** Every email that has an account once the run's accounts are written, lower-cased. */
const knownEmails = (index: AccountIndex, listed: readonly SeedAccount[]): ReadonlySet<string> =>
  new Set([...index.keys(), ...listed.map((account) => account.email)].map((e) => e.toLowerCase()))

/**
 * A refusal for every account the run would create at an address nobody can
 * reach (blank, or on the reserved `.invalid` domain): no road makes one.
 */
export const unreachableSeedAccounts = (
  toCreate: readonly { readonly email: string }[]
): readonly string[] =>
  toCreate
    .filter((account) => isUnreachableAddress(account.email))
    .map(
      (account) =>
        `"${account.email}" cannot be reached: an account needs an address its owner receives mail at.`
    )

/**
 * Under `rejectBreachedPasswords`, a refusal for every password the run would
 * set that the operator's breach list holds, or that could not be checked:
 * `SOVRIUM_SEED_PASSWORD` by its name, an account's own by its address. Never
 * the password itself. Nothing is created when there is one.
 */
const breachedSeedPasswords = async (
  app: Readonly<App>,
  toCreate: readonly { readonly email: string; readonly password: string }[]
): Promise<readonly string[]> => {
  if (!rejectsBreachedPasswords(app.auth) || toCreate.length === 0) return []
  const { lookUpBreachedPasswords, reportBreachedPasswords } =
    await import('@/infrastructure/layers/breached-password-layer')
  const fallback = Bun.env.SOVRIUM_SEED_PASSWORD
  const passwords = [...new Set(toCreate.map((account) => account.password))]
  const found = await lookUpBreachedPasswords(passwords)
  // Each refused breached password reaches the security event stream, as on every road.
  await reportBreachedPasswords(found.filter((verdict) => verdict === 'breached').length)
  return passwords
    .map((password, position) => ({ password, verdict: found[position] ?? 'unavailable' }))
    .filter(({ verdict }) => verdict !== 'clear')
    .map(({ password, verdict }) => {
      const what =
        password === fallback
          ? 'SOVRIUM_SEED_PASSWORD'
          : `the password of ${toCreate
              .filter((account) => account.password === password)
              .map((account) => `"${account.email}"`)
              .join(', ')}`
      return verdict === 'breached'
        ? `${what} has appeared in a data breach. Choose another one.`
        : `${what} could not be checked against the breach list. Try again in a moment.`
    })
}
