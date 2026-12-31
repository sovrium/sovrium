/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { rowAsReaderReads } from '@/domain/models/app/tables/row-read-admission-service'
import {
  CONTROL_ID_KEY,
  CONTROL_TABLE_KEY,
  controlStateOn,
  disabledControlIds,
  findTableControl,
  hiddenControlIds,
  sheetPressInput,
  stampControlIds,
  tableControls,
  withDeclaredControlIds,
} from './record-control-service'
import type { App } from '@/domain/models/app'

const callAction = {
  label: 'Request a call',
  visibleWhen: { field: 'status', eq: 'active' },
  disabledWhen: { field: 'credit_balance', lt: 1 },
  disabledReason: 'This project has no credit left.',
  action: { type: 'automation', name: 'request-call' },
}

const projectsGrid = {
  type: 'table',
  dataSource: { table: 'projects' },
  columns: [
    { field: 'name' },
    {
      type: 'actions',
      actions: [{ label: 'Open', action: { type: 'navigate', path: '/x' } }, callAction],
    },
  ],
}

const bookButton = {
  type: 'button',
  label: 'Book a sprint',
  disabledWhen: { field: 'credit_balance', lt: 8 },
  action: { type: 'navigate', path: '/sprint' },
}

const projectPage = {
  name: 'project',
  components: [
    projectsGrid,
    {
      type: 'container',
      dataSource: { table: 'projects', mode: 'single' },
      children: [bookButton],
    },
    { type: 'button', label: 'Toolbar', disabledWhen: { field: 'x', eq: 1 } },
  ],
}

const app = {
  tables: [
    {
      name: 'projects',
      fields: [
        { name: 'name', type: 'single-line-text' },
        {
          name: 'start_sprint',
          type: 'button',
          action: 'automation',
          automation: 'start-sprint',
          disabledWhen: { field: 'credit_balance', lt: 8 },
        },
        { name: 'open_site', type: 'button', action: 'url', url: 'https://example.com' },
      ],
    },
  ],
  pages: [{ name: 'home', components: [] }, projectPage],
}

describe('tableControls', () => {
  test('lists the button fields, then the conditioned row actions and record-bound buttons, by id', () => {
    const controls = tableControls(app, 'projects')
    expect(controls.map((control) => control.id)).toEqual([
      'field:start_sprint',
      'projects:1:0',
      'projects:1:1',
    ])
    expect(controls[1]).toMatchObject({
      automation: 'request-call',
      disabledReason: callAction.disabledReason,
    })
    expect(controls[2]).toMatchObject({
      automation: undefined,
      disabledWhen: bookButton.disabledWhen,
    })
  })

  test('leaves out an unconditioned action, a button with no record binding and another table', () => {
    expect(tableControls(app, 'projects').some((control) => control.id.endsWith(':2'))).toBe(false)
    expect(tableControls(app, 'clients')).toEqual([])
  })

  test('finds a control by id, and nothing for an id the config never drew', () => {
    expect(findTableControl(app, 'projects', 'projects:1:0')?.automation).toBe('request-call')
    expect(findTableControl(app, 'projects', 'field:no_such_button')).toBeUndefined()
  })
})

describe('stampControlIds', () => {
  test('stamps each conditioned control with the id and table the server reads off the config', () => {
    const stamped = stampControlIds(projectPage, 1) as typeof projectPage
    const grid = stamped.components[0] as typeof projectsGrid
    const [, actions] = grid.columns as [unknown, { actions: Record<string, unknown>[] }]
    expect(actions.actions[0]?.[CONTROL_ID_KEY]).toBeUndefined()
    expect(actions.actions[1]?.[CONTROL_ID_KEY]).toBe('projects:1:0')
    const container = stamped.components[1] as { children: Record<string, unknown>[] }
    expect(container.children[0]?.[CONTROL_ID_KEY]).toBe('projects:1:1')
    expect(container.children[0]?.[CONTROL_TABLE_KEY]).toBe('projects')
  })

  test('returns a page with nothing to stamp as is', () => {
    const page = { name: 'home', components: [{ type: 'text', content: 'Hello' }] }
    expect(stampControlIds(page, 0)).toBe(page)
  })

  test('stamps a matched page only when it is one of the declared pages', () => {
    const found = withDeclaredControlIds(app.pages, { page: projectPage, params: {} })
    expect(found?.page).not.toBe(projectPage)
    const synthesised = { page: { ...projectPage } }
    expect(withDeclaredControlIds(app.pages, synthesised)).toBe(synthesised)
    expect(withDeclaredControlIds(app.pages, undefined)).toBeUndefined()
  })
})

