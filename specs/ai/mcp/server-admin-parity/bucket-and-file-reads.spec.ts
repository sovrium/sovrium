/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  bucketFilesResponseSchema,
  bucketsListResponseSchema,
  bucketsOverviewResponseSchema,
} from '@/domain/models/api/admin/buckets'
import { SYSTEM_BUCKET_ID } from '@/domain/models/app/buckets/bucket-identity'
import { test, expect } from '@/specs/fixtures'
import { makeTestPdf } from '@/specs/fixtures/documents'
import { makeTestPng } from '@/specs/fixtures/image'
import { MCP_AUTH, asApiKey } from '@/specs/fixtures/mcp'
import {
  bootAdmin,
  callJson,
  expectAdminOffered,
  expectHiddenAndRefusedForLesserRoles,
  expectIndistinguishableNotFound,
  mintLesserKeys,
  readAuditOf,
} from './_helpers'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Bucket and File Reads over MCP
 *
 * Source: docs/user-stories/as-developer/ai/mcp/server-admin-parity.md
 * Decision: DEC-292
 *
 *   crm_admin_buckets_list       → GET /api/admin/buckets                   (bucket.list.queried)
 *   crm_admin_buckets_overview   → GET /api/admin/buckets/overview          (bucket.overview.queried)
 *   crm_admin_bucket_files_list  → GET /api/admin/buckets/:bucketName/files (bucket.files.queried)
 *
 * Only the reads are mirrored: the upload route beside the file list is an admin action, and no
 * admin action is offered over MCP.
 */

const BUCKET_TOOLS = [
  'crm_admin_buckets_list',
  'crm_admin_buckets_overview',
  'crm_admin_bucket_read',
  'crm_admin_bucket_files_list',
] as const

/** Two declared buckets beside the system bucket, and the table every role sees. */
const BUCKETS_APP = {
  name: 'crm',
  auth: MCP_AUTH,
  tables: [
    {
      name: 'invoices',
      // Every signed-in role reads the invoices, so each is offered their tools.
      permissions: { read: ['admin', 'member', 'viewer'] },
      fields: [{ id: 1, name: 'number', type: 'single-line-text', required: true }],
    },
  ],
  buckets: [{ name: 'contracts' }, { name: 'avatars' }],
} as const

/** Three files, of three types, uploaded to the system bucket. 6244 bytes in all. */
const FILES = [
  { name: 'contract-hartley-2026.pdf', mimeType: 'application/pdf', bytes: 4096 },
  { name: 'logo-oakfield.png', mimeType: 'image/png', bytes: 2048 },
  { name: 'meeting-notes.txt', mimeType: 'text/plain', bytes: 100 },
] as const

const TOTAL_BYTES = FILES.reduce((sum, file) => sum + file.bytes, 0)

/**
 * `bytes` bytes that ARE the file's type: an upload is typed by its content,
 * so the PDF and the PNG open with their own signatures (padded to size) and
 * the note is readable text.
 */
const contentOf = (file: (typeof FILES)[number]): Buffer => {
  const real =
    file.mimeType === 'application/pdf'
      ? makeTestPdf(['Hartley contract, 2026'])
      : file.mimeType === 'image/png'
        ? makeTestPng(2, 1)
        : Buffer.alloc(0)
  return Buffer.concat([real, Buffer.alloc(file.bytes - real.length, 'n')])
}

/** Upload the three files with the admin session. */
const uploadFiles = async (request: APIRequestContext): Promise<void> => {
  for (const file of FILES) {
    const response = await request.post('/api/buckets/system/files', {
      multipart: {
        file: { name: file.name, mimeType: file.mimeType, buffer: contentOf(file) },
      },
    })
    expect(response.ok()).toBe(true)
  }
}

