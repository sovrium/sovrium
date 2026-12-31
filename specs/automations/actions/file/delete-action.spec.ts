/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  findRunSteps,
  getLatestRunByName,
  respondWithStepOutput,
} from '@/specs/fixtures/automations'
import {
  BUNDLE_BYTES,
  BUNDLE_KEY,
  CONTRACT_KEY,
  HANDBOOK_KEY,
  HANDBOOK_TEXT,
  MISSING_KEY,
  NADIA_CONTRACT_KEY,
  ROTA_KEY,
  deskStepOf,
  seedOfficeShelves,
  seedSelfServiceContracts,
  seedStaffFiles,
  seenOf,
  selfServiceDeskApp,
  staffFileDeskApp,
  startFileDesk,
  startSelfService,
  type DeskFixtures,
} from './staff-file-desk'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/** What a member is told when a removal is refused: a failed step, and nothing more. */
const REFUSED = { status: 'failed', error: 'Resource not found' }

/** What tells two refusals apart: the status and the error (the read step's output is the same). */
const verdictOf = (answer: { readonly status: string; readonly error?: string }) => ({
  status: answer.status,
  error: answer.error,
})

/**
 * APP-AUTOMATION-ACTION-FILE-DELETE-004, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions it holds.
 */
const expectReadKeyDeletesNothing = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  signIn,
  storage,
}: Pick<
  DeskFixtures,
  | 'request'
  | 'startServerWithSchema'
  | 'executeQuery'
  | 'createAuthenticatedAdmin'
  | 'createAuthenticatedMember'
  | 'signIn'
  | 'storage'
>): Promise<void> => {
  // GIVEN: the staff office opened to its members, whose desks read a staff
  // record and then delete a file: the key the read handed the run
  // (`my-contract`) or the key its user types (`file-desk`). Nadia owns her
  // own record and may read it, but only an admin changes a staff record.
  // Last year's handbook sits in `archive`, which every member may download
  // and only an admin may delete; the rota sits in `exports`, which any member
  // may delete from; the control plane's deploy bundle has no catalog row.
  await startServerWithSchema(
    selfServiceDeskApp({
      archive: true,
      desk: (key) => ({ type: 'file', operator: 'delete', props: { key } }),
    })
  )
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  const hugo = await createAuthenticatedMember({ email: 'hugo@verdier.example' })
  const nadia = await createAuthenticatedMember({
    email: 'nadia@verdier.example',
    password: 'Pass123!',
  })
  await seedSelfServiceContracts(storage, executeQuery, {
    hugo: hugo.user.id,
    nadia: nadia.user.id,
  })
  await seedOfficeShelves(storage)

  // WHEN: Nadia, by hand, reads her own record and deletes its contract by
  // the key the read handed her run
  const own = await startSelfService(request, 'my-contract', { staff: '2' })

  // AND: she deletes the handbook, which she may download but not delete
  const handbook = await startSelfService(request, 'file-desk', { staff: '2', key: HANDBOOK_KEY })

  // AND: she deletes the deploy bundle, which no bucket holds
  const bundle = await startSelfService(request, 'file-desk', { staff: '2', key: BUNDLE_KEY })

  // THEN: the three runs fail with Resource not found, word for word alike
  expect(verdictOf(own)).toEqual(REFUSED)
  expect(verdictOf(handbook)).toEqual(REFUSED)
  expect(verdictOf(bundle)).toEqual(REFUSED)

  // AND: the run detail she reads says the same, and never that a file is missing
  for (const run of [own, handbook, bundle]) {
    const detail = JSON.stringify(
      await request.get(`/api/automations/runs/${run.id}`).then((r) => r.json())
    )
    expect(detail).toContain('Resource not found')
    expect(detail).not.toContain('file not found')
  }

  // AND: every file is still stored with its bytes, and her record still names her contract
  await storage.assertFileExists(NADIA_CONTRACT_KEY)
  expect((await storage.getFile(HANDBOOK_KEY)).content.toString()).toBe(HANDBOOK_TEXT)
  expect((await storage.getFile(BUNDLE_KEY)).content.toString()).toBe(BUNDLE_BYTES)
  const rows = await executeQuery('SELECT contract FROM staff WHERE id = 2')
  expect(JSON.stringify(rows.rows[0]?.['contract'])).toContain(NADIA_CONTRACT_KEY)

  // WHEN (control): she deletes the rota, in a bucket that lets any member delete
  const rota = await startSelfService(request, 'file-desk', { staff: '2', key: ROTA_KEY })

  // THEN (control): the rota is deleted
  expect(rota).toMatchObject({ status: 'completed', output: { deleted: true, key: ROTA_KEY } })
  await storage.assertFileNotExists(ROTA_KEY)

  // WHEN (system control): the nightly webhook, which nobody starts, deletes the handbook
  const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
    data: { staff: '2', key: HANDBOOK_KEY },
  })

  // THEN (system control): the run nobody started deletes it
  expect(nightly.status()).toBe(200)
  await storage.assertFileNotExists(HANDBOOK_KEY)

  // WHEN (admin control): Inès, an admin, reads Nadia's record and deletes its contract
  await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
  const admin = await startSelfService(request, 'my-contract', { staff: '2' })

  // THEN (admin control): it is deleted, as a run nobody started deletes it
  expect(admin).toMatchObject({ status: 'completed', output: { deleted: true } })
  await storage.assertFileNotExists(NADIA_CONTRACT_KEY)

  // AND: Hugo's contract, which nobody deleted, is still stored
  await storage.assertFileExists(CONTRACT_KEY)
}

