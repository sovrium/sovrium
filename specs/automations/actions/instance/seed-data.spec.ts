/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { access, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import { createHostStubs, installRelease } from '@/specs/fixtures/host-actions'
import type { HostStubs } from '@/specs/fixtures/host-actions'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for instance/seed — seeding a supervised app from its release
 *
 * User Story: US-AUTOMATIONS-ACTIONS-INSTANCE-SEED
 * Source: docs/user-stories/as-developer/automations/actions/instance.md
 * Report shape: src/domain/models/api/automations/cloud/seed-run.ts (seedReportSchema)
 *
 * The release is laid out as `instance/apply` leaves one (`installRelease`),
 * with seed files in `current/seed/`. `systemctl` is the host stub
 * (`specs/fixtures/host-actions.ts`); for `start sovrium-seed@<slug>.service`
 * it runs the REAL `sovrium seed` with the request and report files, against
 * the app's own SQLite database — so the rows counted below were written by
 * the engine's seeder, as the host's unit would write them.
 */

/** The supervised CRM: companies have one unique field, contacts have none. */
const CRM_CONFIG = {
  name: 'crm',
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text', required: true, unique: true },
        { id: 2, name: 'city', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      id: 2,
      name: 'contacts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
} as const

const CRM_SEED = {
  'companies.yaml': [
    'records:',
    '  - key: lumen',
    '    fields:',
    '      name: Lumen Ateliers',
    '      city: Lyon',
    '  - key: ferro',
    '    fields:',
    '      name: Ferro & Fils',
    '      city: Nantes',
    '',
  ].join('\n'),
  'contacts.yaml': ['records:', '  - key: ines', '    fields:', '      name: Inès Moreau', ''].join(
    '\n'
  ),
} as const

/** Seed the CRM with the options a request carries, and answer the step's output. */
const seedFromRequest = {
  name: 'seed-crm',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'seeded',
      type: 'instance' as const,
      operator: 'seed' as const,
      props: {
        slug: 'crm',
        mode: '{{trigger.data.mode}}',
        dryRun: '{{trigger.data.dryRun}}',
      },
    },
    respondWithStepOutput('{{steps.seeded}}'),
  ],
}

/** Seed the companies table of the CRM alone. */
const seedCompaniesOnly = {
  name: 'seed-companies',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'seeded',
      type: 'instance' as const,
      operator: 'seed' as const,
      props: { slug: 'crm', tables: ['companies'] },
    },
    respondWithStepOutput('{{steps.seeded}}'),
  ],
}

/** Seed a second supervised app, one whose release carries no seed files. */
const seedBareApp = {
  name: 'seed-bare',
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'seeded',
      type: 'instance' as const,
      operator: 'seed' as const,
      props: { slug: 'crm-bare' },
    },
    respondWithStepOutput('{{steps.seeded}}'),
  ],
}

const fleetNode = {
  name: 'fleet-node',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  automations: [seedFromRequest, seedCompaniesOnly, seedBareApp],
}

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

/** Rows in a table of the supervised app's own database; a table not created yet holds none. */
const countRows = async (host: HostStubs, table: string): Promise<number> => {
  if (!(await exists(host.appDatabase('crm')))) return 0
  const db = new SqliteTestManager(host.appDatabase('crm'))
  try {
    const result = await db.executeQuery(`SELECT COUNT(*) AS n FROM ${table}`)
    return Number(result.rows[0]?.n ?? 0)
  } catch (error) {
    if (String(error).includes('no such table')) return 0
    throw error
  }
}

/** The run behind a failed webhook answer, for its error. */
async function failedRunError(
  request: APIRequestContext,
  response: Awaited<ReturnType<APIRequestContext['post']>>
): Promise<string> {
  expect(response.status()).toBe(500)
  const body = (await response.json()) as { readonly status?: string; readonly id?: string }
  expect(body.status).toBe('failed')
  const run = await (await request.get(`/api/automations/runs/${String(body.id)}`)).json()
  return String(run.error)
}

/** What the seed folder of the app holds once a step is over: the request and report are gone. */
const seedScratch = async (host: HostStubs): Promise<readonly string[]> =>
  readdir(join(host.instancesDir, 'crm', 'seed')).catch(() => [])

