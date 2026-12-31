/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, spyOn, test } from 'bun:test'
import { hc } from 'hono/client'
import { createRecordsClient, createTableClient, createViewRecordsClient } from './rpc-client'

/**
 * The factories send the request `hono/client` sends for the same call: the
 * islands keep Hono's types and drop its runtime, so this pins the runtime to
 * the library it stands in for, call shape by call shape.
 */

interface SentRequest {
  readonly url: string
  readonly method: string
  readonly headers: readonly (readonly [string, string])[]
  readonly body: string | undefined
}

const describeRequest = (input: unknown, init: RequestInit | undefined): SentRequest => ({
  url: String(input),
  method: init?.method ?? 'GET',
  headers: [...new Headers(init?.headers).entries()],
  body: typeof init?.body === 'string' ? init.body : undefined,
})

const ORIGIN = 'https://app.example'

/** The request the real `hono/client` sends for one call, captured through its `fetch` option. */
const honoRequest = async (
  call: (client: Record<string, unknown>) => Promise<unknown>
): Promise<SentRequest> => {
  const sent: SentRequest[] = []
  const client = hc(ORIGIN, {
    fetch: (input: unknown, init?: RequestInit) => {
      sent.push(describeRequest(input, init))
      return Promise.resolve(new Response(null, { status: 204 }))
    },
  }) as unknown as Record<string, unknown>
  await call(client)
  return sent[0]!
}

/** The request one of the factories sends for the same call, captured on the global `fetch`. */
const factoryRequest = async (
  client: unknown,
  call: (client: Record<string, unknown>) => Promise<unknown>
): Promise<SentRequest> => {
  const sent: SentRequest[] = []
  const spy = spyOn(globalThis, 'fetch').mockImplementation(((
    input: unknown,
    init?: RequestInit
  ) => {
    sent.push(describeRequest(input, init))
    return Promise.resolve(new Response(null, { status: 204 }))
  }) as typeof fetch)
  await call(client as Record<string, unknown>)
  spy.mockRestore()
  return sent[0]!
}

/** Walk a dotted RPC path on a client, then call its final `$<method>` segment. */
const invoke =
  (segments: readonly string[], args: unknown) =>
  (client: Record<string, unknown>): Promise<unknown> => {
    const target = segments.reduce<unknown>(
      (node, segment) => (node as Record<string, unknown>)[segment],
      client
    )
    return (target as (a: unknown) => Promise<unknown>)(args)
  }

describe('the RPC factories send what hono/client sends', () => {
  const cases: readonly {
    readonly name: string
    readonly client: unknown
    readonly segments: readonly string[]
    readonly args: unknown
  }[] = [
    {
      name: 'a records page with a query',
      client: createRecordsClient(ORIGIN),
      segments: ['api', 'tables', ':tableId', 'records', '$get'],
      args: {
        param: { tableId: 'tasks' },
        query: { page: '2', limit: '25', sort: 'name:asc', filter: '{"and":[]}' },
      },
    },
    {
      name: 'a view read',
      client: createViewRecordsClient(ORIGIN),
      segments: ['api', 'tables', ':tableId', 'views', ':viewId', 'records', '$get'],
      args: { param: { tableId: 'tasks', viewId: 'open' }, query: { page: '1' } },
    },
    {
      name: 'a permissions read with no query',
      client: createTableClient(`${ORIGIN}/`),
      segments: ['api', 'tables', ':tableId', 'permissions', '$get'],
      args: { param: { tableId: 'tasks' } },
    },
    {
      name: 'a query holding a repeated key and an absent one',
      client: createRecordsClient(ORIGIN),
      segments: ['api', 'tables', ':tableId', 'aggregate', '$get'],
      args: {
        param: { tableId: 'tasks' },
        query: { fields: ['a', 'b'], skipped: undefined, count: 'id' },
      },
    },
    {
      name: 'a patch with a JSON body',
      client: createRecordsClient(ORIGIN),
      segments: ['api', 'tables', ':tableId', 'records', ':recordId', '$patch'],
      args: {
        param: { tableId: 'tasks', recordId: '7' },
        json: { fields: { name: 'Ship it' }, updatedAt: '2026-10-15T00:00:00Z' },
      },
    },
    {
      name: 'a delete',
      client: createRecordsClient(ORIGIN),
      segments: ['api', 'tables', ':tableId', 'records', ':recordId', '$delete'],
      args: { param: { tableId: 'tasks', recordId: '7' } },
    },
  ]

  for (const { name, client, segments, args } of cases) {
    test(name, async () => {
      const expected = await honoRequest(invoke(segments, args))
      const actual = await factoryRequest(client, invoke(segments, args))
      expect(actual).toEqual(expected)
    })
  }

  test('a read given a signal is sent with it, so giving it up aborts the request', async () => {
    const reader = new AbortController()
    const seen: (AbortSignal | null | undefined)[] = []
    const spy = spyOn(globalThis, 'fetch').mockImplementation(((
      _input: unknown,
      init?: RequestInit
    ) => {
      seen.push(init?.signal)
      return Promise.resolve(new Response(null, { status: 204 }))
    }) as typeof fetch)
    const client = createRecordsClient(ORIGIN) as unknown as {
      api: {
        tables: Record<string, { records: { $get: (...args: unknown[]) => Promise<unknown> } }>
      }
    }
    await client.api.tables[':tableId']!.records.$get(
      { param: { tableId: 'tasks' } },
      { init: { signal: reader.signal } }
    )
    spy.mockRestore()
    expect(seen).toEqual([reader.signal])
  })

  test('a factory client is not a thenable, so it can be returned from an async function', () => {
    expect((createRecordsClient(ORIGIN) as unknown as { then?: unknown }).then).toBeUndefined()
  })
})
