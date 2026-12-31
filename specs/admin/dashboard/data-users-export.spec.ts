/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the operator export of one person's data.
 *
 * Source: src/domain/models/api/auth/account/account.ts (`accountExportResponseSchema`, reused)
 * Story: docs/user-stories/as-business-admin/admin/dashboard/data-users-export.md
 *
 * The person's own export is `specs/admin/dashboard/gdpr.spec.ts` and
 * `specs/account/`; this file is the operator's, which reads with admin reach.
 */

test.use({ serverMode: 'inprocess' })

const ADMIN = {
  email: 'privacy.officer@lagunaclinic.example',
  password: 'PrivacyOfficer123!',
  name: 'Renata Albuquerque',
}
const NURSE = {
  email: 'samir.nurse@lagunaclinic.example',
  password: 'SamirNurse123!',
  name: 'Samir Haddad',
}
const COLLEAGUE = {
  email: 'lena.nurse@lagunaclinic.example',
  password: 'LenaNurse123!',
  name: 'Lena Vogel',
}

/**
 * A clinic's shift log: nurses file their own shift reports; the supervisor's
 * assessment is read by admins only, and the payroll account is write-only.
 */
const shiftLogApp = {
  name: 'clinic-shift-log',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'shift_reports',
      fields: [
        { id: 1, name: 'shift', type: 'single-line-text' as const },
        { id: 2, name: 'summary', type: 'long-text' as const },
        { id: 3, name: 'filed_by', type: 'created-by' as const },
        { id: 4, name: 'supervisor_assessment', type: 'long-text' as const },
        { id: 5, name: 'payroll_account', type: 'single-line-text' as const, writeOnly: true },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        fields: [
          { field: 'supervisor_assessment', read: ['admin'], write: ['admin'] },
          { field: 'payroll_account', write: ['admin', 'member'] },
        ],
      },
    },
  ],
}

/** The directory id of one account, read as the signed-in admin. */
const accountIdOf = async (page: Page, email: string): Promise<string> => {
  const read = await page.request.get(`/api/admin/users?q=${encodeURIComponent(email)}`)
  expect(read.status()).toBe(200)
  const { users } = (await read.json()) as { users: ReadonlyArray<{ id: string; email: string }> }
  const user = users.find((candidate) => candidate.email === email)
  expect(user).toBeDefined()
  return user!.id
}

interface ExportedRecord {
  readonly tableSlug: string
  readonly fields: Readonly<Record<string, unknown>>
}

/**
 * Boot the clinic: the nurse files one report with her payroll account, her
 * colleague files another, the admin writes an assessment on the nurse's.
 * Ends signed in as the admin and answers the nurse's id.
 */
const bootClinic = async (fx: {
  startServerWithSchema: (
    app: typeof shiftLogApp,
    options: { adminBootstrap: typeof ADMIN }
  ) => Promise<unknown>
  page: Page
  signIn: (data: { email: string; password: string }) => Promise<unknown>
  signUp: (data: typeof NURSE) => Promise<unknown>
}): Promise<string> => {
  await fx.startServerWithSchema(shiftLogApp, { adminBootstrap: ADMIN })
  await fx.signUp(COLLEAGUE)
  const other = await fx.page.request.post('/api/tables/shift_reports/records', {
    data: { fields: { shift: 'Tuesday night', summary: 'Covered ward C for Samir Haddad' } },
  })
  expect(other.status()).toBe(201)
  await fx.signUp(NURSE)
  const filed = await fx.page.request.post('/api/tables/shift_reports/records', {
    data: {
      fields: {
        shift: 'Monday night',
        summary: 'Two admissions, one transfer to cardiology',
        payroll_account: 'FR76 3000 6000 0112 3456 7890 189',
      },
    },
  })
  expect(filed.status()).toBe(201)
  const reportId = String(((await filed.json()) as { id: string | number }).id)
  await fx.signIn({ email: ADMIN.email, password: ADMIN.password })
  const assessed = await fx.page.request.patch(`/api/tables/shift_reports/records/${reportId}`, {
    data: { fields: { supervisor_assessment: 'Calm handover, documentation complete' } },
  })
  expect(assessed.status()).toBe(200)
  return accountIdOf(fx.page, NURSE.email)
}

