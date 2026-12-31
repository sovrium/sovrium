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
  SCIM_GROUP_SCHEMA,
  SCIM_TOKEN,
  originOf,
  scimClient,
  scimPatch,
  type ScimClient,
} from '@/specs/fixtures/scim'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for SCIM group membership sync
 *
 * Source story: docs/user-stories/as-developer/authentication/scim.md (US-AUTH-SCIM-003)
 * Schema: src/domain/models/app/auth/scim.ts, groups from `auth.groups`
 *
 * Membership is asserted by its EFFECT: `invoices` is readable by
 * `group:finance` only, so the member's own read of it flips from 404 to 200
 * and back as the identity provider adds and removes her. A membership row that
 * grants nothing — or access that leaks without one — reddens.
 */

const MEMBER = {
  email: 'oceane.giraud@acme.example',
  password: 'Bleuet-Digue-24!',
  name: 'Océane Giraud',
} as const

const scimApp = {
  name: 'acme-back-office',
  env: [{ key: 'SCIM_TOKEN' }],
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    groups: [
      { name: 'finance', description: 'Reads and approves invoices' },
      { name: 'support', description: 'Handles customer tickets' },
    ],
    scim: { token: '$env.SCIM_TOKEN' },
  },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' }],
      permissions: { read: ['admin', 'group:finance'] },
    },
  ],
} as const

interface ScimGroup {
  readonly id: string
  readonly displayName: string
  readonly members: readonly { readonly value: string }[]
}

const listGroups = async (client: ScimClient): Promise<readonly ScimGroup[]> => {
  const response = await client.get('/Groups')
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly Resources: readonly ScimGroup[] }).Resources
}

const groupNamed = async (client: ScimClient, name: string): Promise<ScimGroup> => {
  const group = (await listGroups(client)).find((candidate) => candidate.displayName === name)
  expect(group).toBeDefined()
  return group as ScimGroup
}

/** The member's own read of the finance-only table, in a context of her own. */
const invoicesStatusForMember = async (origin: string): Promise<number> => {
  const context = await playwrightRequest.newContext({ baseURL: origin })
  try {
    const signIn = await context.post('/api/auth/sign-in/email', {
      data: { email: MEMBER.email, password: MEMBER.password },
    })
    expect(signIn.status()).toBe(200)
    return (await context.get('/api/tables/invoices/records')).status()
  } finally {
    await context.dispose()
  }
}

/** Boot with Océane signed up (address verified) and one invoice on file; hand back the SCIM client. */
const prepared = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  signUp: (data: { email: string; password: string; name: string }) => Promise<{
    readonly user: { readonly id: string }
  }>
): Promise<{ readonly client: ScimClient; readonly origin: string; readonly userId: string }> => {
  const { user } = await signUp(MEMBER)
  // Océane has verified her address: SCIM manages only accounts whose address
  // is proven (-006), so an unverified sign-up is not the directory's to move.
  await executeQuery('UPDATE auth."user" SET email_verified = true WHERE id = $1', [user.id])
  await executeQuery("INSERT INTO invoices (reference) VALUES ('INV-2026-0042')")
  const origin = await originOf(page)
  return { client: await scimClient(origin, SCIM_TOKEN), origin, userId: user.id }
}

/** -001: the declared groups, and only those. */
const expectDeclaredGroupsListed = async (client: ScimClient): Promise<void> => {
  const groups = await listGroups(client)
  expect(groups.map((group) => group.displayName).sort()).toEqual(['finance', 'support'])
}

/** -002: adding Océane to finance opens the invoices to her. */
const expectAddingMemberGrantsAccess = async (
  client: ScimClient,
  origin: string,
  userId: string
): Promise<void> => {
  expect(await invoicesStatusForMember(origin)).toBe(404)
  const finance = await groupNamed(client, 'finance')
  const added = await client.patch(
    `/Groups/${finance.id}`,
    scimPatch('add', 'members', [{ value: userId }])
  )
  expect([200, 204]).toContain(added.status())
  expect((await groupNamed(client, 'finance')).members.map((member) => member.value)).toEqual([
    userId,
  ])
  expect(await invoicesStatusForMember(origin)).toBe(200)
}

