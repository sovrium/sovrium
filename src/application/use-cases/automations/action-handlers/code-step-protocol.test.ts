/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { failedCallError } from './call-rejection'
import {
  actionResult,
  contextCloneRefusal,
  decodeFromWorker,
  timeoutMessage,
} from './code-step-protocol'

const data = (inputData: Record<string, unknown>) => ({
  inputData,
  env: { API_URL: 'https://api.example' },
  run: { attempt: 1 },
})

describe('decodeFromWorker', () => {
  test('reads an action call to a template and to a native action', () => {
    expect(
      decodeFromWorker({ type: 'action', id: 'a1', target: { kind: 'ref', name: 'notify' } })
    ).toEqual({
      type: 'action',
      id: 'a1',
      target: { kind: 'ref', name: 'notify' },
      props: undefined,
    })
    expect(
      decodeFromWorker({
        type: 'action',
        id: 'a2',
        target: { kind: 'native', type: 'record', operator: 'create' },
        props: { table: 'notes' },
      })
    ).toEqual({
      type: 'action',
      id: 'a2',
      target: { kind: 'native', type: 'record', operator: 'create' },
      props: { table: 'notes' },
    })
  })

  test('ignores a message whose type or level is not text', () => {
    const messages = [
      { type: ['done'], ok: true },
      { type: ['log'], level: 'info', args: [] },
      { type: 'log', level: ['info'], args: [] },
      { type: 'console', level: ['warn'], text: 'careful' },
    ]
    expect(messages.map(decodeFromWorker)).toEqual(messages.map(() => undefined))
  })

  test('reads log, console and done messages', () => {
    expect(decodeFromWorker({ type: 'log', level: 'info', args: ['hello'] })).toEqual({
      type: 'log',
      level: 'info',
      args: ['hello'],
    })
    expect(decodeFromWorker({ type: 'console', level: 'warn', text: 'careful' })).toEqual({
      type: 'console',
      level: 'warn',
      text: 'careful',
    })
    expect(decodeFromWorker({ type: 'done', ok: true, output: { total: 3 } })).toEqual({
      type: 'done',
      ok: true,
      output: { total: 3 },
    })
    expect(decodeFromWorker({ type: 'done', ok: false, error: 'boom\n  at execute' })).toEqual({
      type: 'done',
      ok: false,
      error: 'boom\n  at execute',
    })
  })

  test('reads which call ended the step, as text only', () => {
    const done = { type: 'done', ok: false, error: 'refused' } as const
    expect(decodeFromWorker({ ...done, failedCall: 'a1' })).toEqual({ ...done, failedCall: 'a1' })
    expect(decodeFromWorker({ ...done, failedCall: { id: 'a1' } })).toEqual(done)
  })

  test('reads the detail of an error the script never handled, as texts', () => {
    const done = { type: 'done', ok: false, error: 'closed' } as const
    const nested = Array.from({ length: 200_000 }).reduce<unknown>((inner) => [inner], 'deep')
    expect(decodeFromWorker({ ...done, unhandled: ['Error: closed', nested, 7] })).toEqual({
      ...done,
      unhandled: ['Error: closed'],
    })
    expect(decodeFromWorker({ ...done, unhandled: 'Error: closed' })).toEqual(done)
  })

  test('ignores anything that is not one of the shapes', () => {
    expect(decodeFromWorker(undefined)).toBeUndefined()
    expect(decodeFromWorker('done')).toBeUndefined()
    expect(decodeFromWorker({ type: 'exit' })).toBeUndefined()
    expect(
      decodeFromWorker({ type: 'action', id: 7, target: { kind: 'ref', name: 'a' } })
    ).toBeUndefined()
    expect(
      decodeFromWorker({ type: 'action', id: 'a1', target: { kind: 'shell' } })
    ).toBeUndefined()
    expect(decodeFromWorker({ type: 'log', level: 'trace', args: [] })).toBeUndefined()
    expect(decodeFromWorker({ type: 'done' })).toBeUndefined()
  })
})

describe('actionResult', () => {
  test('answers an action with its value, or with the error message only', () => {
    expect(actionResult('a7', { ok: true, value: { id: 1 } })).toEqual({
      type: 'action-result',
      id: 'a7',
      ok: true,
      value: { id: 1 },
    })
    expect(actionResult('a8', { ok: false, error: new Error('Resource not found') })).toEqual({
      type: 'action-result',
      id: 'a8',
      ok: false,
      error: 'Resource not found',
    })
  })

  test('carries the fields of a failed request beside its message', () => {
    const error = Object.assign(new Error('HTTP 429 rate_limited'), {
      code: 'http-error',
      status: 429,
      headers: { 'retry-after': '120' },
    })
    expect(actionResult('a9', { ok: false, error })).toEqual({
      type: 'action-result',
      id: 'a9',
      ok: false,
      error: 'HTTP 429 rate_limited',
      rejection: { code: 'http-error', status: 429, headers: { 'retry-after': '120' } },
    })
  })

  test('answers a write refused for a taken value with its message alone', () => {
    const error = failedCallError({ error: 'badge taken', refusedWrite: { unique: true } }, 'call')
    expect(actionResult('a10', { ok: false, error })).toEqual({
      type: 'action-result',
      id: 'a10',
      ok: false,
      error: 'badge taken',
    })
  })
})

describe('contextCloneRefusal', () => {
  test('accepts plain data, dates and nested lists', () => {
    expect(
      contextCloneRefusal(
        data({ name: 'Léa', total: 3, ok: true, none: null, at: new Date(0), rows: [{ a: 1 }] })
      )
    ).toBeUndefined()
  })

  test('names the path and the kind of a value that cannot be copied, never its content', () => {
    expect(contextCloneRefusal(data({ callback: () => 'secret' }))).toBe(
      'code action context: inputData.callback cannot be passed to the code step (function)'
    )
    class Account {
      greet(): string {
        return 'hi'
      }
    }
    expect(contextCloneRefusal(data({ nested: { owner: new Account() } }))).toBe(
      'code action context: inputData.nested.owner cannot be passed to the code step (Account)'
    )
  })
})

test('timeoutMessage keeps the wording runs already show', () => {
  expect(timeoutMessage(2000)).toBe('code action exceeded timeout of 2000ms')
})
