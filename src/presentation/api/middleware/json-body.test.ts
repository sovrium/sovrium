/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { acceptsFormBody, refuseNonJsonBody } from './json-body'

/** A JSON route and a route declared as taking an HTML form post, behind the guard. */
const guarded = new Hono()
  .use('*', refuseNonJsonBody())
  .post('/json', () => new Response('json taken'))
  .post(
    '/form',
    acceptsFormBody(() => new Response('form taken'))
  )

const BODY = '{"name":"Ada"}'

/** POST `body` to `path` (none when `null`), labelled `contentType` (no label when `undefined`). */
const post = (path: string, contentType: string | undefined, body: string | null = BODY) =>
  guarded.request(path, {
    method: 'POST',
    headers: {
      ...(contentType === undefined ? {} : { 'Content-Type': contentType }),
      ...(body === null ? {} : { 'Content-Length': String(new TextEncoder().encode(body).length) }),
    },
    ...(body === null ? {} : { body }),
  })

describe('refuseNonJsonBody', () => {
  test('a body labelled application/json goes on', async () => {
    expect((await post('/json', 'application/json')).status).toBe(200)
  })

  test('a +json type with parameters goes on', async () => {
    expect((await post('/json', 'application/vnd.api+json; charset=utf-8')).status).toBe(200)
    expect((await post('/json', 'application/merge-patch+json')).status).toBe(200)
  })

  test('a text/plain body is refused 415', async () => {
    const response = await post('/json', 'text/plain')
    expect(response.status).toBe(415)
    const body = (await response.json()) as { readonly code: string }
    expect(body.code).toBe('UNSUPPORTED_MEDIA_TYPE')
  })

  test('a value joining another type with a +json type is refused 415', async () => {
    expect((await post('/json', 'text/html, a/b+json')).status).toBe(415)
  })

  test('a value joining application/json with another type is refused 415', async () => {
    expect((await post('/json', 'application/json, text/plain')).status).toBe(415)
  })

  test('a body with no type is refused 415', async () => {
    expect((await post('/json', undefined)).status).toBe(415)
  })

  test('a POST without a body goes on', async () => {
    expect((await post('/json', undefined, null)).status).toBe(200)
  })

  test('a form post is taken only by a route declared to accept one', async () => {
    const form = 'application/x-www-form-urlencoded'
    expect((await post('/form', form, 'name=Ada')).status).toBe(200)
    expect((await post('/form', 'multipart/form-data; boundary=x', 'x')).status).toBe(200)
    expect((await post('/json', form, 'name=Ada')).status).toBe(415)
  })

  test('a form route still refuses a text/plain body', async () => {
    expect((await post('/form', 'text/plain', 'name=Ada')).status).toBe(415)
  })
})
