/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The parity host's runtime state that its scenario file cannot write:
 * group membership and bans, which the API addresses by user ID while a
 * scenario `request` can only carry a fixed path. `parity-runtime.json` names
 * the accounts by email; {@link applyParityRuntime} resolves each id from the
 * admin user list and writes the state, after the host's setup blocks (Paul
 * Vasseur, in a team, is created by one).
 *
 * @see scripts/harness/console-capture/behaviour/parity/README.md — "Needs the harness"
 */

import { readFileSync } from 'node:fs'
import type { APIRequestContext } from '@playwright/test'

export const PARITY_RUNTIME = 'scripts/harness/console-capture/parity-runtime.json'

export interface ParityRuntime {
  /** Email → the account's WHOLE group set. */
  readonly groups: Readonly<Record<string, readonly string[]>>
  /** Emails of the accounts to ban. */
  readonly bans: readonly string[]
}

/** Decode `parity-runtime.json`, refusing any other shape. */
export const parseParityRuntime = (raw: unknown): ParityRuntime => {
  const value = raw as { groups?: unknown; bans?: unknown } | null
  const groups = value?.groups
  const bans = value?.bans ?? []
  const valid =
    typeof groups === 'object' &&
    groups !== null &&
    !Array.isArray(groups) &&
    Object.values(groups).every(
      (g) => Array.isArray(g) && g.every((n: unknown) => typeof n === 'string')
    ) &&
    Array.isArray(bans) &&
    bans.every((b: unknown) => typeof b === 'string')
  if (!valid)
    throw new Error(`${PARITY_RUNTIME} must be { groups: { email: [group] }, bans: [email] }`)
  return { groups: groups as ParityRuntime['groups'], bans: bans as readonly string[] }
}

/** The emails the state names that the user list does not hold. */
export const unknownAccounts = (
  runtime: ParityRuntime,
  ids: ReadonlyMap<string, string>
): readonly string[] =>
  [...new Set([...Object.keys(runtime.groups), ...runtime.bans])].filter((e) => !ids.has(e))

const ok = async (
  what: string,
  response: Awaited<ReturnType<APIRequestContext['get']>>
): Promise<void> => {
  if (!response.ok())
    throw new Error(
      `${what} answered ${String(response.status())}: ${(await response.text()).slice(0, 300)}`
    )
}

/**
 * Write the state through an ADMIN request context. Throws naming the first
 * refused write, or every account the user list does not hold.
 */
export const applyParityRuntime = async (
  request: APIRequestContext,
  baseUrl: string,
  runtime: ParityRuntime = parseParityRuntime(JSON.parse(readFileSync(PARITY_RUNTIME, 'utf8')))
): Promise<{ readonly memberships: number; readonly bans: number }> => {
  const headers = { origin: baseUrl }
  const list = await request.get(`${baseUrl}/api/auth/admin/list-users?limit=500`, { headers })
  await ok('list-users', list)
  const { users } = (await list.json()) as {
    readonly users: readonly { readonly id: string; readonly email: string }[]
  }
  const ids = new Map(users.map((u) => [u.email, u.id]))
  const missing = unknownAccounts(runtime, ids)
  if (missing.length > 0) throw new Error(`no account for ${missing.join(', ')}`)
  for (const [email, groups] of Object.entries(runtime.groups))
    await ok(
      `groups of ${email}`,
      await request.put(`${baseUrl}/api/admin/users/${String(ids.get(email))}/groups`, {
        headers,
        data: { groups },
      })
    )
  for (const email of runtime.bans)
    await ok(
      `ban of ${email}`,
      await request.post(`${baseUrl}/api/auth/admin/ban-user`, {
        headers,
        data: { userId: ids.get(email) },
      })
    )
  return { memberships: Object.keys(runtime.groups).length, bans: runtime.bans.length }
}