describe('controlStateOn and disabledControlIds', () => {
  const [, call] = tableControls(app, 'projects')

  test('hides a control whose visibleWhen fails, disables one whose disabledWhen holds', () => {
    expect(controlStateOn(call!, { status: 'archived', credit_balance: 0 })).toBe('hidden')
    expect(controlStateOn(call!, { status: 'active', credit_balance: 0 })).toBe('disabled')
    expect(controlStateOn(call!, { status: 'active', credit_balance: 5 })).toBe('enabled')
  })

  test('never disables a control with no disabledWhen', () => {
    const plain = { ...call!, visibleWhen: undefined, disabledWhen: undefined }
    expect(controlStateOn(plain, {})).toBe('enabled')
    expect(disabledControlIds([plain], {})).toEqual([])
  })

  test('lists the ids disabled on a row, judged on the whole row', () => {
    const controls = tableControls(app, 'projects')
    expect(disabledControlIds(controls, { status: 'active', credit_balance: 3 })).toEqual([
      'field:start_sprint',
      'projects:1:1',
    ])
    expect(disabledControlIds(controls, { status: 'active', credit_balance: 12 })).toEqual([])
  })
})

describe('a record sheet footer action that runs an automation', () => {
  const ticketSheet = {
    type: 'sheet',
    id: 'ticket',
    dataSource: { table: 'tickets' },
    actions: [
      { label: 'Close', action: { type: 'fetch', url: '/x' } },
      {
        label: 'Escalate',
        visibleWhen: { field: 'priority', eq: 'urgent' },
        action: {
          type: 'automation',
          name: 'escalate',
          inputData: {
            ticket: '$record.id',
            note: 'escalated $record.subject',
            tags: '$record.tags',
          },
        },
      },
    ],
  }
  const app = { pages: [{ name: 'tickets', path: '/tickets', components: [ticketSheet] }] }

  test('is a judged control of the sheet table, with or without a condition, and the stamp reaches it', () => {
    const [control] = tableControls(app, 'tickets')
    expect(control?.automation).toBe('escalate')
    expect(control?.visibleWhen).toEqual({ field: 'priority', eq: 'urgent' })
    const stamped = stampControlIds(app.pages[0], 0) as {
      readonly components: readonly { readonly actions: readonly Record<string, unknown>[] }[]
    }
    const escalate = stamped.components[0]?.actions[1]
    expect(escalate?.[CONTROL_ID_KEY]).toBe(control?.id)
    expect(escalate?.[CONTROL_TABLE_KEY]).toBe('tickets')
    expect(stamped.components[0]?.actions[0]?.[CONTROL_ID_KEY]).toBeUndefined()
  })

  test('its condition hides it on a record it excludes', () => {
    const control = findTableControl(app, 'tickets', tableControls(app, 'tickets')[0]!.id)!
    expect(controlStateOn(control, { id: 1, priority: 'low' })).toBe('hidden')
    expect(controlStateOn(control, { id: 1, priority: 'urgent' })).toBe('enabled')
  })

  test('its input is filled from the record the server read, never from the press', () => {
    const control = tableControls(app, 'tickets')[0]!
    expect(
      sheetPressInput(control, { id: 7, subject: 'Printer jam', tags: ['hardware', 'floor-2'] })
    ).toEqual({ ticket: '7', note: 'escalated Printer jam', tags: ['hardware', 'floor-2'] })
  })
})

