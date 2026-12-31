/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  resolveTypeSpecificInputs,
  type TypeSpecificResolvedInputs,
} from './resolve-type-specific-inputs'
import { buildTypeSpecificElementProps } from './type-specific-props-builder'
import type { Component } from '@/domain/models/app/pages/components'
import type { Tables } from '@/domain/models/app/tables'

const EMPTY_RESOLVED: TypeSpecificResolvedInputs = {
  dataTableTableFields: undefined,
  dataTableFieldMeta: undefined,
  dataTablePermissions: undefined,
  kanbanColumnOptions: undefined,
  kanbanColumnColors: undefined,
  kanbanSwimlaneOptions: undefined,
  colorFieldColors: undefined,
}

const base = { 'data-component-type': 'x' } as const

const buildArgs = (
  component: Partial<Component>,
  resolved: TypeSpecificResolvedInputs = EMPTY_RESOLVED
) => ({
  baseElementPropsWithType: { ...base },
  component: component as Component,
  componentProps: (component.props ?? undefined) as Component['props'],
  resolved,
})

describe('buildTypeSpecificElementProps', () => {
  test('passes the base element props through for an unknown type', () => {
    const result = buildTypeSpecificElementProps('text', buildArgs({}))
    expect(result).toEqual({ ...base })
  })

  test('forwards the documented data-table prop set with resolved inputs', () => {
    const component = {
      dataSource: { table: 'tasks' },
      columns: ['a'],
      selection: { mode: 'single' },
      pagination: { pageSize: 10 },
      summary: { count: true },
      bulkActions: ['delete'],
      rowHeight: 'tall',
      striped: true,
      bordered: false,
      emptyMessage: 'No rows',
      showRowNumbers: true,
      onRowClick: { action: 'open' },
      autoSave: true,
    } as unknown as Partial<Component>
    const resolved = {
      dataTableTableFields: ['a', 'b'],
      dataTableFieldMeta: { a: { type: 'text' } },
      dataTablePermissions: { read: ['admin'] },
      dataTableGroupBy: { field: 'status' },
      kanbanColumnOptions: undefined,
      kanbanColumnColors: undefined,
      kanbanSwimlaneOptions: undefined,
      colorFieldColors: undefined,
    }
    const result = buildTypeSpecificElementProps('table', buildArgs(component, resolved))
    expect(result).toEqual({
      ...base,
      dataSource: { table: 'tasks' },
      isViewBound: false,
      columns: ['a'],
      selection: { mode: 'single' },
      pagination: { pageSize: 10 },
      groupBy: { field: 'status' },
      summary: { count: true },
      bulkActions: ['delete'],
      rowHeight: 'tall',
      striped: true,
      bordered: false,
      emptyMessage: 'No rows',
      showRowNumbers: true,
      onRowClick: { action: 'open' },
      autoSave: true,
      tableFields: ['a', 'b'],
      fieldMeta: { a: { type: 'text' } },
      tablePermissions: { read: ['admin'] },
      // Interpreter-provided control labels resolve to the English defaults when
      // no language context is provided: the inline editor's commit + dismiss pair.
      saveLabel: 'Save',
      cancelLabel: 'Cancel',
    })
  })

  test('resolves the data-table saveLabel from the active language + author overrides', () => {
    const component = { dataSource: { table: 'tasks' } } as unknown as Partial<Component>

    // fr-FR page, no author translations → built-in French catalog string.
    const frResult = buildTypeSpecificElementProps('table', {
      ...buildArgs(component),
      currentLang: 'fr-FR',
    })
    expect(frResult['saveLabel']).toBe('Enregistrer')

    // Author override wins over the built-in string.
    const overrideResult = buildTypeSpecificElementProps('table', {
      ...buildArgs(component),
      currentLang: 'en-US',
      languages: {
        default: 'en',
        supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' }],
        translations: { en: { 'sovrium.datatable.save': 'Keep' } },
      },
    })
    expect(overrideResult['saveLabel']).toBe('Keep')
  })

  test('resolves $t: tokens in every lifted schema-level field, not just the ones wired by hand', () => {
    const languages = {
      default: 'en',
      supported: [{ code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const }],
      translations: { en: { 'dashboard.appsDeployed': 'Apps deployed' } },
    }
    const component = {
      dataSource: { table: 'orders' },
      label: '$t:dashboard.appsDeployed',
    } as unknown as Partial<Component>

    const result = buildTypeSpecificElementProps('kpi', {
      ...buildArgs(component),
      currentLang: 'en-US',
      languages,
    })
    expect(result['label']).toBe('Apps deployed')

    // The same rule the props substitutor uses: with no `currentLang`, the
    // app's default language still resolves. A lifted field must not go raw
    // where a `content` string on the same page would not.
    const noLang = buildTypeSpecificElementProps('kpi', { ...buildArgs(component), languages })
    expect(noLang['label']).toBe('Apps deployed')

    // Only the `$t:` sigil is rewritten — bindings and endpoints pass through.
    const untouched = buildTypeSpecificElementProps('kpi', {
      ...buildArgs({
        dataSource: { endpoint: '/api/stats?since=$query.from' },
        label: '$record.name',
      } as unknown as Partial<Component>),
      currentLang: 'en-US',
      languages,
    })
    expect(untouched['label']).toBe('$record.name')
    expect(untouched['dataSource']).toEqual({ endpoint: '/api/stats?since=$query.from' })
  })

  test('forwards the kanban prop set with resolved column options', () => {
    const component = {
      dataSource: { table: 'tasks' },
      kanbanGroupBy: { field: 'status' },
      card: { title: 'name' },
      drag: { enabled: true },
      emptyColumnMessage: 'Empty',
      colorField: 'priority',
    } as unknown as Partial<Component>
    const result = buildTypeSpecificElementProps(
      'kanban',
      buildArgs(component, {
        ...EMPTY_RESOLVED,
        kanbanColumnOptions: ['todo', 'done'],
        kanbanColumnColors: { todo: '#94A3B8', done: '#10B981' },
      })
    )
    expect(result).toEqual({
      ...base,
      dataSource: { table: 'tasks' },
      kanbanGroupBy: { field: 'status' },
      card: { title: 'name' },
      drag: { enabled: true },
      emptyColumnMessage: 'Empty',
      colorField: 'priority',
      columnOptions: ['todo', 'done'],
      columnColors: { todo: '#94A3B8', done: '#10B981' },
    })
  })

  test('lifts data-timeline display bindings from component.props to top level', () => {
    const component = {
      dataSource: { table: 'events' },
      props: {
        startField: 's',
        endField: 'e',
        labelField: 'l',
        groupBy: 'g',
        colorField: 'c',
        defaultZoom: 'week',
        emptyMessage: 'from-props',
      },
    } as unknown as Partial<Component>
    const result = buildTypeSpecificElementProps('timeline', buildArgs(component))
    expect(result).toEqual({
      ...base,
      // The read carries only the records with a start date.
      dataSource: { table: 'events', filter: [{ field: 's', operator: 'isNotEmpty' }] },
      startField: 's',
      endField: 'e',
      labelField: 'l',
      groupBy: 'g',
      colorField: 'c',
      defaultZoom: 'week',
      emptyMessage: 'from-props',
    })
  })

  test('data-timeline reads emptyMessage from props, the only place it is declared', () => {
    // `dataTimelineFields` declares no top-level `emptyMessage`, so a decoded
    // component cannot carry one and the builder must not pretend otherwise.
    const component = {
      props: { emptyMessage: 'from-props' },
    } as unknown as Partial<Component>
    const result = buildTypeSpecificElementProps('timeline', buildArgs(component))
    expect(result['emptyMessage']).toBe('from-props')
  })

  test('input lifts inputType to a `type` prop only when defined', () => {
    const withType = buildTypeSpecificElementProps(
      'input',
      buildArgs({ inputType: 'email' } as unknown as Partial<Component>)
    )
    expect(withType['type']).toBe('email')

    const withoutType = buildTypeSpecificElementProps('input', buildArgs({}))
    expect(withoutType).toEqual({ ...base })
    expect(withoutType).not.toHaveProperty('type')
  })

  test('forwards the select prop set', () => {
    // `dataSource` only: `valueField` / `displayField` live INSIDE it
    // (`SelectOptionSourceSchema`), and `selectFields` declares neither at the
    // component's top level.
    const component = {
      dataSource: { table: 'users', displayField: 'name', valueField: 'id' },
    } as unknown as Partial<Component>
    const result = buildTypeSpecificElementProps('select', buildArgs(component))
    expect(result).toEqual({
      ...base,
      dataSource: { table: 'users', displayField: 'name', valueField: 'id' },
    })
  })

  test('modal passes the base element props through without clobbering them', () => {
    // `modalFields` is `coreFields + visibilityFields`, so a modal declares no
    // top-level `id` / `title` / `sections`, and the builder forwards none of
    // the three. The renderer reads `rawProps` (i.e. `component.props`), which
    // is where every config and spec puts them.
    const component = {
      props: { id: 'm1', title: 'Title' },
    } as unknown as Partial<Component>
    const result = buildTypeSpecificElementProps('modal', {
      ...buildArgs(component),
      baseElementPropsWithType: { ...base, id: 'm1' },
    })
    expect(result).toEqual({ ...base, id: 'm1' })
    expect(result).not.toHaveProperty('sections')
  })

  test('runs the translation pass on the no-builder path too', () => {
    // A type with no entry in the table goes through the same single exit as
    // the others, so the translation pass runs on it too.
    const result = buildTypeSpecificElementProps('graph', {
      ...buildArgs({}),
      baseElementPropsWithType: { ...base, 'aria-label': '$t:map.name' },
      currentLang: 'en-US',
      languages: {
        default: 'en',
        translations: { en: { 'map.name': 'How access reaches each resource' } },
      } as never,
    })
    expect(result['aria-label']).toBe('How access reaches each resource')
  })

  test('leaves a non-token string on the no-builder path untouched', () => {
    // The other half: the pass fires on a `$t:` PREFIX and nothing else, so an
    // endpoint path or a `$record.` binding sitting in the base props survives
    // it.
    const result = buildTypeSpecificElementProps('graph', {
      ...buildArgs({}),
      baseElementPropsWithType: { ...base, 'data-endpoint': '/api/admin/organisation/graph' },
      currentLang: 'en-US',
      languages: {
        default: 'en',
        translations: { en: { 'map.name': 'unused' } },
      } as never,
    })
    expect(result['data-endpoint']).toBe('/api/admin/organisation/graph')
  })
})

