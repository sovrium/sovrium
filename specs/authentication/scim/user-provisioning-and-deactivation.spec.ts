/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import {
  SCIM_ENV,
  SCIM_ERROR_SCHEMA,
  SCIM_TOKEN,
  SCIM_USER_SCHEMA,
  originOf,
  scimClient,
  scimPatch,
  scimUser,
  type ScimClient,
} from '@/specs/fixtures/scim'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, APIResponse, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for SCIM user provisioning and deactivation
 *
 * Source story: docs/user-stories/as-developer/authentication/scim.md (US-AUTH-SCIM-002)
 * Schema: src/domain/models/app/auth/scim.ts; wire contracts src/domain/models/api/auth/scim.ts
 *
 * Deactivation is asserted from the USER's side, in a context of its own: the
 * session she held before stops resolving, a fresh sign-in is refused, and the
 * note she wrote is still in the table. A deactivation that only flipped a flag
 * — or one that erased her — reddens one of the three.
 *
 * Provisioned accounts have no password; the operator sets one through the
 * admin API so the specs can open a session for the provisioned user without
 * SSO in the loop.
 */

const OPERATOR = {
  email: 'gaelle.faure@acme.example',
  password: 'Pivoine-Halle-71!',
  name: 'Gaëlle Faure',
} as const

const JOINER = {
  email: 'baptiste.renard@acme.example',
  givenName: 'Baptiste',
  familyName: 'Renard',
  externalId: '00u9baptiste',
} as const

const JOINER_PASSWORD = 'Saule-Canal-38!'

const scimApp = {
  name: 'acme-back-office',
  env: [{ key: 'SCIM_TOKEN' }],
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    defaultRole: 'member',
    scim: { token: '$env.SCIM_TOKEN' },
  },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: 'authenticated', create: 'authenticated' },
    },
  ],
} as const

interface CreatedUser {
  readonly id: string
}

/** -001: creating a joiner answers 201 with the resource, and a member account exists. */
const expectJoinerProvisioned = async (
  client: ScimClient,
  executeQuery: ExecuteQueryFn
): Promise<CreatedUser> => {
  const response = await client.post('/Users', scimUser(JOINER))
  expect(response.status()).toBe(201)
  const resource = (await response.json()) as {
    readonly id: string
    readonly schemas: readonly string[]
    readonly userName: string
    readonly active: boolean
    readonly meta: { readonly location: string; readonly resourceType: string }
  }
  expect(resource.schemas).toContain(SCIM_USER_SCHEMA)
  expect(resource).toMatchObject({ userName: JOINER.email, active: true })
  expect(resource.meta.resourceType).toBe('User')
  expect(resource.meta.location).toMatch(new RegExp(`/api/scim/v2/Users/${resource.id}$`))
  expect(response.headers()['location']).toBe(resource.meta.location)

  const rows = await executeQuery('SELECT id, name, role FROM auth."user" WHERE email = $1', [
    JOINER.email,
  ])
  expect(rows.rows).toEqual([{ id: resource.id, name: 'Baptiste Renard', role: 'member' }])
  return { id: resource.id }
}

/** Give the provisioned user a password through the admin API. */
const setPasswordAsOperator = async (page: Page, userId: string): Promise<void> => {
  const response = await page.request.post('/api/auth/admin/set-user-password', {
    data: { userId, newPassword: JOINER_PASSWORD },
  })
  expect(response.status()).toBe(200)
}

/** A context of the joiner's own, signed in with her password. */
const joinerSession = async (origin: string): Promise<APIRequestContext> => {
  const context = await playwrightRequest.newContext({ baseURL: origin })
  const response = await context.post('/api/auth/sign-in/email', {
    data: { email: JOINER.email, password: JOINER_PASSWORD },
  })
  expect(response.status()).toBe(200)
  return context
}

const sessionEmail = async (context: APIRequestContext): Promise<string | null> => {
  const body = (await (await context.get('/api/auth/get-session')).json()) as {
    readonly user?: { readonly email: string }
  } | null
  return body?.user?.email ?? null
}