/** -003: removing her closes them again. */
const expectRemovingMemberRevokesAccess = async (
  client: ScimClient,
  origin: string,
  userId: string
): Promise<void> => {
  const finance = await groupNamed(client, 'finance')
  const removed = await client.patch(
    `/Groups/${finance.id}`,
    scimPatch('remove', `members[value eq "${userId}"]`, undefined)
  )
  expect([200, 204]).toContain(removed.status())
  expect((await groupNamed(client, 'finance')).members).toEqual([])
  expect(await invoicesStatusForMember(origin)).toBe(404)
}

/** -004: an undeclared group is refused, and none appears. */
const expectUndeclaredGroupRefused = async (client: ScimClient): Promise<void> => {
  const response = await client.post('/Groups', {
    schemas: [SCIM_GROUP_SCHEMA],
    displayName: 'executives',
    members: [],
  })
  expect(response.status()).toBe(400)
  expect(await response.json()).toMatchObject({
    schemas: [SCIM_ERROR_SCHEMA],
    status: '400',
    scimType: 'invalidValue',
  })
  expect((await listGroups(client)).map((group) => group.displayName)).not.toContain('executives')
}

const membershipAudit = async (executeQuery: ExecuteQueryFn): Promise<readonly unknown[]> =>
  (
    await executeQuery(
      "SELECT action, resource_type, actor_id FROM system.audit_log WHERE action = 'scim.group.members.updated' ORDER BY created_at"
    )
  ).rows

