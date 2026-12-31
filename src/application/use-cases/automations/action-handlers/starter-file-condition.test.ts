/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createRunWrittenFiles, RUN_BYTES } from './run-written-files'
import { isAskedOfItsFeature, ruledBucketOf } from './starter-file-condition'
import type { AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

const app = { name: 'desk', buckets: [{ name: 'contracts' }], tables: [] } as unknown as App
const run: AutomationContext = { name: 'file-away', id: 'a-1', userId: 'u-1', startedByHand: true }

const SIGNED = { key: 'signature-evidence/requests/r-1/signed.pdf', bucket: 'contracts' }
const REPORT = { key: 'reports/week-41.pdf', bucket: 'contracts' }

const holding = ({ key, bucket }: typeof SIGNED) => {
  const files = createRunWrittenFiles()
  files.record(bucket, key, RUN_BYTES)
  return files
}

describe('isAskedOfItsFeature', () => {
  test('a signing file is judged for the starter, any other is not', () => {
    expect(isAskedOfItsFeature(run, SIGNED)).toBe(true)
    expect(isAskedOfItsFeature(run, REPORT)).toBe(false)
    expect(isAskedOfItsFeature(run, { ...SIGNED, bucket: undefined })).toBe(false)
  })

  test('a screenshot is judged in the system bucket, and left to a bucket an author named', () => {
    const key = 'browser-runs/run-1/01-home.png'
    expect(isAskedOfItsFeature(run, { key, bucket: 'system' })).toBe(true)
    expect(isAskedOfItsFeature(run, { key, bucket: 'contracts' })).toBe(false)
    const picture = { key, bucket: 'system' }
    expect(isAskedOfItsFeature({ ...run, writtenFiles: holding(picture) }, picture)).toBe(false)
  })

  test('one read from a record she may read is shared with her already', () => {
    expect(isAskedOfItsFeature({ ...run, readFiles: holding(SIGNED) }, SIGNED)).toBe(false)
  })

  test('one this very run wrote is hers to go on with', () => {
    expect(isAskedOfItsFeature({ ...run, writtenFiles: holding(SIGNED) }, SIGNED)).toBe(false)
  })
})

describe('ruledBucketOf', () => {
  const scope = { action: 'download', ofOrganizations: false } as const

  test('a signing file is judged in its bucket, one stating no condition too', () => {
    expect(ruledBucketOf(app, run, SIGNED, scope)?.name).toBe('contracts')
    expect(ruledBucketOf(app, run, REPORT, scope)).toBeUndefined()
  })
})
