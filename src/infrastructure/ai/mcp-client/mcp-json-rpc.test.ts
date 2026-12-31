/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  createEventStreamReader,
  initializeParams,
  readRpcResponse,
  readServerRequest,
  readToolCallResult,
  readToolsPage,
} from './mcp-json-rpc'

describe('readRpcResponse', () => {
  test('reads a JSON answer', () => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 3, result: { ok: 1 } })
    expect(readRpcResponse('application/json', body, 3)).toEqual({
      kind: 'result',
      result: { ok: 1 },
    })
  })

  test('finds the response with its id in an event stream, past server notifications', () => {
    const body = [
      'event: message',
      'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{}}',
      '',
      'data: {"jsonrpc":"2.0","id":7,',
      'data: "result":{"tools":[]}}',
      '',
      '',
    ].join('\r\n')
    expect(readRpcResponse('text/event-stream; charset=utf-8', body, 7)).toEqual({
      kind: 'result',
      result: { tools: [] },
    })
  })

  test('reports a JSON-RPC error, and a body that is not JSON-RPC', () => {
    const error = JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'nope' } })
    expect(readRpcResponse('application/json', error, 1)).toEqual({
      kind: 'error',
      message: 'the server answered a JSON-RPC error: nope',
    })
    expect(readRpcResponse('text/html', '<html>', 1).kind).toBe('malformed')
    expect(readRpcResponse('application/json', '{"jsonrpc":', 1).kind).toBe('malformed')
    expect(readRpcResponse('text/event-stream', 'data: {oops\n\n', 1).kind).toBe('malformed')
    const otherId = JSON.stringify({ jsonrpc: '2.0', id: 2, result: {} })
    expect(readRpcResponse('application/json', otherId, 1).kind).toBe('malformed')
  })
})

describe('readToolsPage', () => {
  test('reads tools verbatim, read-only only when annotated so', () => {
    const page = readToolsPage({
      tools: [
        {
          name: 'lookup',
          description: 'Look up',
          inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
          annotations: { readOnlyHint: true },
        },
        { name: 'write', inputSchema: { type: 'object' }, annotations: { readOnlyHint: 'yes' } },
        { name: '' },
        'garbage',
      ],
      nextCursor: 'page-2',
    })
    expect(page.nextCursor).toBe('page-2')
    expect(page.tools).toEqual([
      {
        name: 'lookup',
        description: 'Look up',
        inputSchema: { type: 'object', properties: { id: { type: 'string' } } },
        readOnly: true,
      },
      { name: 'write', description: '', inputSchema: { type: 'object' }, readOnly: false },
    ])
  })
})

describe('readToolCallResult', () => {
  test('joins text parts and names the others', () => {
    expect(
      readToolCallResult({
        content: [
          { type: 'text', text: 'one' },
          { type: 'image', data: 'x' },
          { type: 'text', text: 'two' },
        ],
        isError: true,
      })
    ).toEqual({ text: 'one\n[image content omitted]\ntwo', isError: true })
  })

  test('falls back to structured content', () => {
    expect(readToolCallResult({ structuredContent: { a: 1 } })).toEqual({
      text: '{"a":1}',
      isError: false,
    })
  })
})

describe('createEventStreamReader', () => {
  test('yields each event once complete, across chunks', () => {
    const reader = createEventStreamReader()
    expect(reader.feed('data: {"id":1,')).toEqual([])
    expect(reader.feed('"method":"ping"}\r\n\r\ndata: {"id"')).toEqual([{ id: 1, method: 'ping' }])
    expect(reader.feed(':2}\n\n')).toEqual([{ id: 2 }])
    expect(reader.end()).toEqual([])
  })

  test('reads an unterminated last event at the end', () => {
    const reader = createEventStreamReader()
    expect(reader.feed('data: {"id":3}')).toEqual([])
    expect(reader.end()).toEqual([{ id: 3 }])
  })

  test('a CRLF split across two chunks is one line break, not an event boundary', () => {
    const reader = createEventStreamReader()
    expect(reader.feed('data: {"id":\r')).toEqual([])
    expect(reader.feed('\ndata: 4}\r\n\r')).toEqual([])
    expect(reader.feed('\n')).toEqual([{ id: 4 }])
  })

  test('an event boundary split across two chunks ends the event', () => {
    const reader = createEventStreamReader()
    expect(reader.feed('data: {"id":5}\n')).toEqual([])
    expect(reader.feed('\ndata: {"id":6}')).toEqual([{ id: 5 }])
    expect(reader.end()).toEqual([{ id: 6 }])
  })

  test('stays linear when one event arrives in many tiny chunks', () => {
    const reader = createEventStreamReader()
    const piece = 'x'.repeat(64)
    const started = performance.now()
    reader.feed('data: "')
    for (let index = 0; index < 32_768; index += 1) reader.feed(piece)
    expect(reader.feed('"\n\n')).toHaveLength(1)
    // Quadratic, these 2 MB would take tens of seconds; linear, a few
    // milliseconds.
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

describe('readServerRequest', () => {
  test('reads a request the server sent: an id and a method', () => {
    expect(
      readServerRequest({
        jsonrpc: '2.0',
        id: 'e-1',
        method: 'elicitation/create',
        params: { a: 1 },
      })
    ).toEqual({ id: 'e-1', method: 'elicitation/create', params: { a: 1 } })
  })

  test('a notification or a response is not a request', () => {
    expect(readServerRequest({ jsonrpc: '2.0', method: 'notifications/progress' })).toBeUndefined()
    expect(readServerRequest({ jsonrpc: '2.0', id: 1, result: {} })).toBeUndefined()
  })
})

describe('initializeParams', () => {
  test('declares elicitation in form mode only when asked', () => {
    expect(initializeParams({ elicitation: true })['capabilities']).toEqual({
      elicitation: { form: {} },
    })
    expect(initializeParams()['capabilities']).toEqual({})
  })
})
