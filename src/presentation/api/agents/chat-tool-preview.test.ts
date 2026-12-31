/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  readerArguments,
  toolInputPreview,
  turnCallReader,
  type ReaderColumns,
} from './chat-tool-preview'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'

const readsNameOnly: ReaderColumns = () => new Set(['name'])
const nobodyToJudge: ReaderColumns = () => undefined

/** A condition on each field: one she reads, one she does not. */
const onName = { field: 'name', operator: 'equals', value: 'Théo' }
const onSalary = { field: 'salary', operator: 'equals', value: 58_317 }

describe('readerArguments', () => {
  test('narrows the values of a write to the fields the reader may read', () => {
    expect(
      readerArguments(
        'record.update',
        { table: 'employees', id: 7, fields: { name: 'Théo', salary: 58_317 } },
        readsNameOnly
      )
    ).toEqual({ table: 'employees', id: 7, fields: { name: 'Théo' } })
    expect(
      readerArguments('record.create', { table: 'employees', data: { salary: 1 } }, readsNameOnly)
    ).toEqual({ table: 'employees', data: {} })
  })

  test('narrows each row of a write of several', () => {
    expect(
      readerArguments(
        'record.create',
        { table: 'employees', data: [{ name: 'Théo', salary: 58_317 }, 'salary=58317'] },
        readsNameOnly
      )
    ).toEqual({ table: 'employees', data: [{ name: 'Théo' }] })
  })

  test('narrows the conditions of a record filter to the fields the reader may read', () => {
    const list = {
      table: 'employees',
      filter: { conditions: [onName, onSalary], match: 58_317 },
    }
    expect(readerArguments('record.list', list, readsNameOnly)).toEqual({
      table: 'employees',
      filter: { conditions: [onName] },
    })
    expect(
      readerArguments(
        'record.list',
        { table: 'employees', filter: 'salary = 58317' },
        readsNameOnly
      )
    ).toEqual({ table: 'employees' })
  })

  test('narrows the filters of a chat lookup, named after its table', () => {
    const lookup = { filters: [onName, onSalary], select: ['name'], limit: 5 }
    expect(readerArguments('query_employees', lookup, readsNameOnly)).toEqual({
      filters: [onName],
      select: ['name'],
      limit: 5,
    })
    expect(readerArguments('count_employees', lookup, nobodyToJudge)).toEqual({
      select: ['name'],
      limit: 5,
    })
  })

  test('never shows an argument a record action or a lookup does not read', () => {
    expect(
      readerArguments(
        'record.update',
        { table: 'employees', id: 7, where: { salary: 58_317 }, salary: 58_317 },
        readsNameOnly
      )
    ).toEqual({ table: 'employees', id: 7 })
    expect(
      readerArguments(
        'record.list',
        { table: 'employees', sort: [{ field: 'name', direction: 58_317 }] },
        readsNameOnly
      )
    ).toEqual({ table: 'employees' })
    expect(
      readerArguments('query_employees', { having: { salary: 58_317 } }, readsNameOnly)
    ).toEqual({})
  })

  test('leaves the values of a record out when nothing says what the reader may read', () => {
    expect(
      readerArguments(
        'record.list',
        { table: 'employees', fields: { salary: 58_317 }, filter: { conditions: [onName] } },
        nobodyToJudge
      )
    ).toEqual({ table: 'employees' })
    expect(
      readerArguments(
        'record.create',
        { fields: { salary: 58_317 }, data: { a: 1 } },
        readsNameOnly
      )
    ).toEqual({})
  })

  test('keeps the arguments that carry no record value', () => {
    const list = {
      table: 'employees',
      limit: 2,
      fields: ['name'],
      sort: [{ field: 'name', direction: 'desc' }],
    }
    expect(readerArguments('record.list', list, nobodyToJudge)).toEqual(list)
    const request = { method: 'GET', url: 'https://example.com/status' }
    expect(readerArguments('http.request', request, nobodyToJudge)).toEqual(request)
  })

  test('the input preview carries the same projection', () => {
    const args = {
      table: 'employees',
      fields: { name: 'Théo', salary: 58_317 },
      filter: { conditions: [onSalary] },
    }
    const shown = readerArguments('record.update', args, readsNameOnly)
    expect(JSON.parse(toolInputPreview(shown).text)).toEqual(shown)
    expect(toolInputPreview(shown).text).not.toContain('58317')
    expect(
      toolInputPreview(readerArguments('record.update', args, nobodyToJudge)).text
    ).not.toContain('58317')
  })
})

describe('turnCallReader', () => {
  const app = {
    name: 'staff-office',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'arrivals',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          { id: 2, name: 'door_code', type: 'single-line-text', writeOnly: true },
          { id: 3, name: 'vault_code', type: 'single-line-text', writeOnly: true },
        ],
        permissions: {
          read: 'authenticated',
          fields: [{ field: 'vault_code', write: ['admin'] }],
        },
      },
    ],
  } as unknown as App
  const agent = { name: 'desk', role: 'member' } as unknown as Agent
  const readAs = (role: string) =>
    turnCallReader({
      app,
      agent,
      caller: {
        userId: 'u1',
        grantOn: () => ({ role, effectiveRoles: [role], signedOut: false }),
      } as never,
    })
  const args = { table: 'arrivals', fields: { name: 'Inès', door_code: '4417', vault_code: '99' } }

  test('shows a write-only field she may set as three stars, and never names one she may not', () => {
    expect(readAs('member')('record.create', args)).toEqual({
      table: 'arrivals',
      fields: { name: 'Inès', door_code: '***' },
    })
    expect(readAs('admin')('record.create', args)).toEqual({
      table: 'arrivals',
      fields: { name: 'Inès', door_code: '***', vault_code: '***' },
    })
  })

  test('masks a chosen password for every reader, and leaves the rest of the call whole', () => {
    expect(
      readAs('admin')('auth.createUser', { email: 'lea@a.test', password: 'Lys-42!' })
    ).toEqual({ email: 'lea@a.test', password: '***' })
  })
})
