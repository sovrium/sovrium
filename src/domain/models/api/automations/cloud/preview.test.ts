/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { deployResponseSchema } from '../automations'
import { previewNotLiveRefusalSchema, previewResponseSchema, promoteRequestSchema } from './preview'

const PREVIEW_ANSWER = {
  deploymentId: '57',
  status: 'queued',
  url: 'https://preview-atelier-crm.cloud.sovrium.com',
  replayed: false,
  placement: 'placed',
  kind: 'preview',
  previewUrl: 'https://preview-atelier-crm.cloud.sovrium.com',
  expiresAt: '2026-11-01T09:30:00.000Z',
} as const

describe('previewResponseSchema', () => {
  test("reads the cloud's answer with the share address and the day it expires", () => {
    const answer = decodeOrThrow(previewResponseSchema)(PREVIEW_ANSWER)
    expect(answer.previewUrl).toBe('https://preview-atelier-crm.cloud.sovrium.com')
    expect(answer.expiresAt.slice(0, 10)).toBe('2026-11-01')
    expect(answer.deploymentId).toBe('57')
  })

  test('reads a replayed preview, which names no placement', () => {
    const { placement: _placement, ...replay } = PREVIEW_ANSWER
    expect(decodeOrThrow(previewResponseSchema)({ ...replay, replayed: true }).replayed).toBe(true)
  })

  test('refuses a deploy answer: no kind, no share address', () => {
    const { kind: _kind, previewUrl: _url, expiresAt: _at, ...deployAnswer } = PREVIEW_ANSWER
    expect(() => decodeOrThrow(previewResponseSchema)(deployAnswer)).toThrow()
    expect(() =>
      decodeOrThrow(previewResponseSchema)({ ...PREVIEW_ANSWER, kind: 'release' })
    ).toThrow()
  })
})

describe('promoteRequestSchema', () => {
  test('takes an app slug and a preview id', () => {
    const request = decodeOrThrow(promoteRequestSchema)({ app: 'atelier-crm', deploymentId: '57' })
    expect(request).toEqual({ app: 'atelier-crm', deploymentId: '57' })
  })

  test('refuses an empty id and a config name as the app', () => {
    expect(() =>
      decodeOrThrow(promoteRequestSchema)({ app: 'atelier-crm', deploymentId: '' })
    ).toThrow()
    expect(() =>
      decodeOrThrow(promoteRequestSchema)({ app: '@atelier/crm', deploymentId: '57' })
    ).toThrow()
  })
})

describe('the promotion answer', () => {
  test('reads as a deploy answer, its kind and promotedFrom ignored', () => {
    const answer = decodeOrThrow(deployResponseSchema)({
      deploymentId: '58',
      status: 'queued',
      url: 'https://atelier-crm.cloud.sovrium.com',
      replayed: false,
      placement: 'placed',
      kind: 'release',
      promotedFrom: '57',
    })
    expect(answer.deploymentId).toBe('58')
  })
})

describe('previewNotLiveRefusalSchema', () => {
  test("reads the preview's state, with or without a message", () => {
    expect(
      decodeOrThrow(previewNotLiveRefusalSchema)({
        error: 'preview-not-live',
        status: 'queued',
        message: 'Preview 57 is queued. Promote a live preview.',
      }).status
    ).toBe('queued')
    expect(
      decodeOrThrow(previewNotLiveRefusalSchema)({ error: 'preview-not-live', status: 'failed' })
        .status
    ).toBe('failed')
    expect(() =>
      decodeOrThrow(previewNotLiveRefusalSchema)({ error: 'unknown-preview', status: 'queued' })
    ).toThrow()
  })
})
