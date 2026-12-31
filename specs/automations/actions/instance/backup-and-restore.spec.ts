/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import { STUB_BACKUP_ARCHIVE, createHostStubs } from '@/specs/fixtures/host-actions'
import {
  CONTRACT_KEY,
  CONTRACT_TEXT,
  MISSING_KEY,
  seedStaffFiles,
  seenOf,
  staffFileDeskApp,
  startFileDesk,
  type DeskFixtures,
} from '../file/staff-file-desk'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for instance/backup and instance/restore
 *
 * User Story: US-AUTOMATIONS-ACTIONS-INSTANCE-BACKUP
 * Source: docs/user-stories/as-developer/automations/actions/instance.md
 *
 * A supervised app's data belongs to its own system user, so backup and restore
 * run inside one-shot units the host defines (`sovrium-backup@<slug>.service`,
 * `sovrium-restore@<slug>.service`). The `systemctl` stub plays those units
 * (`specs/fixtures/host-actions.ts`): the backup unit leaves an archive where
 * the real one would, and the restore unit copies aside what it found, so the
 * spec can prove the archive was in place when it ran.
 */

/** A `sovrium backup` archive held in the agent's storage, as a data URI. */
const GOLDEN_ARCHIVE = 'golden-crm-demo-dataset-2026-10-01'
const GOLDEN_ARCHIVE_URI = `data:application/gzip;base64,${Buffer.from(GOLDEN_ARCHIVE).toString('base64')}`

/** Store the golden archive, then restore the given app from it. */
const restoreFromGolden = (name: string, slug: string) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'upload',
      type: 'file' as const,
      operator: 'upload' as const,
      props: {
        source: GOLDEN_ARCHIVE_URI,
        path: `backups/${slug}/golden.tar.gz`,
        contentType: 'application/gzip',
      },
    },
    {
      name: 'restore',
      type: 'instance' as const,
      operator: 'restore' as const,
      props: { slug, source: { objectKey: '{{steps.upload.key}}' } },
    },
    respondWithStepOutput('{{steps.restore}}'),
  ],
})

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false
  )

/** The fixtures a hand-started backup or restore criterion runs on. */
type InstanceDeskFixtures = Pick<
  DeskFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'storage'
>

/** The key of the golden dataset the control plane wrote into the shared store, uncatalogued. */
const SHARED_GOLDEN_KEY = 'backups/crm/golden.tar.gz'

/** What a member is told when a stored key is refused: a failed step, and nothing more. */
const REFUSED = { status: 'failed', error: 'Resource not found', output: undefined }

