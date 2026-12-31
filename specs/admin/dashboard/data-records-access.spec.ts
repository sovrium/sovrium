/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for one record's Permissions: what each role, and each person
 * granted the record, may do with it.
 *
 * Source: src/domain/models/api/admin/tables/record-access.ts
 * Story: docs/user-stories/as-business-admin/admin/dashboard/data-records-access.md
 *
 * The grant list of a scope-table record (the Access tab) is
 * `data-users-access.spec.ts`; this file is the evaluation beside it.
 */

test.use({ serverMode: 'inprocess' })

const ADMIN = {
  email: 'finance.admin@harbourworks.example',
  password: 'FinanceAdmin123!',
  name: 'Odile Marchetti',
}
const MEMBER = {
  email: 'kwame.member@harbourworks.example',
  password: 'KwameMember123!',
  name: 'Kwame Mensah',
}

/**
 * An expense claims desk: everyone reads the claims, members file and edit
 * only their own (a row-level write rule on the submitter), only admins delete,
 * and the reviewer's notes are read and written by admins alone.
 */
const claimsApp = {
  name: 'expense-claims-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'claims',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'decimal' as const },
        { id: 3, name: 'submitted_by', type: 'created-by' as const },
        { id: 4, name: 'reviewer_notes', type: 'long-text' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [{ field: 'reviewer_notes', read: ['admin'], write: ['admin'] }],
      },
      rowLevelPermissions: {
        write: {
          when: { field: 'submitted_by', operator: 'eq' as const, value: '$currentUser.id' },
        },
      },
    },
  ],
}

interface AccessRow {
  readonly role: string
  readonly read: string
  readonly update: string
  readonly delete: string
  readableFields: readonly string[]
  writableFields: readonly string[]
  condition?: string
}

