/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, describe, expect, it } from 'bun:test'
import { createSovriumClient, toClientError, toQueryString } from './runtime'
import type { ClientFetch } from './runtime'

/**
 * Unit tests for the `sovrium client` runtime, with an injected `fetch`.
 *
 * The end-to-end contract (a real server, a browser, the session cookie) is
 * `specs/cli/commands/client.spec.ts`; these pin the normalisation rules a
 * front-end relies on: every call resolves to `{ data, error }`, a 204 delete
 * answers `{ success: true }`, and an API key is refused where `window` exists.
 */

interface Sent {
  readonly url: string
  readonly init: RequestInit
}

type Tables = {
  readonly tasks: {
    readonly row: { readonly title?: string | null }
    readonly insert: { readonly title: string }
    readonly update: { readonly title?: string }
    readonly view: 'open'
  }
}

const answering = (
  status: number,
  body: unknown
): { readonly fetch: ClientFetch; readonly sent: Sent[] } => {
  const sent: Sent[] = []
  const fetch: ClientFetch = async (url, init) => {
    sent.push({ url, init })
    return new Response(body === undefined ? null : JSON.stringify(body), { status })
  }
  return { fetch, sent }
}

/** A `fetch` whose network is down. */
const unreachable: ClientFetch = async () => {
  throw new TypeError('Failed to fetch')
}

const globals = globalThis as { window?: unknown }

afterEach(() => {
  delete globals.window
})

describe('createSovriumClient', () => {
  it('resolves a success as { data, error: null }', async () => {
    const { fetch, sent } = answering(200, { records: [], pagination: { total: 0 } })
    const client = createSovriumClient<Tables>({ url: 'https://a.example/', fetch })
    const result = await client.from('tasks').list({ sort: 'title:asc' })
    expect(result).toEqual({
      data: { records: [], pagination: { total: 0 } },
      error: null,
    } as never)
    expect(sent[0]?.url).toBe('https://a.example/api/tables/tasks/records?sort=title%3Aasc')
    expect(sent[0]?.init.credentials).toBe('include')
  })

  it('resolves a refusal with the sanitized error and never rejects', async () => {
    const body = {
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Invalid',
      errors: [{ field: 'title', message: 'Required' }],
    }
    const { fetch } = answering(400, body)
    const result = await createSovriumClient<Tables>({ url: '', fetch })
      .from('tasks')
      .create({ title: '' })
    expect(result).toEqual({
      data: null,
      error: { status: 400, code: 'VALIDATION_ERROR', message: 'Invalid', errors: body.errors },
    })
  })

  it('answers a network failure with status 0 and NETWORK_ERROR', async () => {
    const result = await createSovriumClient<Tables>({ url: '', fetch: unreachable })
      .from('tasks')
      .get('1')
    expect(result.error).toEqual({ status: 0, code: 'NETWORK_ERROR', message: 'Failed to fetch' })
  })

  it('aborts a request left unanswered past timeoutMs and answers TIMEOUT', async () => {
    const sent: Sent[] = []
    const hanging: ClientFetch = (url, init) => {
      sent.push({ url, init })
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })
    }
    const result = await createSovriumClient<Tables>({ url: '', fetch: hanging, timeoutMs: 10 })
      .from('tasks')
      .get('1')
    expect(sent[0]?.init.signal).toBeInstanceOf(AbortSignal)
    expect(result.error).toEqual({ status: 0, code: 'TIMEOUT', message: 'No answer within 10 ms' })
  })

  it('answers a 204 delete with { success: true }', async () => {
    const { fetch, sent } = answering(204, undefined)
    const result = await createSovriumClient<Tables>({ url: '', fetch }).from('tasks').delete('7')
    expect(result).toEqual({ data: { success: true }, error: null })
    expect(sent[0]?.init.method).toBe('DELETE')
  })

  it('unwraps the { record } an update answers', async () => {
    const record = { id: '7', fields: { title: 'A' }, createdAt: 'x', updatedAt: 'y' }
    const { fetch, sent } = answering(200, { record })
    const result = await createSovriumClient<Tables>({ url: '', fetch })
      .from('tasks')
      .update('7', { title: 'A' }, { updatedAt: 'x' })
    expect(result.data).toEqual(record)
    expect(JSON.parse(String(sent[0]?.init.body))).toEqual({
      fields: { title: 'A' },
      updatedAt: 'x',
    })
  })

  it('sends an API key as x-api-key outside a browser', async () => {
    const { fetch, sent } = answering(200, { records: [] })
    await createSovriumClient<Tables>({ url: '', apiKey: 'sk_1', fetch }).from('tasks').list()
    expect((sent[0]?.init.headers as Record<string, string>)['x-api-key']).toBe('sk_1')
  })

  it('throws on an API key where window exists, before any request', () => {
    globals.window = {}
    const { fetch, sent } = answering(200, {})
    expect(() => createSovriumClient<Tables>({ apiKey: 'sk_1', fetch })).toThrow(/API key/)
    expect(sent).toEqual([])
  })
})

describe('toClientError', () => {
  it('falls back to an HTTP code when the body carries none', () => {
    expect(toClientError(502, null, 'Bad Gateway')).toEqual({
      status: 502,
      code: 'HTTP_502',
      message: 'Bad Gateway',
    })
  })
})

describe('toQueryString', () => {
  it('sends filter as JSON and fields comma-separated, skipping undefined', () => {
    const filter = { field: 'status', operator: 'equals', value: 'Open' }
    const query = toQueryString({ filter, fields: ['a', 'b'], page: undefined })
    const params = new URLSearchParams(query.slice(1))
    expect(JSON.parse(params.get('filter') ?? '')).toEqual(filter)
    expect(params.get('fields')).toBe('a,b')
    expect(params.has('page')).toBe(false)
  })

  it('answers an empty string for no parameters', () => {
    expect(toQueryString()).toBe('')
  })
})
