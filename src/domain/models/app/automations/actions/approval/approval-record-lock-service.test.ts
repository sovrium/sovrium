/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { freezingTablesOf, isTemplated, lockingTablesOf } from './approval-record-lock-service'

const request = (record: Record<string, unknown>) => ({
  name: 'review',
  type: 'approval',
  operator: 'request',
  props: { approvers: 'all-admins', record },
})

describe('lockingTablesOf', () => {
  test('names the literal table of every locking request, each once', () => {
    const automations = [
      { name: 'a', actions: [request({ table: 'contracts', id: '1', lock: true })] },
      {
        name: 'b',
        actions: [
          {
            name: 'branch',
            type: 'flow',
            operator: 'path',
            props: {
              paths: [{ actions: [request({ table: 'contracts', id: '2', lock: true })] }],
            },
          },
          {
            name: 'each',
            type: 'flow',
            operator: 'loop',
            props: { actions: [request({ table: 'invoices', id: '3', lock: true })] },
          },
        ],
      },
    ]
    expect(lockingTablesOf(automations)).toEqual(['contracts', 'invoices'])
  })

  test('names no table for a request that does not lock, or names its table as a template', () => {
    const automations = [
      {
        name: 'a',
        actions: [
          request({ table: 'contracts', id: '1' }),
          request({ table: 'notes', id: '1', lock: false }),
          request({ table: '{{trigger.data.table}}', id: '1', lock: true }),
        ],
      },
    ]
    expect(lockingTablesOf(automations)).toEqual([])
    expect(lockingTablesOf(undefined)).toEqual([])
  })

  test('isTemplated reads the template braces', () => {
    expect(isTemplated('{{trigger.data.table}}')).toBe(true)
    expect(isTemplated('contracts')).toBe(false)
  })
})

const tablesRequest = (tables: Record<string, unknown>) => ({
  name: 'review',
  type: 'approval',
  operator: 'request',
  props: { approvers: 'all-admins', tables },
})

describe('freezingTablesOf', () => {
  test('names the literal tables of every locking table request, each once, nested included', () => {
    const automations = [
      { name: 'a', actions: [tablesRequest({ names: ['lines', 'totals'], lock: true })] },
      {
        name: 'b',
        actions: [
          {
            name: 'each',
            type: 'flow',
            operator: 'loop',
            props: { actions: [tablesRequest({ names: ['totals', 'claims'], lock: true })] },
          },
        ],
      },
    ]
    expect(freezingTablesOf(automations)).toEqual(['lines', 'totals', 'claims'])
  })

  test('skips a request that does not lock, a templated name and record locks', () => {
    const automations = [
      {
        name: 'a',
        actions: [
          tablesRequest({ names: ['lines'] }),
          tablesRequest({ names: ['{{trigger.data.sheet}}'], lock: true }),
          request({ table: 'contracts', id: '1', lock: true }),
        ],
      },
    ]
    expect(freezingTablesOf(automations)).toEqual([])
  })
})