test.describe('US-AUTH-SCIM-003: Group Membership Sync', () => {
  test(
    'API-AUTH-SCIM-GROUPS-001: listing groups returns the groups the config declares',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: finance and support declared in auth.groups, SCIM enabled
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const client = await scimClient(await originOf(page), SCIM_TOKEN)
      try {
        // WHEN: the identity provider lists groups
        // THEN: it sees exactly finance and support
        await expectDeclaredGroupsListed(client)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-GROUPS-002: adding a member through SCIM gives that user what the group may read',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: Océane, in no group, and an invoices table only finance may read
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const { client, origin, userId } = await prepared(page, executeQuery, signUp)
      try {
        // WHEN: the identity provider adds her to finance
        // THEN: her read of invoices goes from 404 to 200, and finance lists her
        await expectAddingMemberGrantsAccess(client, origin, userId)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-GROUPS-003: removing a member through SCIM takes that access away',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: Océane added to finance through SCIM
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const { client, origin, userId } = await prepared(page, executeQuery, signUp)
      try {
        await expectAddingMemberGrantsAccess(client, origin, userId)

        // WHEN: the identity provider removes her from finance
        // THEN: invoices answer 404 to her again
        await expectRemovingMemberRevokesAccess(client, origin, userId)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-GROUPS-004: pushing a group the config does not declare answers 400 with the invalid-value error type and creates nothing',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: finance and support declared, executives not
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const client = await scimClient(await originOf(page), SCIM_TOKEN)
      try {
        // WHEN: the identity provider pushes an executives group
        // THEN: 400 invalidValue, and the group list is unchanged
        await expectUndeclaredGroupRefused(client)
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-GROUPS-005: each membership change leaves one audit entry',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: Océane signed up, SCIM enabled
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const { client, origin, userId } = await prepared(page, executeQuery, signUp)
      try {
        // WHEN: she is added to finance, then removed, with group reads in between
        await expectAddingMemberGrantsAccess(client, origin, userId)
        await expectRemovingMemberRevokesAccess(client, origin, userId)

        // THEN: two entries, one per change, no human actor
        expect(await membershipAudit(executeQuery)).toEqual([
          { action: 'scim.group.members.updated', resource_type: 'group', actor_id: null },
          { action: 'scim.group.members.updated', resource_type: 'group', actor_id: null },
        ])
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-GROUPS-006: the directory cannot add a self-registered account whose address was never verified to a group, and is answered 409 uniqueness',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      // GIVEN: someone signed up as remi.vidal@acme.example and never verified the address
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const { user: squatter } = await signUp({
        email: 'remi.vidal@acme.example',
        password: 'Prele-Ecluse-63!',
        name: 'Rémi Vidal',
      })
      await executeQuery("INSERT INTO invoices (reference) VALUES ('INV-2026-0042')")
      const origin = await originOf(page)
      const client = await scimClient(origin, SCIM_TOKEN)
      try {
        const finance = await groupNamed(client, 'finance')

        // WHEN: the directory adds that account to finance
        const added = await client.patch(
          `/Groups/${finance.id}`,
          scimPatch('add', 'members', [{ value: squatter.id }])
        )

        // THEN: 409 uniqueness saying the address is not verified, and finance is unchanged
        expect(added.status()).toBe(409)
        const error = (await added.json()) as {
          readonly schemas: readonly string[]
          readonly scimType?: string
          readonly detail?: string
        }
        expect(error.schemas).toEqual([SCIM_ERROR_SCHEMA])
        expect(error.scimType).toBe('uniqueness')
        expect(error.detail ?? '').toMatch(/not verified/i)
        expect((await groupNamed(client, 'finance')).members).toEqual([])
        expect(await membershipAudit(executeQuery)).toEqual([])

        // THEN: the account still cannot read what finance may read
        const context = await playwrightRequest.newContext({ baseURL: origin })
        try {
          const signIn = await context.post('/api/auth/sign-in/email', {
            data: { email: 'remi.vidal@acme.example', password: 'Prele-Ecluse-63!' },
          })
          expect(signIn.status()).toBe(200)
          expect((await context.get('/api/tables/invoices/records')).status()).toBe(404)
        } finally {
          await context.dispose()
        }
      } finally {
        await client.dispose()
      }
    }
  )

  test(
    'API-AUTH-SCIM-GROUPS-REGRESSION: an identity provider moves a user into and out of a declared group and access follows',
    { tag: ['@regression', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, signUp }) => {
      await startServerWithSchema(scimApp, { env: SCIM_ENV })
      const { client, origin, userId } = await prepared(page, executeQuery, signUp)
      try {
        await test.step('API-AUTH-SCIM-GROUPS-001: the declared groups are listed', async () => {
          await expectDeclaredGroupsListed(client)
        })

        await test.step('API-AUTH-SCIM-GROUPS-004: an undeclared group is refused', async () => {
          await expectUndeclaredGroupRefused(client)
        })

        await test.step('API-AUTH-SCIM-GROUPS-002: adding a member grants access', async () => {
          await expectAddingMemberGrantsAccess(client, origin, userId)
        })

        await test.step('API-AUTH-SCIM-GROUPS-003: removing a member revokes it', async () => {
          await expectRemovingMemberRevokesAccess(client, origin, userId)
        })

        await test.step('API-AUTH-SCIM-GROUPS-005: both changes are audited', async () => {
          expect(await membershipAudit(executeQuery)).toHaveLength(2)
        })

        await test.step('API-AUTH-SCIM-GROUPS-006: an unverified self-registered account is refused', async () => {
          const { user: squatter } = await signUp({
            email: 'remi.vidal@acme.example',
            password: 'Prele-Ecluse-63!',
            name: 'Rémi Vidal',
          })
          const finance = await groupNamed(client, 'finance')
          const before = finance.members
          const added = await client.patch(
            `/Groups/${finance.id}`,
            scimPatch('add', 'members', [{ value: squatter.id }])
          )
          expect(added.status()).toBe(409)
          const error = (await added.json()) as {
            readonly scimType?: string
            readonly detail?: string
          }
          expect(error.scimType).toBe('uniqueness')
          expect(error.detail ?? '').toMatch(/not verified/i)
          expect((await groupNamed(client, 'finance')).members).toEqual(before)
          expect(await membershipAudit(executeQuery)).toHaveLength(2)
        })
      } finally {
        await client.dispose()
      }
    }
  )
})