test.describe('US-ADMIN-DASHBOARD-DATA-USERS-EXPORT: export everything the instance holds about one person', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-EXPORT-001: an administrator exports a person in the self-service format, her withheld fields included, without the write-only value or a colleague’s row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: a nurse filed a report the supervisor then assessed
      const nurseId = await bootClinic({ startServerWithSchema, page, signIn, signUp })

      // WHEN: the admin exports the nurse
      const response = await page.request.get(`/api/admin/users/${nurseId}/export`)

      // THEN: the archive is the self-service export of that person
      expect(response.status()).toBe(200)
      const archive = (await response.json()) as {
        format: string
        schemaVersion: string
        profile: { email: string }
        authoredRecords: readonly ExportedRecord[]
      }
      expect(archive.format).toBe('json')
      expect(archive.schemaVersion).toBe('1.0')
      expect(archive.profile.email).toBe(NURSE.email)

      // AND: her report carries the assessment her own role may not read
      const reports = archive.authoredRecords.filter(
        (record) => record.tableSlug === 'shift_reports'
      )
      expect(reports).toHaveLength(1)
      expect(reports[0]?.fields.summary).toBe('Two admissions, one transfer to cardiology')
      expect(reports[0]?.fields.supervisor_assessment).toBe('Calm handover, documentation complete')

      // AND: the write-only value never leaves, and a colleague's row naming her is not hers
      const text = JSON.stringify(archive)
      expect(text).not.toContain('FR76 3000 6000')
      expect(text).not.toContain('Covered ward C')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-EXPORT-002: a person who is not an administrator receives 404 for any person’s export, her own included, and an administrator receives 404 for an account that does not exist',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: the clinic, and the admin able to export the nurse
      const nurseId = await bootClinic({ startServerWithSchema, page, signIn, signUp })
      expect((await page.request.get(`/api/admin/users/${nurseId}/export`)).status()).toBe(200)

      // WHEN: the admin asks for an account that does not exist
      // THEN: it is not found
      expect((await page.request.get('/api/admin/users/no-such-account/export')).status()).toBe(404)

      // WHEN: the nurse asks for her own export through the operator route
      await signIn({ email: NURSE.email, password: NURSE.password })
      const own = await page.request.get(`/api/admin/users/${nurseId}/export`)

      // THEN: she receives 404 and no archive; her own export stays on her account page
      expect(own.status()).toBe(404)
      expect(await own.text()).not.toContain('authoredRecords')
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-EXPORT-003: every operator export is written to the audit log, naming the operator and the person',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: the clinic, signed in as the admin
      const nurseId = await bootClinic({ startServerWithSchema, page, signIn, signUp })
      const adminId = await accountIdOf(page, ADMIN.email)

      // WHEN: the admin exports the nurse
      expect((await page.request.get(`/api/admin/users/${nurseId}/export`)).status()).toBe(200)

      // THEN: the audit log holds one export entry, the admin acting on the nurse
      const audit = await page.request.get('/api/admin/audit-log?action=user.data.exported')
      expect(audit.status()).toBe(200)
      const { items } = (await audit.json()) as {
        items: ReadonlyArray<{
          action: string
          actor: { id: string | null }
          resource: { type: string; id?: string | null }
          timestamp: string
        }>
      }
      const exports = items.filter((entry) => entry.action === 'user.data.exported')
      expect(exports).toHaveLength(1)
      expect(exports[0]?.actor.id).toBe(adminId)
      expect(exports[0]?.resource).toMatchObject({ type: 'user', id: nurseId })
      expect(Number.isNaN(Date.parse(exports[0]?.timestamp ?? ''))).toBe(false)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-EXPORT-004: the account page offers an administrator a download of the person’s data, named after her address',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: the clinic, signed in as the admin
      const nurseId = await bootClinic({ startServerWithSchema, page, signIn, signUp })

      // WHEN: the admin opens the nurse's account page and exports her data
      await page.goto(`/_admin/users/${nurseId}`)
      const download = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Export data' }).click()

      // THEN: a JSON file named after her address is downloaded
      const file = await download
      expect(file.suggestedFilename()).toContain('samir.nurse')
      expect(file.suggestedFilename()).toMatch(/\.json$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-EXPORT-REGRESSION: an operator answers a nurse’s access request from the console, the export is audited, and the nurse cannot use the operator route',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      let nurseId = ''

      await test.step('ADMIN-DASHBOARD-DATA-USERS-EXPORT-001: the export carries her withheld fields', async () => {
        nurseId = await bootClinic({ startServerWithSchema, page, signIn, signUp })
        const response = await page.request.get(`/api/admin/users/${nurseId}/export`)
        expect(response.status()).toBe(200)
        const text = await response.text()
        expect(text).toContain('Calm handover, documentation complete')
        expect(text).not.toContain('FR76 3000 6000')
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-EXPORT-004: the account page downloads it', async () => {
        await page.goto(`/_admin/users/${nurseId}`)
        const download = page.waitForEvent('download')
        await page.getByRole('button', { name: 'Export data' }).click()
        expect((await download).suggestedFilename()).toContain('samir.nurse')
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-EXPORT-003: the exports are audited', async () => {
        const audit = await page.request.get('/api/admin/audit-log?action=user.data.exported')
        const { items } = (await audit.json()) as { items: ReadonlyArray<{ action: string }> }
        expect(items.filter((entry) => entry.action === 'user.data.exported')).toHaveLength(2)
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-EXPORT-002: the nurse receives 404', async () => {
        await signIn({ email: NURSE.email, password: NURSE.password })
        expect((await page.request.get(`/api/admin/users/${nurseId}/export`)).status()).toBe(404)
      })
    }
  )
})
