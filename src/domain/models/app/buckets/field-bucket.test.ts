/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveFieldBucket } from './field-bucket'
import type { App } from '@/domain/models/app'

/** Build a minimal App carrying a single table with the given fields. */
const makeApp = (fields: readonly unknown[], tableName = 'docs'): App =>
  ({ name: 'Test', tables: [{ id: 1, name: tableName, fields }] }) as unknown as App

describe('resolveFieldBucket', () => {
  test('returns the bucket declared on a single-attachment column', () => {
    const app = makeApp([{ id: 1, name: 'file', type: 'single-attachment', bucket: 'documents' }])
    expect(resolveFieldBucket(app, 'docs', 'file')).toBe('documents')
  })

  test('returns the bucket declared on a multiple-attachments column', () => {
    const app = makeApp([
      { id: 1, name: 'papers', type: 'multiple-attachments', bucket: 'documents' },
    ])
    expect(resolveFieldBucket(app, 'docs', 'papers')).toBe('documents')
  })

  test('returns the bucket declared on a signature column, where its image is stored', () => {
    const app = makeApp([{ id: 1, name: 'approval', type: 'signature', bucket: 'signatures' }])
    expect(resolveFieldBucket(app, 'docs', 'approval')).toBe('signatures')
    expect(
      resolveFieldBucket(
        makeApp([{ id: 1, name: 'approval', type: 'signature' }]),
        'docs',
        'approval'
      )
    ).toBeUndefined()
  })

  test('returns undefined when the column declares no bucket', () => {
    const app = makeApp([{ id: 1, name: 'file', type: 'single-attachment' }])
    expect(resolveFieldBucket(app, 'docs', 'file')).toBeUndefined()
  })

  test('never adopts a declared app-level bucket for an unbound column', () => {
    // The read-path fallback is the built-in 'system' bucket, decided by the CALLER — this helper
    // must not reach into `app.buckets` (guard for a buckets signed URLs spec).
    const app = {
      name: 'Test',
      buckets: [{ name: 'documents' }],
      tables: [
        { id: 1, name: 'docs', fields: [{ id: 1, name: 'file', type: 'single-attachment' }] },
      ],
    } as unknown as App
    expect(resolveFieldBucket(app, 'docs', 'file')).toBeUndefined()
  })

  test('returns undefined for a non-attachment column that carries a bucket prop', () => {
    const app = makeApp([{ id: 1, name: 'title', type: 'single-line-text', bucket: 'documents' }])
    expect(resolveFieldBucket(app, 'docs', 'title')).toBeUndefined()
  })

  test("returns undefined for the test-only 'attachment' alias", () => {
    // Parsed as UnknownFieldSchema — it carries no `bucket` property, so it can
    // only ever resolve to the caller's fallback.
    const app = makeApp([{ id: 1, name: 'file', type: 'attachment', bucket: 'documents' }])
    expect(resolveFieldBucket(app, 'docs', 'file')).toBeUndefined()
  })

  test('returns undefined for an empty-string bucket', () => {
    const app = makeApp([{ id: 1, name: 'file', type: 'single-attachment', bucket: '' }])
    expect(resolveFieldBucket(app, 'docs', 'file')).toBeUndefined()
  })

  test('returns undefined for an unknown table or column', () => {
    const app = makeApp([{ id: 1, name: 'file', type: 'single-attachment', bucket: 'documents' }])
    expect(resolveFieldBucket(app, 'missing', 'file')).toBeUndefined()
    expect(resolveFieldBucket(app, 'docs', 'missing')).toBeUndefined()
  })

  test('returns undefined when the app declares no tables', () => {
    expect(resolveFieldBucket({ name: 'Test' } as unknown as App, 'docs', 'file')).toBeUndefined()
  })
})
