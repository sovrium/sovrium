/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A shared stage for the paired checks that hold every table-level gate to
 * the records route's own answer.
 *
 * The records route admits a caller through ONE set of effective roles: her
 * account role, a `group:<name>` entry per group she belongs to, and — on a
 * table with row-level rules — every role an assignment (`user_access`) gives
 * her. Each paired spec asks the records route and one other gate the same
 * question, as five callers, and expects the two answers to match:
 *
 * | Caller        | Who                                                        |
 * |---------------|------------------------------------------------------------|
 * | `assigned`    | Ada, assigned the client Acme as `customer-admin`          |
 * | `groupMember` | Olu, a member of the `ops` group                           |
 * | `nonMember`   | Nina, in no group and assigned nothing                     |
 * | `otherGroup`  | Sam, a member of the `sales` group                         |
 * | `removed`     | Rémi, assigned Acme and in `ops` until both are withdrawn |
 *
 * Both tables grant every operation to `customer-admin` and `group:ops`:
 * `cases` carries a row-level rule (only open cases are read), `tasks` none.
 * So the records route admits Ada on `cases` only, Olu on both, and nobody
 * else once Rémi's assignment and membership are gone.
 */

import { expect } from '@playwright/test'
import { activeDialect } from './default-database'
import { userAccessInsert } from './user-access-seed'
import type { AuthResult, ExecuteQueryFn, SignInData, SignUpData } from './types'
import type { APIRequestContext } from '@playwright/test'

/** The five callers every paired check asks, in a fixed order. */
export const PARITY_CALLERS = [
  'assigned',
  'groupMember',
  'nonMember',
  'otherGroup',
  'removed',
] as const

export type ParityCaller = (typeof PARITY_CALLERS)[number]

/** Each caller's account, as the stage enrolled it. */
export type ParityCast = Readonly<
  Record<ParityCaller, { readonly email: string; readonly id: string }>
>

const PARITY_PASSWORD = 'Desk-Pass-2026!'
const PARITY_ADMIN = { email: 'ines@desk.example', password: 'Desk-Admin-2026!' } as const

const PARITY_PEOPLE: Readonly<
  Record<ParityCaller, { readonly email: string; readonly name: string }>
> = {
  assigned: { email: 'ada@desk.example', name: 'Ada Lovell' },
  groupMember: { email: 'olu@desk.example', name: 'Olu Adeyemi' },
  nonMember: { email: 'nina@desk.example', name: 'Nina Ferraro' },
  otherGroup: { email: 'sam@desk.example', name: 'Sam Okafor' },
  removed: { email: 'remi@desk.example', name: 'Rémi Garnier' },
}

/** Who every operation of both tables is granted to. */
const DESK_GRANT = ['customer-admin', 'group:ops'] as const

const deskPermissions = {
  read: DESK_GRANT,
  create: DESK_GRANT,
  update: DESK_GRANT,
  delete: DESK_GRANT,
  comment: DESK_GRANT,
}

/**
 * The support desk both kinds of check run against: a client list (the scope
 * table assignments point at), a row-level `cases` table, a plain `tasks`
 * table with a button that logs the task closed, and that log.
 */
export const PARITY_DESK_APP = {
  name: 'desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }],
    apiKeys: true,
    roles: [{ name: 'customer-admin' }],
    scopeTables: ['clients'],
    groups: [{ name: 'ops' }, { name: 'sales' }],
  },
  tables: [
    { name: 'clients', fields: [{ name: 'name', type: 'single-line-text' as const }] },
    {
      name: 'cases',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'status', type: 'single-line-text' as const },
        { name: 'note', type: 'single-line-text' as const },
      ],
      permissions: deskPermissions,
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'open' } },
      },
    },
    {
      name: 'tasks',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'status', type: 'single-line-text' as const },
        { name: 'note', type: 'single-line-text' as const },
        {
          name: 'close_button',
          type: 'button' as const,
          label: 'Close',
          action: 'automation' as const,
          automation: 'close-task',
        },
      ],
      permissions: deskPermissions,
    },
    { name: 'task_log', fields: [{ name: 'note', type: 'single-line-text' as const }] },
  ],
  automations: [
    {
      name: 'close-task',
      trigger: { type: 'manual' as const, requiredRole: 'member' },
      actions: [
        {
          name: 'log',
          type: 'record' as const,
          operator: 'create' as const,
          props: { table: 'task_log', data: { note: 'closed' } },
        },
      ],
    },
  ],
}

/** The team id of a group, read off the native list-teams endpoint. */
const teamIdOf = async (request: APIRequestContext, group: string): Promise<string> => {
  const listed = await request.get('/api/auth/organization/list-teams')
  const { teams } = (await listed.json()) as { teams: readonly { id: string; name: string }[] }
  const team = teams.find((candidate) => candidate.name === group)
  expect(team, `the ${group} group exists`).toBeDefined()
  return team!.id
}

/**
 * The account managing groups must be an ADMIN, by role. It also happens to be the
 * first account of the app (which makes it the organization's owner), but that is not
 * what this stage relies on: a group is always managed signed in as `PARITY_ADMIN`, and
 * this check fails loudly, naming the role, if the session that is about to manage one
 * is anything else.
 */