/**
 * APP-AUTOMATION-ACTION-INSTANCE-BACKUP-005, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectStarterRestoreByKeyGated = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: InstanceDeskFixtures): Promise<void> => {
  const host = await createHostStubs()
  try {
    // GIVEN: a supervising host whose staff office restores the CRM app, by
    // hand, from the archive stored at the key its user types; Nadia is a
    // member, who may not read Hugo's contract; and the golden dataset the
    // control plane wrote into the store, which this app never catalogued
    await startServerWithSchema(
      staffFileDeskApp({
        type: 'instance',
        operator: 'restore',
        props: { slug: 'crm', source: { objectKey: '{{trigger.data.key}}' } },
      }),
      { env: host.env() }
    )
    await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
    await seedStaffFiles(storage, executeQuery)
    await storage.uploadFile(SHARED_GOLDEN_KEY, GOLDEN_ARCHIVE, 'application/gzip')
    await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

    // WHEN: she restores from Hugo's contract by its key, then from a key nothing holds
    const refused = await startFileDesk(request, { key: CONTRACT_KEY })
    const missing = await startFileDesk(request, { key: MISSING_KEY })

    // THEN: both fail with Resource not found, word for word alike
    expect(seenOf(refused)).toEqual(REFUSED)
    expect(seenOf(missing)).toEqual(seenOf(refused))

    // AND: nothing reached the host, and no restore unit ever saw the contract
    expect(await host.systemctlCalls()).toBeUndefined()
    expect(await exists(host.restoreSeenPath)).toBe(false)

    // WHEN (admin control): Inès, an admin, restores from the key nothing holds
    await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
    const nothing = await startFileDesk(request, { key: MISSING_KEY })

    // THEN (admin control): she reads the step's own answer, naming the key, and nothing reached the host
    expect(nothing.status).toBe('failed')
    expect(nothing.error).toContain(MISSING_KEY)
    expect(await host.systemctlCalls()).toBeUndefined()

    // WHEN (control): Nadia restores from the golden dataset the control plane stored
    await signIn({ email: 'nadia@verdier.example', password: 'Pass123!' })
    const golden = await startFileDesk(request, { key: SHARED_GOLDEN_KEY })

    // THEN (control): the app is restored from exactly those bytes
    expect(golden).toMatchObject({ status: 'completed', output: { slug: 'crm', restored: true } })
    expect(await readFile(host.restoreSeenPath, 'utf8')).toBe(GOLDEN_ARCHIVE)
  } finally {
    await host.cleanup()
  }
}

/**
 * APP-AUTOMATION-ACTION-INSTANCE-BACKUP-006, as one callable body shared by its @spec test and
 * the regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectStarterBackupOntoTakenKeyRefused = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: InstanceDeskFixtures): Promise<void> => {
  const host = await createHostStubs()
  try {
    // GIVEN: a supervising host whose staff office backs the CRM app up, by
    // hand, to the key its user types; Nadia is a member; the golden dataset
    // the control plane wrote sits in the store, uncatalogued
    await startServerWithSchema(
      staffFileDeskApp({
        type: 'instance',
        operator: 'backup',
        props: { slug: 'crm', destination: { objectKey: '{{trigger.data.key}}' } },
      }),
      { env: host.env() }
    )
    await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
    await seedStaffFiles(storage, executeQuery)
    await storage.uploadFile(SHARED_GOLDEN_KEY, GOLDEN_ARCHIVE, 'application/gzip')
    await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

    // WHEN: she backs the app up onto the golden dataset's key, then onto Hugo's contract's key
    const golden = await startFileDesk(request, { key: SHARED_GOLDEN_KEY })
    const contract = await startFileDesk(request, { key: CONTRACT_KEY })

    // THEN: both fail with Resource not found, word for word alike
    expect(seenOf(golden)).toEqual(REFUSED)
    expect(seenOf(contract)).toEqual(seenOf(golden))

    // AND: neither file changed, and the backup unit never ran
    expect((await storage.getFile(SHARED_GOLDEN_KEY)).content.toString()).toBe(GOLDEN_ARCHIVE)
    expect((await storage.getFile(CONTRACT_KEY)).content.toString()).toBe(CONTRACT_TEXT)
    expect(await host.systemctlCalls()).toBeUndefined()

    // WHEN (control): she backs the app up to a key nothing holds
    const fresh = await startFileDesk(request, { key: 'backups/crm/2026-10-17-nadia.tar.gz' })

    // THEN (control): the archive is stored there
    expect(fresh).toMatchObject({
      status: 'completed',
      output: { slug: 'crm', objectKey: 'backups/crm/2026-10-17-nadia.tar.gz' },
    })
    expect((await storage.getFile('backups/crm/2026-10-17-nadia.tar.gz')).content.toString()).toBe(
      STUB_BACKUP_ARCHIVE
    )

    // WHEN (admin control): Inès, an admin, backs the app up onto the golden dataset's key
    await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
    const admin = await startFileDesk(request, { key: SHARED_GOLDEN_KEY })

    // THEN (admin control): her run replaces it, as a run nobody started does
    expect(admin.status).toBe('completed')
    expect((await storage.getFile(SHARED_GOLDEN_KEY)).content.toString()).toBe(STUB_BACKUP_ARCHIVE)
  } finally {
    await host.cleanup()
  }
}

test.describe('US-AUTOMATIONS-ACTIONS-INSTANCE-BACKUP: Backup and restore', () => {
  test(
    "APP-AUTOMATION-ACTION-INSTANCE-BACKUP-001: backup runs the app's backup unit and stores the archive at the destination key",
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent that backs the CRM app up, then reads back what it stored
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'nightly-backup',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'archive',
                    type: 'instance',
                    operator: 'backup',
                    props: {
                      slug: 'crm',
                      destination: { objectKey: 'backups/crm/2026-10-08.tar.gz' },
                    },
                  },
                  {
                    name: 'stored',
                    type: 'file',
                    operator: 'getMetadata',
                    props: { key: '{{steps.archive.objectKey}}' },
                  },
                  respondWithStepOutput({
                    archive: '{{steps.archive}}',
                    stored: '{{steps.stored}}',
                  }),
                ],
              },
            ],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the nightly backup runs
        const response = await request.post('/api/automations/nightly-backup/webhook', {
          data: {},
        })

        // THEN: the step reports the key and the size of what it stored
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.archive).toMatchObject({
          slug: 'crm',
          objectKey: 'backups/crm/2026-10-08.tar.gz',
          bytes: STUB_BACKUP_ARCHIVE.length,
        })

        // AND: the archive is in storage at that key, at that size
        expect(body.output?.stored?.size).toBe(STUB_BACKUP_ARCHIVE.length)

        // AND: the backup ran as the app, through its one-shot unit — the app was
        // neither stopped nor restarted
        expect(await host.systemctlCalls()).toEqual(['start sovrium-backup@crm.service'])

        // AND: no copy of the app's data is left on the agent's side of the host
        expect(await exists(join(host.instancesDir, 'crm', 'backup', 'backup.tar.gz'))).toBe(false)
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-BACKUP-002: restore stops the app, runs its restore unit on the archive, and starts the app again',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: the demo CRM app, and its golden dataset in the agent's storage —
        // the nightly demo reset
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [restoreFromGolden('reset-crm-demo', 'crm')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the reset runs
        const response = await request.post('/api/automations/reset-crm-demo/webhook', {
          data: {},
        })

        // THEN: the step reports the app restored
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({ slug: 'crm', restored: true })

        // AND: the app was stopped, restored by its unit, then woken through its socket — in that order
        expect(await host.systemctlCalls()).toEqual([
          'stop sovrium-app@crm.socket sovrium-proxy@crm.service sovrium-app@crm.service',
          'start sovrium-restore@crm.service',
          'start sovrium-app@crm.socket',
        ])

        // AND: when the restore unit ran, the archive in place was the golden dataset
        expect(await readFile(host.restoreSeenPath, 'utf8')).toBe(GOLDEN_ARCHIVE)

        // AND: the copy handed to the unit is gone afterwards
        expect(await exists(join(host.instancesDir, 'crm', 'restore', 'restore.tar.gz'))).toBe(
          false
        )
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-BACKUP-003: a failed restore fails the step and leaves the app stopped',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: an app whose restore unit fails part-way
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [restoreFromGolden('reset-badrestore', 'badrestore')],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()

        // WHEN: the reset runs
        const response = await request.post('/api/automations/reset-badrestore/webhook', {
          data: {},
        })

        // THEN: the run fails naming the restore unit
        expect(response.status()).toBe(500)
        const body = await response.json()
        expect(body.status).toBe('failed')
        const run = await (await request.get(`/api/automations/runs/${body.id}`)).json()
        expect(run.error).toContain('sovrium-restore@badrestore.service')

        // AND: the app was never woken again — a half-restored app is never served
        expect(await host.systemctlCalls()).toEqual([
          'stop sovrium-app@badrestore.socket sovrium-proxy@badrestore.service sovrium-app@badrestore.service',
          'start sovrium-restore@badrestore.service',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-BACKUP-004: restore reads an archive another app wrote into the shared object store, though this app never catalogued it',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      const host = await createHostStubs()
      try {
        // GIVEN: a fleet agent sharing its S3 bucket with the control plane, and
        // the golden dataset the control plane wrote there directly — bytes in
        // the store, no row in the agent's own storage catalog
        await startServerWithSchema(
          {
            name: 'fleet-node',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'restore-stored',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'restore',
                    type: 'instance',
                    operator: 'restore',
                    props: { slug: 'crm', source: { objectKey: '{{trigger.data.objectKey}}' } },
                  },
                  respondWithStepOutput('{{steps.restore}}'),
                ],
              },
            ],
          },
          { env: host.env() }
        )
        await createAuthenticatedAdmin()
        await storage.uploadFile('backups/crm/golden.tar.gz', GOLDEN_ARCHIVE, 'application/gzip')

        // WHEN: the agent is told to restore from that key
        const response = await request.post('/api/automations/restore-stored/webhook', {
          data: { objectKey: 'backups/crm/golden.tar.gz' },
        })

        // THEN: the app is restored from exactly those bytes
        expect(response.status()).toBe(200)
        expect((await response.json()).output).toMatchObject({ slug: 'crm', restored: true })
        expect(await readFile(host.restoreSeenPath, 'utf8')).toBe(GOLDEN_ARCHIVE)
        expect(await host.systemctlCalls()).toEqual([
          'stop sovrium-app@crm.socket sovrium-proxy@crm.service sovrium-app@crm.service',
          'start sovrium-restore@crm.service',
          'start sovrium-app@crm.socket',
        ])
      } finally {
        await host.cleanup()
      }
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-BACKUP-005: A run someone started by hand restores from a stored key only as its starter may read it: a file in a table field bucket and a key nothing holds fail alike with Resource not found, and nothing reaches the host; an admin starter reads the step own answer',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: a member's hand-started desk restores the CRM app from the key she types
      // WHEN: she restores from a record's contract and from a key nothing holds
      // THEN: both fail alike with Resource not found and the host is untouched, while an admin reads the key and an uncatalogued archive still restores
      await expectStarterRestoreByKeyGated({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-INSTANCE-BACKUP-006: A run someone started by hand backs up onto no key that already holds a file it did not write, a file no bucket holds included, fails with Resource not found before the backup unit runs, and an admin starter replaces it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
      storage,
    }) => {
      // GIVEN: a member's hand-started desk backs the CRM app up to the key she types
      // WHEN: she backs up onto an uncatalogued archive's key and onto a record's contract key
      // THEN: both fail alike with Resource not found, nothing changes and the unit never runs, while a free key and an admin starter are written
      await expectStarterBackupOntoTakenKeyRefused({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
      })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 4 @spec tests - covers: backup, restore, failed restore, uncatalogued archive
  // ============================================================================
  test(
    'APP-AUTOMATION-ACTION-INSTANCE-BACKUP-REGRESSION: fleet agent can back up and restore supervised apps',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      storage,
      executeQuery,
      createAuthenticatedMember,
      signIn,
    }) => {
      const host = await createHostStubs()
      try {
        await test.step('Setup: Start a fleet agent with backup and restore automations', async () => {
          await startServerWithSchema(
            {
              name: 'fleet-node',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'nightly-backup',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'archive',
                      type: 'instance',
                      operator: 'backup',
                      props: {
                        slug: 'crm',
                        destination: { objectKey: 'backups/crm/2026-10-08.tar.gz' },
                      },
                    },
                    respondWithStepOutput('{{steps.archive}}'),
                  ],
                },
                restoreFromGolden('reset-crm-demo', 'crm'),
                restoreFromGolden('reset-badrestore', 'badrestore'),
                {
                  name: 'restore-stored',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'restore',
                      type: 'instance',
                      operator: 'restore',
                      props: { slug: 'crm', source: { objectKey: '{{trigger.data.objectKey}}' } },
                    },
                    respondWithStepOutput('{{steps.restore}}'),
                  ],
                },
              ],
            },
            { env: host.env() }
          )
          await createAuthenticatedAdmin()
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-BACKUP-001: Back up through the backup unit', async () => {
          const response = await request.post('/api/automations/nightly-backup/webhook', {
            data: {},
          })
          expect((await response.json()).output).toMatchObject({
            slug: 'crm',
            objectKey: 'backups/crm/2026-10-08.tar.gz',
            bytes: STUB_BACKUP_ARCHIVE.length,
          })
          expect(await host.systemctlCalls()).toEqual(['start sovrium-backup@crm.service'])
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-BACKUP-002: Restore by stop, restore unit, start', async () => {
          const response = await request.post('/api/automations/reset-crm-demo/webhook', {
            data: {},
          })
          expect((await response.json()).output).toMatchObject({ slug: 'crm', restored: true })
          expect((await host.systemctlCalls())?.slice(1)).toEqual([
            'stop sovrium-app@crm.socket sovrium-proxy@crm.service sovrium-app@crm.service',
            'start sovrium-restore@crm.service',
            'start sovrium-app@crm.socket',
          ])
          expect(await readFile(host.restoreSeenPath, 'utf8')).toBe(GOLDEN_ARCHIVE)
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-BACKUP-003: Leave the app stopped on a failed restore', async () => {
          const response = await request.post('/api/automations/reset-badrestore/webhook', {
            data: {},
          })
          expect(response.status()).toBe(500)
          expect((await host.systemctlCalls())?.at(-1)).toBe(
            'start sovrium-restore@badrestore.service'
          )
        })

        await test.step('APP-AUTOMATION-ACTION-INSTANCE-BACKUP-004: Restore from an archive another app stored', async () => {
          const archive = 'golden-crm-dataset-written-by-the-control-plane'
          await storage.uploadFile('backups/crm/shared.tar.gz', archive, 'application/gzip')
          const response = await request.post('/api/automations/restore-stored/webhook', {
            data: { objectKey: 'backups/crm/shared.tar.gz' },
          })
          expect((await response.json()).output).toMatchObject({ slug: 'crm', restored: true })
          expect(await readFile(host.restoreSeenPath, 'utf8')).toBe(archive)
        })
      } finally {
        await host.cleanup()
      }

      const deskFixtures = {
        request,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        signIn,
        storage,
        startServerWithSchema: ((app, options) =>
          startServerWithSchema(app, {
            ...options,
            freshDatabase: true,
          })) as typeof startServerWithSchema,
      }

      await test.step('APP-AUTOMATION-ACTION-INSTANCE-BACKUP-REGRESSION-2: a member restores and backs up by hand only through keys her run may reach — APP-AUTOMATION-ACTION-INSTANCE-BACKUP-005: A run someone started by hand restores from a stored key only as its starter may read it: a file in a table field bucket and a key nothing holds fail alike with Resource not found, and nothing reaches the host; an admin starter reads the step own answer', async () => {
        await expectStarterRestoreByKeyGated(deskFixtures)
      })

      await test.step('APP-AUTOMATION-ACTION-INSTANCE-BACKUP-006: A run someone started by hand backs up onto no key that already holds a file it did not write, a file no bucket holds included, fails with Resource not found before the backup unit runs, and an admin starter replaces it', async () => {
        await expectStarterBackupOntoTakenKeyRefused(deskFixtures)
      })
    }
  )
})
