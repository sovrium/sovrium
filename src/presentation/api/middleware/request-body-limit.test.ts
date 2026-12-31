/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import {
  acceptsUploadBody,
  bodyIsTheFile,
  handsFilesOn,
  holdsBodyTo,
  requestBodyRulesFor,
} from './request-body-limit'
import type { RequestBodyRule } from '@/application/ports/contracts/request-body-rule'
import type { Context } from 'hono'

const MIB = 1024 * 1024
const MULTIPART = 'multipart/form-data; boundary=x1'
const URL_ENCODED = 'application/x-www-form-urlencoded'

const answer = (c: Context): Response => c.text('reached')

/** The rule of a post of `type` to `path`, decided as the guard chain does: ahead of the routes. */
const ruleOf = async (
  path: string,
  type: string | undefined,
  env: Record<string, string> = {}
): Promise<RequestBodyRule> => {
  const seen: { rule?: RequestBodyRule } = {}
  const rules = requestBodyRulesFor(env)
  const hono = new Hono()
    .use('*', async (c, next) => {
      seen.rule = rules.ruleOf(c)
      return next()
    })
    .post('/plain', answer)
    .post(
      '/files',
      acceptsUploadBody((c: Context) => answer(c))
    )
    .post(
      '/stored',
      bodyIsTheFile((c: Context) => answer(c))
    )
    .post('/fn', holdsBodyTo(MIB)(handsFilesOn((c: Context) => answer(c))))
  const headers: Record<string, string> = type === undefined ? {} : { 'content-type': type }
  await hono.request(path, { method: 'POST', body: new Uint8Array([123, 125]), headers })
  if (seen.rule === undefined) throw new Error('no rule was asked')
  return seen.rule
}

const held = (maxBytes = MIB): Extract<RequestBodyRule, { kind: 'held' }> => ({
  ...{ kind: 'held', maxBytes, json: true, urlEncoded: false },
})
const file = (awaitedBytes = MIB): RequestBodyRule => ({ kind: 'file', awaitedBytes })

describe('what holds a request body', () => {
  test.each([undefined, 'application/json', 'text/plain', 'multipart/form-data', MULTIPART])(
    'a route that declares nothing is held to the API limit, sent as %p',
    async (type) => {
      expect(await ruleOf('/plain', type)).toEqual(held())
      expect(await ruleOf('/nowhere', type)).toEqual(held())
    }
  )

  test('the limit is the one the operator sets', async () => {
    const env = { API_BODY_LIMIT_BYTES: '5000' }
    expect(await ruleOf('/plain', undefined, env)).toEqual(held(5000))
    expect(await ruleOf('/files', MULTIPART, env)).toEqual(file(5000))
  })

  test('a route that takes files raises it for a multipart post that names its boundary', async () => {
    expect(await ruleOf('/files', MULTIPART)).toEqual(file())
    expect(await ruleOf('/files', 'multipart/form-data; boundary=application/json')).toEqual(file())
  })

  test.each([
    'application/json',
    'multipart/form-data',
    'multipart/form-data; boundary=',
    'text/plain; note=multipart/form-data; boundary=x1',
    'application/json; boundary=x1',
    undefined,
  ])('and for no other body: %p', async (type) => {
    expect(await ruleOf('/files', type)).toEqual(held())
  })

  test('an address whose body is the file is left to its route, whatever the label', async () => {
    expect(await ruleOf('/stored', 'application/json')).toEqual(file())
    expect(await ruleOf('/stored', undefined)).toEqual(file())
  })

  test('a URL-encoded post has its values counted, however its label is written', async () => {
    const counted = { ...held(), urlEncoded: true }
    expect(await ruleOf('/plain', URL_ENCODED)).toEqual(counted)
    expect(await ruleOf('/files', `${URL_ENCODED}; charset=utf-8`)).toEqual(counted)
    expect(await ruleOf('/plain', 'Application/X-WWW-Form-UrlEncoded')).toEqual(counted)
  })

  test('a route with a size of its own keeps it, its files handed on uncounted', async () => {
    const env = { API_BODY_LIMIT_BYTES: '5000' }
    expect(await ruleOf('/fn', 'application/json', env)).toEqual(held())
    expect(await ruleOf('/fn', MULTIPART, env)).toEqual({ ...held(), json: false })
  })

  test('an address that reads a packed token takes the smaller of 64 KiB and the API limit', async () => {
    expect(await ruleOf('/api/auth/oauth2/token', 'application/json')).toEqual(held(65_536))
    expect(await ruleOf('/api/auth/OAuth2/Token/', 'application/json')).toEqual(held(65_536))
    expect(await ruleOf('/api/auth/sign-in/email', 'application/json')).toEqual(held())
    const env = { API_BODY_LIMIT_BYTES: '5000' }
    expect(await ruleOf('/api/auth/oauth2/token', undefined, env)).toEqual(held(5000))
  })
})

const refusal = async (refusalFor?: (c: Context) => Response | undefined) => {
  const rules = requestBodyRulesFor({}, refusalFor)
  return new Hono().post('*', (c) => rules.refuse(c)).request('/x', { method: 'POST' })
}

describe('the answer to a body refused', () => {
  test('is the API envelope', async () => {
    const response = await refusal()
    expect(response.status).toBe(413)
    expect(await response.json()).toEqual({
      ...{ success: false, message: 'Payload too large', code: 'PAYLOAD_TOO_LARGE' },
    })
  })

  test('or the one of the protocol spoken at its address', async () => {
    const response = await refusal(() => new Response('spoken otherwise', { status: 413 }))
    expect(await response.text()).toBe('spoken otherwise')
    expect((await refusal(() => undefined)).status).toBe(413)
  })
})