const expectSignedInAsAdmin = async (request: APIRequestContext) => {
  const session = await request.get('/api/auth/get-session')
  const body = (await session.json()) as { user?: { email?: string; role?: string | null } } | null
  expect(body?.user?.email, 'groups are managed signed in as the parity admin').toBe(
    PARITY_ADMIN.email
  )
  expect(body?.user?.role, 'the account managing groups is an admin').toBe('admin')
}

const joinGroup = async (request: APIRequestContext, group: string, userId: string) => {
  const added = await request.post('/api/auth/organization/add-team-member', {
    data: { teamId: await teamIdOf(request, group), userId },
  })
  expect(added.status()).toBe(200)
}

const assignAcme = (executeQuery: ExecuteQueryFn, userId: string) =>
  executeQuery(
    userAccessInsert(activeDialect(), {
      userId,
      tableSlug: 'clients',
      recordIds: ['c1'],
      role: 'customer-admin',
    })
  )

/** The table of assignments, as the database this test runs on names it. */
const userAccessTable = () =>
  activeDialect() === 'sqlite' ? 'system_user_access' : 'system.user_access'

/** What a stage needs from the test's fixtures. */
export interface ParityStageFixtures {
  readonly request: APIRequestContext
  readonly executeQuery: ExecuteQueryFn
  readonly signIn: (data: SignInData) => Promise<AuthResult>
  readonly createAuthenticatedAdmin: (data?: Partial<SignUpData>) => Promise<AuthResult>
  /** How each caller's account is made — a member, or a viewer for the batch checks. */
  readonly createCaller: (data: SignUpData) => Promise<AuthResult>
}

/**
 * Enrol the five callers on a server already booted with `PARITY_DESK_APP`:
 * the admin who manages the groups, then each caller, the Acme client, Ada's
 * and Rémi's assignments, Olu's and Rémi's `ops` membership and Sam's `sales`
 * one. Ends signed in as the admin.
 *
 * Every group change (`add-team-member`, `remove-team-member`) is made signed
 * in as that admin, never as whichever account signed up first: see
 * `expectSignedInAsAdmin`.
 */
export async function enrolParityCast(fixtures: ParityStageFixtures): Promise<ParityCast> {
  const { request, executeQuery, signIn, createAuthenticatedAdmin, createCaller } = fixtures
  await createAuthenticatedAdmin({ ...PARITY_ADMIN, name: 'Inès Morel' })
  const ids: Record<string, string> = {}
  for (const caller of PARITY_CALLERS) {
    const person = PARITY_PEOPLE[caller]
    const { user } = await createCaller({ ...person, password: PARITY_PASSWORD })
    ids[caller] = user.id
  }
  await signIn(PARITY_ADMIN)
  await expectSignedInAsAdmin(request)
  await executeQuery("INSERT INTO clients (id, name) VALUES ('c1', 'Acme')")
  await assignAcme(executeQuery, ids['assigned']!)
  await assignAcme(executeQuery, ids['removed']!)
  await joinGroup(request, 'ops', ids['groupMember']!)
  await joinGroup(request, 'ops', ids['removed']!)
  await joinGroup(request, 'sales', ids['otherGroup']!)
  return Object.fromEntries(
    PARITY_CALLERS.map((caller) => [
      caller,
      { email: PARITY_PEOPLE[caller].email, id: ids[caller]! },
    ])
  ) as unknown as ParityCast
}

/** Sign in as one of the five callers. */
export const signInAsParityCaller = (
  signIn: ParityStageFixtures['signIn'],
  cast: ParityCast,
  caller: ParityCaller
) => signIn({ email: cast[caller].email, password: PARITY_PASSWORD })

/**
 * Withdraw Rémi's assignment and his `ops` membership, as the admin. The next
 * request he makes is the one the checks measure.
 */
export async function withdrawRemovedCaller(
  fixtures: Pick<ParityStageFixtures, 'request' | 'executeQuery' | 'signIn'>,
  cast: ParityCast
): Promise<void> {
  const { request, executeQuery, signIn } = fixtures
  await signIn(PARITY_ADMIN)
  await expectSignedInAsAdmin(request)
  await executeQuery(`DELETE FROM ${userAccessTable()} WHERE user_id = '${cast.removed.id}'`)
  const removed = await request.post('/api/auth/organization/remove-team-member', {
    data: { teamId: await teamIdOf(request, 'ops'), userId: cast.removed.id },
  })
  expect(removed.ok()).toBe(true)
}

/**
 * Ask every caller the same pair of questions, in order, each signed in as
 * herself, and collect the answers by caller.
 */
export async function askEveryParityCaller<T>(
  signIn: ParityStageFixtures['signIn'],
  cast: ParityCast,
  ask: (caller: ParityCaller) => Promise<T>
): Promise<Record<ParityCaller, T>> {
  const answers: Partial<Record<ParityCaller, T>> = {}
  for (const caller of PARITY_CALLERS) {
    await signInAsParityCaller(signIn, cast, caller)
    answers[caller] = await ask(caller)
  }
  return answers as Record<ParityCaller, T>
}
