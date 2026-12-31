/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  StorageError,
  storageFileBusy,
  storageFileRemovedDuringReplace,
} from '@/application/ports/services/storage-service'
import { S3TimeoutError } from '@/domain/errors/s3-timeout-error'
import { uploadFailureResponse } from './file-writes'

/** The answer the upload route gives a write that failed with `cause`. */
const answerTo = async (cause: unknown) => {
  const app = new Hono()
  app.post('/', (c) => uploadFailureResponse(c, new StorageError({ cause })))
  const response = await app.request('/', { method: 'POST' })
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

describe('uploadFailureResponse', () => {
  test('a write the store stopped taking, and that was aborted, answers 504 GATEWAY_TIMEOUT', async () => {
    const { status, body } = await answerTo(
      new S3TimeoutError({
        operation: 'upload',
        timeoutMs: 120_000,
        message: 'S3 upload took no byte for 120000ms and was aborted',
        cause: new Error('aborted'),
      })
    )
    expect(status).toBe(504)
    expect(body).toMatchObject({
      code: 'GATEWAY_TIMEOUT',
      message: 'The storage did not take the file in time',
    })
  })

  test('a replace whose file was removed meanwhile answers 409 CONFLICT, naming nothing', async () => {
    const { status, body } = await answerTo(storageFileRemovedDuringReplace())
    expect(status).toBe(409)
    expect(body).toMatchObject({
      code: 'CONFLICT',
      message: 'The file was removed while it was being replaced',
    })
  })

  test('a replace refused while another change to its file is in progress answers 409 CONFLICT, naming nothing', async () => {
    const { status, body } = await answerTo(storageFileBusy())
    expect(status).toBe(409)
    expect(body).toMatchObject({
      code: 'CONFLICT',
      message: 'Another change to this file is in progress; try again.',
    })
  })

  test('any other storage failure still answers 500', async () => {
    const { status, body } = await answerTo(new Error('the disk is full'))
    expect(status).toBe(500)
    expect(body).toMatchObject({ code: 'STORAGE_ERROR' })
  })

  test("a 500 never sends the store's own text: no query, no path, no bound value", async () => {
    const driverText =
      'Failed query: insert into "system"."file_storage_metadata" params: reports/payslip.pdf,payslip.pdf'
    const diskText = "ENOSPC: no space left on device, open '/srv/uploads/reports/payslip.pdf'"
    for (const text of [driverText, diskText]) {
      const { status, body } = await answerTo(new Error(text))
      expect(status).toBe(500)
      expect(body).toMatchObject({ code: 'STORAGE_ERROR', message: 'Upload failed' })
      expect(JSON.stringify(body)).not.toContain('payslip')
    }
  })
})
