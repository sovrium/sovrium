/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Temp Storage Cleanup
 *
 * User Story: US-AUTOMATIONS-ACTIONS-FILE-TEMP-CLEANUP
 *
 * File actions that omit `destination` write to `tmp/automations/` (`TEMP_STORAGE_PREFIX`).
 * `STORAGE_TEMP_CLEANUP_AFTER` is the age at which such a file becomes eligible for sweeping.
 *
 * WHY THESE TESTS DRIVE THE REAL MECHANISM, NOT A SEAM
 *
 * The shipped default is 24 hours, which no test can wait out. The tempting alternative — an
 * injected clock or a test-only "run cleanup now" hook — would exercise a code path no production
 * install ever takes. So the specs instead drive the two REAL production controls:
 *
 *   - the TTL is set through `STORAGE_TEMP_CLEANUP_AFTER` itself, the same
 *     env var an operator sets, just to a small value;
 *   - the sweep is triggered the way production triggers it — by performing
 *     another temp-storage write.
 *
 * Age is therefore real elapsed time and the trigger is a real automation
 * run. Nothing here exists solely for the tests.
 */

// TTL used across the file. Long enough that the first upload is comfortably
// inside it (so a premature sweep is a real failure the tests would catch),
// short enough to wait out twice per test.
const CLEANUP_AFTER_MS = 1500
const WAIT_PAST_TTL_MS = 2200

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

