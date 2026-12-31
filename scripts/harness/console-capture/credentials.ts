/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-role credentials of template and console parity: which seeded
 * account each `signIn` role signs in as, read out of a dotenv-shaped file.
 * Split out of `template-mode.ts` (which re-exports every name here) so that
 * file stays within its size ceiling. Pure.
 */

/** One role's sign-in pair. */
export interface Credential {
  readonly email: string
  readonly password: string
}

/** Read one key out of dotenv-shaped text, unquoting it. */
export const readEnvValue = (text: string, key: string): string | undefined => {
  for (const line of text.split('\n')) {
    const m = new RegExp(`^\\s*${key}\\s*=\\s*(.*?)\\s*$`).exec(line)
    if (m?.[1] !== undefined && m[1] !== '') return m[1].replace(/^['"]|['"]$/g, '')
  }
  return undefined
}

/**
 * The seeded accounts, per role, out of a template's env file.
 *
 * `SEED_ADMIN_*` / `SEED_MEMBER_*` / `SEED_VIEWER_*` name the accounts the seed
 * writes (the viewer is the console's read-only `admin-viewer` tier). The admin
 * falls back to `AUTH_ADMIN_*` because the first admin of every template is
 * bootstrapped from those, so a template whose env file only carries the
 * bootstrap pair still signs in. A half-written pair (an email with no
 * password) is an error naming the role, not a missing role.
 */
export const parseRoleCredentials = (
  text: string
): Partial<Record<'admin' | 'member' | 'viewer', Credential>> => {
  const pair = (prefix: string): Credential | undefined => {
    const email = readEnvValue(text, `${prefix}_EMAIL`)
    const password = readEnvValue(text, `${prefix}_PASSWORD`)
    if (email === undefined && password === undefined) return undefined
    if (email === undefined || password === undefined)
      throw new Error(`${prefix}_EMAIL and ${prefix}_PASSWORD must be set together`)
    return { email, password }
  }
  const admin = pair('SEED_ADMIN') ?? pair('AUTH_ADMIN')
  const member = pair('SEED_MEMBER')
  const viewer = pair('SEED_VIEWER')
  return {
    ...(admin === undefined ? {} : { admin }),
    ...(member === undefined ? {} : { member }),
    ...(viewer === undefined ? {} : { viewer }),
  }
}

/**
 * The credential a role signs in with: `--email` / `--password` override the
 * ADMIN only (they predate roles and have always meant the admin), and a role
 * the env file does not carry is an error naming the missing keys.
 */
export const credentialFor = (
  role: 'admin' | 'member' | 'viewer',
  fromFile: Partial<Record<'admin' | 'member' | 'viewer', Credential>>,
  flags: { readonly email?: string | undefined; readonly password?: string | undefined }
): Credential => {
  const base = fromFile[role]
  if (role === 'admin' && (flags.email !== undefined || flags.password !== undefined)) {
    const email = flags.email ?? base?.email
    const password = flags.password ?? base?.password
    if (email !== undefined && password !== undefined) return { email, password }
  }
  if (base === undefined)
    throw new Error(
      `no credentials for the ${role} role — set SEED_${role.toUpperCase()}_EMAIL / ` +
        `SEED_${role.toUpperCase()}_PASSWORD in the --env file` +
        (role === 'admin' ? ' (or AUTH_ADMIN_*), or pass --email/--password' : '')
    )
  return base
}