/** File one claim as the signed-in admin and answer its id. */
const fileClaim = async (request: APIRequestContext, title: string): Promise<string> => {
  const created = await request.post('/api/tables/claims/records', {
    data: { fields: { title, amount: 184.5, reviewer_notes: 'Receipt matches the ferry fare' } },
  })
  expect(created.status()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

test.describe('US-ADMIN-DASHBOARD-DATA-RECORDS-ACCESS: what each role may do with one record', () => {
  test(
    'ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-001: the permissions read answers, for each role, whether it reads, changes and deletes the record and which fields it reads and writes',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a claims desk with one claim filed by the admin
      await startServerWithSchema(claimsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const claim = await fileClaim(page.request, 'Ferry to the Rotterdam yard')

      // WHEN: the admin reads the claim's permissions
      const response = await page.request.get(`/api/admin/tables/claims/records/${claim}/access`)

      // THEN: one row per role, highest first
      expect(response.status()).toBe(200)
      const body = (await response.json()) as {
        table: string
        recordId: string
        roles: readonly AccessRow[]
        grants: readonly unknown[]
      }
      expect(body.table).toBe('claims')
      expect(body.recordId).toBe(claim)
      expect(body.roles.map((row) => row.role)).toEqual(['admin', 'member', 'viewer'])

      // AND: an admin does everything and reads the reviewer's notes
      const [admin, member, viewer] = body.roles
      expect(admin).toMatchObject({ read: 'yes', update: 'yes', delete: 'yes' })
      expect(admin?.readableFields).toContain('reviewer_notes')

      // AND: a member reads the claim without the notes, and changes it only
      // when she filed it, which the row says in words
      expect(member).toMatchObject({ read: 'yes', update: 'depends', delete: 'no' })
      expect(member?.readableFields).toEqual(['title', 'amount', 'submitted_by'])
      expect(member?.writableFields).toEqual(['title', 'amount'])
      expect(member?.condition).toContain('submitted_by')

      // AND: a viewer reads it and changes nothing
      expect(viewer).toMatchObject({ read: 'yes', update: 'no', delete: 'no' })
      expect(viewer?.readableFields).toEqual(['title', 'amount', 'submitted_by'])
      expect(viewer?.writableFields).toEqual([])
      expect(viewer).not.toHaveProperty('condition')

      // AND: a table that is not a scope table holds no grant rows
      expect(body.grants).toEqual([])

      // AND: the answer names fields, never a value
      expect(JSON.stringify(body)).not.toContain('Receipt matches the ferry fare')
      expect(JSON.stringify(body)).not.toContain('Rotterdam')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-002: a person who is not an administrator, and an administrator asking for a record that does not exist, receive 404',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: a claims desk with one claim, and a member of the desk
      await startServerWithSchema(claimsApp, { adminBootstrap: ADMIN })
      await signUp(MEMBER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const claim = await fileClaim(page.request, 'Hotel near the dry dock')

      // THE CONTROL: the admin reads the real claim's permissions, so a 404
      // below is a refusal rather than a route that answers nobody
      expect(
        (await page.request.get(`/api/admin/tables/claims/records/${claim}/access`)).status()
      ).toBe(200)

      // WHEN: the admin asks for a claim that does not exist
      const missing = await page.request.get('/api/admin/tables/claims/records/999999/access')

      // THEN: it is not found, as is a table that does not exist
      expect(missing.status()).toBe(404)
      expect(
        (await page.request.get(`/api/admin/tables/invoices/records/${claim}/access`)).status()
      ).toBe(404)

      // WHEN: the member asks for the real claim's permissions
      await signIn({ email: MEMBER.email, password: MEMBER.password })
      const refused = await page.request.get(`/api/admin/tables/claims/records/${claim}/access`)

      // THEN: she receives the same 404, and no matrix
      expect(refused.status()).toBe(404)
      expect(await refused.text()).not.toContain('readableFields')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-003: the record drawer of any table has a Permissions tab showing the role matrix, from which nothing can be changed',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a claims desk with one claim, on a table that is not a scope table
      await startServerWithSchema(claimsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const claim = await fileClaim(page.request, 'Train to the Antwerp office')

      // WHEN: the admin opens the claim's drawer on its Permissions tab
      await page.goto(`/_admin/records/claims?record=${claim}&tab=permissions`)

      // THEN: the tab is selected and its region holds one row per role
      await expect(page.getByRole('tab', { name: 'Permissions' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      const permissions = page.getByRole('region', { name: 'Permissions' })
      await expect(permissions).toBeVisible()
      for (const heading of ['Role', 'Read', 'Change', 'Delete', 'Fields']) {
        await expect(permissions.getByRole('columnheader', { name: heading })).toBeVisible()
      }
      const memberRow = permissions.getByRole('row').filter({ hasText: 'member' })
      await expect(memberRow).toHaveCount(1)
      await expect(memberRow).toContainText('submitted_by')
      await expect(memberRow).not.toContainText('reviewer_notes')

      // AND: nothing in the tab changes a permission
      await expect(permissions.getByRole('button')).toHaveCount(0)
      await expect(permissions.getByRole('textbox')).toHaveCount(0)
      await expect(permissions.getByRole('combobox')).toHaveCount(0)
      await expect(permissions.getByRole('checkbox')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-REGRESSION: an operator reads what each role may do with a claim, and a member cannot read the same answer',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      let claim = ''

      await test.step('ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-001: the permissions read answers the role matrix', async () => {
        await startServerWithSchema(claimsApp, { adminBootstrap: ADMIN })
        await signUp(MEMBER)
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        claim = await fileClaim(page.request, 'Ferry to the Rotterdam yard')
        const response = await page.request.get(`/api/admin/tables/claims/records/${claim}/access`)
        expect(response.status()).toBe(200)
        const body = (await response.json()) as { roles: readonly AccessRow[] }
        expect(body.roles.find((row) => row.role === 'member')).toMatchObject({
          read: 'yes',
          update: 'depends',
          delete: 'no',
        })
      })

      await test.step('ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-003: the drawer shows the matrix read-only', async () => {
        await page.goto(`/_admin/records/claims?record=${claim}&tab=permissions`)
        const permissions = page.getByRole('region', { name: 'Permissions' })
        // The row naming the role first: `reviewer_notes`, on the admin's row, holds "viewer" too.
        await expect(permissions.getByRole('row').filter({ hasText: /^viewer/ })).toHaveCount(1)
        await expect(permissions.getByRole('button')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-DATA-RECORDS-ACCESS-002: a member receives 404', async () => {
        await signIn({ email: MEMBER.email, password: MEMBER.password })
        expect(
          (await page.request.get(`/api/admin/tables/claims/records/${claim}/access`)).status()
        ).toBe(404)
      })
    }
  )
})