/**
 * E2E Tests for File Delete Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-DELETE
 */

/** A manual automation any member may start, running `actions` in order. */
const memberTool = (name: string, actions: readonly Record<string, unknown>[]) => ({
  name,
  trigger: { type: 'manual', label: name, requiredRole: 'member' },
  actions,
})

/** A temporary CSV export, with no destination, of the rows its user sends. */
const exportOvertime = {
  name: 'export',
  type: 'file',
  operator: 'generateCsv',
  props: { data: '{{trigger.data.rows}}', filename: 'overtime.csv' },
}

/** This week's overtime, as the rows a member exports. */
const OVERTIME = {
  rows: [
    { name: 'Nadia Roux', hours: 4 },
    { name: 'Omar Haddad', hours: 2.5 },
  ],
}

/**
 * APP-AUTOMATION-ACTION-FILE-DELETE-005, as one callable body shared by its @spec test and the
 * regression. `expect`-prefixed so the progress analyser reads the assertions
 * it holds.
 */
const expectRunArtifactsRemovableByTheirRun = async ({
  request,
  startServerWithSchema,
  executeQuery,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  storage,
}: Omit<DeskFixtures, 'signIn'>): Promise<void> => {
  // GIVEN: the staff office with three member tools: one exports the overtime
  // as a temporary CSV and discards it, one stages a download of this week's
  // rota and discards the staged copy, and one only exports the CSV; the desk
  // deletes the key its user types; Nadia is a member
  const office = staffFileDeskApp({
    type: 'file',
    operator: 'delete',
    props: { key: '{{trigger.data.key}}' },
  })
  await startServerWithSchema({
    ...office,
    automations: [
      ...(office.automations ?? []),
      memberTool('discard-overtime', [
        exportOvertime,
        { name: 'discard', type: 'file', operator: 'delete', props: { key: '{{export.key}}' } },
      ]),
      memberTool('discard-rota-copy', [
        { name: 'fetch', type: 'file', operator: 'download', props: { key: ROTA_KEY } },
        { name: 'discard', type: 'file', operator: 'delete', props: { key: '{{fetch.tempKey}}' } },
      ]),
      memberTool('keep-overtime', [exportOvertime]),
    ],
  } as AppEncoded)
  await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
  await seedStaffFiles(storage, executeQuery)
  await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })
  const start = async (automation: string, data: Record<string, unknown> = {}) => {
    const response = await request.post(`/api/automations/${automation}/trigger`, { data })
    expect(response.status()).toBe(200)
    return (await response.json()) as {
      readonly status: string
      readonly error?: string
      readonly output?: Record<string, unknown>
    }
  }

  // WHEN: she exports the overtime and discards the CSV in the same run
  const overtime = await start('discard-overtime', OVERTIME)

  // THEN: the run deletes the file it generated
  expect(overtime).toMatchObject({ status: 'completed', output: { deleted: true } })
  await storage.assertFileNotExists(String(overtime.output?.['key']))

  // WHEN: she stages a download of the rota and discards the staged copy in the same run
  const rotaCopy = await start('discard-rota-copy')

  // THEN: the run deletes the copy it staged, and the rota itself stays
  expect(rotaCopy).toMatchObject({ status: 'completed', output: { deleted: true } })
  await storage.assertFileNotExists(String(rotaCopy.output?.['key']))
  await storage.assertFileExists(ROTA_KEY)

  // WHEN (control): she exports the overtime in one run, then deletes that CSV from the desk
  const kept = await start('keep-overtime', OVERTIME)
  const keptKey = String(kept.output?.['key'])
  await storage.assertFileExists(keptKey)
  const later = await startFileDesk(request, { key: keptKey })

  // THEN (control): the desk's run did not write it, so it answers Resource not found and the CSV stays
  expect(verdictOf(later)).toEqual(REFUSED)
  await storage.assertFileExists(keptKey)
}