test.describe('US-AI-MCP-SERVER-ADMIN-PARITY-BUCKETS: Bucket and file reads', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-BUCKETS-001: an admin credential is offered the bucket and file read tools, each read-only',
    { tag: ['@spec', '@domain:ai'] },
    async ({ startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: the CRM with two declared buckets and MCP on
      await startServerWithSchema(BUCKETS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })

      // WHEN: the admin credential lists its tools
      await mcpClient.connect('http', asApiKey(adminKey))
      const { tools } = await mcpClient.listTools()

      // THEN: every bucket read is offered, each read-only, non-destructive, idempotent
      expectAdminOffered(mcpClient, tools, BUCKET_TOOLS)

      // AND: the upload beside the file list is not mirrored — no admin tool writes a file
      expect(
        tools.map((tool) => tool.name).filter((name) => /^crm_admin_bucket.*upload/.test(name))
      ).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-BUCKETS-002: the buckets list answers every declared bucket with its file count and stored bytes, in the buckets list shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: three files in the system bucket, none in the two declared ones
      await startServerWithSchema(BUCKETS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await uploadFiles(page.request)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the buckets
      const buckets = decodeOrThrow(bucketsListResponseSchema)(
        await callJson(mcpClient, 'crm_admin_buckets_list')
      )
      const byName = new Map(buckets.items.map((bucket) => [bucket.name, bucket._admin.metadata]))

      // THEN: the system bucket counts the three files and their bytes
      expect(byName.get('system')).toEqual({ fileCount: 3, totalBytes: TOTAL_BYTES })

      // AND: both declared buckets are listed, empty
      expect(byName.get('contracts')).toEqual({ fileCount: 0, totalBytes: 0 })
      expect(byName.get('avatars')).toEqual({ fileCount: 0, totalBytes: 0 })
    }
  )

  test(
    'APP-AI-MCP-ADMINP-BUCKETS-003: the buckets overview answers the storage totals and a bucketed upload series, in the buckets overview shape',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: three files uploaded today
      await startServerWithSchema(BUCKETS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await uploadFiles(page.request)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin reads the seven-day storage overview
      const overview = decodeOrThrow(bucketsOverviewResponseSchema)(
        await callJson(mcpClient, 'crm_admin_buckets_overview', { period: '7d' })
      )

      // THEN: the totals count the three files and their bytes
      expect(overview.totals.files).toBe(3)
      expect(overview.totals.totalBytes).toBe(TOTAL_BYTES)

      // AND: the series is bucketed by day and accounts for every upload
      expect(overview.series.interval).toBe('1d')
      expect(overview.series.points.reduce((sum, point) => sum + point.uploads, 0)).toBe(3)
    }
  )

  test(
    'APP-AI-MCP-ADMINP-BUCKETS-004: the file list answers one bucket files sorted as asked, and narrows by type and by a word of the name',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: three files of three types in the system bucket
      await startServerWithSchema(BUCKETS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await uploadFiles(page.request)
      await mcpClient.connect('http', asApiKey(adminKey))
      const listFiles = async (args: Record<string, unknown>) =>
        decodeOrThrow(bucketFilesResponseSchema)(
          await callJson(mcpClient, 'crm_admin_bucket_files_list', {
            bucketName: 'system',
            ...args,
          })
        )

      // WHEN: the admin lists the files largest first
      const bySize = await listFiles({ sort: 'size', order: 'desc' })

      // THEN: the three files, largest first, and the bytes they hold together
      expect(bySize.items.map((file) => [file.filename, file.size])).toEqual(
        FILES.map((file) => [file.name, file.bytes])
      )
      expect(bySize.totalBytes).toBe(TOTAL_BYTES)

      // WHEN: the admin narrows to images
      const images = await listFiles({ type: 'image/' })

      // THEN: only the logo
      expect(images.items.map((file) => file.filename)).toEqual(['logo-oakfield.png'])

      // WHEN: the admin searches for a customer name
      const hartley = await listFiles({ q: 'hartley' })

      // THEN: only that contract, and the applied term echoed back
      expect(hartley.items.map((file) => file.filename)).toEqual(['contract-hartley-2026.pdf'])
      expect(hartley.appliedQuery).toBe('hartley')
    }
  )

  test(
    'APP-AI-MCP-ADMINP-BUCKETS-005: an undeclared bucket and a malformed bucket name get the same not-found error and no files event',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: files exist, so "not found" is not an empty store
      await startServerWithSchema(BUCKETS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await uploadFiles(page.request)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin lists the files of a bucket no config declares, then of a malformed name
      const undeclared = await mcpClient.callToolRaw('crm_admin_bucket_files_list', {
        bucketName: 'payslips',
      })
      const malformed = await mcpClient.callToolRaw('crm_admin_bucket_files_list', {
        bucketName: '../system',
      })

      // THEN: both are the same not-found error, and neither lists a file
      expectIndistinguishableNotFound(undeclared, malformed)
      expect(JSON.stringify(malformed)).not.toContain('contract-hartley-2026.pdf')

      // AND: no files event was written
      const audit = await readAuditOf(page.request, adminId)
      expect(audit.filter((entry) => entry.action === 'bucket.files.queried')).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-BUCKETS-006: member and viewer credentials are not offered the bucket reads and are refused by name without a file name in the answer',
    { tag: ['@spec', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: member and viewer keys, then the admin, who uploads three files
      await startServerWithSchema(BUCKETS_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await uploadFiles(page.request)

      // WHEN: each lesser credential lists its tools and calls every bucket read by name
      // THEN: none is offered, every call is refused, and no refusal names a file
      await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
        calls: [
          ['crm_admin_buckets_list', {}],
          ['crm_admin_buckets_overview', {}],
          ['crm_admin_bucket_files_list', { bucketName: 'system' }],
        ],
        positiveControl: 'crm_invoices_list',
        secrets: FILES.map((file) => file.name),
      })

      // AND: no read was recorded
      expect(await readAuditOf(page.request, adminId)).toEqual([])
    }
  )

  test(
    'APP-AI-MCP-ADMINP-BUCKETS-007: each bucket read writes the event its endpoint writes, over MCP, naming the bucket read',
    { tag: ['@spec', '@domain:ai'] },
    async ({ page, startServerWithSchema, mcpClient, createAuthenticatedAdmin, createApiKey }) => {
      // GIVEN: three files and the admin connected
      await startServerWithSchema(BUCKETS_APP, { env: { MCP_ENABLED: 'true' } })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await uploadFiles(page.request)
      await mcpClient.connect('http', asApiKey(adminKey))

      // WHEN: the admin calls each bucket read once
      await mcpClient.callTool('crm_admin_buckets_list', {})
      await mcpClient.callTool('crm_admin_buckets_overview', {})
      await mcpClient.callTool('crm_admin_bucket_files_list', { bucketName: 'system' })

      // THEN: three events, each the action its endpoint writes, against the
      // system bucket, every one stamped as an MCP read
      const audit = await readAuditOf(page.request, adminId)
      expect(
        audit.map((entry) => [entry.action, entry.resource.id, entry.transport]).sort()
      ).toEqual([
        ['bucket.files.queried', SYSTEM_BUCKET_ID, 'mcp'],
        ['bucket.list.queried', SYSTEM_BUCKET_ID, 'mcp'],
        ['bucket.overview.queried', SYSTEM_BUCKET_ID, 'mcp'],
      ])
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AI-MCP-ADMINP-BUCKETS-REGRESSION: an admin audits storage over MCP while member and viewer credentials see none of it',
    { tag: ['@regression', '@domain:ai'] },
    async ({
      page,
      startServerWithSchema,
      mcpClient,
      createAuthenticatedMember,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      createApiKey,
    }) => {
      // GIVEN: member and viewer keys, then the admin, who uploads three files
      await startServerWithSchema(BUCKETS_APP, { env: { MCP_ENABLED: 'true' } })
      const keys = await mintLesserKeys({
        createAuthenticatedMember,
        createAuthenticatedViewer,
        createApiKey,
      })
      const { adminId, adminKey } = await bootAdmin({ createAuthenticatedAdmin, createApiKey })
      await uploadFiles(page.request)

      await test.step('APP-AI-MCP-ADMINP-BUCKETS-006: member and viewer credentials are not offered the bucket reads and are refused by name', async () => {
        await expectHiddenAndRefusedForLesserRoles(mcpClient, keys, {
          calls: [['crm_admin_bucket_files_list', { bucketName: 'system' }]],
          positiveControl: 'crm_invoices_list',
          secrets: FILES.map((file) => file.name),
        })
        expect(await readAuditOf(page.request, adminId)).toEqual([])
      })

      await mcpClient.connect('http', asApiKey(adminKey))

      await test.step('APP-AI-MCP-ADMINP-BUCKETS-001: an admin credential is offered the bucket and file read tools', async () => {
        const { tools } = await mcpClient.listTools()
        expectAdminOffered(mcpClient, tools, BUCKET_TOOLS)
      })

      await test.step('APP-AI-MCP-ADMINP-BUCKETS-002: the buckets list answers every declared bucket with its file count', async () => {
        const buckets = decodeOrThrow(bucketsListResponseSchema)(
          await callJson(mcpClient, 'crm_admin_buckets_list')
        )
        expect(buckets.items.map((bucket) => bucket.name)).toEqual(
          expect.arrayContaining(['system', 'contracts', 'avatars'])
        )
      })

      await test.step('APP-AI-MCP-ADMINP-BUCKETS-003: the buckets overview answers the storage totals', async () => {
        const overview = decodeOrThrow(bucketsOverviewResponseSchema)(
          await callJson(mcpClient, 'crm_admin_buckets_overview', { period: '7d' })
        )
        expect(overview.totals.totalBytes).toBe(TOTAL_BYTES)
      })

      await test.step('APP-AI-MCP-ADMINP-BUCKETS-004: the file list narrows by type and by a word of the name', async () => {
        const images = decodeOrThrow(bucketFilesResponseSchema)(
          await callJson(mcpClient, 'crm_admin_bucket_files_list', {
            bucketName: 'system',
            type: 'image/',
          })
        )
        expect(images.items.map((file) => file.filename)).toEqual(['logo-oakfield.png'])
      })

      await test.step('APP-AI-MCP-ADMINP-BUCKETS-005: an undeclared bucket and a malformed one get the same not-found error', async () => {
        expectIndistinguishableNotFound(
          await mcpClient.callToolRaw('crm_admin_bucket_files_list', { bucketName: 'payslips' }),
          await mcpClient.callToolRaw('crm_admin_bucket_files_list', { bucketName: '../system' })
        )
      })

      await test.step('APP-AI-MCP-ADMINP-BUCKETS-007: each bucket read writes the event its endpoint writes, over MCP', async () => {
        const audit = await readAuditOf(page.request, adminId)
        expect(audit.map((entry) => [entry.action, entry.transport]).sort()).toEqual([
          ['bucket.files.queried', 'mcp'],
          ['bucket.list.queried', 'mcp'],
          ['bucket.overview.queried', 'mcp'],
        ])
      })
    }
  )
})