test.describe('US-AUTOMATIONS-ACTIONS-INSTANCE-SEED: Seed data', () => {
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-SEED-001: seed loads the seed files of the current release into the own data of the app through its seed unit and returns the per-table report',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM running release r7, whose bundle carries seed files, and an
        // agent that seeds it on request
        await installRelease(host.instancesDir, {
          slug: 'crm',
          revision: 'r7',
          config: CRM_CONFIG,
          seedFiles: CRM_SEED,
        })
        await startServerWithSchema(fleetNode, { env: host.env() })
        await createAuthenticatedAdmin()

        // WHEN: the agent seeds the CRM, if-empty
        const response = await request.post('/api/automations/seed-crm/webhook', {
          data: { mode: 'if-empty', dryRun: false },
        })

        // THEN: the step returns the report of the seeder, for the release it read
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({
          mode: 'if-empty',
          dryRun: false,
          revision: 'r7',
          tables: [
            { table: 'companies', outcome: 'seeded', created: 2, updated: 0 },
            { table: 'contacts', outcome: 'seeded', created: 1, updated: 0 },
          ],
          lines: ['companies: created 2 records', 'contacts: created 1 records'],
        })

        // AND: the rows are in the app's own database
        expect(await countRows(host, 'companies')).toBe(2)
        expect(await countRows(host, 'contacts')).toBe(1)

        // AND: the seed ran as the app, through its one-shot unit — nothing else was started
        expect(await host.systemctlCalls()).toEqual(['start sovrium-seed@crm.service'])

        // AND: the request and the report do not outlive the step
        expect(await seedScratch(host)).toEqual([])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-SEED-002: a dry run reports the plan against the data of the app, a table that holds rows reported skipped, and writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM on release r7, whose contacts table already holds a row
        const { configPath } = await installRelease(host.instancesDir, {
          slug: 'crm',
          revision: 'r7',
          config: CRM_CONFIG,
          seedFiles: CRM_SEED,
        })
        const contactsFirst = await captureCliCommand('seed', [configPath, '--table', 'contacts'], {
          env: {
            SOVRIUM_DATA_DIR: host.appDataDir('crm'),
            DATABASE_URL: `file:${host.appDatabase('crm')}`,
            AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
          },
        })
        expect(contactsFirst.exitCode).toBe(0)
        expect(await countRows(host, 'contacts')).toBe(1)
        await startServerWithSchema(fleetNode, { env: host.env() })
        await createAuthenticatedAdmin()

        // WHEN: the agent previews an if-empty seed
        const response = await request.post('/api/automations/seed-crm/webhook', {
          data: { mode: 'if-empty', dryRun: true },
        })

        // THEN: the plan writes companies and skips contacts, counting the row it holds
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output).toMatchObject({
          mode: 'if-empty',
          dryRun: true,
          tables: [
            { table: 'companies', outcome: 'seeded', created: 2, updated: 0 },
            { table: 'contacts', outcome: 'skipped', created: 0, updated: 0, present: 1 },
          ],
        })
        expect(body.output?.lines).toContain('[dry-run] companies: would create 2 records')
        expect(body.output?.lines).toContain(
          '[dry-run] contacts: would skip (1 rows already present)'
        )

        // AND: nothing was written
        expect(await countRows(host, 'companies')).toBe(0)
        expect(await countRows(host, 'contacts')).toBe(1)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-SEED-003: a release with no seed folder fails the step before any unit is started',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM on a release whose bundle carries no seed files
        await installRelease(host.instancesDir, {
          slug: 'crm',
          revision: 'r8',
          config: CRM_CONFIG,
          seedFiles: {},
        })
        await startServerWithSchema(fleetNode, { env: host.env() })
        await createAuthenticatedAdmin()

        // WHEN: the agent seeds it
        const response = await request.post('/api/automations/seed-crm/webhook', {
          data: { mode: 'if-empty', dryRun: false },
        })

        // THEN: the run fails, naming the app and the missing folder
        const error = await failedRunError(request, response)
        expect(error).toContain('crm')
        expect(error).toContain('seed')

        // AND: no unit was started, and no request was left for one
        expect(await host.systemctlCalls()).toBeUndefined()
        expect(await seedScratch(host)).toEqual([])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-SEED-004: an upsert on a table with no merge key fails the step with the own message of the seeder, and writes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM on release r7 — its contacts table has no unique field and
        // its seed file declares no mergeOn
        await installRelease(host.instancesDir, {
          slug: 'crm',
          revision: 'r7',
          config: CRM_CONFIG,
          seedFiles: CRM_SEED,
        })
        await startServerWithSchema(fleetNode, { env: host.env() })
        await createAuthenticatedAdmin()

        // WHEN: the agent replays the seed with upsert
        const response = await request.post('/api/automations/seed-crm/webhook', {
          data: { mode: 'upsert', dryRun: false },
        })

        // THEN: the run fails with the words the local command prints
        const error = await failedRunError(request, response)
        expect(error).toContain('contacts: --mode upsert needs a merge key')
        expect(error).toContain('Declare mergeOn in contacts.yaml')

        // AND: the seed unit ran, and wrote nothing
        expect(await host.systemctlCalls()).toEqual(['start sovrium-seed@crm.service'])
        expect(await countRows(host, 'companies')).toBe(0)
        expect(await countRows(host, 'contacts')).toBe(0)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-SEED-005: tables restricts the run to the tables it names',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the CRM on release r7, with seed files for both tables
        await installRelease(host.instancesDir, {
          slug: 'crm',
          revision: 'r7',
          config: CRM_CONFIG,
          seedFiles: CRM_SEED,
        })
        await startServerWithSchema(fleetNode, { env: host.env() })
        await createAuthenticatedAdmin()

        // WHEN: the agent seeds the companies table alone
        const response = await request.post('/api/automations/seed-companies/webhook', {
          data: {},
        })

        // THEN: the report names companies only
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.tables).toEqual([
          { table: 'companies', outcome: 'seeded', created: 2, updated: 0 },
        ])

        // AND: companies is seeded, and contacts is left empty
        expect(await countRows(host, 'companies')).toBe(2)
        expect(await countRows(host, 'contacts')).toBe(0)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-SEED-REGRESSION: a fleet agent previews, seeds and re-seeds a supervised app, and every refusal holds',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      const host = await createHostStubs()
      try {
        await installRelease(host.instancesDir, {
          slug: 'crm',
          revision: 'r7',
          config: CRM_CONFIG,
          seedFiles: CRM_SEED,
        })
        await startServerWithSchema(fleetNode, { env: host.env() })
        await createAuthenticatedAdmin()
        const seed = (data: Readonly<Record<string, unknown>>) =>
          request.post('/api/automations/seed-crm/webhook', { data })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-SEED-004: an upsert with no merge key is refused by the seeder', async () => {
          const error = await failedRunError(request, await seed({ mode: 'upsert', dryRun: false }))
          expect(error).toContain('--mode upsert needs a merge key')
          expect(await countRows(host, 'companies')).toBe(0)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-SEED-005: tables restricts the run', async () => {
          const response = await request.post('/api/automations/seed-companies/webhook', {
            data: {},
          })
          expect(response.status()).toBe(200)
          expect(await countRows(host, 'companies')).toBe(2)
          expect(await countRows(host, 'contacts')).toBe(0)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-SEED-002: a dry run skips the table that holds rows', async () => {
          const response = await seed({ mode: 'if-empty', dryRun: true })
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.output?.tables).toEqual([
            { table: 'companies', outcome: 'skipped', created: 0, updated: 0, present: 2 },
            { table: 'contacts', outcome: 'seeded', created: 1, updated: 0 },
          ])
          expect(await countRows(host, 'contacts')).toBe(0)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-SEED-001: the seed writes what the plan said, and reports it', async () => {
          const response = await seed({ mode: 'if-empty', dryRun: false })
          expect(response.status()).toBe(200)
          const body = await response.json()
          expect(body.output).toMatchObject({ revision: 'r7', dryRun: false })
          expect(body.output?.lines).toContain('contacts: created 1 records')
          expect(await countRows(host, 'contacts')).toBe(1)
          expect(await seedScratch(host)).toEqual([])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-SEED-003: a release with no seed folder starts no unit', async () => {
          await installRelease(host.instancesDir, {
            slug: 'crm-bare',
            revision: 'r1',
            config: CRM_CONFIG,
            seedFiles: {},
          })
          const before = (await host.systemctlCalls())?.length ?? 0
          const error = await failedRunError(
            request,
            await request.post('/api/automations/seed-bare/webhook', { data: {} })
          )
          expect(error).toContain('crm-bare')
          expect((await host.systemctlCalls())?.length ?? 0).toBe(before)
        })
      } finally {
        await host.cleanup()
      }
    }
  )
})