test.describe('US-AUTOMATIONS-ACTIONS-FILE-TEMP-CLEANUP: Temp Storage Cleanup', () => {
  test(
    'APP-AUTOMATION-ACTION-FILE-TEMP-CLEANUP-001: aged temp files are swept by the next temp write',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An app whose temp files age out after 1.5s, and an automation
      // that writes to temp storage (no `destination` on the upload action).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'write-temp',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'uploadFile',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.fileData}}',
                    contentType: 'text/plain',
                  },
                },
                respondWithStepOutput('{{steps.uploadFile}}'),
              ],
            },
          ],
        },
        { env: { STORAGE_TEMP_CLEANUP_AFTER: String(CLEANUP_AFTER_MS) } }
      )
      await createAuthenticatedAdmin()

      // WHEN: A first temp file is written…
      const firstResponse = await request.post('/api/automations/write-temp/webhook', {
        data: { fileData: 'data:text/plain;base64,Zmlyc3Q=' },
      })
      expect(firstResponse.status()).toBe(200)
      const agedKey = (await firstResponse.json()).output?.key
      expect(agedKey).toContain('tmp/automations/')

      // CONTROL: it is present immediately after the write and STILL present
      // while inside its TTL. Without this the test could not tell "the sweep
      // removed an aged file" from "the upload never stored anything" or
      // "the sweep deletes indiscriminately, age be damned".
      await storage.assertFileExists(agedKey)

      // …the TTL elapses…
      await sleep(WAIT_PAST_TTL_MS)

      // …and a SECOND temp write happens. That write is the trigger: the
      // sweep is opportunistic, not scheduled.
      const secondResponse = await request.post('/api/automations/write-temp/webhook', {
        data: { fileData: 'data:text/plain;base64,c2Vjb25k' },
      })
      expect(secondResponse.status()).toBe(200)
      const freshKey = (await secondResponse.json()).output?.key
      expect(freshKey).not.toBe(agedKey)

      // THEN: the aged file is gone…
      await storage.assertFileNotExists(agedKey)

      // …and the file the triggering write just produced survives it. A sweep
      // that reclaimed its own output would satisfy "aged file is gone" while
      // destroying the step's result for every downstream action.
      await storage.assertFileExists(freshKey)
      const fresh = await storage.getFile(freshKey)
      expect(fresh.content.toString()).toBe('second')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TEMP-CLEANUP-002: the sweep never removes files outside the temp prefix',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: One automation that writes to an explicit path (permanent) and
      // one that writes to temp storage, under the same short TTL.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'write-permanent',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'uploadFile',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.fileData}}',
                    path: 'reports/quarterly.txt',
                    contentType: 'text/plain',
                  },
                },
              ],
            },
            {
              name: 'write-temp',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'uploadFile',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.fileData}}',
                    contentType: 'text/plain',
                  },
                },
                respondWithStepOutput('{{steps.uploadFile}}'),
              ],
            },
          ],
        },
        { env: { STORAGE_TEMP_CLEANUP_AFTER: String(CLEANUP_AFTER_MS) } }
      )
      await createAuthenticatedAdmin()

      // WHEN: A permanent file AND a temp file are both written, then both are
      // allowed to age well past the TTL.
      const permanentResponse = await request.post('/api/automations/write-permanent/webhook', {
        data: { fileData: 'data:text/plain;base64,cGVybWFuZW50' },
      })
      expect(permanentResponse.status()).toBe(200)

      const tempResponse = await request.post('/api/automations/write-temp/webhook', {
        data: { fileData: 'data:text/plain;base64,dGVtcA==' },
      })
      expect(tempResponse.status()).toBe(200)
      const agedTempKey = (await tempResponse.json()).output?.key

      await sleep(WAIT_PAST_TTL_MS)

      // …and a temp write fires the sweep.
      const triggerResponse = await request.post('/api/automations/write-temp/webhook', {
        data: { fileData: 'data:text/plain;base64,dHJpZ2dlcg==' },
      })
      expect(triggerResponse.status()).toBe(200)

      // CONTROL: the sweep genuinely ran on this pass — the equally-aged TEMP file was reclaimed.
      // Without this the permanent-file assertion below would also pass on a build where cleanup
      // does nothing at all.
      await storage.assertFileNotExists(agedTempKey)

      // THEN: the permanent file is untouched despite being just as old. Age
      // alone must never be sufficient grounds for deletion — only age AND
      // residence under `tmp/automations/`.
      await storage.assertFileExists('reports/quarterly.txt')
      const permanent = await storage.getFile('reports/quarterly.txt')
      expect(permanent.content.toString()).toBe('permanent')
    }
  )

  test(
    'APP-AUTOMATION-ACTION-FILE-TEMP-CLEANUP-003: STORAGE_TEMP_CLEANUP_AFTER=0 disables sweeping',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // GIVEN: An operator who delegates reclamation to a storage-side
      // lifecycle rule and opts the app-level sweep out entirely.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'write-temp',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'uploadFile',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.fileData}}',
                    contentType: 'text/plain',
                  },
                },
                respondWithStepOutput('{{steps.uploadFile}}'),
              ],
            },
          ],
        },
        { env: { STORAGE_TEMP_CLEANUP_AFTER: '0' } }
      )
      await createAuthenticatedAdmin()

      // WHEN: A temp file ages far past what CLEANUP-001's TTL would have
      // reclaimed, and a second temp write occurs.
      const firstResponse = await request.post('/api/automations/write-temp/webhook', {
        data: { fileData: 'data:text/plain;base64,a2VwdA==' },
      })
      expect(firstResponse.status()).toBe(200)
      const agedKey = (await firstResponse.json()).output?.key

      await sleep(WAIT_PAST_TTL_MS)

      const secondResponse = await request.post('/api/automations/write-temp/webhook', {
        data: { fileData: 'data:text/plain;base64,c2Vjb25k' },
      })
      expect(secondResponse.status()).toBe(200)

      // THEN: the aged file is still there. This is the same elapsed time and
      // the same trigger that reclaims a file in CLEANUP-001 — the only
      // difference is the env var — so the pair isolates the opt-out to the
      // configuration rather than to timing.
      await storage.assertFileExists(agedKey)
      const kept = await storage.getFile(agedKey)
      expect(kept.content.toString()).toBe('kept')
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-ACTION-FILE-TEMP-CLEANUP-REGRESSION: user can complete full temp storage cleanup workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, storage }) => {
      // Two server boots plus ~4.4s of real TTL waiting; the 30s local default
      // leaves too little headroom for a cold second boot.
      test.setTimeout(60_000)

      // GIVEN: Consolidated configuration — a permanent-path automation and a
      // temp-storage automation under a short TTL.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          automations: [
            {
              name: 'write-permanent',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'uploadFile',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.fileData}}',
                    path: 'reports/kept.txt',
                    contentType: 'text/plain',
                  },
                },
              ],
            },
            {
              name: 'write-temp',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [
                {
                  name: 'uploadFile',
                  type: 'file',
                  operator: 'upload',
                  props: {
                    source: '{{trigger.data.fileData}}',
                    contentType: 'text/plain',
                  },
                },
                respondWithStepOutput('{{steps.uploadFile}}'),
              ],
            },
          ],
        },
        { env: { STORAGE_TEMP_CLEANUP_AFTER: String(CLEANUP_AFTER_MS) } }
      )
      await createAuthenticatedAdmin()

      const agedTempKey =
        await test.step('APP-AUTOMATION-ACTION-FILE-TEMP-CLEANUP-002: permanent files survive the sweep', async () => {
          const permanentResponse = await request.post('/api/automations/write-permanent/webhook', {
            data: { fileData: 'data:text/plain;base64,cGVybWFuZW50' },
          })
          expect(permanentResponse.status()).toBe(200)

          const tempResponse = await request.post('/api/automations/write-temp/webhook', {
            data: { fileData: 'data:text/plain;base64,dGVtcA==' },
          })
          expect(tempResponse.status()).toBe(200)
          const key = (await tempResponse.json()).output?.key
          expect(key).toContain('tmp/automations/')
          await storage.assertFileExists(key)
          return key as string
        })

      await test.step('APP-AUTOMATION-ACTION-FILE-TEMP-CLEANUP-001: aged temp file swept by the next temp write', async () => {
        await sleep(WAIT_PAST_TTL_MS)

        const triggerResponse = await request.post('/api/automations/write-temp/webhook', {
          data: { fileData: 'data:text/plain;base64,dHJpZ2dlcg==' },
        })
        expect(triggerResponse.status()).toBe(200)
        const freshKey = (await triggerResponse.json()).output?.key

        await storage.assertFileNotExists(agedTempKey)
        await storage.assertFileExists(freshKey)
        // The equally-aged permanent file is untouched (CLEANUP-002).
        await storage.assertFileExists('reports/kept.txt')
      })

      await test.step('APP-AUTOMATION-ACTION-FILE-TEMP-CLEANUP-003: STORAGE_TEMP_CLEANUP_AFTER=0 disables sweeping', async () => {
        // Opting out is a boot-time env decision, so it needs its own server
        // instance rather than a step against the one above.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'write-temp',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'uploadFile',
                    type: 'file',
                    operator: 'upload',
                    props: {
                      source: '{{trigger.data.fileData}}',
                      contentType: 'text/plain',
                    },
                  },
                  respondWithStepOutput('{{steps.uploadFile}}'),
                ],
              },
            ],
          },
          { env: { STORAGE_TEMP_CLEANUP_AFTER: '0' } }
        )
        await createAuthenticatedAdmin()

        const firstResponse = await request.post('/api/automations/write-temp/webhook', {
          data: { fileData: 'data:text/plain;base64,a2VwdA==' },
        })
        expect(firstResponse.status()).toBe(200)
        const keptKey = (await firstResponse.json()).output?.key

        await sleep(WAIT_PAST_TTL_MS)

        const secondResponse = await request.post('/api/automations/write-temp/webhook', {
          data: { fileData: 'data:text/plain;base64,c2Vjb25k' },
        })
        expect(secondResponse.status()).toBe(200)

        await storage.assertFileExists(keptKey)
      })
    }
  )
})
