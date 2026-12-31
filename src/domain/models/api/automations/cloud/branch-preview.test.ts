/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  branchNameSchema,
  branchPreviewDeleteRequestSchema,
  branchPreviewDeleteResponseSchema,
  branchPreviewRequestSchema,
  branchPreviewResponseSchema,
} from './branch-preview'

const REQUEST = {
  app: 'atelier-crm',
  objectKey: 'deployments/atelier-crm-3f2a.tar.gz',
  sha256: 'a'.repeat(64),
  configHash: 'b'.repeat(64),
  engineVersion: '0.47.1',
  manifest: '{"version":1}',
  branch: 'feature/invoice-pdf',
} as const

describe('branchNameSchema', () => {
  test('accepts the branch names a team pushes', () => {
    for (const name of ['main', 'feature/invoice-pdf', 'fix_2026.11', 'release-0.48']) {
      expect(decodeOrThrow(branchNameSchema)(name)).toBe(name)
    }
  })

  test('refuses an empty name, a leading dash or slash, a "..", a space, and 101 characters', () => {
    for (const name of ['', '-rf', '/main', 'feature/../main', 'my branch', 'a'.repeat(101)]) {
      expect(() => decodeOrThrow(branchNameSchema)(name)).toThrow()
    }
  })
})

describe('branchPreviewRequestSchema', () => {
  test('reads the deploy request plus the branch, and seed only as true', () => {
    expect(decodeOrThrow(branchPreviewRequestSchema)(REQUEST).branch).toBe('feature/invoice-pdf')
    expect(decodeOrThrow(branchPreviewRequestSchema)({ ...REQUEST, seed: true }).seed).toBe(true)
    expect(() => decodeOrThrow(branchPreviewRequestSchema)({ ...REQUEST, seed: false })).toThrow()
  })

  test('refuses a request without a branch', () => {
    const { branch: _branch, ...deployOnly } = REQUEST
    expect(() => decodeOrThrow(branchPreviewRequestSchema)(deployOnly)).toThrow()
  })
})

describe('branchPreviewResponseSchema', () => {
  test('reads the preview answer with the branch it belongs to', () => {
    const answer = decodeOrThrow(branchPreviewResponseSchema)({
      deploymentId: '58',
      status: 'queued',
      url: 'https://preview-atelier-crm.cloud.sovrium.com',
      replayed: false,
      placement: 'placed',
      kind: 'preview',
      previewUrl: 'https://feature-invoice-pdf--atelier-crm.cloud.sovrium.com',
      expiresAt: '2026-11-19T09:30:00.000Z',
      branch: 'feature/invoice-pdf',
    })
    expect(answer.branch).toBe('feature/invoice-pdf')
  })
})

describe('branchPreviewDelete', () => {
  test('names one app and one branch, and is answered with that branch', () => {
    expect(
      decodeOrThrow(branchPreviewDeleteRequestSchema)({ app: 'atelier-crm', branch: 'main' }).branch
    ).toBe('main')
    expect(
      decodeOrThrow(branchPreviewDeleteResponseSchema)({ branch: 'main', deleted: true }).deleted
    ).toBe(true)
  })
})
