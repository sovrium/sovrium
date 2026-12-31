/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_CHAIN_WRITES,
  mailOriginColumns,
  mailOriginForChild,
  mailOriginFromRow,
  mailOriginOf,
  messageRunOf,
} from './mail-origin-service'

const mint = () => 'run-0'

describe('the mail mark of a run', () => {
  test('a run an email trigger starts is the root of a mark', () => {
    expect(mailOriginOf({ trigger: { type: 'email' } })).toEqual({ rootRunId: undefined })
    expect(mailOriginOf({ trigger: { type: 'webhook' } })).toBeUndefined()
  })

  test('a handed mark wins over the trigger', () => {
    expect(
      mailOriginOf({ mailOrigin: { rootRunId: 'root-1' }, trigger: { type: 'automation-call' } })
    ).toEqual({ rootRunId: 'root-1' })
  })

  test('a child names the root: the parent itself when the parent is the root', () => {
    expect(mailOriginForChild({ rootRunId: undefined }, 'run-1')).toEqual({ rootRunId: 'run-1' })
    expect(mailOriginForChild({ rootRunId: 'root-1' }, 'run-2')).toEqual({ rootRunId: 'root-1' })
    expect(mailOriginForChild(undefined, 'run-1')).toBeUndefined()
  })

  test('the mark is written to the run row and read back', () => {
    expect(mailOriginColumns(undefined, mint)).toEqual({})
    expect(mailOriginColumns({ rootRunId: undefined }, mint)).toEqual({
      origin: 'mail',
      id: 'run-0',
      rootRunId: 'run-0',
    })
    expect(mailOriginColumns({ rootRunId: 'root-1' }, mint)).toEqual({
      origin: 'mail',
      rootRunId: 'root-1',
    })
    expect(mailOriginFromRow({ origin: 'mail', rootRunId: null })).toEqual({ rootRunId: undefined })
    expect(mailOriginFromRow({ origin: null, rootRunId: null })).toBeUndefined()
  })
})

describe('the records the chain wrote, handed at a call', () => {
  test('a child carries its caller’s whole set, merged with what the caller inherited', () => {
    const parent = { rootRunId: 'root-1', writes: ['contracts\u00007'] }
    expect(
      mailOriginForChild(parent, 'run-2', {
        keys: ['contracts\u00007', 'people\u00003'],
        unknown: false,
      })
    ).toEqual({ rootRunId: 'root-1', writes: ['contracts\u00007', 'people\u00003'] })
    expect(mailOriginForChild(parent, 'run-2')).toEqual(parent)
  })

  test('past the bound, or once unknown, every record counts as written', () => {
    const many = Array.from({ length: MAX_CHAIN_WRITES + 1 }, (_, i) => `t\u0000${String(i)}`)
    expect(
      mailOriginForChild({ rootRunId: undefined }, 'run-1', { keys: many, unknown: false })
    ).toEqual({ rootRunId: 'run-1', writesUnknown: true })
    expect(
      mailOriginForChild({ rootRunId: 'r', writesUnknown: true }, 'run-3', {
        keys: [],
        unknown: true,
      })
    ).toEqual({ rootRunId: 'r', writesUnknown: true })
  })
})

describe('the run a message started, read from a run it led to', () => {
  const webhook = { type: 'webhook' }

  test('is the one the run names, whatever else it carries', () => {
    const row = { id: 'r3', messageRunId: 'r1', origin: 'mail', rootRunId: 'r2' }
    expect(messageRunOf(row, { type: 'email' })).toBe('r1')
  })

  test('is the root of its mail chain when the run names none', () => {
    const row = { id: 'r3', messageRunId: null, origin: 'mail', rootRunId: 'r2' }
    expect(messageRunOf(row, webhook)).toBe('r2')
  })

  test('is the run itself when it received the message, and none for any other run', () => {
    const row = { id: 'r3', messageRunId: null, origin: null, rootRunId: null }
    expect(messageRunOf(row, { type: 'email' })).toBe('r3')
    expect(messageRunOf(row, webhook)).toBeUndefined()
  })
})