test.describe('US-AUTOMATIONS-ACTIONS-FILE-DELETE: Delete Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-DELETE-001: Delete by key removes file and metadata',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that uploads then deletes a file
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'delete-file',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'temp/to-delete.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'deleteFile',
                type: 'file',
                operator: 'delete',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              respondWithStepOutput('{{steps.deleteFile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the automation
      const response = await request.post('/api/automations/delete-file/webhook', {
        data: {
          fileData: 'data:text/plain;base64,dGVtcA==',
        },
      })

      // THEN: The file no longer exists in storage.
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.deleted).toBe(true)
      expect(body.output?.key).toBeDefined()

      await storage.assertFileNotExists('temp/to-delete.txt')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-DELETE-002: Delete nonexistent key returns error (respects continueOnError)',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An automation that tries to delete a nonexistent file
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'delete-missing',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'deleteFile',
                type: 'file',
                operator: 'delete',
                props: {
                  key: 'nonexistent/file.txt',
                },
                continueOnError: true,
              },
              {
                name: 'followUp',
                type: 'data',
                operator: 'set',
                props: {
                  value: 'Continued after delete error',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the automation with a nonexistent key
      const response = await request.post('/api/automations/delete-missing/webhook', { data: {} })

      // THEN: Delete errored, automation continued, no phantom file created.
      // The followUp data/set action runs last, so `body.output` is its output;
      // the deleteFile error is asserted via the runs detail endpoint (DEC-021).
      expect(response.status()).toBe(200)
      const body = await response.json()
      const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
      const deleteStep = detail.steps.find((s: { name: string }) => s.name === 'deleteFile')
      expect(deleteStep?.error).toBeDefined()

      await storage.assertFileNotExists('nonexistent/file.txt')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-DELETE-003: A run someone started by hand deletes no file a table field stores, by key, and a key nothing holds fails alike; a run nobody started still deletes it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, where Hugo's signed contract is attached to his
      // record and the rota sits in a bucket no field stores into; Inès is an
      // admin and Nadia a member, who may not read the staff table
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'delete',
          props: { key: '{{trigger.data.key}}' },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: Nadia, by hand, deletes the file at Hugo's contract key, then at a
      // key nothing was ever stored under
      const refused = await startFileDesk(request, { key: CONTRACT_KEY })
      const missing = await startFileDesk(request, { key: MISSING_KEY })

      // THEN: both runs fail with Resource not found, word for word alike
      expect(seenOf(refused)).toEqual({
        status: 'failed',
        error: 'Resource not found',
        output: undefined,
      })
      expect(seenOf(missing)).toEqual(seenOf(refused))

      // AND: the run detail she reads says the same of both, and nothing more
      for (const run of [refused, missing]) {
        const step = await deskStepOf(request, run.id)
        expect(step).toMatchObject({ status: 'failed', error: 'Resource not found' })
        expect(JSON.stringify(step)).not.toContain('file not found')
      }

      // AND: Hugo's contract is still stored
      await storage.assertFileExists(CONTRACT_KEY)

      // WHEN (control): she deletes this week's rota, in a bucket no field stores into
      const rota = await startFileDesk(request, { key: ROTA_KEY })

      // THEN (control): the rota is deleted
      expect(rota).toMatchObject({ status: 'completed', output: { deleted: true, key: ROTA_KEY } })
      await storage.assertFileNotExists(ROTA_KEY)

      // WHEN (control): the nightly webhook, which nobody starts, deletes the contract
      const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
        data: { key: CONTRACT_KEY },
      })
      expect(nightly.status()).toBe(200)

      // THEN (control): the run nobody started acts as the system and deletes it
      const run = await getLatestRunByName(executeQuery, 'file-desk-nightly')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).not.toBe('failed')
      await storage.assertFileNotExists(CONTRACT_KEY)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-DELETE-004: A run someone started by hand deletes a file only when it wrote that file or its starter may delete it through the files API: a key it read from a record, a file in a bucket she may download but not delete, and a file no bucket holds fail alike with Resource not found, and nothing is deleted',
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
      // GIVEN: a member who may read her own staff record but not change it, a bucket she may download from but not delete from, and a deploy bundle no bucket holds
      // WHEN: her hand-started runs delete her contract by the key a read handed them, the handbook, and the bundle
      // THEN: all three fail with Resource not found and nothing is deleted, while a bucket that
      // lets her delete, a run nobody started and an admin starter delete them
      await expectReadKeyDeletesNothing({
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

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-DELETE-005: A run someone started by hand deletes a file it wrote in no bucket, a CSV it generated or a download it staged, while a later run may not delete it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: member tools that export a temporary CSV or stage a download, then delete what they wrote
      // WHEN: she runs each, then deletes a CSV an earlier run exported
      // THEN: each run deletes its own file, and the earlier run's CSV answers Resource not found and stays
      await expectRunArtifactsRemovableByTheirRun({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        storage,
      })
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-DELETE-REGRESSION: user can complete full delete workflow',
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
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'delete-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'temp/regression-delete.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'deleteFile',
                type: 'file',
                operator: 'delete',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              respondWithStepOutput('{{steps.deleteFile}}'),
            ],
          },
          // A second automation, declared in the SAME boot, so the error branch
          // can be exercised without a re-boot: file-action props are baked at
          // server start, so a key pointing at a missing file has to be its own
          // declaration rather than a runtime variation of the one above.
          {
            name: 'delete-missing-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'deleteFile',
                type: 'file',
                operator: 'delete',
                props: {
                  key: 'nonexistent/file.txt',
                },
                continueOnError: true,
              },
              {
                name: 'followUp',
                type: 'data',
                operator: 'set',
                props: {
                  value: 'Continued after delete error',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      await test.step('APP-AUTOMATION-ACTION-FILE-DELETE-001: delete by key removes file', async () => {
        const response = await request.post('/api/automations/delete-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,dGVtcA==',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.deleted).toBe(true)

        await storage.assertFileNotExists('temp/regression-delete.txt')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DELETE-002: deleting a key that does not exist errors the step, and continueOnError lets the run finish', async () => {
        const response = await request.post('/api/automations/delete-missing-regression/webhook', {
          data: {},
        })
        expect(response.status()).toBe(200)
        const body = await response.json()

        // The followUp data/set action runs last, so the step error is read off
        // the run detail rather than the response body (DEC-021).
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const deleteStep = detail.steps.find((step: { name: string }) => step.name === 'deleteFile')
        expect(deleteStep?.error).toBeDefined()

        // A failed delete must not conjure the key it could not find.
        await storage.assertFileNotExists('nonexistent/file.txt')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DELETE-003: A run someone started by hand deletes no file a table field stores, by key, and a key nothing holds fails alike; a run nobody started still deletes it', async () => {
        // GIVEN: the staff office, where Hugo's signed contract is attached to his
        // record and the rota sits in a bucket no field stores into; Inès is an
        // admin and Nadia a member, who may not read the staff table
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'delete',
            props: { key: '{{trigger.data.key}}' },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: Nadia, by hand, deletes the file at Hugo's contract key, then at a
        // key nothing was ever stored under
        const refused = await startFileDesk(request, { key: CONTRACT_KEY })
        const missing = await startFileDesk(request, { key: MISSING_KEY })

        // THEN: both runs fail with Resource not found, word for word alike
        expect(seenOf(refused)).toEqual({
          status: 'failed',
          error: 'Resource not found',
          output: undefined,
        })
        expect(seenOf(missing)).toEqual(seenOf(refused))

        // AND: the run detail she reads says the same of both, and nothing more
        for (const run of [refused, missing]) {
          const step = await deskStepOf(request, run.id)
          expect(step).toMatchObject({ status: 'failed', error: 'Resource not found' })
          expect(JSON.stringify(step)).not.toContain('file not found')
        }

        // AND: Hugo's contract is still stored
        await storage.assertFileExists(CONTRACT_KEY)

        // WHEN (control): she deletes this week's rota, in a bucket no field stores into
        const rota = await startFileDesk(request, { key: ROTA_KEY })

        // THEN (control): the rota is deleted
        expect(rota).toMatchObject({
          status: 'completed',
          output: { deleted: true, key: ROTA_KEY },
        })
        await storage.assertFileNotExists(ROTA_KEY)

        // WHEN (control): the nightly webhook, which nobody starts, deletes the contract
        const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
          data: { key: CONTRACT_KEY },
        })
        expect(nightly.status()).toBe(200)

        // THEN (control): the run nobody started acts as the system and deletes it
        const run = await getLatestRunByName(executeQuery, 'file-desk-nightly')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).not.toBe('failed')
        await storage.assertFileNotExists(CONTRACT_KEY)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DELETE-REGRESSION-2: a member deletes by hand only what her run wrote or what the files API lets her delete — APP-AUTOMATION-ACTION-FILE-DELETE-004: A run someone started by hand deletes a file only when it wrote that file or its starter may delete it through the files API: a key it read from a record, a file in a bucket she may download but not delete, and a file no bucket holds fail alike with Resource not found, and nothing is deleted', async () => {
        await expectReadKeyDeletesNothing({
          request,
          startServerWithSchema: (app) => startServerWithSchema(app, { freshDatabase: true }),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          signIn,
          storage,
        })
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DELETE-005: A run someone started by hand deletes a file it wrote in no bucket, a CSV it generated or a download it staged, while a later run may not delete it', async () => {
        await expectRunArtifactsRemovableByTheirRun({
          request,
          startServerWithSchema: (app) => startServerWithSchema(app, { freshDatabase: true }),
          executeQuery,
          createAuthenticatedAdmin,
          createAuthenticatedMember,
          storage,
        })
      })
    }
  )
})
