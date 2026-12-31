/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The capture's OWN seed accounts: users a host's `seeded` dataset gets for
 * the capture only, added to the TEMP COPY's `seed/users.yaml` before
 * `sovrium seed` — never to the template, which ships publicly and seeds the
 * accounts its own story needs.
 *
 * Why: the viewer passes sign in as the console's read-only tier
 * (`admin-viewer`). The full-walk template seeds an admin and a member only,
 * so `viewer-pass` and `auth-viewer-welcome` would be skipped there. The row
 * gives `crm` a viewer without teaching the template a role its README never
 * mentions.
 *
 * `host-seed.json`, keyed by host: `{ "<host>": { "users": [{ email, name, role }] } }`.
 * The accounts take the run's seed password like every seeded user.
 */

import { existsSync, readFileSync } from 'node:fs'

export const HOST_SEED_TABLE = 'scripts/harness/console-capture/behaviour/host-seed.json'

export interface HarnessUser {
  readonly email: string
  readonly name: string
  readonly role: string
}

/** Decode one host's row. Throws naming the table on any other shape. */
export const parseHostSeedRow = (raw: unknown, origin: string): readonly HarnessUser[] => {
  const users = (raw as { users?: unknown } | null)?.users
  const valid =
    Array.isArray(users) &&
    Object.keys(raw as object).length === 1 &&
    users.every(
      (u: unknown) =>
        typeof u === 'object' &&
        u !== null &&
        typeof (u as HarnessUser).email === 'string' &&
        typeof (u as HarnessUser).name === 'string' &&
        typeof (u as HarnessUser).role === 'string'
    )
  if (!valid) throw new Error(`${origin} must be { "users": [{ "email", "name", "role" }] }`)
  return (users as readonly HarnessUser[]).map(({ email, name, role }) => ({ email, name, role }))
}

/** This host's capture accounts, when {@link HOST_SEED_TABLE} has a row for it. */
export const readHarnessUsers = (host: string): readonly HarnessUser[] => {
  if (!existsSync(HOST_SEED_TABLE)) return []
  const table = JSON.parse(readFileSync(HOST_SEED_TABLE, 'utf8')) as Record<string, unknown>
  const row = table[host]
  return row === undefined ? [] : parseHostSeedRow(row, `${HOST_SEED_TABLE} → ${host}`)
}

/**
 * The temp copy's `seed/users.yaml` with the capture accounts appended (an
 * address the template already seeds is left as the template wrote it).
 * Written as JSON, which every YAML parser reads. Pure.
 */
export const withHarnessUsers = (
  parsed: unknown,
  extra: readonly HarnessUser[]
): Readonly<Record<string, unknown>> => {
  const base = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<
    string,
    unknown
  >
  const users = Array.isArray(base.users) ? (base.users as readonly unknown[]) : []
  const seeded = new Set(
    users.flatMap((u) =>
      typeof (u as { email?: unknown }).email === 'string' ? [(u as { email: string }).email] : []
    )
  )
  return { ...base, users: [...users, ...extra.filter((u) => !seeded.has(u.email))] }
}
