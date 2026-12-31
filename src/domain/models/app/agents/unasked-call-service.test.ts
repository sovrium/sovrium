/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  closedWhenUnasked,
  isAskedByPerson,
  isUnaskedCall,
  originAskedBy,
} from './unasked-call-service'
import type { ApprovalOrigin, StoredApproval } from './approval-record-service'

const waiting = (
  origin: ApprovalOrigin | undefined,
  requestedById: string | undefined
): StoredApproval => ({
  id: 'r1',
  agentName: 'desk',
  status: 'pending',
  actionPayload: { action: 'record.create', table: 'bonuses' },
  actionExecuted: false,
  executedAs: undefined,
  timeoutSeconds: 3600,
  escalated: false,
  escalatedTo: undefined,
  createdAtMs: 0,
  expiresAtMs: 1,
  requestedById,
  origin,
  execution: undefined,
  emptied: false,
})

describe('originAskedBy', () => {
  test('marks a chat call nobody signed in asked for, and only that one', () => {
    expect(originAskedBy({ kind: 'chat' }, undefined)).toEqual({ kind: 'chat', visitor: true })
    expect(originAskedBy({ kind: 'chat' }, 'u1')).toEqual({ kind: 'chat' })
    expect(originAskedBy({ kind: 'execute' }, undefined)).toEqual({ kind: 'execute' })
    expect(originAskedBy({ kind: 'schedule' }, undefined)).toEqual({ kind: 'schedule' })
  })
})

describe('isAskedByPerson', () => {
  test('is a chat and the execute endpoint, not what runs by itself', () => {
    const kinds = ['mail', 'automation', 'schedule', 'chat', 'execute'] as const
    expect(kinds.filter((kind) => isAskedByPerson({ kind }))).toEqual(['chat', 'execute'])
  })
})

describe('isUnaskedCall', () => {
  test('is a chat or execute call whose asker is no longer known', () => {
    expect(isUnaskedCall(waiting({ kind: 'chat' }, undefined))).toBe(true)
    expect(isUnaskedCall(waiting({ kind: 'execute' }, undefined))).toBe(true)
  })

  test('is a call that does not say where it came from, whoever is named on it', () => {
    expect(isUnaskedCall(waiting(undefined, undefined))).toBe(true)
    expect(isUnaskedCall(waiting(undefined, 'u1'))).toBe(true)
  })

  test('is not the call of a present person, of a visitor, or of what runs by itself', () => {
    expect(isUnaskedCall(waiting({ kind: 'chat' }, 'u1'))).toBe(false)
    expect(isUnaskedCall(waiting({ kind: 'chat', visitor: true }, undefined))).toBe(false)
    expect(isUnaskedCall(waiting({ kind: 'automation' }, undefined))).toBe(false)
    expect(isUnaskedCall(waiting({ kind: 'schedule' }, undefined))).toBe(false)
    expect(isUnaskedCall(waiting({ kind: 'mail' }, undefined))).toBe(false)
  })

  test('is not a call already closed: its row stays as it was decided', () => {
    expect(isUnaskedCall({ ...waiting({ kind: 'chat' }, undefined), status: 'approved' })).toBe(
      false
    )
  })
})

describe('closedWhenUnasked', () => {
  test('reads as a rejected request with nothing in it', () => {
    expect(closedWhenUnasked(waiting({ kind: 'execute' }, undefined))).toMatchObject({
      id: 'r1',
      status: 'rejected',
      actionPayload: {},
      emptied: true,
    })
  })

  test('leaves every other request as its row says', () => {
    const present = waiting({ kind: 'execute' }, 'u1')
    expect(closedWhenUnasked(present)).toBe(present)
  })
})
