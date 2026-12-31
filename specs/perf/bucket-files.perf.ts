/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { quantile } from './_perf-measure'
import { perfDialects, perfMode, perfRecorder } from './_perf-record'
import {
  LISTED_BUCKET,
  LISTED_FILES,
  MARK_BUCKET,
  PLAIN_BUCKET,
  SIGNED_FIELD,
  SIGNED_TABLE,
  SIGNING_PAGE,
  SIGNING_STATEMENT,
  bucketFilesApp,
} from './shapes/bucket-files'
import { range } from './shapes/seed'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * Performance check, shape `bucket-files`: what the server asks its database
 * before it lists a bucket's files or serves one.
 *
 * | Scenario | Metric | What it counts |
 * |---|---|---|
 * | `listing` | `sql-statements-file-listing` | statements of one page of 30 files, in a bucket with a download condition |
 * | `download:conditioned` | `sql-statements-file-download` | statements of one file of that bucket |
 * | `download:plain` | `sql-statements-file-download` | statements of one file of a private bucket with no condition |
 * | `download:signed-mark` | `sql-statements-file-download` | statements of the drawing of a signature given on a record |
 *
 * Every count is of the SECOND request: the first one resolves the reader, and
 * what is held is what each further file costs. The listing is of 30 files so a
 * statement per file would show as 30, not as 1.
 *
 * Driven by `bun run perf:check` (`docs/infrastructure/testing/performance-check.md`);
 * tagged `@perf`, outside `@regression` and outside the full suite.
 */

/** Timed mode: reads per kind, reported as a median. */
const TIMED_RUNS = 20

/** A 1 by 1 PNG: the smallest drawing the server keeps. */
const MARK = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

const statementsOf = (response: APIResponse): number | null => {
  const raw = response.headers()['x-sovrium-db-queries']
  const value = raw === undefined ? Number.NaN : Number(raw)
  return Number.isFinite(value) ? value : null
}

const fileAddress = (bucket: string, key: string): string =>
  `/api/buckets/${bucket}/files/${encodeURIComponent(key)}`

const upload = async (request: APIRequestContext, bucket: string, n: number): Promise<string> => {
  const answer = await request.post(`/api/buckets/${bucket}/files`, {
    multipart: {
      file: {
        name: `receipt-${n + 1}.pdf`,
        mimeType: 'application/pdf',
        buffer: Buffer.from(`%PDF-1.7 receipt ${n + 1}`),
      },
    },
  })
  expect(answer.status(), await answer.text()).toBe(201)
  return String((await answer.json()).key)
}

/** Draw a signature on a new quote; the address its drawing is served at. */
const drawSignature = async (request: APIRequestContext): Promise<string> => {
  const created = await request.post(`/api/tables/${SIGNED_TABLE}/records`, {
    data: { fields: { client: 'Birch Summit' } },
  })
  expect(created.status(), await created.text()).toBe(201)
  const quote = String((await created.json()).id)
  const signed = await request.post(
    `/api/tables/${SIGNED_TABLE}/records/${quote}/signatures/${SIGNED_FIELD}`,
    {
      multipart: {
        consent: 'true',
        method: 'drawn',
        page: SIGNING_PAGE,
        statementDigest: new Bun.CryptoHasher('sha256').update(SIGNING_STATEMENT).digest('hex'),
        image: { name: 'signature.png', mimeType: 'image/png', buffer: MARK },
      },
    }
  )
  expect(signed.status(), await signed.text()).toBe(201)
  const stored = await request.get(`/api/tables/${SIGNED_TABLE}/records/${quote}`)
  const key = /signature-evidence\/[^"?]+\.png/.exec(decodeURIComponent(await stored.text()))?.[0]
  expect(key, 'the record names the drawing of its signature').toBeDefined()
  return fileAddress(MARK_BUCKET, String(key))
}

for (const dialect of perfDialects()) {
  test.describe(`PERF bucket-files [${dialect}]`, () => {
    test(
      `PERF-BUCKET-FILES-${dialect.toUpperCase()}: a member's listing of a bucket and her download of one file`,
      { tag: ['@perf'] },
      async ({ startServerWithSchema, createAuthenticatedUser, request }, testInfo) => {
        test.setTimeout(180_000)
        const record = perfRecorder(testInfo, 'bucket-files', dialect)
        await startServerWithSchema(bucketFilesApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()

        const keys: string[] = []
        for (const n of range(LISTED_FILES)) keys.push(await upload(request, LISTED_BUCKET, n))
        const listing = `/api/buckets/${LISTED_BUCKET}/files?limit=${LISTED_FILES}`
        const downloads = {
          'download:conditioned': fileAddress(LISTED_BUCKET, String(keys[0])),
          'download:plain': fileAddress(PLAIN_BUCKET, await upload(request, PLAIN_BUCKET, 0)),
          'download:signed-mark': await drawSignature(request),
        }

        // Read each once: the page is full and every file opens (positive control).
        const page = await request.get(listing)
        expect(page.status(), await page.text()).toBe(200)
        expect((await page.json()).items).toHaveLength(LISTED_FILES)
        for (const [scenario, address] of Object.entries(downloads)) {
          expect((await request.get(address)).status(), scenario).toBe(200)
        }

        if (perfMode() === 'counts') {
          const listed = await request.get(listing)
          expect(listed.status()).toBe(200)
          record('listing', 'sql-statements-file-listing', statementsOf(listed))
          for (const [scenario, address] of Object.entries(downloads)) {
            const served = await request.get(address)
            expect(served.status(), scenario).toBe(200)
            record(scenario, 'sql-statements-file-download', statementsOf(served))
          }
          return
        }

        const medianOf = async (address: string): Promise<number | null> => {
          const times: number[] = []
          for (let run = 0; run < TIMED_RUNS; run++) {
            const start = performance.now()
            expect((await request.get(address)).status()).toBe(200)
            times.push(performance.now() - start)
          }
          return quantile(times, 0.5)
        }
        record('listing', 'file-listing-p50', await medianOf(listing), 'ms')
        for (const [scenario, address] of Object.entries(downloads)) {
          record(scenario, 'file-download-p50', await medianOf(address), 'ms')
        }
      }
    )
  })
}
