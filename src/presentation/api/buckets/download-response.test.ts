/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  transformFailureResponse,
  UNAVAILABLE_FORMAT_MESSAGE,
  UNDECODABLE_IMAGE_MESSAGE,
} from './download-response'
import type { NegotiatedTransformFailure } from '@/application/ports/services/image-transform-service'

/** A pipeline text no response may quote. */
const DECODER_TEXT = 'decoder internals: libfoo 1.2 at /opt/codec/huffman.c:88'

/** Answer one request with the response the route builds for `failure`. */
const answer = async (failure: NegotiatedTransformFailure) => {
  const route = new Hono()
  route.get('/', (c) => transformFailureResponse(c, failure))
  const response = await route.request('/')
  const body = (await response.json()) as { error: string; message: string; code: string }
  return { status: response.status, body }
}

describe('transformFailureResponse', () => {
  test('an undecodable file answers 400 with one fixed sentence', async () => {
    const { status, body } = await answer({
      ok: false,
      reason: 'undecodable',
      message: DECODER_TEXT,
    })
    expect(status).toBe(400)
    expect(body.code).toBe('BAD_REQUEST')
    expect(body.message).toBe(UNDECODABLE_IMAGE_MESSAGE)
    expect(JSON.stringify(body)).not.toContain('libfoo')
  })

  test('an unavailable encoder answers 400 with one fixed sentence', async () => {
    const { status, body } = await answer({
      ok: false,
      reason: 'unsupported-format',
      message: DECODER_TEXT,
    })
    expect(status).toBe(400)
    expect(body.code).toBe('BAD_REQUEST')
    expect(body.message).toBe(UNAVAILABLE_FORMAT_MESSAGE)
    expect(JSON.stringify(body)).not.toContain('libfoo')
  })

  test('an oversized source answers 422 naming its size and the limit, from the numbers alone', async () => {
    const { status, body } = await answer({
      ok: false,
      reason: 'too-large',
      message: DECODER_TEXT,
      width: 16_000,
      height: 16_000,
      pixelLimit: 50_000_000,
    })
    expect(status).toBe(422)
    expect(body.code).toBe('VALIDATION_ERROR')
    expect(body.message).toContain('16000x16000')
    expect(body.message).toContain('50000000-pixel limit')
    expect(JSON.stringify(body)).not.toContain('libfoo')
  })

  test('a pipeline fault answers 500 without its text', async () => {
    const { status, body } = await answer({ ok: false, reason: 'failed', message: DECODER_TEXT })
    expect(status).toBe(500)
    expect(body.code).toBe('TRANSFORM_ERROR')
    expect(JSON.stringify(body)).not.toContain('libfoo')
  })
})
