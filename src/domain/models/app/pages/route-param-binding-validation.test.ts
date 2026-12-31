/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectPageBindingViolations } from './page-binding-validation'

describe('collectPageBindingViolations — route parameter bindings', () => {
  test('accepts a system source whose param the path declares', () => {
    expect(
      collectPageBindingViolations({
        name: 'browse',
        path: '/items/:group',
        components: [
          {
            type: 'table',
            dataSource: { system: { endpoint: '/api/tables/:group/records', param: 'group' } },
          },
        ],
      })
    ).toEqual([])
  })

  test('rejects a system source param the path does not declare, naming both', () => {
    const [violation] = collectPageBindingViolations({
      name: 'browse',
      path: '/items/:group',
      components: [
        {
          type: 'table',
          dataSource: { system: { endpoint: '/api/tables/:groups/records', param: 'groups' } },
        },
      ],
    })

    expect(violation).toContain('"groups"')
    expect(violation).toContain('/items/:group')
  })

  test('finds a param on a DEEPLY nested component, not just a top-level one', () => {
    const violations = collectPageBindingViolations({
      name: 'browse',
      path: '/items/:group',
      components: [
        {
          type: 'container',
          children: [
            {
              type: 'container',
              children: [
                {
                  type: 'list',
                  dataSource: { system: { endpoint: '/api/x/:missing', param: 'missing' } },
                },
              ],
            },
          ],
        },
      ],
    })

    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('"missing"')
  })

  test('accepts a named-wildcard segment as a declared param', () => {
    expect(
      collectPageBindingViolations({
        name: 'docs',
        path: '/docs/:rest*',
        components: [
          { type: 'list', dataSource: { system: { endpoint: '/api/d/:rest', param: 'rest' } } },
        ],
      })
    ).toEqual([])
  })

  test('rejects any param on a page whose path declares none', () => {
    const [violation] = collectPageBindingViolations({
      name: 'static',
      path: '/items',
      components: [
        { type: 'list', dataSource: { system: { endpoint: '/api/x/:group', param: 'group' } } },
      ],
    })

    expect(violation).toContain('/items')
  })

  test('accepts a $param filter reference the path declares', () => {
    expect(
      collectPageBindingViolations({
        name: 'browse',
        path: '/team/:owner',
        components: [
          {
            type: 'table',
            dataSource: {
              table: 'tasks',
              filter: [{ field: 'owner', operator: 'eq', value: '$param.owner' }],
            },
          },
        ],
      })
    ).toEqual([])
  })

  test('rejects a $param filter reference the path does not declare', () => {
    const [violation] = collectPageBindingViolations({
      name: 'browse',
      path: '/team/:owner',
      components: [
        {
          type: 'table',
          dataSource: {
            table: 'tasks',
            filter: [{ field: 'owner', operator: 'eq', value: '$param.assignee' }],
          },
        },
      ],
    })

    expect(violation).toContain('$param.assignee')
    expect(violation).toContain('/team/:owner')
  })

  test('rejects the TYPED reference form as well as the string sugar', () => {
    const violations = collectPageBindingViolations({
      name: 'browse',
      path: '/team/:owner',
      components: [
        {
          type: 'table',
          dataSource: {
            table: 'tasks',
            filter: [
              { field: 'owner', operator: 'eq', value: { kind: 'routeParam', name: 'nobody' } },
            ],
          },
        },
      ],
    })

    expect(violations).toHaveLength(1)
    expect(violations[0]).toContain('nobody')
  })

  test('leaves a $currentUser filter reference alone', () => {
    expect(
      collectPageBindingViolations({
        name: 'mine',
        path: '/mine',
        components: [
          {
            type: 'table',
            dataSource: {
              table: 'tasks',
              filter: [{ field: 'owner', operator: 'eq', value: '$currentUser.id' }],
            },
          },
        ],
      })
    ).toEqual([])
  })

  test('leaves a page-level system DETAIL param alone (it may name a row id key)', () => {
    expect(
      collectPageBindingViolations({
        name: 'run',
        path: '/runs/:id',
        dataSource: { system: { endpoint: '/api/admin/runs/:runid', param: 'runid' } },
        components: [],
      })
    ).toEqual([])
  })

  // The DETAIL envelope (`SystemDetailSourceSchema`) is spelled `dataSource.system`
  // exactly like the rows envelope, but its `param` names the endpoint's id SLOT —
  // filled from a clicked row, the bound record, or `?record=` — never a route
  // segment. Governing it would refuse valid configs AT BOOT, so each detail
  // consumer gets its own guard here.
  test('leaves a record-drawer system DETAIL param alone (the id slot, not a route segment)', () => {
    expect(
      collectPageBindingViolations({
        name: 'board',
        path: '/board',
        components: [
          { type: 'table', dataSource: { system: { endpoint: '/api/x', rowsKey: 'items' } } },
          {
            type: 'sheet',
            dataSource: { system: { endpoint: '/api/tables/runs/records/:id', param: 'id' } },
          },
        ],
      })
    ).toEqual([])
  })

  test('leaves a record-field system DETAIL param alone even when the path declares none', () => {
    expect(
      collectPageBindingViolations({
        name: 'run',
        path: '/runs',
        components: [
          {
            type: 'record-field',
            dataSource: {
              system: { endpoint: '/api/admin/automations/runs/:runId', param: 'runId' },
            },
          },
        ],
      })
    ).toEqual([])
  })

  test('leaves a DEEPLY NESTED detail consumer alone — the gate is the type, not the depth', () => {
    expect(
      collectPageBindingViolations({
        name: 'board',
        path: '/board',
        components: [
          {
            type: 'container',
            children: [
              {
                type: 'sheet',
                dataSource: {
                  system: { endpoint: '/api/admin/automations/runs/:runId', param: 'runId' },
                },
              },
            ],
          },
        ],
      })
    ).toEqual([])
  })

  test('leaves an unrecognised component type alone rather than guessing its envelope', () => {
    expect(
      collectPageBindingViolations({
        name: 'board',
        path: '/board',
        components: [
          {
            type: 'some-future-detail-view',
            dataSource: { system: { endpoint: '/a', param: 'x' } },
          },
        ],
      })
    ).toEqual([])
  })

  test('still rejects a ROWS source on the very page that carries an accepted detail source', () => {
    const [violation] = collectPageBindingViolations({
      name: 'board',
      path: '/board',
      components: [
        {
          type: 'table',
          dataSource: { system: { endpoint: '/api/tables/:group/records', param: 'group' } },
        },
        {
          type: 'sheet',
          dataSource: { system: { endpoint: '/api/tables/runs/records/:id', param: 'id' } },
        },
      ],
    })

    expect(violation).toContain('"group"')
    expect(violation).not.toContain('"id"')
  })

  test('governs every rows-source component type, not only data-table', () => {
    const types = ['table', 'list', 'kanban', 'event-calendar', 'gallery', 'timeline']

    expect(
      collectPageBindingViolations({
        name: 'browse',
        path: '/items',
        components: types.map((type) => ({
          type,
          dataSource: { system: { endpoint: '/api/x/:group', param: 'group' } },
        })),
      })
    ).toHaveLength(types.length)
  })

  test('reports every offending binding, not only the first', () => {
    expect(
      collectPageBindingViolations({
        name: 'browse',
        path: '/items',
        components: [
          { type: 'list', dataSource: { system: { endpoint: '/api/a/:x', param: 'x' } } },
          { type: 'list', dataSource: { system: { endpoint: '/api/b/:y', param: 'y' } } },
        ],
      })
    ).toHaveLength(2)
  })
})

