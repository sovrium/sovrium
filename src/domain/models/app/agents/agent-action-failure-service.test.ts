/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { agentActionFailureText } from './agent-action-failure-service'

describe('agentActionFailureText', () => {
  test('names the action and its table', () => {
    expect(agentActionFailureText({ action: 'record.create', table: 'employees' })).toBe(
      'Error: The action "record.create" on the table "employees" did not complete.'
    )
  })

  test('names the action alone when the call named no table', () => {
    expect(agentActionFailureText({ action: 'http.request' })).toBe(
      'Error: The action "http.request" did not complete.'
    )
  })

  test('names the column the database refused', () => {
    expect(
      agentActionFailureText({
        action: 'record.update',
        table: 'employees',
        refusedWrite: { unique: false, column: 'hired_on' },
      })
    ).toBe(
      'Error: The action "record.update" on the table "employees" did not complete: the field "hired_on" cannot hold the value given.'
    )
  })

  test('a value already taken reads exactly like a refusal pinned on no column', () => {
    const unattributed = agentActionFailureText({
      action: 'record.create',
      table: 'employees',
      refusedWrite: { unique: false },
    })
    const taken = agentActionFailureText({
      action: 'record.create',
      table: 'employees',
      refusedWrite: { unique: true, column: 'badge' },
    })
    expect(taken).toBe(unattributed)
    expect(taken).not.toContain('badge')
    expect(taken).not.toMatch(/unique|duplicate|already|taken/i)
  })

  test('a taken value the reader reads on every holder names its field, never the value', () => {
    expect(
      agentActionFailureText({
        action: 'record.create',
        table: 'employees',
        refusedWrite: { unique: true, column: 'badge', holderReadable: true },
      })
    ).toBe(
      'Error: The action "record.create" on the table "employees" did not complete: the value given for the field "badge" is already taken.'
    )
    expect(
      agentActionFailureText({
        action: 'record.create',
        table: 'employees',
        refusedWrite: { unique: true, holderReadable: true },
      })
    ).toBe('Error: The action "record.create" on the table "employees" did not complete.')
  })

  test('says how a request did not succeed, holding no value', () => {
    expect(
      agentActionFailureText({
        action: 'http.request',
        requestFailure: { kind: 'http', status: 404 },
      })
    ).toBe('Error: The action "http.request" did not complete: the server answered with HTTP 404.')
    expect(
      agentActionFailureText({ action: 'http.request', requestFailure: { kind: 'timeout' } })
    ).toBe('Error: The action "http.request" did not complete: the request timed out.')
    expect(
      agentActionFailureText({ action: 'http.request', requestFailure: { kind: 'blocked' } })
    ).toBe(
      'Error: The action "http.request" did not complete: the address is not one this server may reach.'
    )
  })

  test('says nothing of a status that is not one', () => {
    expect(
      agentActionFailureText({
        action: 'http.request',
        requestFailure: { kind: 'http', status: 58_317 },
      })
    ).toBe('Error: The action "http.request" did not complete.')
  })

  test('hands on the reason the engine wrote itself for an action it did not run', () => {
    const explanation = 'the action "state.set" is only available when an automation runs the agent'
    expect(
      agentActionFailureText({ action: 'state.set', explanation, refusedWrite: { unique: false } })
    ).toBe(`Error: ${explanation}`)
  })
})
