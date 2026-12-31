/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UNATTRIBUTED_BUCKET, uploadTargetParts } from './storage-service'

describe('uploadTargetParts', () => {
  test('a bare bucket names nobody as the uploader', () => {
    expect(uploadTargetParts('attachments')).toEqual({
      bucket: 'attachments',
      uploadedById: undefined,
    })
    expect(uploadTargetParts(UNATTRIBUTED_BUCKET)).toEqual({
      bucket: UNATTRIBUTED_BUCKET,
      uploadedById: undefined,
    })
  })

  test('an attributed target names its bucket and its uploader', () => {
    expect(uploadTargetParts({ bucket: 'attachments', uploadedById: 'user-anna' })).toEqual({
      bucket: 'attachments',
      uploadedById: 'user-anna',
    })
  })
})
