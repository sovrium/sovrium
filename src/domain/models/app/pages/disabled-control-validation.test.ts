/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateDisabledControls } from './disabled-control-validation'

const condition = { field: 'credit_balance', lt: 8 }
const bookButton = {
  type: 'button',
  label: 'Book',
  disabledWhen: condition,
  disabledReason: 'Needs 8 credits.',
}
const recordPage = (children: readonly unknown[]) => ({
  name: 'project',
  components: [{ type: 'container', dataSource: { table: 'projects', mode: 'single' }, children }],
})

describe('validateDisabledControls', () => {
  test('accepts a record-bound button disabled by its record, with its reason', () => {
    expect(validateDisabledControls({ pages: [recordPage([bookButton])] })).toBe(true)
  })

  test('refuses a button disabledWhen with no record-binding ancestor', () => {
    const result = validateDisabledControls({ pages: [{ name: 'home', components: [bookButton] }] })
    expect(result).toMatch(
      /page 'home' declares disabledWhen on a "button" component with no record-binding ancestor/
    )
  })

  test('accepts a button bound by its page-level dataSource', () => {
    const page = {
      name: 'project',
      dataSource: { table: 'projects', mode: 'single' },
      components: [bookButton],
    }
    expect(validateDisabledControls({ pages: [page] })).toBe(true)
  })

  test('refuses a disabledReason with no disabledWhen on a button and on a row action', () => {
    const reasonOnly = { type: 'button', label: 'Book', disabledReason: 'Needs 8 credits.' }
    expect(validateDisabledControls({ pages: [recordPage([reasonOnly])] })).toMatch(
      /disabledReason with no disabledWhen/
    )
    const grid = {
      type: 'table',
      dataSource: { table: 'projects' },
      columns: [{ type: 'actions', actions: [{ label: 'Call', disabledReason: 'No credit.' }] }],
    }
    expect(validateDisabledControls({ pages: [{ name: 'projects', components: [grid] }] })).toMatch(
      /disabledReason with no disabledWhen/
    )
  })

  test('refuses a button disabledWhen whose record is not a declared table row', () => {
    const systemRows = {
      type: 'container',
      dataSource: { system: { endpoint: '/api/admin/roles', rowsKey: 'roles', idKey: 'name' } },
      children: [bookButton],
    }
    expect(
      validateDisabledControls({ pages: [{ name: 'roles', components: [systemRows] }] })
    ).toMatch(
      /page 'roles' declares disabledWhen on a "button" component whose record is not read from a declared table/
    )
    const collection = { name: 'post', collection: { table: 'posts', slugField: 'slug' } }
    expect(
      validateDisabledControls({ pages: [{ ...collection, components: [bookButton] }] })
    ).toMatch(/whose record is not read from a declared table/)
  })

  test('refuses a row action disabledWhen on a table whose rows are not a declared table', () => {
    const grid = {
      type: 'table',
      dataSource: { system: { endpoint: '/api/admin/roles', rowsKey: 'roles', idKey: 'name' } },
      columns: [{ type: 'actions', actions: [{ label: 'Call', disabledWhen: condition }] }],
    }
    expect(validateDisabledControls({ pages: [{ name: 'roles', components: [grid] }] })).toMatch(
      /disabledWhen on a table row action whose record is not read from a declared table/
    )
  })

  test('refuses a disabledWhen in the page layout, where controls are not judged', () => {
    const page = {
      ...recordPage([]),
      layout: { footer: { children: [recordPage([bookButton]).components[0]] } },
    }
    expect(validateDisabledControls({ pages: [page] })).toMatch(/not its layout/)
  })

  test('refuses a disabledWhen inside a component template, and accepts the same on the page', () => {
    const components = [
      {
        name: 'project-card',
        type: 'container',
        dataSource: { table: 'projects' },
        children: [bookButton],
      },
    ]
    expect(validateDisabledControls({ components })).toMatch(
      /component template 'project-card' declares disabledWhen on a control inside it/
    )
    expect(validateDisabledControls({ components: [], pages: [recordPage([bookButton])] })).toBe(
      true
    )
  })

  test('refuses a button field with a disabledReason and no disabledWhen, naming it', () => {
    const tables = [
      {
        name: 'projects',
        fields: [{ name: 'start_sprint', type: 'button', disabledReason: 'Needs 8 credits.' }],
      },
    ]
    expect(validateDisabledControls({ tables })).toMatch(
      /button field 'start_sprint' declares disabledReason/
    )
    expect(validateDisabledControls({})).toBe(true)
  })

  describe('a button editSelect', () => {
    const picker = {
      type: 'button',
      label: 'Change stage',
      editSelect: { field: 'stage', label: 'Stage', options: [{ value: 'won' }] },
      action: { type: 'fetch', url: '/api/stage', method: 'POST' },
    }

    test('refuses a picker with no record-binding ancestor', () => {
      expect(validateDisabledControls({ pages: [{ name: 'home', components: [picker] }] })).toMatch(
        /page 'home' declares editSelect on a "button" component with no record-binding ancestor/
      )
    })

    test('accepts a picker under a table binding or a page bound to one record', () => {
      expect(validateDisabledControls({ pages: [recordPage([picker])] })).toBe(true)
      const page = {
        name: 'deal',
        dataSource: { table: 'deals', mode: 'single' },
        components: [picker],
      }
      expect(validateDisabledControls({ pages: [page] })).toBe(true)
    })

    test('accepts a picker in a row of a system read, where disabledWhen is refused', () => {
      const system = { endpoint: '/api/admin/users', rowsKey: 'users', idKey: 'id' }
      const page = {
        name: 'team',
        components: [{ type: 'container', dataSource: { system }, children: [picker] }],
      }
      expect(validateDisabledControls({ pages: [page] })).toBe(true)
    })

    test('refuses a record-bound picker in front of an action that is not a fetch, naming the button', () => {
      const navigate = { ...picker, action: { type: 'navigate', path: '/deals' } }
      const result = validateDisabledControls({ pages: [recordPage([navigate])] })
      expect(result).toContain(
        `page 'project' declares editSelect on a "button" component 'Change stage' in front of a navigate action`
      )
      expect(result).toMatch(/editSelect[\s\S]*\bfetch\b/)
      const automation = { ...picker, action: { type: 'automation', name: 'move' } }
      expect(validateDisabledControls({ pages: [recordPage([automation])] })).toContain(
        'in front of an automation action'
      )
      const { action: _omitted, ...bare } = picker
      expect(validateDisabledControls({ pages: [recordPage([bare])] })).toContain(
        'in front of no action'
      )
    })
  })
})