describe('collectPageBindingViolations — $param references beyond a rows source', () => {
  test('accepts a $param reference in an action URL the path declares', () => {
    expect(
      collectPageBindingViolations({
        name: 'files',
        path: '/buckets/:bucket',
        components: [
          {
            type: 'table',
            dataSource: { system: { endpoint: '/api/buckets/$param.bucket/files' } },
            columns: [
              {
                type: 'actions',
                actions: [
                  {
                    label: 'Delete',
                    action: {
                      type: 'fetch',
                      method: 'DELETE',
                      url: '/api/buckets/$param.bucket/files/$record.key',
                    },
                  },
                ],
              },
            ],
          },
        ],
      })
    ).toEqual([])
  })

  test('rejects a $param reference in an action URL the path does not declare', () => {
    const [violation] = collectPageBindingViolations({
      name: 'files',
      path: '/buckets/:bucket',
      components: [
        {
          type: 'table',
          columns: [
            {
              type: 'actions',
              actions: [
                {
                  label: 'Delete',
                  action: { type: 'fetch', url: '/api/buckets/$param.buckets/files' },
                },
              ],
            },
          ],
        },
      ],
    })

    expect(violation).toContain('$param.buckets')
    expect(violation).toContain('/buckets/:bucket')
  })

  test('rejects a $param reference in an upload target', () => {
    const [violation] = collectPageBindingViolations({
      name: 'files',
      path: '/buckets/:bucket',
      components: [{ type: 'file-upload', uploadAction: '/api/admin/buckets/$param.name/files' }],
    })

    expect(violation).toContain('$param.name')
  })

  test('rejects a $param reference inside serialised island props', () => {
    const [violation] = collectPageBindingViolations({
      name: 'agents',
      path: '/agents/:agent',
      components: [
        {
          type: 'container',
          props: {
            'data-island': 'agent-chat',
            'data-island-props': '{"agent":"$param.agentName"}',
          },
        },
      ],
    })

    expect(violation).toContain('$param.agentName')
  })

  test('reports one violation per NAME, not per interpolation site', () => {
    const violations = collectPageBindingViolations({
      name: 'files',
      path: '/buckets/:bucket',
      components: [
        { type: 'text', content: '$param.missing' },
        { type: 'text', content: 'and again $param.missing' },
        { type: 'link', props: { href: '/x/$param.missing' } },
      ],
    })

    expect(violations).toHaveLength(1)
  })

  test('accepts a $param reference bound into a data-table table name', () => {
    expect(
      collectPageBindingViolations({
        name: 'records',
        path: '/records/:table',
        components: [
          { type: 'table', dataSource: { table: '$param.table' }, columnsFrom: 'table' },
        ],
      })
    ).toEqual([])
  })

  test('rejects a table route reference the path does not declare', () => {
    const [violation] = collectPageBindingViolations({
      name: 'records',
      path: '/records/:table',
      components: [
        { type: 'table', dataSource: { table: '$param.tableName' }, columnsFrom: 'table' },
      ],
    })

    expect(violation).toContain('$param.tableName')
    expect(violation).toContain('/records/:table')
  })
})
