/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  ClientMetadataFetchRefused,
  clientMetadataAnswerOf,
  clientMetadataRequestOf,
  fetchClientMetadataResource,
} from './client-metadata-fetch'
import type { GuardedFetchResult } from '@/infrastructure/egress/guarded-fetch'

const DOCUMENT = 'https://claude.ai/oauth/mcp-oauth-client-metadata'

const answered = (
  status: number,
  body = '{"client_name":"Claude"}',
  headers: Record<string, string> = { 'content-type': 'application/json' }
): GuardedFetchResult => ({
  ok: true,
  response: {
    status,
    statusText: '',
    ok: status >= 200 && status < 300,
    headers: new Headers(headers),
    url: DOCUMENT,
    body: new TextEncoder().encode(body),
    truncated: false,
  },
})

describe('clientMetadataRequestOf', () => {
  test('keeps an https GET, its headers and the caller signal', () => {
    const signal = new AbortController().signal
    const request = clientMetadataRequestOf(DOCUMENT, {
      headers: { accept: 'application/json' },
      redirect: 'manual',
      signal,
    })
    expect('refused' in request).toBe(false)
    if ('refused' in request) return
    expect(request.url.href).toBe(DOCUMENT)
    expect(request.method).toBe('GET')
    expect(request.signal).toBe(signal)
    expect(new Headers(request.shape.headers).get('accept')).toBe('application/json')
    expect('redirect' in request.shape).toBe(false)
  })

  test('takes a URL object and a Request alike', () => {
    expect('refused' in clientMetadataRequestOf(new URL(DOCUMENT), undefined)).toBe(false)
    expect('refused' in clientMetadataRequestOf(new Request(DOCUMENT), undefined)).toBe(false)
  })

  test('keeps HEAD', () => {
    const request = clientMetadataRequestOf(DOCUMENT, { method: 'head' })
    expect('refused' in request ? request.refused : request.method).toBe('HEAD')
  })

  test('refuses an address that is not https', () => {
    expect(clientMetadataRequestOf('http://claude.ai/metadata', undefined)).toEqual({
      refused: 'not an https address',
    })
    expect(clientMetadataRequestOf('not a url', undefined)).toEqual({
      refused: 'not an https address',
    })
  })

  test('refuses every method other than GET and HEAD', () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      expect(clientMetadataRequestOf(DOCUMENT, { method, body: '{}' })).toEqual({
        refused: `method ${method}`,
      })
    }
  })
})

describe('clientMetadataAnswerOf', () => {
  test('hands a 200 back as a Response with its status, headers and body', async () => {
    const answer = clientMetadataAnswerOf('GET', answered(200))
    expect(answer).toBeInstanceOf(Response)
    if (!(answer instanceof Response)) return
    expect(answer.status).toBe(200)
    expect(answer.redirected).toBe(false)
    expect(answer.headers.get('content-type')).toBe('application/json')
    expect(await answer.json()).toEqual({ client_name: 'Claude' })
  })

  test('hands a 304 back with no body, so the plugin can revalidate its cache', () => {
    const answer = clientMetadataAnswerOf('GET', answered(304, ''))
    expect(answer instanceof Response ? answer.status : answer).toBe(304)
  })

  test('hands a HEAD answer back with no body', async () => {
    const answer = clientMetadataAnswerOf('HEAD', answered(200, ''))
    expect(answer instanceof Response ? await answer.text() : answer).toBe('')
  })

  test('hands an error status back for the plugin to refuse in its own words', () => {
    const answer = clientMetadataAnswerOf('GET', answered(404, 'missing', {}))
    expect(answer instanceof Response ? answer.status : answer).toBe(404)
  })

  test('refuses every redirect, never following it', () => {
    for (const status of [300, 301, 302, 303, 307, 308]) {
      expect(
        clientMetadataAnswerOf('GET', answered(status, '', { location: '/elsewhere' }))
      ).toEqual({ refused: `answered ${status}` })
    }
  })

  test('refuses what the outbound guard refused', () => {
    const refused: GuardedFetchResult = {
      ok: false,
      reason: 'private-host',
      message: 'invalid_outbound_url_private-host',
      host: 'ledger.test',
    }
    expect(clientMetadataAnswerOf('GET', refused)).toEqual({ refused: 'private-host' })
  })

  test('refuses a document whose client says more about itself than the server keeps', () => {
    const tooLong = JSON.stringify({ client_name: 'x'.repeat(101) })
    expect(clientMetadataAnswerOf('GET', answered(200, tooLong))).toEqual({
      refused: 'client_name out of bounds',
    })
    const disguised = JSON.stringify({ client_name: 'Claude \u202Eexe' })
    expect(clientMetadataAnswerOf('GET', answered(200, disguised))).toEqual({
      refused: 'client_name out of bounds',
    })
  })

  test('hands on a document listing console without it, and without the announced length', async () => {
    const listed = JSON.stringify({ client_name: 'Ops', scope: 'openid console offline_access' })
    const answer = clientMetadataAnswerOf(
      'GET',
      answered(200, listed, { 'content-type': 'application/json', 'content-length': '64' })
    )
    if (!(answer instanceof Response)) throw new TypeError('expected a Response')
    expect(answer.headers.get('content-length')).toBeNull()
    expect(await answer.json()).toEqual({ client_name: 'Ops', scope: 'openid offline_access' })
  })

  test('hands on a document listing console alone with the identity scopes', async () => {
    const answer = clientMetadataAnswerOf('GET', answered(200, '{"scope":"console"}'))
    if (!(answer instanceof Response)) throw new TypeError('expected a Response')
    expect(((await answer.json()) as { scope: string }).scope).not.toContain('console')
  })

  test('hands back a key set and a body that is not JSON, for the plugin to judge', () => {
    const keys = JSON.stringify({ keys: [{ kty: 'OKP', crv: 'Ed25519', x: 'abc' }] })
    expect(clientMetadataAnswerOf('GET', answered(200, keys))).toBeInstanceOf(Response)
    expect(clientMetadataAnswerOf('GET', answered(200, 'not json'))).toBeInstanceOf(Response)
  })
})