const signInRefused = async (origin: string): Promise<boolean> => {
  const context = await playwrightRequest.newContext({ baseURL: origin })
  try {
    const response = await context.post('/api/auth/sign-in/email', {
      data: { email: JOINER.email, password: JOINER_PASSWORD },
    })
    return !response.ok() && (await sessionEmail(context)) === null
  } finally {
    await context.dispose()
  }
}

/** -004: deactivation ends her session, blocks sign-in, and keeps her note. */
const expectDeactivationLocksOutKeepsRecords = async (
  joiner: { readonly client: ScimClient; readonly origin: string; readonly userId: string },
  executeQuery: ExecuteQueryFn,
  deactivate: () => Promise<number>
): Promise<void> => {
  const { client, origin, userId } = joiner
  const session = await joinerSession(origin)
  try {
    const note = await session.post('/api/tables/notes/records', {
      data: { fields: { title: 'Handover checklist for the Lyon office' } },
    })
    expect(note.status()).toBe(201)
    expect(await sessionEmail(session)).toBe(JOINER.email)

    expect(await deactivate()).toBe(200)

    expect(await sessionEmail(session)).toBeNull()
    expect(await signInRefused(origin)).toBe(true)
    const kept = await executeQuery(
      "SELECT count(*)::int AS n FROM notes WHERE title = 'Handover checklist for the Lyon office'"
    )
    expect(kept.rows[0]).toEqual({ n: 1 })
    const resource = (await (await client.get(`/Users/${userId}`)).json()) as {
      readonly active: boolean
    }
    expect(resource.active).toBe(false)
  } finally {
    await session.dispose()
  }
}

/** -005: reactivation lets her sign in again. */
const expectReactivationRestoresSignIn = async (
  client: ScimClient,
  origin: string,
  userId: string
): Promise<void> => {
  const response = await client.patch(`/Users/${userId}`, scimPatch('replace', 'active', true))
  expect(response.status()).toBe(200)
  const session = await joinerSession(origin)
  try {
    expect(await sessionEmail(session)).toBe(JOINER.email)
  } finally {
    await session.dispose()
  }
}

/** Boot, provision the joiner, give her a password, and hand back the pieces. */
const provisionedJoiner = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  signIn: (data: { email: string; password: string }) => Promise<unknown>
): Promise<{ readonly client: ScimClient; readonly origin: string; readonly userId: string }> => {
  const origin = await originOf(page)
  const client = await scimClient(origin, SCIM_TOKEN)
  const { id } = await expectJoinerProvisioned(client, executeQuery)
  await signIn({ email: OPERATOR.email, password: OPERATOR.password })
  await setPasswordAsOperator(page, id)
  return { client, origin, userId: id }
}

const auditActions = async (executeQuery: ExecuteQueryFn): Promise<readonly unknown[]> =>
  (
    await executeQuery(
      "SELECT action, resource_type, actor_id FROM system.audit_log WHERE action LIKE 'scim.user.%' ORDER BY created_at"
    )
  ).rows

/** -008: a role in the payload grants nothing, on create or on update. */
const expectRolesInPayloadIgnored = async (
  client: ScimClient,
  executeQuery: ExecuteQueryFn,
  person: Parameters<typeof scimUser>[0] = JOINER
): Promise<void> => {
  const created = await client.post('/Users', {
    ...scimUser(person),
    roles: [{ value: 'admin', primary: true }],
    entitlements: [{ value: 'admin' }],
  })
  expect(created.status()).toBe(201)
  const { id } = (await created.json()) as { readonly id: string }
  const patched = await client.patch(`/Users/${id}`, {
    schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
    Operations: [
      { op: 'add', path: 'roles', value: [{ value: 'admin' }] },
      { op: 'replace', value: { roles: [{ value: 'admin' }] } },
    ],
  })
  expect(patched.status()).toBe(200)
  const row = await executeQuery('SELECT role FROM auth."user" WHERE id = $1', [id])
  expect(row.rows[0]).toEqual({ role: 'member' })
}