describe('resolveTypeSpecificInputs', () => {
  const tables = [
    {
      name: 'tasks',
      permissions: { read: ['admin'] },
      fields: [
        { name: 'title', type: 'text' },
        { name: 'status', type: 'select', options: ['todo', 'done'], required: true },
      ],
      views: [
        { id: 5, name: 'Open', filters: { field: 'status', value: 'todo' } },
        { id: 'by_status', name: 'By status', groupBy: { field: 'status', collapsed: true } },
      ],
    },
  ] as unknown as Tables

  test('returns the empty bundle for a non-data type', () => {
    expect(resolveTypeSpecificInputs('text', {} as Component, tables)).toEqual(EMPTY_RESOLVED)
  })

  test('returns the empty bundle when no tables are provided', () => {
    const component = { dataSource: { table: 'tasks' } } as unknown as Component
    expect(resolveTypeSpecificInputs('table', component, undefined)).toEqual(EMPTY_RESOLVED)
  })

  test('returns the empty bundle when the referenced table is not found', () => {
    const component = { dataSource: { table: 'missing' } } as unknown as Component
    expect(resolveTypeSpecificInputs('table', component, tables)).toEqual(EMPTY_RESOLVED)
  })

  test('resolves data-table fields and field meta, and never the table permissions block', () => {
    const component = { dataSource: { table: 'tasks' } } as unknown as Component
    const result = resolveTypeSpecificInputs('table', component, tables)
    expect(result.dataTableTableFields).toEqual(['title', 'status'])
    expect(result.dataTableFieldMeta).toEqual({
      title: { type: 'text' },
      status: { type: 'select', options: ['todo', 'done'], required: true },
    })
    expect(result.dataTablePermissions).toBeUndefined()
    expect(result.dataTableGroupBy).toBeUndefined()
    expect(result.kanbanColumnOptions).toBeUndefined()
  })

  test('a grid bound to a view takes that view’s grouping', () => {
    const component = { dataSource: { table: 'tasks', view: 'by_status' } } as unknown as Component
    const result = resolveTypeSpecificInputs('table', component, tables)
    expect(result.dataTableGroupBy).toEqual({ field: 'status', collapsed: true })
  })

  test('narrows a grid stamped with its reader’s table view to that reader', () => {
    const component = {
      dataSource: { table: 'tasks' },
      props: {
        _callerTable: {
          views: [],
          permissionMap: {
            table: { read: true, create: false, update: true, delete: false },
            fields: { title: { read: true, write: false } },
          },
        },
      },
    } as unknown as Component
    const result = resolveTypeSpecificInputs('table', component, tables)
    expect(result.dataTableTableFields).toEqual(['title'])
    expect(Object.keys(result.dataTableFieldMeta ?? {})).toEqual(['title'])
    expect(result.dataTablePermissions).toEqual({
      table: { read: true, create: false, update: true, delete: false },
      fields: { title: { read: true, write: false } },
    })
  })

  describe('a reviewed AI field’s Accept and Dismiss', () => {
    const reviewTables = [
      {
        id: 9,
        name: 'notes',
        fields: [
          { id: 1, name: 'body', type: 'long-text' },
          { id: 2, name: 'summary', type: 'ai-summary', sourceFields: ['body'], review: true },
        ],
      },
    ] as unknown as Parameters<typeof resolveTypeSpecificInputs>[2]
    const stamp = {
      _callerTable: {
        views: [],
        permissionMap: {
          table: { read: true, create: true, update: true, delete: false },
          fields: { body: { read: true, write: true }, summary: { read: true, write: true } },
        },
      },
    }
    const reviewableOf = (component: Record<string, unknown>) =>
      (
        resolveTypeSpecificInputs('table', component as unknown as Component, reviewTables)
          .dataTableFieldMeta as Record<string, { readonly reviewable?: boolean }> | undefined
      )?.['summary']?.reviewable

    test('are offered on a grid whose reader may update the record and write the field', () => {
      expect(reviewableOf({ dataSource: { table: 'notes' }, props: stamp })).toBe(true)
    })

    test('are never offered on a grid declared readOnly', () => {
      expect(
        reviewableOf({ dataSource: { table: 'notes' }, readOnly: true, props: stamp })
      ).toBeUndefined()
    })

    test('are never offered on a grid bound to a system source', () => {
      expect(
        reviewableOf({
          dataSource: { table: 'notes', system: { endpoint: '/api/tables/notes/records' } },
          props: stamp,
        })
      ).toBeUndefined()
    })
  })

  test('derives a system-source grid’s field vocabulary from its DECLARED columns', () => {
    // A system source has no `dataSource.table`, so there is no app.tables
    // entry to resolve a field list from — and the filter builder's Field
    // select is populated from exactly that list. Without this fallback the
    // select would be empty on every system-source grid, under a live "Add
    // filter" button.
    const component = {
      dataSource: { system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' } },
      columns: [
        { field: 'automationName', label: 'Automatisation' },
        { field: 'status', label: 'État' },
      ],
    } as unknown as Component
    const result = resolveTypeSpecificInputs('table', component, tables)
    expect(result.dataTableTableFields).toEqual(['automationName', 'status'])
    expect(result.dataTableFieldMeta).toEqual({
      automationName: { label: 'Automatisation' },
      status: { label: 'État' },
    })
  })

  test('a system-source column with no label carries no display name rather than a fabricated one', () => {
    const component = {
      dataSource: { system: { endpoint: '/api/admin/x' } },
      columns: [{ field: 'raw' }],
    } as unknown as Component
    const result = resolveTypeSpecificInputs('table', component, tables)
    expect(result.dataTableTableFields).toEqual(['raw'])
    expect(result.dataTableFieldMeta).toEqual({ raw: {} })
  })

  test('claims no fields for a system-source grid that declared no columns', () => {
    const component = {
      dataSource: { system: { endpoint: '/api/admin/x' } },
    } as unknown as Component
    expect(
      resolveTypeSpecificInputs('table', component, tables).dataTableTableFields
    ).toBeUndefined()
  })

  test('leaves a DB-table grid resolving from app.tables, not from its columns', () => {
    // The declared-column path is the system-source FALLBACK. A table-bound grid
    // must keep its full field vocabulary — including fields it does not render
    // as columns — or filtering silently narrows to what is on screen.
    const component = {
      dataSource: { table: 'tasks' },
      columns: [{ field: 'title' }],
    } as unknown as Component
    const result = resolveTypeSpecificInputs('table', component, tables)
    expect(result.dataTableTableFields).toEqual(['title', 'status'])
  })

  test('resolves kanban column options from the grouped select field', () => {
    const component = {
      dataSource: { table: 'tasks' },
      kanbanGroupBy: { field: 'status' },
    } as unknown as Component
    const result = resolveTypeSpecificInputs('kanban', component, tables)
    expect(result.kanbanColumnOptions).toEqual(['todo', 'done'])
    expect(result.dataTableTableFields).toBeUndefined()
  })

  test('normalises a colored status groupBy to string values with no color leak', () => {
    const coloredTables = [
      {
        name: 'issues',
        permissions: { read: ['admin'] },
        fields: [
          { name: 'title', type: 'text' },
          {
            name: 'stage',
            type: 'status',
            options: [
              { value: 'Backlog', color: '#94A3B8' },
              { value: 'In progress', color: '#3B82F6' },
              { value: 'Done', color: '#10B981' },
            ],
          },
        ],
      },
    ] as unknown as Tables
    const component = {
      dataSource: { table: 'issues' },
      kanbanGroupBy: { field: 'stage' },
    } as unknown as Component
    const result = resolveTypeSpecificInputs('kanban', component, coloredTables)
    // Column options are plain strings (never the raw `{ value, color }` object).
    expect(result.kanbanColumnOptions).toEqual(['Backlog', 'In progress', 'Done'])
    // The option colors are surfaced separately as a value -> hex map.
    expect(result.kanbanColumnColors).toEqual({
      Backlog: '#94A3B8',
      'In progress': '#3B82F6',
      Done: '#10B981',
    })
  })

  test('returns undefined kanban column colors for a plain (uncolored) select', () => {
    const component = {
      dataSource: { table: 'tasks' },
      kanbanGroupBy: { field: 'status' },
    } as unknown as Component
    const result = resolveTypeSpecificInputs('kanban', component, tables)
    expect(result.kanbanColumnColors).toBeUndefined()
  })

  test('returns undefined kanban column options when groupBy field has no options', () => {
    const component = {
      dataSource: { table: 'tasks' },
      kanbanGroupBy: { field: 'title' },
    } as unknown as Component
    const result = resolveTypeSpecificInputs('kanban', component, tables)
    expect(result.kanbanColumnOptions).toBeUndefined()
  })

  test('returns undefined kanban column options when no groupBy field', () => {
    const component = { dataSource: { table: 'tasks' } } as unknown as Component
    expect(
      resolveTypeSpecificInputs('kanban', component, tables).kanbanColumnOptions
    ).toBeUndefined()
  })
})
