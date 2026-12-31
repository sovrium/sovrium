/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  withOfferedRowActions,
  withoutActionsOnUnreadableFields,
  withoutRefusedWrites,
} from './drawer-action-access'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

const close = { label: 'Close ticket', action: { type: 'fetch' } }
const escalate = {
  label: 'Escalate',
  visibleWhen: { field: 'priority', eq: 'urgent' },
  action: { type: 'fetch' },
}
const reopen = {
  label: 'Reopen',
  visibleWhen: { field: 'status', eq: 'closed' },
  action: { type: 'fetch' },
}

describe('withoutActionsOnUnreadableFields', () => {
  test('leaves out an action whose condition reads a field the reader may not read', () => {
    const access = { unreadable: ['priority'], unwritable: [] }
    expect(withoutActionsOnUnreadableFields([close, escalate, reopen], access)).toEqual([
      close,
      reopen,
    ])
  })

  test('keeps every action for a reader who may read every field', () => {
    expect(withoutActionsOnUnreadableFields([close, escalate], undefined)).toEqual([
      close,
      escalate,
    ])
  })
})

describe('withOfferedRowActions', () => {
  const subject = { field: 'subject' }
  const columns = [subject, { type: 'actions', actions: [close, escalate, reopen] }]

  test('leaves out a row action whose condition reads a field the reader may not read', () => {
    expect(withOfferedRowActions(columns, { unreadable: ['priority'] })).toEqual([
      subject,
      { type: 'actions', actions: [close, reopen] },
    ])
  })

  test('leaves out the column left with no action', () => {
    const urgent = { type: 'actions', label: 'Urgent', actions: [escalate] }
    expect(withOfferedRowActions([subject, urgent], { unreadable: ['priority'] })).toEqual([
      subject,
    ] as unknown as (typeof urgent)[])
  })

  test('returns the same columns when every action is offered', () => {
    expect(withOfferedRowActions(columns, { unreadable: ['owner'] })).toBe(columns)
    expect(withOfferedRowActions(undefined, { unreadable: ['owner'] })).toBeUndefined()
  })
})

const ticketsApp = (permissions: object, auth?: object) =>
  ({
    name: 'helpdesk',
    ...(auth === undefined ? {} : { auth }),
    tables: [{ id: 1, name: 'tickets', fields: [], permissions }],
  }) as unknown as App

const crud = (operation: string, table = 'tickets') => ({
  label: operation,
  action: { type: 'crud', operation, table },
})
const sheet = (...actions: readonly object[]) =>
  ({ type: 'sheet', dataSource: { table: 'tickets' }, actions }) as unknown as Component
const labelsFor = (app: App, role: string | undefined, component: Component) => {
  const session = role === undefined ? undefined : { userId: 'u1', role }
  const { actions } = withoutRefusedWrites(component, { app, session }) as unknown as {
    readonly actions: ReadonlyArray<{ readonly label: string }>
  }
  return actions.map((action) => action.label)
}

describe('withoutRefusedWrites', () => {
  const auth = { strategies: [{ type: 'emailAndPassword' }] }
  const app = ticketsApp({ read: 'all', update: ['admin', 'member'], delete: ['admin'] }, auth)
  const all = sheet(close, crud('update'), crud('delete'))

  test('offers a crud write only to a reader the table admits', () => {
    expect(labelsFor(app, 'admin', all)).toEqual(['Close ticket', 'update', 'delete'])
    expect(labelsFor(app, 'member', all)).toEqual(['Close ticket', 'update'])
    expect(labelsFor(app, 'viewer', all)).toEqual(['Close ticket'])
    expect(labelsFor(app, undefined, all)).toEqual(['Close ticket'])
  })

  test('judges a reader of an app with no sign-in by what the table opens to everyone', () => {
    const open = ticketsApp({ read: 'all', update: 'all' })
    expect(labelsFor(open, undefined, all)).toEqual(['Close ticket', 'update'])
  })

  test('leaves the actions of any other component, and those on an unknown table, alone', () => {
    const other = { ...all, type: 'container' } as unknown as Component
    expect(withoutRefusedWrites(other, { app, session: undefined })).toBe(other)
    expect(labelsFor(app, 'viewer', sheet(crud('delete', 'archive')))).toEqual(['delete'])
  })
})