/** -009: the last account able to administer the app cannot be deactivated. */
const expectLastAdminKept = async (
  client: ScimClient,
  executeQuery: ExecuteQueryFn,
  origin: string
): Promise<void> => {
  const admin = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [OPERATOR.email])
  const adminId = (admin.rows[0] as { readonly id: string }).id
  const refused = await client.patch(`/Users/${adminId}`, scimPatch('replace', 'active', false))
  expect(refused.status()).toBe(409)
  expect(await refused.json()).toMatchObject({ schemas: [SCIM_ERROR_SCHEMA], status: '409' })
  expect((await client.delete(`/Users/${adminId}`)).status()).toBe(409)
  const context = await playwrightRequest.newContext({ baseURL: origin })
  try {
    const signIn = await context.post('/api/auth/sign-in/email', {
      data: { email: OPERATOR.email, password: OPERATOR.password },
    })
    expect(signIn.status()).toBe(200)
  } finally {
    await context.dispose()
  }
}

/** -010: SCIM never rewrites an account's email. */
const expectEmailNeverRewritten = async (
  client: ScimClient,
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  const admin = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [OPERATOR.email])
  const adminId = (admin.rows[0] as { readonly id: string }).id
  await client.patch(`/Users/${adminId}`, {
    schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
    Operations: [
      { op: 'replace', path: 'userName', value: 'attacker@evil.example' },
      { op: 'replace', path: 'emails', value: [{ value: 'attacker@evil.example', primary: true }] },
    ],
  })
  await client.patch(`/Users/${adminId}`, {
    schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
    Operations: [{ op: 'replace', value: { userName: 'attacker@evil.example' } }],
  })
  const row = await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [adminId])
  expect(row.rows[0]).toEqual({ email: OPERATOR.email })
}

/**
 * A SCIM PUT with the spec token. `ScimClient` carries no `put`, and the
 * fixture is not this file's to extend, so the request is built here.
 */
const scimPut = async (
  origin: string,
  path: string,
  body: unknown
): Promise<Pick<APIResponse, 'status' | 'json'>> => {
  const context = await playwrightRequest.newContext({ baseURL: origin })
  try {
    const response = await context.put(`/api/scim/v2${path}`, {
      headers: {
        accept: 'application/scim+json',
        'content-type': 'application/scim+json',
        authorization: `Bearer ${SCIM_TOKEN}`,
      },
      data: body,
    })
    // Read before the context is disposed, which disposes the response with it
    const text = await response.text()
    const status = response.status()
    return { status: () => status, json: async () => JSON.parse(text) as unknown }
  } finally {
    await context.dispose()
  }
}

const banColumns = async (
  executeQuery: ExecuteQueryFn,
  userId: string
): Promise<{ readonly banned: boolean | null; readonly ban_reason: string | null }> => {
  const result = await executeQuery('SELECT banned, ban_reason FROM auth."user" WHERE id = $1', [
    userId,
  ])
  return result.rows[0] as { readonly banned: boolean | null; readonly ban_reason: string | null }
}