/** The rejection a refused request ends in, checked to be the transport's own. */
const refusalOf = async (address: string, init?: RequestInit): Promise<Error> => {
  const error = await fetchClientMetadataResource(address, init).then(
    () => undefined,
    (failure: unknown) => failure
  )
  expect(error).toBeInstanceOf(ClientMetadataFetchRefused)
  return error as Error
}

describe('fetchClientMetadataResource', () => {
  const lifted = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
  beforeEach(() => {
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = '1'
  })
  afterEach(() => {
    if (lifted === undefined) delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND']
    else process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND'] = lifted
  })

  test('refuses an http address before anything is sent', async () => {
    expect((await refusalOf('http://claude.ai/metadata')).message).toContain('https')
  })

  test('refuses a POST before anything is sent', async () => {
    expect((await refusalOf(DOCUMENT, { method: 'POST' })).message).toContain('method POST')
  })

  test('refuses a private address even with the private-outbound opt-out on', async () => {
    const error = await refusalOf('https://10.0.0.5/oauth/metadata')
    expect(error.message).not.toContain('10.0.0.5')
  })

  test('refuses a link-local metadata address, naming no address', async () => {
    const error = await refusalOf('https://169.254.169.254/latest/meta-data')
    expect(error.message).not.toMatch(/\d{1,3}(?:\.\d{1,3}){3}/)
  })
})

/** A name server that never answers, as one chosen by whoever named the client could be. */
const neverAnswers = () => new Promise<readonly string[]>(() => {})

describe('fetchClientMetadataResource deadline', () => {
  test('refuses when the name never resolves, within its deadline, the lookup included', async () => {
    const started = Date.now()
    const error = await fetchClientMetadataResource(DOCUMENT, undefined, {
      resolveHost: neverAnswers,
      timeoutMs: 50,
    }).then(
      () => undefined,
      (cause: unknown) => cause
    )
    expect(error).toBeInstanceOf(ClientMetadataFetchRefused)
    expect(Date.now() - started).toBeLessThan(2000)
  })
})

/** The `code` of each error down a cause chain, the way the plugin reads it. */
const codesOf = (error: unknown): readonly unknown[] => {
  const cause = (error as { readonly cause?: unknown }).cause
  return error === undefined || error === null
    ? []
    : [(error as { readonly code?: unknown }).code, ...(cause === undefined ? [] : codesOf(cause))]
}

describe('fetchClientMetadataResource failure causes', () => {
  const listed = process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS']
  afterEach(() => {
    if (listed === undefined) delete process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS']
    else process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS'] = listed
  })

  test('a host that refuses the connection rejects with the connection error as its cause, naming no address', async () => {
    // A port nothing listens on: bind one, read its number, close it.
    const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    const { port } = probe
    probe.stop(true)
    process.env['SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS'] = `documents.test:${String(port)}`
    const error = await fetchClientMetadataResource(
      `https://documents.test:${String(port)}/client`,
      undefined,
      { resolveHost: async () => ['127.0.0.1'] }
    ).then(
      () => undefined,
      (failure: unknown) => failure
    )
    expect(error).toBeInstanceOf(ClientMetadataFetchRefused)
    expect(codesOf(error)).toContain('ECONNREFUSED')
    expect((error as Error).message).not.toMatch(/\d{1,3}(?:\.\d{1,3}){3}|ECONN/)
  })

  test('a policy refusal carries no cause, so it stays terminal', async () => {
    const error = await fetchClientMetadataResource('https://10.0.0.5/oauth/metadata').then(
      () => undefined,
      (failure: unknown) => failure
    )
    expect(error).toBeInstanceOf(ClientMetadataFetchRefused)
    expect((error as Error).cause).toBeUndefined()
  })
})