describe('hiddenControlIds — judged on the record as its reader reads it', () => {
  const escalate = {
    label: 'Escalate',
    visibleWhen: { field: 'priority', eq: 'urgent' },
    action: { type: 'fetch', method: 'PATCH', url: '/api/tables/tickets/records/$record.id' },
  }
  const app = {
    pages: [
      {
        name: 'tickets',
        path: '/tickets',
        components: [{ type: 'sheet', dataSource: { table: 'tickets' }, actions: [escalate] }],
      },
    ],
  }
  const controls = tableControls(app, 'tickets')

  test('a conditioned sheet action of any kind is a judged control', () => {
    expect(controls).toHaveLength(1)
  })

  test('lists the action where its condition fails on the readable record, by id only', () => {
    const [control] = controls
    expect(hiddenControlIds(controls, { id: 2, priority: 'normal' })).toEqual([control!.id])
    expect(hiddenControlIds(controls, { id: 1, priority: 'urgent' })).toEqual([])
  })

  test('lists it on every record whose reader is not given the field, whatever the operator', () => {
    for (const visibleWhen of [
      { field: 'priority', eq: 'urgent' },
      { field: 'priority', isEmpty: true },
      { field: 'priority', neq: 'urgent' },
      { field: 'priority', notIn: ['urgent'] },
    ]) {
      const grid = {
        type: 'table',
        dataSource: { table: 'tickets' },
        columns: [
          {
            type: 'actions',
            actions: [{ ...escalate, visibleWhen, action: { type: 'automation', name: 'e' } }],
          },
        ],
      }
      const rowControls = tableControls(
        { pages: [{ name: 'g', path: '/g', components: [grid] }] },
        'tickets'
      )
      expect(hiddenControlIds(rowControls, { id: 1, subject: 'Printer jam' })).toEqual([
        rowControls[0]!.id,
      ])
    }
  })
})

describe('a press judged on the row the presser reads (`rowAsReaderReads`)', () => {
  const fields = ['name', 'credit_balance', 'status']
  const portal = (statusReadBy: readonly string[]) =>
    ({
      name: 'client-portal',
      auth: {
        strategies: [{ type: 'emailAndPassword' }],
        roles: [{ name: 'client', level: 15 }],
        scopeTables: ['projects'],
      },
      tables: [
        {
          id: 1,
          name: 'projects',
          fields: fields.map((name, index) => ({ id: index + 1, name, type: 'single-line-text' })),
          permissions: {
            read: ['admin', 'member'],
            fields: fields.map((field) => ({
              field,
              read: field === 'status' ? [...statusReadBy] : ['admin', 'client'],
            })),
          },
        },
      ],
      pages: [
        {
          name: 'projects',
          path: '/projects',
          components: [
            { ...projectsGrid },
            { type: 'sheet', dataSource: { table: 'projects' }, actions: [callAction] },
          ],
        },
      ],
    }) as unknown as App
  const member = { role: 'member', groups: [] }
  const granted = new Map([['7', ['client']]])
  const readAs = (app: App, record: Readonly<Record<string, unknown>>) =>
    rowAsReaderReads({ app, tableName: 'projects', record, caller: member, grants: granted })

  test('the scope-table member is offered both controls on her granted record', () => {
    const app = portal(['admin', 'client'])
    const controls = tableControls(app, 'projects').filter((c) => c.visibleWhen)
    expect(controls).toHaveLength(2)
    const record = { id: 7, name: 'Atlas', credit_balance: '4', status: 'active' }
    expect(hiddenControlIds(controls, readAs(app, record))).toEqual([])
  })

  test('a visibleWhen on a field hidden from her refuses the row action and the sheet control, whatever is stored', () => {
    const app = portal(['admin'])
    const controls = tableControls(app, 'projects').filter((c) => c.visibleWhen)
    for (const status of ['active', 'paused', '', null]) {
      const record = { id: 7, name: 'Atlas', credit_balance: '4', status }
      expect(hiddenControlIds(controls, readAs(app, record))).toEqual(controls.map((c) => c.id))
    }
  })
})
