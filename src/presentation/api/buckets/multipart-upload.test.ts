/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { Hono } from 'hono'
import { domainContextMiddleware } from '@/infrastructure/server/request-services'
import { createHandlePostBucketFile } from './multipart-upload'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

/** A body that records whether the route ever asked for a byte of it. */
const watchedBody = () => {
  const state = { pulled: false }
  const body = new ReadableStream<Uint8Array>(
    {
      pull: (controller) => {
        state.pulled = true
        controller.enqueue(new TextEncoder().encode('name,email\n'))
        controller.close()
      },
    },
    // Nothing is pulled ahead: a pull is the route asking for the body.
    { highWaterMark: 0 }
  )
  return { state, body }
}

/** What `bucket` answers to a body that is no form, sent by somebody it takes files from or not. */
const postNoForm = async (bucket: string, mayUpload: boolean) => {
  const app = { name: 'uploads-app', buckets: [{ name: 'uploads' }] } as unknown as App
  // The two answers are given before the route reads any service.
  const route = new Hono().use('*', domainContextMiddleware(Context.empty() as DomainContext))
  route.post(
    '/api/buckets/:bucketName/files',
    createHandlePostBucketFile(app, () => Effect.succeed(mayUpload))
  )
  const { state, body } = watchedBody()
  const response = await route.request(`/api/buckets/${bucket}/files`, {
    method: 'POST',
    headers: { 'content-type': 'text/csv' },
    body,
    duplex: 'half',
  } as RequestInit)
  return { status: response.status, body: await response.json(), pulled: state.pulled }
}

describe('POST /api/buckets/:bucket/files: refused from its headers', () => {
  test('a body that is no multipart form is answered "No file provided" before any of it is read', async () => {
    const { status, body, pulled } = await postNoForm('uploads', true)
    expect(status).toBe(400)
    expect(body).toMatchObject({ code: 'BAD_REQUEST', message: 'No file provided' })
    expect(pulled).toBe(false)
  })

  test('somebody the bucket refuses is answered as such before her body is looked at', async () => {
    const { status, body, pulled } = await postNoForm('uploads', false)
    expect(status).toBe(401)
    expect(body).toMatchObject({ code: 'UNAUTHORIZED' })
    expect(pulled).toBe(false)
  })
})
