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
  webhookAnswerWithRunOutput,
} from '@/specs/fixtures/automations'
import {
  CONTRACT_KEY,
  MISSING_KEY,
  PAYSLIP_KEY,
  PAYSLIP_TEXT,
  ROTA_KEY,
  deskStepOf,
  refusalOf,
  seedPayslip,
  seedSelfServiceContracts,
  seedStaffFiles,
  seenOf,
  selfServiceDeskApp,
  staffFileDeskApp,
  startFileDesk,
  startSelfService,
} from './staff-file-desk'
import type { AppEncoded } from '@/domain/models/app'

test.use({ serverMode: 'inprocess' })

/** A `file/list` step named `name`, over the temporary files the runs stage. */
const listTemp = (name: string) => ({
  name,
  type: 'file',
  operator: 'list',
  props: { prefix: 'tmp/automations/' },
})

/**
 * E2E Tests for File Download Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-DOWNLOAD
 */

test.describe('US-AUTOMATIONS-ACTIONS-FILE-DOWNLOAD: Download Action', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-DOWNLOAD-001: Download by key returns metadata and stores content in temp key',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that uploads a file then downloads it by key
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'download-file',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'documents/report.pdf',
                  contentType: 'application/pdf',
                },
              },
              {
                name: 'downloadFile',
                type: 'file',
                operator: 'download',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              respondWithStepOutput('{{steps.downloadFile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the automation
      const response = await request.post('/api/automations/download-file/webhook', {
        data: {
          fileData: 'data:application/pdf;base64,JVBERi0xLjQK',
        },
      })

      // THEN: Download returns metadata and a temp key with the content
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.contentType).toBe('application/pdf')
      expect(body.output?.tempKey).toBeDefined()
      expect(body.output?.size).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-DOWNLOAD-002: Download nonexistent key returns error',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that tries to download a nonexistent file
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'download-missing',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'downloadFile',
                type: 'file',
                operator: 'download',
                props: {
                  key: 'nonexistent/file.pdf',
                },
              },
              respondWithStepOutput('{{steps.downloadFile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the automation with a nonexistent key
      const response = await request.post('/api/automations/download-missing/webhook', { data: {} })

      // THEN: The action returns an error
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.error).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-DOWNLOAD-003: Download result usable as source in subsequent file action',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage: _storage }) => {
      // GIVEN: An automation that downloads then re-uploads a file
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'download-reupload',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'originals/file.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'downloadFile',
                type: 'file',
                operator: 'download',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              {
                name: 'reupload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{steps.downloadFile.tempKey}}',
                  path: 'copies/file-copy.txt',
                  contentType: 'text/plain',
                },
              },
              respondWithStepOutput('{{steps.reupload}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // WHEN: Triggering the download-then-reupload pipeline
      const response = await request.post('/api/automations/download-reupload/webhook', {
        data: {
          fileData: 'data:text/plain;base64,SGVsbG8gV29ybGQ=',
        },
      })

      // THEN: The re-uploaded file exists at the new path
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.path).toBe('copies/file-copy.txt')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-DOWNLOAD-004: A run someone started by hand downloads no file a table field stores, by key, and a key nothing holds fails alike',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk fetches the file at the key its user
      // types; Nadia is a member, who may not read the staff table
      await startServerWithSchema(
        staffFileDeskApp({
          type: 'file',
          operator: 'download',
          props: { key: '{{trigger.data.key}}' },
        })
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: she fetches Hugo's contract key, then a key nothing holds
      const refused = await startFileDesk(request, { key: CONTRACT_KEY })
      const missing = await startFileDesk(request, { key: MISSING_KEY })

      // THEN: both answer Resource not found, word for word alike, and stage no copy
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))
      expect(refused.output?.['tempKey']).toBeUndefined()

      // WHEN (control): she fetches this week's rota, in a bucket no field stores into
      const rota = await startFileDesk(request, { key: ROTA_KEY })

      // THEN (control): a copy is staged for the run
      expect(rota.status).toBe('completed')
      expect(rota.output?.['tempKey']).toBeDefined()
      expect(Number(rota.output?.['size'])).toBeGreaterThan(0)
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-DOWNLOAD-005: A run someone started by hand downloads no file from a bucket whose download roles leave its starter out, and a key nothing holds there fails alike; an admin who starts it downloads the file',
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
      // GIVEN: the staff office, which keeps payslips in a `payroll` bucket no
      // field stores into and only an admin may download; its desk fetches the
      // file at the key its user types. Inès is an admin, Nadia a member
      await startServerWithSchema(
        staffFileDeskApp(
          { type: 'file', operator: 'download', props: { key: '{{trigger.data.key}}' } },
          { payroll: true }
        )
      )
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await seedPayslip(storage)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // GIVEN (anchor): the files API refuses Nadia the payslip, as it refuses a missing file
      const direct = await request.get(`/api/buckets/payroll/files/${PAYSLIP_KEY}`)
      expect(direct.status()).toBe(404)

      // WHEN: she fetches Hugo's payslip by its key, then a payroll key nothing holds
      const refused = await startFileDesk(request, { key: PAYSLIP_KEY })
      const missing = await startFileDesk(request, { key: 'payroll/nobody-2026-10.txt' })

      // THEN: both answer Resource not found, word for word alike, and stage no copy
      expect(refusalOf(refused)).toBe('Resource not found')
      expect(seenOf(missing)).toEqual(seenOf(refused))
      expect(refused.output?.['tempKey']).toBeUndefined()

      // AND: the run detail she reads says the same of both, and nothing more
      for (const run of [refused, missing]) {
        const step = await deskStepOf(request, run.id)
        expect(JSON.stringify(step)).toContain('Resource not found')
        expect(JSON.stringify(step)).not.toContain('file not found')
        expect(JSON.stringify(step)).not.toContain('tempKey')
      }

      // WHEN (control): she fetches this week's rota, in a bucket every member may download
      const rota = await startFileDesk(request, { key: ROTA_KEY })

      // THEN (control): a copy is staged for the run
      expect(rota.status).toBe('completed')
      expect(rota.output?.['tempKey']).toBeDefined()

      // WHEN (control): Inès, an admin, fetches the payslip by hand
      await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
      const admin = await startFileDesk(request, { key: PAYSLIP_KEY })

      // THEN (control): the bucket admits her, so the payslip is staged
      expect(admin.status).toBe('completed')
      expect(admin.output?.['tempKey']).toBeDefined()
      expect(Number(admin.output?.['size'])).toBeGreaterThan(0)

      // WHEN (control): the nightly webhook, which nobody starts, fetches it
      const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
        data: { key: PAYSLIP_KEY },
      })
      expect(nightly.status()).toBe(200)

      // THEN (control): the run nobody started reads it as the system
      const run = await getLatestRunByName(executeQuery, 'file-desk-nightly')
      const [step] = await findRunSteps(executeQuery, run.id)
      expect(step?.status).not.toBe('failed')
      expect(JSON.stringify(step?.output)).toContain('tempKey')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-DOWNLOAD-006: A run someone started by hand downloads a file by the key it read from a record its starter may read; a record she may not read fails at the read, and a typed key naming the file of another record is still refused',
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
      // GIVEN: the staff self-service desk, where each member reads only her own
      // record and her signed contract is attached to it, in the `contracts`
      // bucket the field stores into. `my-contract` reads the record she names
      // and fetches its contract by the key that read handed the run;
      // `file-desk` reads her record too, then fetches the key she types.
      // Inès is an admin; Hugo and Nadia are members
      await startServerWithSchema(selfServiceDeskApp())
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

      // GIVEN (anchor): the records API hands Nadia her own record, and not Hugo's
      expect((await request.get('/api/tables/staff/records/2')).status()).toBe(200)
      expect((await request.get('/api/tables/staff/records/1')).status()).toBe(404)

      // WHEN: she fetches her own contract through the record she may read
      const own = await startSelfService(request, 'my-contract', { staff: '2' })

      // THEN: the key the read handed the run is admitted, and a copy is staged
      expect(own.status).toBe('completed')
      expect(own.output?.['tempKey']).toBeDefined()
      expect(Number(own.output?.['size'])).toBeGreaterThan(0)

      // WHEN: she runs the same flow on Hugo's record
      const other = await startSelfService(request, 'my-contract', { staff: '1' })

      // THEN: the read refuses her, so no key reaches the run and nothing is staged
      expect(other.status).toBe('failed')
      expect(other.error).toBe('Resource not found')
      expect(other.output?.['tempKey']).toBeUndefined()
      expect(JSON.stringify(other)).not.toContain(CONTRACT_KEY)

      // WHEN: having read her own record, she types the key of Hugo's contract,
      // then a key nothing holds
      const typed = await startSelfService(request, 'file-desk', {
        staff: '2',
        key: CONTRACT_KEY,
      })
      const missing = await startSelfService(request, 'file-desk', {
        staff: '2',
        key: MISSING_KEY,
      })

      // THEN: a key the run did not read is refused, word for word as a missing one,
      // and its step in the run detail she reads says nothing more
      expect(refusalOf(typed)).toBe('Resource not found')
      expect(refusalOf(missing)).toBe(refusalOf(typed))
      expect(missing.status).toBe(typed.status)
      expect(typed.output?.['tempKey']).toBeUndefined()
      for (const run of [typed, missing]) {
        const step = await deskStepOf(request, run.id)
        expect(step?.['output']).toEqual({ error: 'Resource not found' })
      }

      // WHEN (control): Inès, an admin, fetches Hugo's contract through his record
      await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
      const admin = await startSelfService(request, 'my-contract', { staff: '1' })

      // THEN (control): she reads every record, so his contract is staged
      expect(admin.status).toBe('completed')
      expect(admin.output?.['tempKey']).toBeDefined()
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-DOWNLOAD-007: A run someone started by hand reads and lists only the temporary files it wrote itself: a temporary copy another run made answers Resource not found exactly as a key nothing holds, while the copies her own run makes stay readable and listed; an admin starter and a run nobody started read as before',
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
      // GIVEN: the staff office, which keeps payslips in a `payroll` bucket only
      // an admin may download; its desk fetches the file at the key its user
      // types. `temp-shelf`, any member may start it, lists the temporary files,
      // fetches the rota (staging a copy), reads that copy back and lists again.
      // Inès is an admin, Nadia a member
      const office = staffFileDeskApp(
        { type: 'file', operator: 'download', props: { key: '{{trigger.data.key}}' } },
        { payroll: true }
      )
      await startServerWithSchema({
        ...office,
        automations: [
          ...(office.automations ?? []),
          {
            name: 'temp-shelf',
            trigger: { type: 'manual', label: 'Temporary shelf', requiredRole: 'member' },
            actions: [
              listTemp('before'),
              { name: 'own', type: 'file', operator: 'download', props: { key: ROTA_KEY } },
              {
                name: 'reread',
                type: 'file',
                operator: 'download',
                props: { key: '{{steps.own.tempKey}}' },
              },
              listTemp('after'),
            ],
          },
        ],
      } as AppEncoded)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await seedPayslip(storage)

      // GIVEN: the nightly webhook, which nobody starts, stages a copy of Hugo's payslip
      const nightlyPost = await request.post('/api/automations/file-desk-nightly/webhook', {
        data: { key: PAYSLIP_KEY },
      })
      expect(nightlyPost.status()).toBe(200)
      const nightlyRun = await getLatestRunByName(executeQuery, 'file-desk-nightly')
      const [nightlyStep] = await findRunSteps(executeQuery, nightlyRun.id)
      const nightlyCopy = String((nightlyStep?.output as Record<string, unknown>)?.['tempKey'])
      expect(nightlyCopy.startsWith('tmp/automations/')).toBe(true)

      // GIVEN: Inès, an admin, stages another copy of it by hand
      const adminRun = await startFileDesk(request, { key: PAYSLIP_KEY })
      expect(adminRun.status).toBe('completed')
      const adminCopy = String(adminRun.output?.['tempKey'])
      expect(adminCopy.startsWith('tmp/automations/')).toBe(true)

      // GIVEN (anchor): both copies hold the payslip; Nadia, a member, signs in
      expect((await storage.getFile(nightlyCopy)).content.toString()).toBe(PAYSLIP_TEXT)
      expect((await storage.getFile(adminCopy)).content.toString()).toBe(PAYSLIP_TEXT)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      // WHEN: Nadia, by hand, fetches each copy by its key, then a temporary key nothing holds
      const fromNightly = await startFileDesk(request, { key: nightlyCopy })
      const fromAdmin = await startFileDesk(request, { key: adminCopy })
      const missing = await startFileDesk(request, {
        key: 'tmp/automations/3f0c1b2a-7d4e-4f5a-9b6c-1d2e3f4a5b6c.txt',
      })

      // THEN: all three answer Resource not found, word for word alike, and stage nothing
      expect(refusalOf(fromNightly)).toBe('Resource not found')
      expect(seenOf(fromNightly)).toEqual(seenOf(missing))
      expect(seenOf(fromAdmin)).toEqual(seenOf(missing))
      expect(fromNightly.output?.['tempKey']).toBeUndefined()
      expect(fromAdmin.output?.['tempKey']).toBeUndefined()
      for (const run of [fromNightly, fromAdmin]) {
        expect(JSON.stringify(await deskStepOf(request, run.id))).not.toContain(PAYSLIP_TEXT)
      }

      // WHEN: she runs the temporary shelf by hand
      const shelf = await request.post('/api/automations/temp-shelf/trigger', { data: {} })
      expect(shelf.status()).toBe(200)
      const shelfRun = (await shelf.json()) as { id: string; status: string }
      expect(shelfRun.status).toBe('completed')
      const detail = (await (await request.get(`/api/automations/runs/${shelfRun.id}`)).json()) as {
        steps: Array<{ name: string; output?: Record<string, unknown> }>
      }
      const stepOutput = (name: string) => detail.steps.find((s) => s.name === name)?.output
      const listed = (name: string) =>
        ((stepOutput(name)?.['files'] as Array<{ key: string }> | undefined) ?? []).map(
          (f) => f.key
        )

      // THEN: neither listing shows a copy another run made
      for (const name of ['before', 'after']) {
        expect(listed(name)).not.toContain(nightlyCopy)
        expect(listed(name)).not.toContain(adminCopy)
      }
      expect(listed('before')).toEqual([])

      // AND: the copy her own run staged reads back, and her second listing shows it
      const ownCopy = String(stepOutput('own')?.['tempKey'])
      expect(ownCopy.startsWith('tmp/automations/')).toBe(true)
      expect(Number(stepOutput('reread')?.['size'])).toBeGreaterThan(0)
      expect(listed('after')).toContain(ownCopy)

      // WHEN (control): Inès, an admin, fetches the nightly copy by hand
      await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
      const adminReads = await startFileDesk(request, { key: nightlyCopy })

      // THEN (control): an admin starter reads it
      expect(adminReads.status).toBe('completed')
      expect(Number(adminReads.output?.['size'])).toBeGreaterThan(0)

      // WHEN (control): the nightly webhook fetches the copy Inès staged
      const nightlyAgain = await request.post('/api/automations/file-desk-nightly/webhook', {
        data: { key: adminCopy },
      })
      expect(nightlyAgain.status()).toBe(200)

      // THEN (control): the run nobody started reads it as the system
      const againRun = await getLatestRunByName(executeQuery, 'file-desk-nightly')
      const [againStep] = await findRunSteps(executeQuery, againRun.id)
      expect(againStep?.status).not.toBe('failed')
      expect(JSON.stringify(againStep?.output)).toContain('tempKey')
    }
  )

  // `-008`: a chain a person starts by hand acts as her at every depth, so a
  // temporary file her own chain wrote is hers at every depth too.
  test(
    'APP-AUTOMATION-ACTION-FILE-DOWNLOAD-008: A run someone started by hand hands its temporary files to an automation it calls: the called run reads the copy its caller staged, and after a synchronous call the caller reads the copy the called run staged; that copy stays out of reach of any other run she starts',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      storage,
    }) => {
      // GIVEN: the staff office, whose desk fetches the file at the key its
      // user types. `rota-handoff`, any member may start it, stages a copy of
      // the rota and calls `rota-reader` with that copy's key; `rota-pickup`
      // calls `rota-stager`, which stages its own copy and returns its key,
      // then reads that key back. Both calls wait for the called run (sync).
      const office = staffFileDeskApp({
        type: 'file',
        operator: 'download',
        props: { key: '{{trigger.data.key}}' },
      })
      await startServerWithSchema({
        ...office,
        automations: [
          ...(office.automations ?? []),
          {
            name: 'rota-reader',
            trigger: { type: 'automation-call' },
            actions: [
              {
                name: 'read',
                type: 'file',
                operator: 'download',
                props: { key: '{{trigger.input.key}}' },
              },
              {
                name: 'answer',
                type: 'automation',
                operator: 'return',
                props: { data: { size: '{{steps.read.size}}' } },
              },
            ],
          },
          {
            name: 'rota-stager',
            trigger: { type: 'automation-call' },
            actions: [
              { name: 'stage', type: 'file', operator: 'download', props: { key: ROTA_KEY } },
              {
                name: 'answer',
                type: 'automation',
                operator: 'return',
                props: { data: { copy: '{{steps.stage.tempKey}}' } },
              },
            ],
          },
          {
            name: 'rota-handoff',
            trigger: { type: 'manual', label: 'Hand the rota on', requiredRole: 'member' },
            actions: [
              { name: 'own', type: 'file', operator: 'download', props: { key: ROTA_KEY } },
              {
                name: 'pass',
                type: 'automation',
                operator: 'call',
                props: {
                  name: 'rota-reader',
                  mode: 'sync',
                  inputData: { key: '{{steps.own.tempKey}}' },
                },
              },
            ],
          },
          {
            name: 'rota-pickup',
            trigger: { type: 'manual', label: 'Pick the rota up', requiredRole: 'member' },
            actions: [
              {
                name: 'fetch',
                type: 'automation',
                operator: 'call',
                props: { name: 'rota-stager', mode: 'sync', inputData: {} },
              },
              {
                name: 'back',
                type: 'file',
                operator: 'download',
                props: { key: '{{steps.fetch.result.copy}}' },
              },
            ],
          },
        ],
      } as AppEncoded)
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      await seedStaffFiles(storage, executeQuery)
      await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

      /** Start an automation by hand as Nadia and read its run's steps. */
      const startByHand = async (name: string) => {
        const response = await request.post(`/api/automations/${name}/trigger`, { data: {} })
        expect(response.status()).toBe(200)
        const run = (await response.json()) as { id: string; status: string; error?: string }
        const detail = (await (await request.get(`/api/automations/runs/${run.id}`)).json()) as {
          steps: Array<{ name: string; status?: string; output?: Record<string, unknown> }>
        }
        const output = (step: string) => detail.steps.find((s) => s.name === step)?.output
        return { run, output }
      }

      // WHEN: Nadia, by hand, stages a copy of the rota and calls the reader with its key
      const handoff = await startByHand('rota-handoff')

      // THEN: the called run reads the copy her run staged, and the call completes
      const ownCopy = String(handoff.output('own')?.['tempKey'])
      expect(ownCopy.startsWith('tmp/automations/')).toBe(true)
      expect(handoff.run.error).toBeUndefined()
      expect(handoff.run.status).toBe('completed')
      const readerRun = await getLatestRunByName(executeQuery, 'rota-reader')
      const [readerRead] = await findRunSteps(executeQuery, readerRun.id)
      expect(readerRead?.output as Record<string, unknown>).not.toHaveProperty('error')
      const passed = handoff.output('pass')?.['result'] as Record<string, unknown> | undefined
      expect(Number(passed?.['size'])).toBeGreaterThan(0)

      // WHEN: she picks up a copy the called run stages
      const pickup = await startByHand('rota-pickup')

      // THEN: her run reads it back once the synchronous call has returned
      const fetched = pickup.output('fetch')?.['result'] as Record<string, unknown> | undefined
      const calleeCopy = String(fetched?.['copy'])
      expect(calleeCopy.startsWith('tmp/automations/')).toBe(true)
      expect(calleeCopy).not.toBe(ownCopy)
      expect(pickup.run.error).toBeUndefined()
      expect(pickup.run.status).toBe('completed')
      expect(pickup.output('back')).not.toHaveProperty('error')
      expect(Number(pickup.output('back')?.['size'])).toBeGreaterThan(0)

      // WHEN (control): she types that copy's key into the desk, another run of hers
      const typed = await startFileDesk(request, { key: calleeCopy })
      const missing = await startFileDesk(request, {
        key: 'tmp/automations/3f0c1b2a-7d4e-4f5a-9b6c-1d2e3f4a5b6c.txt',
      })

      // THEN (control): it answers Resource not found, exactly as a key nothing holds
      expect(refusalOf(typed)).toBe('Resource not found')
      expect(seenOf(typed)).toEqual(seenOf(missing))
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTOMATION-ACTION-FILE-DOWNLOAD-REGRESSION: user can complete full download workflow',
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
            name: 'download-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'upload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{trigger.data.fileData}}',
                  path: 'test/download-regression.txt',
                  contentType: 'text/plain',
                },
              },
              {
                name: 'downloadFile',
                type: 'file',
                operator: 'download',
                props: {
                  key: '{{steps.upload.key}}',
                },
              },
              {
                name: 'reupload',
                type: 'file',
                operator: 'upload',
                props: {
                  source: '{{steps.downloadFile.tempKey}}',
                  path: 'test/download-copy.txt',
                  contentType: 'text/plain',
                },
              },
            ],
          },
          // A second automation in the SAME boot config. Action props are indeed fixed at
          // boot, but nothing stops declaring a second automation whose props differ --
          // which is what makes this branch reachable with no re-boot.
          {
            name: 'download-missing-regression',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'downloadFile',
                type: 'file',
                operator: 'download',
                props: {
                  key: 'regression/nonexistent.pdf',
                },
              },
              respondWithStepOutput('{{steps.downloadFile}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // Regression chain: upload → downloadFile → reupload. `body.output` is
      // `reupload`'s output. Step 001 targets `downloadFile` properties via the
      // runs detail endpoint (DEC-021).

      await test.step('APP-AUTOMATION-ACTION-FILE-DOWNLOAD-001: download returns metadata and temp key', async () => {
        const response = await request.post('/api/automations/download-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,SGVsbG8=',
          },
        })
        expect(response.status()).toBe(200)
        const body = await response.json()
        const detail = await request.get(`/api/automations/runs/${body.id}`).then((r) => r.json())
        const downloadStep = detail.steps.find((s: { name: string }) => s.name === 'downloadFile')
        expect(downloadStep?.output?.tempKey).toBeDefined()
        expect(downloadStep?.output?.size).toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DOWNLOAD-003: download result usable in subsequent action', async () => {
        const response = await request.post('/api/automations/download-regression/webhook', {
          data: {
            fileData: 'data:text/plain;base64,SGVsbG8=',
          },
        })
        expect([200, 202]).toContain(response.status())
        const body = await webhookAnswerWithRunOutput(request, response)
        expect(body.output?.path).toBe('test/download-copy.txt')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DOWNLOAD-002: download nonexistent key returns error', async () => {
        const response = await request.post(
          '/api/automations/download-missing-regression/webhook',
          {
            data: {},
          }
        )
        expect(response.status()).toBe(200)
        const body = await response.json()
        expect(body.output?.error).toBeDefined()
        // A not-found download must not fabricate a temp key downstream steps could read.
        expect(body.output?.tempKey).toBeUndefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DOWNLOAD-004: A run someone started by hand downloads no file a table field stores, by key, and a key nothing holds fails alike', async () => {
        // GIVEN: the staff office, whose desk fetches the file at the key its user
        // types; Nadia is a member, who may not read the staff table
        await startServerWithSchema(
          staffFileDeskApp({
            type: 'file',
            operator: 'download',
            props: { key: '{{trigger.data.key}}' },
          }),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: she fetches Hugo's contract key, then a key nothing holds
        const refused = await startFileDesk(request, { key: CONTRACT_KEY })
        const missing = await startFileDesk(request, { key: MISSING_KEY })

        // THEN: both answer Resource not found, word for word alike, and stage no copy
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))
        expect(refused.output?.['tempKey']).toBeUndefined()

        // WHEN (control): she fetches this week's rota, in a bucket no field stores into
        const rota = await startFileDesk(request, { key: ROTA_KEY })

        // THEN (control): a copy is staged for the run
        expect(rota.status).toBe('completed')
        expect(rota.output?.['tempKey']).toBeDefined()
        expect(Number(rota.output?.['size'])).toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DOWNLOAD-REGRESSION-2 + APP-AUTOMATION-ACTION-FILE-DOWNLOAD-005: A run someone started by hand downloads no file from a bucket whose download roles leave its starter out, and a key nothing holds there fails alike; an admin who starts it downloads the file', async () => {
        // GIVEN: the staff office, which keeps payslips in a `payroll` bucket no
        // field stores into and only an admin may download; its desk fetches the
        // file at the key its user types. Inès is an admin, Nadia a member
        await startServerWithSchema(
          staffFileDeskApp(
            { type: 'file', operator: 'download', props: { key: '{{trigger.data.key}}' } },
            { payroll: true }
          ),
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await seedPayslip(storage)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // GIVEN (anchor): the files API refuses Nadia the payslip, as it refuses a missing file
        const direct = await request.get(`/api/buckets/payroll/files/${PAYSLIP_KEY}`)
        expect(direct.status()).toBe(404)

        // WHEN: she fetches Hugo's payslip by its key, then a payroll key nothing holds
        const refused = await startFileDesk(request, { key: PAYSLIP_KEY })
        const missing = await startFileDesk(request, { key: 'payroll/nobody-2026-10.txt' })

        // THEN: both answer Resource not found, word for word alike, and stage no copy
        expect(refusalOf(refused)).toBe('Resource not found')
        expect(seenOf(missing)).toEqual(seenOf(refused))
        expect(refused.output?.['tempKey']).toBeUndefined()

        // AND: the run detail she reads says the same of both, and nothing more
        for (const run of [refused, missing]) {
          const step = await deskStepOf(request, run.id)
          expect(JSON.stringify(step)).toContain('Resource not found')
          expect(JSON.stringify(step)).not.toContain('file not found')
          expect(JSON.stringify(step)).not.toContain('tempKey')
        }

        // WHEN (control): she fetches this week's rota, in a bucket every member may download
        const rota = await startFileDesk(request, { key: ROTA_KEY })

        // THEN (control): a copy is staged for the run
        expect(rota.status).toBe('completed')
        expect(rota.output?.['tempKey']).toBeDefined()

        // WHEN (control): Inès, an admin, fetches the payslip by hand
        await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
        const admin = await startFileDesk(request, { key: PAYSLIP_KEY })

        // THEN (control): the bucket admits her, so the payslip is staged
        expect(admin.status).toBe('completed')
        expect(admin.output?.['tempKey']).toBeDefined()
        expect(Number(admin.output?.['size'])).toBeGreaterThan(0)

        // WHEN (control): the nightly webhook, which nobody starts, fetches it
        const nightly = await request.post('/api/automations/file-desk-nightly/webhook', {
          data: { key: PAYSLIP_KEY },
        })
        expect(nightly.status()).toBe(200)

        // THEN (control): the run nobody started reads it as the system
        const run = await getLatestRunByName(executeQuery, 'file-desk-nightly')
        const [step] = await findRunSteps(executeQuery, run.id)
        expect(step?.status).not.toBe('failed')
        expect(JSON.stringify(step?.output)).toContain('tempKey')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DOWNLOAD-REGRESSION-3 + APP-AUTOMATION-ACTION-FILE-DOWNLOAD-006: A run someone started by hand downloads a file by the key it read from a record its starter may read; a record she may not read fails at the read, and a typed key naming the file of another record is still refused', async () => {
        // GIVEN: the staff self-service desk, where each member reads only her own
        // record and her signed contract is attached to it, in the `contracts`
        // bucket the field stores into. `my-contract` reads the record she names
        // and fetches its contract by the key that read handed the run;
        // `file-desk` reads her record too, then fetches the key she types.
        // Inès is an admin; Hugo and Nadia are members
        await startServerWithSchema(selfServiceDeskApp(), { freshDatabase: true })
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

        // GIVEN (anchor): the records API hands Nadia her own record, and not Hugo's
        expect((await request.get('/api/tables/staff/records/2')).status()).toBe(200)
        expect((await request.get('/api/tables/staff/records/1')).status()).toBe(404)

        // WHEN: she fetches her own contract through the record she may read
        const own = await startSelfService(request, 'my-contract', { staff: '2' })

        // THEN: the key the read handed the run is admitted, and a copy is staged
        expect(own.status).toBe('completed')
        expect(own.output?.['tempKey']).toBeDefined()
        expect(Number(own.output?.['size'])).toBeGreaterThan(0)

        // WHEN: she runs the same flow on Hugo's record
        const other = await startSelfService(request, 'my-contract', { staff: '1' })

        // THEN: the read refuses her, so no key reaches the run and nothing is staged
        expect(other.status).toBe('failed')
        expect(other.error).toBe('Resource not found')
        expect(other.output?.['tempKey']).toBeUndefined()
        expect(JSON.stringify(other)).not.toContain(CONTRACT_KEY)

        // WHEN: having read her own record, she types the key of Hugo's contract,
        // then a key nothing holds
        const typed = await startSelfService(request, 'file-desk', {
          staff: '2',
          key: CONTRACT_KEY,
        })
        const missing = await startSelfService(request, 'file-desk', {
          staff: '2',
          key: MISSING_KEY,
        })

        // THEN: a key the run did not read is refused, word for word as a missing one,
        // and its step in the run detail she reads says nothing more
        expect(refusalOf(typed)).toBe('Resource not found')
        expect(refusalOf(missing)).toBe(refusalOf(typed))
        expect(missing.status).toBe(typed.status)
        expect(typed.output?.['tempKey']).toBeUndefined()
        for (const run of [typed, missing]) {
          const step = await deskStepOf(request, run.id)
          expect(step?.['output']).toEqual({ error: 'Resource not found' })
        }

        // WHEN (control): Inès, an admin, fetches Hugo's contract through his record
        await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
        const admin = await startSelfService(request, 'my-contract', { staff: '1' })

        // THEN (control): she reads every record, so his contract is staged
        expect(admin.status).toBe('completed')
        expect(admin.output?.['tempKey']).toBeDefined()
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DOWNLOAD-007: A run someone started by hand reads and lists only the temporary files it wrote itself: a temporary copy another run made answers Resource not found exactly as a key nothing holds, while the copies her own run makes stay readable and listed; an admin starter and a run nobody started read as before', async () => {
        // GIVEN: the staff office, which keeps payslips in a `payroll` bucket only
        // an admin may download; its desk fetches the file at the key its user
        // types. `temp-shelf`, any member may start it, lists the temporary files,
        // fetches the rota (staging a copy), reads that copy back and lists again.
        // Inès is an admin, Nadia a member
        const office = staffFileDeskApp(
          { type: 'file', operator: 'download', props: { key: '{{trigger.data.key}}' } },
          { payroll: true }
        )
        await startServerWithSchema(
          {
            ...office,
            automations: [
              ...(office.automations ?? []),
              {
                name: 'temp-shelf',
                trigger: { type: 'manual', label: 'Temporary shelf', requiredRole: 'member' },
                actions: [
                  listTemp('before'),
                  { name: 'own', type: 'file', operator: 'download', props: { key: ROTA_KEY } },
                  {
                    name: 'reread',
                    type: 'file',
                    operator: 'download',
                    props: { key: '{{steps.own.tempKey}}' },
                  },
                  listTemp('after'),
                ],
              },
              // `-008`: `rota-handoff` stages a copy of the rota and calls
              // `rota-reader` with its key; `rota-pickup` calls `rota-stager`,
              // which stages its own copy and returns its key, then reads it back.
              {
                name: 'rota-reader',
                trigger: { type: 'automation-call' },
                actions: [
                  {
                    name: 'read',
                    type: 'file',
                    operator: 'download',
                    props: { key: '{{trigger.input.key}}' },
                  },
                  {
                    name: 'answer',
                    type: 'automation',
                    operator: 'return',
                    props: { data: { size: '{{steps.read.size}}' } },
                  },
                ],
              },
              {
                name: 'rota-stager',
                trigger: { type: 'automation-call' },
                actions: [
                  { name: 'stage', type: 'file', operator: 'download', props: { key: ROTA_KEY } },
                  {
                    name: 'answer',
                    type: 'automation',
                    operator: 'return',
                    props: { data: { copy: '{{steps.stage.tempKey}}' } },
                  },
                ],
              },
              {
                name: 'rota-handoff',
                trigger: { type: 'manual', label: 'Hand the rota on', requiredRole: 'member' },
                actions: [
                  { name: 'own', type: 'file', operator: 'download', props: { key: ROTA_KEY } },
                  {
                    name: 'pass',
                    type: 'automation',
                    operator: 'call',
                    props: {
                      name: 'rota-reader',
                      mode: 'sync',
                      inputData: { key: '{{steps.own.tempKey}}' },
                    },
                  },
                ],
              },
              {
                name: 'rota-pickup',
                trigger: { type: 'manual', label: 'Pick the rota up', requiredRole: 'member' },
                actions: [
                  {
                    name: 'fetch',
                    type: 'automation',
                    operator: 'call',
                    props: { name: 'rota-stager', mode: 'sync', inputData: {} },
                  },
                  {
                    name: 'back',
                    type: 'file',
                    operator: 'download',
                    props: { key: '{{steps.fetch.result.copy}}' },
                  },
                ],
              },
            ],
          } as AppEncoded,
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        await seedStaffFiles(storage, executeQuery)
        await seedPayslip(storage)

        // GIVEN: the nightly webhook, which nobody starts, stages a copy of Hugo's payslip
        const nightlyPost = await request.post('/api/automations/file-desk-nightly/webhook', {
          data: { key: PAYSLIP_KEY },
        })
        expect(nightlyPost.status()).toBe(200)
        const nightlyRun = await getLatestRunByName(executeQuery, 'file-desk-nightly')
        const [nightlyStep] = await findRunSteps(executeQuery, nightlyRun.id)
        const nightlyCopy = String((nightlyStep?.output as Record<string, unknown>)?.['tempKey'])
        expect(nightlyCopy.startsWith('tmp/automations/')).toBe(true)

        // GIVEN: Inès, an admin, stages another copy of it by hand
        const adminRun = await startFileDesk(request, { key: PAYSLIP_KEY })
        expect(adminRun.status).toBe('completed')
        const adminCopy = String(adminRun.output?.['tempKey'])
        expect(adminCopy.startsWith('tmp/automations/')).toBe(true)

        // GIVEN (anchor): both copies hold the payslip; Nadia, a member, signs in
        expect((await storage.getFile(nightlyCopy)).content.toString()).toBe(PAYSLIP_TEXT)
        expect((await storage.getFile(adminCopy)).content.toString()).toBe(PAYSLIP_TEXT)
        await createAuthenticatedMember({ email: 'nadia@verdier.example', password: 'Pass123!' })

        // WHEN: Nadia, by hand, fetches each copy by its key, then a temporary key nothing holds
        const fromNightly = await startFileDesk(request, { key: nightlyCopy })
        const fromAdmin = await startFileDesk(request, { key: adminCopy })
        const missing = await startFileDesk(request, {
          key: 'tmp/automations/3f0c1b2a-7d4e-4f5a-9b6c-1d2e3f4a5b6c.txt',
        })

        // THEN: all three answer Resource not found, word for word alike, and stage nothing
        expect(refusalOf(fromNightly)).toBe('Resource not found')
        expect(seenOf(fromNightly)).toEqual(seenOf(missing))
        expect(seenOf(fromAdmin)).toEqual(seenOf(missing))
        expect(fromNightly.output?.['tempKey']).toBeUndefined()
        expect(fromAdmin.output?.['tempKey']).toBeUndefined()
        for (const run of [fromNightly, fromAdmin]) {
          expect(JSON.stringify(await deskStepOf(request, run.id))).not.toContain(PAYSLIP_TEXT)
        }

        // WHEN: she runs the temporary shelf by hand
        const shelf = await request.post('/api/automations/temp-shelf/trigger', { data: {} })
        expect(shelf.status()).toBe(200)
        const shelfRun = (await shelf.json()) as { id: string; status: string }
        expect(shelfRun.status).toBe('completed')
        const detail = (await (
          await request.get(`/api/automations/runs/${shelfRun.id}`)
        ).json()) as {
          steps: Array<{ name: string; output?: Record<string, unknown> }>
        }
        const stepOutput = (name: string) => detail.steps.find((s) => s.name === name)?.output
        const listed = (name: string) =>
          ((stepOutput(name)?.['files'] as Array<{ key: string }> | undefined) ?? []).map(
            (f) => f.key
          )

        // THEN: neither listing shows a copy another run made
        for (const name of ['before', 'after']) {
          expect(listed(name)).not.toContain(nightlyCopy)
          expect(listed(name)).not.toContain(adminCopy)
        }
        expect(listed('before')).toEqual([])

        // AND: the copy her own run staged reads back, and her second listing shows it
        const ownCopy = String(stepOutput('own')?.['tempKey'])
        expect(ownCopy.startsWith('tmp/automations/')).toBe(true)
        expect(Number(stepOutput('reread')?.['size'])).toBeGreaterThan(0)
        expect(listed('after')).toContain(ownCopy)

        // WHEN (control): Inès, an admin, fetches the nightly copy by hand
        await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })
        const adminReads = await startFileDesk(request, { key: nightlyCopy })

        // THEN (control): an admin starter reads it
        expect(adminReads.status).toBe('completed')
        expect(Number(adminReads.output?.['size'])).toBeGreaterThan(0)

        // WHEN (control): the nightly webhook fetches the copy Inès staged
        const nightlyAgain = await request.post('/api/automations/file-desk-nightly/webhook', {
          data: { key: adminCopy },
        })
        expect(nightlyAgain.status()).toBe(200)

        // THEN (control): the run nobody started reads it as the system
        const againRun = await getLatestRunByName(executeQuery, 'file-desk-nightly')
        const [againStep] = await findRunSteps(executeQuery, againRun.id)
        expect(againStep?.status).not.toBe('failed')
        expect(JSON.stringify(againStep?.output)).toContain('tempKey')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-DOWNLOAD-008: A run someone started by hand hands its temporary files to an automation it calls: the called run reads the copy its caller staged, and after a synchronous call the caller reads the copy the called run staged; that copy stays out of reach of any other run she starts', async () => {
        // GIVEN: the same office, its rota hand-off automations booted with `-007`; Nadia signs in
        await signIn({ email: 'nadia@verdier.example', password: 'Pass123!' })

        /** Start an automation by hand as Nadia and read its run's steps. */
        const startByHand = async (name: string) => {
          const response = await request.post(`/api/automations/${name}/trigger`, { data: {} })
          expect(response.status()).toBe(200)
          const run = (await response.json()) as { id: string; status: string; error?: string }
          const detail = (await (await request.get(`/api/automations/runs/${run.id}`)).json()) as {
            steps: Array<{ name: string; status?: string; output?: Record<string, unknown> }>
          }
          const output = (step: string) => detail.steps.find((s) => s.name === step)?.output
          return { run, output }
        }

        // WHEN: Nadia, by hand, stages a copy of the rota and calls the reader with its key
        const handoff = await startByHand('rota-handoff')

        // THEN: the called run reads the copy her run staged, and the call completes
        const ownCopy = String(handoff.output('own')?.['tempKey'])
        expect(ownCopy.startsWith('tmp/automations/')).toBe(true)
        expect(handoff.run.error).toBeUndefined()
        expect(handoff.run.status).toBe('completed')
        const readerRun = await getLatestRunByName(executeQuery, 'rota-reader')
        const [readerRead] = await findRunSteps(executeQuery, readerRun.id)
        expect(readerRead?.output as Record<string, unknown>).not.toHaveProperty('error')
        const passed = handoff.output('pass')?.['result'] as Record<string, unknown> | undefined
        expect(Number(passed?.['size'])).toBeGreaterThan(0)

        // WHEN: she picks up a copy the called run stages
        const pickup = await startByHand('rota-pickup')

        // THEN: her run reads it back once the synchronous call has returned
        const fetched = pickup.output('fetch')?.['result'] as Record<string, unknown> | undefined
        const calleeCopy = String(fetched?.['copy'])
        expect(calleeCopy.startsWith('tmp/automations/')).toBe(true)
        expect(calleeCopy).not.toBe(ownCopy)
        expect(pickup.run.error).toBeUndefined()
        expect(pickup.run.status).toBe('completed')
        expect(pickup.output('back')).not.toHaveProperty('error')
        expect(Number(pickup.output('back')?.['size'])).toBeGreaterThan(0)

        // WHEN (control): she types that copy's key into the desk, another run of hers
        const typed = await startFileDesk(request, { key: calleeCopy })
        const missing = await startFileDesk(request, {
          key: 'tmp/automations/3f0c1b2a-7d4e-4f5a-9b6c-1d2e3f4a5b6c.txt',
        })

        // THEN (control): it answers Resource not found, exactly as a key nothing holds
        expect(refusalOf(typed)).toBe('Resource not found')
        expect(seenOf(typed)).toEqual(seenOf(missing))
      })
    }
  )
})
