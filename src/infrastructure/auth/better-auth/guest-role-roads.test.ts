/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { guestPlaceholderAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { guestCreation, makeGuestUpgrades } from './guest-accounts'
import type { Auth } from '@/domain/models/app/auth'

/**
 * The guest role of the anonymous strategy is held by guest accounts only. Every
 * road that sets a role is listed here with the file that refuses the guest
 * role and the call it makes there; a road added without its refusal, or a
 * refusal removed, fails this census.
 */
const ROADS: readonly { readonly road: string; readonly file: string; readonly call: string }[] = [
  {
    road: "every account the auth library writes, whoever writes it (an administrator's creation, the first administrator, `sovrium admin create`, a binding the server seeds, an invitation's account)",
    file: 'src/infrastructure/auth/better-auth/guest-accounts.ts',
    call: "guestRoleRefusal({ auth: authConfig }, user['role'])",
  },
  {
    road: "an administrator's create-user, set-role and update-user (400 before anything is written)",
    file: 'src/infrastructure/auth/better-auth/admin-role-guards.ts',
    call: 'guestRoleRefusal(app, role)',
  },
  {
    road: 'a role write onto a guest account, which leaves the guest role only by its own sign-up',
    file: 'src/infrastructure/auth/better-auth/admin-role-guards.ts',
    call: 'await guardGuestTarget(ctx, app, policies)',
  },
  {
    road: "an invitation (an administrator's, an approved access request's, an invite link's)",
    file: 'src/application/use-cases/auth/invitation-input.ts',
    call: 'guestRoleRefusal(app, role)',
  },
  {
    road: 'the `auth/assignRole` and `auth/createUser` automation actions',
    file: 'src/application/use-cases/automations/action-handlers/auth.ts',
    call: '!isGivableRole(role, app)',
  },
  {
    road: '`sovrium seed` accounts',
    file: 'src/cli/commands/seed/accounts.ts',
    call: 'guestRoleRefusal(app, account.role)',
  },
  {
    road: 'access requests and invite links, refused at start when they could grant it',
    file: 'src/domain/models/app/auth/anonymous-sign-in-service.ts',
    call: 'grantedElsewhereIssue(app, role)',
  },
  {
    road: "an agent's account, which may not hold the guest role, refused at start",
    file: 'src/domain/models/app/auth/anonymous-sign-in-service.ts',
    call: '(app.agents ?? []).find((entry) => entry.role === role)',
  },
  {
    road: 'single sign-on, whose role mapping may not name the guest role, refused at start',
    file: 'src/domain/models/app/auth/anonymous-sign-in-service.ts',
    call: 'ssoMappedRoles(app.auth?.sso)',
  },
  {
    road: 'a sign-up, SCIM provisioning and every road that writes the default role, which may not be the guest role',
    file: 'src/domain/models/app/auth/anonymous-sign-in-service.ts',
    call: 'role === defaultRoleOf(app)',
  },
]

const ROOT = join(import.meta.dir, '..', '..', '..', '..')

describe('census: every road that sets a role refuses the guest role', () => {
  for (const { road, file, call } of ROADS) {
    test(road, () => {
      expect(readFileSync(join(ROOT, file), 'utf8')).toContain(call)
    })
  }
})

/**
 * Every caller of a write of an account's role, outside the auth library's
 * own account writes (which `guest-accounts.ts` reads whoever makes them):
 * the store's role update, the last-admin rail over it, the application
 * policy the auth hooks write roles through, and a direct update of a role
 * column. Each is classified with the road it serves; a caller added
 * unclassified fails here, whether or not it checks anything.
 */
const ROLE_WRITE_CALLERS: Readonly<Record<string, string>> = {
  'src/infrastructure/database/repositories/auth/auth-repository-live.ts':
    'the store primitive; every caller below decides the role it writes',
  'src/application/use-cases/auth/last-admin-rail.ts':
    'writes the role its callers chose, under the last-admin rail',
  'src/application/use-cases/tables/user-role.ts':
    "the application's role write the auth hooks bind as writeUserRole",
  'src/infrastructure/server/auth-hook-policies.ts': 'binds writeUserRole to the role write above',
  'src/infrastructure/auth/better-auth/admin-role-guards.ts':
    'puts back the role an account held before a write that left no administrator',
  'src/infrastructure/auth/better-auth/plugins/sso-account-hooks.ts':
    'single sign-on role mapping, which may not name the guest role (refused at start)',
  'src/application/use-cases/auth/access-request-settle.ts':
    'an approved access request, whose roles may not include the guest role (refused at start)',
  'src/application/use-cases/automations/action-handlers/auth.ts':
    'the auth/assignRole automation action, refused with isGivableRole',
  'src/infrastructure/database/seed-reset-accounts.ts': 'writes the administrator role only',
  'src/infrastructure/auth/agent-user-sync.ts':
    "an agent's account, whose role may not be the guest role (refused at start)",
  'src/infrastructure/auth/better-auth/org-team-seeder.ts':
    "an organization membership's role (owner), not an account's role",
  'src/infrastructure/database/repositories/auth/organization-member-repository-live.ts':
    "a customer organisation's membership role, not an account's role",
}

/** A call that writes an account's role, in any of the shapes the code base writes one. */
const ROLE_WRITE =
  /\b(?:updateUserRole|writeUserRole|assignRoleUnderLastAdminRail)\(|\.set\(\{\s*role\b|\bSET\s+role\s*=/

const sourceFiles = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith('.generated.ts')
      ? [path]
      : []
  })

describe('census: every caller of a role write is classified', () => {
  const callers = sourceFiles(join(ROOT, 'src'))
    .filter((path) => ROLE_WRITE.test(readFileSync(path, 'utf8')))
    .map((path) => relative(ROOT, path))

  test('a new caller fails until it is classified with the road it serves', () => {
    expect(callers.filter((file) => !Object.hasOwn(ROLE_WRITE_CALLERS, file))).toEqual([])
  })

  test('every classified caller still writes a role, so the list holds no stale entry', () => {
    expect(Object.keys(ROLE_WRITE_CALLERS).filter((file) => !callers.includes(file))).toEqual([])
  })
})

const AUTH = {
  strategies: [{ type: 'emailAndPassword' }, { type: 'anonymous', role: 'guest' }],
  roles: [{ name: 'guest', level: 5 }],
} as unknown as Auth

describe('where the auth library writes an account', () => {
  test('a guest sign-in writes the guest role', async () => {
    const written = await guestCreation(
      { email: guestPlaceholderAddress('a'), name: 'Guest', isAnonymous: true },
      { path: '/sign-in/anonymous' },
      AUTH,
      makeGuestUpgrades()
    )
    expect(written['role']).toBe('guest')
  })

  test('any other account carrying the guest role is refused with 400', async () => {
    const refusal = await guestCreation(
      { email: 'bastien@boite-a-recettes.example', name: 'Bastien', role: 'guest' },
      { path: '/admin/create-user' },
      AUTH,
      makeGuestUpgrades()
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(refusal).toBeInstanceOf(APIError)
    expect((refusal as APIError).statusCode).toBe(400)
  })

  test('a server-side write (no request) carrying it is refused too', async () => {
    const refusal = await guestCreation(
      { email: 'bastien@boite-a-recettes.example', name: 'Bastien', role: 'member,guest' },
      null,
      AUTH,
      makeGuestUpgrades()
    ).then(
      () => undefined,
      (error: unknown) => error
    )
    expect(refusal).toBeInstanceOf(APIError)
  })

  test('a guest-shaped account outside the guest sign-in is not a guest', async () => {
    const written = await guestCreation(
      { email: 'odile@boite-a-recettes.example', name: 'Odile', isAnonymous: true },
      { path: '/admin/create-user' },
      AUTH,
      makeGuestUpgrades()
    )
    expect(written['isAnonymous']).toBe(false)
  })

  test('an app without the strategy writes every account as before', async () => {
    const user = { email: 'odile@boite-a-recettes.example', name: 'Odile', role: 'guest' }
    const app = { strategies: [{ type: 'emailAndPassword' }] } as unknown as Auth
    expect(await guestCreation(user, { path: '/sign-up/email' }, app, makeGuestUpgrades())).toBe(
      user
    )
  })
})