test.describe('US-AUTH-SCIM-002: User Provisioning and Deactivation', () => {
  test(
    'API-AUTH-SCIM-USERS-001: creating a user answers 201 with the SCIM resource and its location and the account exists with the default role',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: SCIM enabled, defaultRole member, no account for Baptiste
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const client = await scimClient(await originOf(page), SCIM_TOKEN)
      try {
        // WHEN: the identity provider creates Baptiste
        // THEN: 201 with a User resource whose location is its own URL, and a member account named from it
        await expectJoinerProvisioned(client, executeQuery)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-002: creating a user whose userName is taken answers 409 with the uniqueness error type',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Baptiste already provisioned
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const client = await scimClient(await originOf(page), SCIM_TOKEN)
      try {
        await expectJoinerProvisioned(client, executeQuery)

        // WHEN: the identity provider creates him again under another external id
        const again = await client.post('/Users', { ...scimUser(JOINER), externalId: '00u9dup' })

        // THEN: 409 in the SCIM error shape, and still one account
        expect(again.status()).toBe(409)
        expect(await again.json()).toMatchObject({
          schemas: [SCIM_ERROR_SCHEMA],
          status: '409',
          scimType: 'uniqueness',
        })
        const count = await executeQuery(
          'SELECT count(*)::int AS n FROM auth."user" WHERE email = $1',
          [JOINER.email]
        )
        expect(count.rows[0]).toEqual({ n: 1 })
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-003: a PATCH replacing the name updates the account name',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: Baptiste provisioned
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const client = await scimClient(await originOf(page), SCIM_TOKEN)
      try {
        const { id } = await expectJoinerProvisioned(client, executeQuery)

        // WHEN: he changes his family name upstream and the provider patches it
        const response = await client.patch(
          `/Users/${id}`,
          scimPatch('Replace', 'name', { givenName: 'Baptiste', familyName: 'Renard-Ollier' })
        )

        // THEN: the resource and the account both carry the new name
        expect(response.status()).toBe(200)
        expect(await response.json()).toMatchObject({
          name: { givenName: 'Baptiste', familyName: 'Renard-Ollier' },
        })
        const row = await executeQuery('SELECT name FROM auth."user" WHERE id = $1', [id])
        expect(row.rows[0]).toEqual({ name: 'Baptiste Renard-Ollier' })
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-004: setting active to false ends the user sessions and blocks sign-in and their records stay',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: Baptiste provisioned, given a password, signed in, and author of a note
      await startServerWithSchema(scimApp, { env: SCIM_ENV, adminBootstrap: OPERATOR })
      const { client, origin, userId } = await provisionedJoiner(page, executeQuery, signIn)
      try {
        // WHEN: he leaves and the identity provider sets active to false
        // THEN: his live session stops resolving, signing in is refused, and his note remains
        await expectDeactivationLocksOutKeepsRecords(
          { client, origin, userId },
          executeQuery,
          async () =>
            (await client.patch(`/Users/${userId}`, scimPatch('replace', 'active', false))).status()
        )
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-005: setting active back to true lets the user sign in again',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: Baptiste deactivated
      await startServerWithSchema(scimApp, { env: SCIM_ENV, adminBootstrap: OPERATOR })
      const { client, origin, userId } = await provisionedJoiner(page, executeQuery, signIn)
      try {
        const off = await client.patch(`/Users/${userId}`, scimPatch('replace', 'active', false))
        expect(off.status()).toBe(200)
        expect(await signInRefused(origin)).toBe(true)

        // WHEN: he comes back and the provider sets active to true
        // THEN: he signs in again
        await expectReactivationRestoresSignIn(client, origin, userId)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-006: deleting a user deactivates the account rather than erasing it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: Baptiste provisioned, signed in, author of a note
      await startServerWithSchema(scimApp, { env: SCIM_ENV, adminBootstrap: OPERATOR })
      const { client, origin, userId } = await provisionedJoiner(page, executeQuery, signIn)
      try {
        // WHEN: the identity provider deletes him
        // THEN: the same lock-out as a deactivation, and his account row is still there
        await expectDeactivationLocksOutKeepsRecords(
          { client, origin, userId },
          executeQuery,
          async () => {
            const response = await client.delete(`/Users/${userId}`)
            return response.status() === 204 ? 200 : response.status()
          }
        )
        const row = await executeQuery('SELECT id FROM auth."user" WHERE id = $1', [userId])
        expect(row.rows).toHaveLength(1)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-007: every SCIM write leaves one audit entry naming the action with the identity provider as the actor',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: SCIM enabled
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const client = await scimClient(await originOf(page), SCIM_TOKEN)
      try {
        // WHEN: the provider creates, renames, deactivates and reactivates Baptiste, and reads him once
        const { id } = await expectJoinerProvisioned(client, executeQuery)
        await client.patch(`/Users/${id}`, scimPatch('replace', 'displayName', 'Bap Renard'))
        await client.patch(`/Users/${id}`, scimPatch('replace', 'active', false))
        await client.patch(`/Users/${id}`, scimPatch('replace', 'active', true))
        expect((await client.get(`/Users/${id}`)).status()).toBe(200)

        // THEN: exactly four entries, one per write, none for the read, no human actor
        expect(await auditActions(executeQuery)).toEqual([
          { action: 'scim.user.created', resource_type: 'user', actor_id: null },
          { action: 'scim.user.updated', resource_type: 'user', actor_id: null },
          { action: 'scim.user.deactivated', resource_type: 'user', actor_id: null },
          { action: 'scim.user.reactivated', resource_type: 'user', actor_id: null },
        ])
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-008: a role or entitlement in a SCIM payload grants nothing on create or update',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: SCIM enabled, defaultRole member
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const client = await scimClient(await originOf(page), SCIM_TOKEN)
      try {
        // WHEN: the identity provider creates and patches Baptiste carrying an admin role
        // THEN: he holds the default role, never admin
        await expectRolesInPayloadIgnored(client, executeQuery)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-009: deactivating or deleting the last account able to administer the app is refused and it still signs in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: SCIM enabled, and Gaëlle the only admin
      await startServerWithSchema(scimApp, { env: SCIM_ENV, adminBootstrap: OPERATOR })
      const origin = await originOf(page)
      const client = await scimClient(origin, SCIM_TOKEN)
      try {
        // WHEN: the identity provider deactivates her, then deletes her
        // THEN: both are refused with 409 and she can still sign in
        await expectLastAdminKept(client, executeQuery, origin)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-010: a SCIM update never rewrites the email of an account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: SCIM enabled, and Gaëlle's admin account
      await startServerWithSchema(scimApp, { env: SCIM_ENV, adminBootstrap: OPERATOR })
      const client = await scimClient(await originOf(page), SCIM_TOKEN)
      try {
        // WHEN: the identity provider patches her userName and emails, by path and without one
        // THEN: her email is unchanged, so no one can take her account over by repointing it
        await expectEmailNeverRewritten(client, executeQuery)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-011: an account an administrator banned stays banned when the directory sends active true by PUT or PATCH, and SCIM reads it inactive',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: Baptiste provisioned by the directory, then banned by Gaëlle for a stated reason
      await startServerWithSchema(scimApp, { env: SCIM_ENV, adminBootstrap: OPERATOR })
      const { client, origin, userId } = await provisionedJoiner(page, executeQuery, signIn)
      try {
        const ban = await page.request.post('/api/auth/admin/ban-user', {
          data: { userId, banReason: 'Shared his credentials with a contractor' },
        })
        expect(ban.status()).toBe(200)
        const banned = await banColumns(executeQuery, userId)
        expect(banned).toEqual({
          banned: true,
          ban_reason: 'Shared his credentials with a contractor',
        })

        // WHEN: the directory, which still lists him as active, replaces him and patches active
        await scimPut(origin, `/Users/${userId}`, scimUser(JOINER))
        await client.patch(`/Users/${userId}`, scimPatch('replace', 'active', true))

        // THEN: the administrator's ban stands, reason and all, and he still cannot sign in
        expect(await banColumns(executeQuery, userId)).toEqual(banned)
        expect(await signInRefused(origin)).toBe(true)

        // THEN: SCIM reads him inactive, so the directory sees the truth
        const resource = (await (await client.get(`/Users/${userId}`)).json()) as {
          readonly active: boolean
        }
        expect(resource.active).toBe(false)

        // THEN (control): an account the DIRECTORY deactivated is still reactivated by it
        const ines = await client.post(
          '/Users',
          scimUser({
            email: 'ines.caron@acme.example',
            givenName: 'Inès',
            familyName: 'Caron',
            externalId: '00u9ines',
          })
        )
        const { id: inesId } = (await ines.json()) as { readonly id: string }
        await client.patch(`/Users/${inesId}`, scimPatch('replace', 'active', false))
        const back = await client.patch(`/Users/${inesId}`, scimPatch('replace', 'active', true))
        expect(back.status()).toBe(200)
        expect((await banColumns(executeQuery, inesId)).banned).not.toBe(true)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-012: the directory cannot take over a self-registered account whose address was never verified, and is answered 409 uniqueness saying so',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: someone signed up as nadia.perrin@acme.example and never verified the address
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const { user: squatter } = await signUp({
        email: 'nadia.perrin@acme.example',
        password: 'Ortie-Quai-55!',
        name: 'Nadia Perrin',
      })
      const origin = await originOf(page)
      const client = await scimClient(origin, SCIM_TOKEN)
      const nadia = {
        email: 'nadia.perrin@acme.example',
        givenName: 'Nadia',
        familyName: 'Perrin-Leclerc',
        externalId: '00u9nadia',
      }
      try {
        // WHEN: the directory creates Nadia, then replaces and patches that account
        const created = await client.post('/Users', scimUser(nadia))
        const replaced = await scimPut(origin, `/Users/${squatter.id}`, scimUser(nadia))
        const patched = await client.patch(
          `/Users/${squatter.id}`,
          scimPatch('replace', 'name', { givenName: 'Nadia', familyName: 'Perrin-Leclerc' })
        )

        // THEN: every write answers 409 uniqueness; the two updates say the address is not verified
        expect(created.status()).toBe(409)
        for (const refused of [replaced, patched]) {
          expect(refused.status()).toBe(409)
          const error = (await refused.json()) as {
            readonly schemas: readonly string[]
            readonly scimType?: string
            readonly detail?: string
          }
          expect(error.schemas).toEqual([SCIM_ERROR_SCHEMA])
          expect(error.scimType).toBe('uniqueness')
          expect(error.detail ?? '').toMatch(/not verified/i)
        }

        // THEN: nothing changed on the account, and no SCIM write was recorded
        const row = await executeQuery(
          'SELECT name, banned, email_verified FROM auth."user" WHERE id = $1',
          [squatter.id]
        )
        expect(row.rows[0]).toMatchObject({ name: 'Nadia Perrin', email_verified: false })
        expect((row.rows[0] as { readonly banned: boolean | null }).banned).not.toBe(true)
        expect(await auditActions(executeQuery)).toEqual([])

        // THEN (control): once the address is verified, the same PATCH is accepted
        await executeQuery('UPDATE auth."user" SET email_verified = true WHERE id = $1', [
          squatter.id,
        ])
        const accepted = await client.patch(
          `/Users/${squatter.id}`,
          scimPatch('replace', 'name', { givenName: 'Nadia', familyName: 'Perrin-Leclerc' })
        )
        expect(accepted.status()).toBe(200)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-USERS-REGRESSION: an identity provider provisions a joiner renames them deactivates them as a leaver and reactivates them',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signIn, signUp }) => {
      await startServerWithSchema(scimApp, { env: SCIM_ENV, adminBootstrap: OPERATOR })
      const origin = await originOf(page)
      const client = await scimClient(origin, SCIM_TOKEN)
      try {
        const created = await test.step('API-AUTH-SCIM-USERS-001: the joiner is provisioned', () =>
          expectJoinerProvisioned(client, executeQuery))

        await signIn({ email: OPERATOR.email, password: OPERATOR.password })
        await setPasswordAsOperator(page, created.id)

        await test.step('API-AUTH-SCIM-USERS-002: a duplicate userName answers 409', async () => {
          const again = await client.post('/Users', { ...scimUser(JOINER), externalId: '00u9dup' })
          expect(again.status()).toBe(409)
        })

        await test.step('API-AUTH-SCIM-USERS-003: a PATCH renames the account', async () => {
          const renamed = await client.patch(
            `/Users/${created.id}`,
            scimPatch('replace', 'name', { givenName: 'Baptiste', familyName: 'Renard-Ollier' })
          )
          expect(renamed.status()).toBe(200)
        })

        await test.step('API-AUTH-SCIM-USERS-004: deactivation locks out, keeps records', async () => {
          await expectDeactivationLocksOutKeepsRecords(
            { client, origin, userId: created.id },
            executeQuery,
            async () =>
              (
                await client.patch(`/Users/${created.id}`, scimPatch('replace', 'active', false))
              ).status()
          )
        })

        await test.step('API-AUTH-SCIM-USERS-005: reactivation restores sign-in', async () => {
          await expectReactivationRestoresSignIn(client, origin, created.id)
        })

        await test.step('API-AUTH-SCIM-USERS-006: DELETE deactivates, never erases', async () => {
          const removed = await client.delete(`/Users/${created.id}`)
          expect([200, 204]).toContain(removed.status())
          expect(await signInRefused(origin)).toBe(true)
          const row = await executeQuery('SELECT id FROM auth."user" WHERE id = $1', [created.id])
          expect(row.rows).toHaveLength(1)
        })

        await test.step('API-AUTH-SCIM-USERS-009: the last admin cannot be deactivated', async () => {
          await expectLastAdminKept(client, executeQuery, origin)
        })

        await test.step('API-AUTH-SCIM-USERS-010: SCIM never rewrites an email', async () => {
          await expectEmailNeverRewritten(client, executeQuery)
        })

        await test.step('API-AUTH-SCIM-USERS-007: each write is audited', async () => {
          const actions = (await auditActions(executeQuery)) as readonly {
            readonly action: string
          }[]
          expect(actions.map((entry) => entry.action)).toEqual([
            'scim.user.created',
            'scim.user.updated',
            'scim.user.deactivated',
            'scim.user.reactivated',
            'scim.user.deactivated',
          ])
        })

        await test.step('API-AUTH-SCIM-USERS-008: a role in the payload grants nothing', async () => {
          await expectRolesInPayloadIgnored(client, executeQuery, {
            email: 'ines.caron@acme.example',
            givenName: 'Inès',
            familyName: 'Caron',
            externalId: '00u9ines',
          })
        })

        await test.step('API-AUTH-SCIM-USERS-011: an administrator ban survives active true', async () => {
          const odile = await client.post(
            '/Users',
            scimUser({
              email: 'odile.marchand@acme.example',
              givenName: 'Odile',
              familyName: 'Marchand',
              externalId: '00u9odile',
            })
          )
          const { id } = (await odile.json()) as { readonly id: string }
          const ban = await page.request.post('/api/auth/admin/ban-user', {
            data: { userId: id, banReason: 'Shared her credentials with a contractor' },
          })
          expect(ban.status()).toBe(200)
          const banned = await banColumns(executeQuery, id)
          await scimPut(
            origin,
            `/Users/${id}`,
            scimUser({
              email: 'odile.marchand@acme.example',
              givenName: 'Odile',
              familyName: 'Marchand',
              externalId: '00u9odile',
            })
          )
          await client.patch(`/Users/${id}`, scimPatch('replace', 'active', true))
          expect(await banColumns(executeQuery, id)).toEqual(banned)
          const read = (await (await client.get(`/Users/${id}`)).json()) as {
            readonly active: boolean
          }
          expect(read.active).toBe(false)
        })

        await test.step('API-AUTH-SCIM-USERS-012: an unverified self-registered account is refused', async () => {
          const { user: squatter } = await signUp({
            email: 'nadia.perrin@acme.example',
            password: 'Ortie-Quai-55!',
            name: 'Nadia Perrin',
          })
          const refused = await client.patch(
            `/Users/${squatter.id}`,
            scimPatch('replace', 'name', { givenName: 'Nadia', familyName: 'Perrin-Leclerc' })
          )
          expect(refused.status()).toBe(409)
          const error = (await refused.json()) as {
            readonly scimType?: string
            readonly detail?: string
          }
          expect(error.scimType).toBe('uniqueness')
          expect(error.detail ?? '').toMatch(/not verified/i)
          const row = await executeQuery('SELECT name FROM auth."user" WHERE id = $1', [
            squatter.id,
          ])
          expect(row.rows[0]).toEqual({ name: 'Nadia Perrin' })
        })
      } finally {
        await client.dispose()
      }
    }
  )
})
