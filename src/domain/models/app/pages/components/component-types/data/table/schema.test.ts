/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ActionColumnSchema,
  CellStyleConditionSchema,
  ColumnFormatSchema,
  DataTableBulkActionSchema,
  DataTableColumnSchema,
  DataTablePaginationSchema,
  DataTableRowActionsSchema,
  DataTableSchema,
  DataTableSelectionSchema,
  DataTableSummaryItemSchema,
  FieldColumnSchema,
  validateDataTableColumns,
  validateDataTableFieldReferences,
  tableFields,
  validateRowColorFields,
} from './schema'

const decode = <A, I>(schema: Schema.Codec<A, I>) => Schema.decodeUnknownSync(schema)

// ---------------------------------------------------------------------------
// ColumnFormatSchema
// ---------------------------------------------------------------------------

describe('ColumnFormatSchema', () => {
  test('should accept all format values', () => {
    const formats = [
      'truncate',
      'currency',
      'percentage',
      'compact',
      'bytes',
      'relative-date',
      'relative-time',
      'short-date',
      'long-date',
      'datetime',
      'yes-no',
      'check-cross',
    ] as const
    for (const format of formats) {
      expect(decode(ColumnFormatSchema)(format)).toBe(format)
    }
  })

  test('should reject invalid format', () => {
    expect(() => decode(ColumnFormatSchema)('unknown-format')).toThrow()
  })
})

// ---------------------------------------------------------------------------
// CellStyleConditionSchema
// ---------------------------------------------------------------------------

describe('CellStyleConditionSchema', () => {
  test('should accept valid condition with string value', () => {
    const result = decode(CellStyleConditionSchema)({
      when: { eq: 'shipped' },
      className: 'bg-green-50 text-green-700',
    })
    expect(result.when.eq).toBe('shipped')
    expect(result.className).toBe('bg-green-50 text-green-700')
  })

  test('should accept condition with numeric value', () => {
    const result = decode(CellStyleConditionSchema)({
      when: { gt: 100 },
      className: 'font-bold',
    })
    expect(result.when.gt).toBe(100)
  })

  test('should accept condition with boolean value', () => {
    const result = decode(CellStyleConditionSchema)({
      when: { eq: true },
      className: 'text-green-600',
    })
    expect(result.when.eq).toBe(true)
  })

  test('should strip unknown operator keys', () => {
    // Unknown keys like "like" are silently stripped by Effect Schema Struct
    const result = decode(CellStyleConditionSchema)({
      when: { like: 'test', eq: 'valid' },
      className: 'text-red-600',
    })
    expect(result.when.eq).toBe('valid')
    expect((result.when as Record<string, unknown>)['like']).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// FieldColumnSchema
// ---------------------------------------------------------------------------

describe('FieldColumnSchema', () => {
  test('should accept minimal field column', () => {
    const result = decode(FieldColumnSchema)({ field: 'name' })
    expect(result.field).toBe('name')
    expect(result.label).toBeUndefined()
    expect(result.width).toBeUndefined()
  })

  test('should accept fully configured field column', () => {
    const result = decode(FieldColumnSchema)({
      field: 'status',
      label: 'Order Status',
      width: 200,
      minWidth: 100,
      align: 'center',
      frozen: true,
      editable: true,
      visible: true,
      format: 'truncate',
      cellStyle: [{ when: { eq: 'active' }, className: 'bg-green-50' }],
    })
    expect(result.field).toBe('status')
    expect(result.label).toBe('Order Status')
    expect(result.width).toBe(200)
    expect(result.minWidth).toBe(100)
    expect(result.align).toBe('center')
    expect(result.frozen).toBe(true)
    expect(result.editable).toBe(true)
    expect(result.format).toBe('truncate')
    expect(result.cellStyle).toHaveLength(1)
  })

  test('should accept all alignment values', () => {
    for (const align of ['left', 'center', 'right'] as const) {
      const result = decode(FieldColumnSchema)({ field: 'test', align })
      expect(result.align).toBe(align)
    }
  })

  test('should reject zero width', () => {
    expect(() => decode(FieldColumnSchema)({ field: 'test', width: 0 })).toThrow()
  })

  test('should reject negative minWidth', () => {
    expect(() => decode(FieldColumnSchema)({ field: 'test', minWidth: -10 })).toThrow()
  })
})

// ---------------------------------------------------------------------------
// ActionColumnSchema
// ---------------------------------------------------------------------------

describe('ActionColumnSchema', () => {
  test('should accept action column with one action', () => {
    const result = decode(ActionColumnSchema)({
      type: 'actions',
      width: 80,
      actions: [
        {
          label: 'Edit',
          icon: 'pencil',
          action: { type: 'crud', operation: 'update', table: 'orders' },
        },
      ],
    })
    expect(result.type).toBe('actions')
    expect(result.actions).toHaveLength(1)
    expect(result.actions?.[0]?.label).toBe('Edit')
  })

  test('should accept action column with confirm', () => {
    const result = decode(ActionColumnSchema)({
      type: 'actions',
      actions: [
        {
          label: 'Delete',
          icon: 'trash',
          action: { type: 'crud', operation: 'delete', table: 'orders' },
          confirm: 'Are you sure?',
        },
      ],
    })
    expect(result.actions?.[0]?.confirm).toBe('Are you sure?')
  })

  test('should reject empty actions array', () => {
    expect(() =>
      decode(ActionColumnSchema)({
        type: 'actions',
        actions: [],
      })
    ).toThrow()
  })
})

// ---------------------------------------------------------------------------
// DataTableColumnSchema (union)
// ---------------------------------------------------------------------------

describe('DataTableColumnSchema', () => {
  test('should accept field column', () => {
    const result = decode(DataTableColumnSchema)({ field: 'name' })
    expect('field' in result && result.field).toBe('name')
  })

  test('should accept action column', () => {
    const result = decode(DataTableColumnSchema)({
      type: 'actions',
      actions: [{ label: 'Edit', action: { type: 'crud', operation: 'update', table: 'orders' } }],
    })
    expect('type' in result && result.type).toBe('actions')
  })
})

// ---------------------------------------------------------------------------
// DataTableSelectionSchema
// ---------------------------------------------------------------------------

describe('DataTableSelectionSchema', () => {
  test('should accept all selection modes', () => {
    for (const mode of ['none', 'single', 'multiple'] as const) {
      const result = decode(DataTableSelectionSchema)({ mode })
      expect(result.mode).toBe(mode)
    }
  })

  test('should accept showCheckboxes flag', () => {
    const result = decode(DataTableSelectionSchema)({
      mode: 'multiple',
      showCheckboxes: true,
    })
    expect(result.showCheckboxes).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// DataTablePaginationSchema
// ---------------------------------------------------------------------------

describe('DataTableRowActionsSchema', () => {
  test('should accept both display values', () => {
    for (const display of ['inline', 'menu'] as const) {
      expect(decode(DataTableRowActionsSchema)({ display }).display).toBe(display)
    }
  })

  test('should leave display unset when omitted, which draws inline buttons', () => {
    expect(decode(DataTableRowActionsSchema)({}).display).toBeUndefined()
  })

  test('should reject a display the grid cannot draw', () => {
    expect(() => decode(DataTableRowActionsSchema)({ display: 'dropdown' })).toThrow()
  })

  test('should be accepted as a top-level key of a table', () => {
    const table = decode(DataTableSchema)({
      dataSource: { table: 'subscriptions' },
      rowActions: { display: 'menu' },
    })
    expect(table.rowActions?.display).toBe('menu')
  })
})

describe('DataTablePaginationSchema', () => {
  test('should accept full pagination config', () => {
    const result = decode(DataTablePaginationSchema)({
      pageSize: 25,
      position: 'bottom',
      serverSide: false,
    })
    expect(result.pageSize).toBe(25)
    expect(result.position).toBe('bottom')
  })

  test('should accept empty (all optional)', () => {
    const result = decode(DataTablePaginationSchema)({})
    expect(result.pageSize).toBeUndefined()
  })

  test('should reject zero pageSize', () => {
    expect(() => decode(DataTablePaginationSchema)({ pageSize: 0 })).toThrow()
  })

  test('should accept all position values', () => {
    for (const position of ['top', 'bottom', 'both'] as const) {
      const result = decode(DataTablePaginationSchema)({ position })
      expect(result.position).toBe(position)
    }
  })

  test('should accept every style, infinite included', () => {
    for (const style of ['numbered', 'loadMore', 'infinite'] as const) {
      expect(decode(DataTablePaginationSchema)({ style }).style).toBe(style)
    }
  })
})

// ---------------------------------------------------------------------------
// DataTableSummaryItemSchema
// ---------------------------------------------------------------------------

describe('DataTableSummaryItemSchema', () => {
  test('should accept all summary functions', () => {
    for (const fn of ['count', 'sum', 'avg', 'min', 'max'] as const) {
      const result = decode(DataTableSummaryItemSchema)({
        field: 'amount',
        function: fn,
      })
      expect(result.function).toBe(fn)
    }
  })

  test('should accept optional label', () => {
    const result = decode(DataTableSummaryItemSchema)({
      field: 'total',
      function: 'count',
      label: 'Total Records',
    })
    expect(result.label).toBe('Total Records')
  })

  test('should reject invalid function', () => {
    expect(() =>
      decode(DataTableSummaryItemSchema)({
        field: 'amount',
        function: 'median',
      })
    ).toThrow()
  })
})

// ---------------------------------------------------------------------------
// DataTableBulkActionSchema
// ---------------------------------------------------------------------------

describe('DataTableBulkActionSchema', () => {
  test('should accept bulk action with confirm', () => {
    const result = decode(DataTableBulkActionSchema)({
      label: 'Delete Selected',
      icon: 'trash',
      action: { type: 'crud', operation: 'delete', table: 'orders' },
      confirm: 'Delete {count} orders?',
    })
    expect(result.label).toBe('Delete Selected')
    expect(result.confirm).toBe('Delete {count} orders?')
  })

  test('should accept bulk action without confirm', () => {
    const result = decode(DataTableBulkActionSchema)({
      label: 'Export',
      action: { type: 'crud', operation: 'update', table: 'orders' },
    })
    expect(result.confirm).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// DataTableSchema (full)
// ---------------------------------------------------------------------------

describe('DataTableSchema', () => {
  test('should accept minimal data table (dataSource only)', () => {
    const result = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
    })
    if (!result.dataSource || !('table' in result.dataSource))
      throw new Error('expected DB-table data source')
    expect(result.dataSource.table).toBe('orders')
    expect(result.columns).toBeUndefined()
    expect(result.selection).toBeUndefined()
  })

  test('should accept readOnly, and refuse a non-boolean', () => {
    const strict = Schema.decodeSync(DataTableSchema)(
      { dataSource: { table: 'orders' }, readOnly: true },
      { onExcessProperty: 'error' }
    )
    expect(strict.readOnly).toBe(true)
    expect(() =>
      decode(DataTableSchema)({ dataSource: { table: 'orders' }, readOnly: 'yes' })
    ).toThrow('readOnly')
  })

  test('should decode dataSource.view on the shared data source', () => {
    // `view` is declared on the SHARED `DataSourceSchema`, so it decodes under
    // the CLI's `onExcessProperty: 'error'` and survives the default decode
    // alike. Whether the named view exists on the table is a cross-reference
    // checked at config load, not by this struct.
    const strict = Schema.decodeSync(DataTableSchema)(
      { dataSource: { table: 'orders', view: 'active-orders' } },
      { onExcessProperty: 'error' }
    )
    expect(strict.dataSource).toEqual({ table: 'orders', view: 'active-orders' })

    const lenient = decode(DataTableSchema)({
      dataSource: { table: 'orders', view: 'active-orders' },
    })
    expect(lenient.dataSource).toEqual({ table: 'orders', view: 'active-orders' })
  })

  test('should accept a system read-endpoint data source (discriminated variant)', () => {
    const result = decode(DataTableSchema)({
      dataSource: {
        system: {
          endpoint: '/api/admin/automations/runs',
          rowsKey: 'items',
          idKey: 'id',
          query: { status: 'failed' },
        },
      },
      columns: [{ field: 'automationName', label: 'Automatisation' }],
    })
    if (!result.dataSource || !('system' in result.dataSource))
      throw new Error('expected system data source')
    expect(result.dataSource.system.endpoint).toBe('/api/admin/automations/runs')
    expect(result.dataSource.system.rowsKey).toBe('items')
    expect(result.dataSource.system.query).toEqual({ status: 'failed' })
  })

  test('should default a system source to no rowsKey/idKey/totalKey (resolved at runtime)', () => {
    const result = decode(DataTableSchema)({
      dataSource: { system: { endpoint: '/api/admin/automations/runs' } },
    })
    if (!result.dataSource || !('system' in result.dataSource))
      throw new Error('expected system data source')
    expect(result.dataSource.system.rowsKey).toBeUndefined()
    expect(result.dataSource.system.idKey).toBeUndefined()
    expect(result.dataSource.system.totalKey).toBeUndefined()
  })

  test('should reject a system source with an empty endpoint', () => {
    expect(() => decode(DataTableSchema)({ dataSource: { system: { endpoint: '' } } })).toThrow()
  })

  test('should accept a distinct noMatchMessage alongside emptyMessage (query-echoing no-match state)', () => {
    const result = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      emptyMessage: 'No orders yet',
      noMatchMessage: 'No orders match "{query}"',
    })
    expect(result.emptyMessage).toBe('No orders yet')
    expect(result.noMatchMessage).toBe('No orders match "{query}"')
  })

  test('should leave noMatchMessage undefined when omitted (falls back to emptyMessage)', () => {
    const result = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      emptyMessage: 'No orders yet',
    })
    expect(result.noMatchMessage).toBeUndefined()
  })

  test('should accept the composed bucket file-browser config (system source + download actions column)', () => {
    // The bespoke admin-bucket-files island expressed entirely as config: a
    // system-source grid over the admin file-list endpoint whose `actions` column
    // carries a `mode: download` fetch action to the PUBLIC buckets route.
    // Proves the read-only file browser composes from existing components — no new
    // component type. (idKey: 'key' — the storage key is each file row's id.)
    const result = decode(DataTableSchema)({
      dataSource: {
        system: {
          endpoint: '/api/admin/buckets/default/files',
          rowsKey: 'items',
          idKey: 'key',
        },
      },
      columns: [
        { field: 'filename', label: 'Fichier' },
        { field: 'mimeType', label: 'Type' },
        { field: 'size', label: 'Taille', align: 'right', format: 'compact' },
        { field: 'createdAt', label: 'Modifié', format: 'short-date' },
        {
          type: 'actions',
          label: '',
          actions: [
            {
              label: 'Télécharger',
              icon: 'download',
              action: {
                type: 'fetch',
                mode: 'download',
                url: '/api/buckets/default/files/$record.key',
                filename: '$record.filename',
              },
            },
          ],
        },
      ],
      emptyMessage: 'Aucun fichier',
    })
    if (!result.dataSource || !('system' in result.dataSource))
      throw new Error('expected system data source')
    expect(result.dataSource.system.endpoint).toBe('/api/admin/buckets/default/files')
    expect(result.dataSource.system.idKey).toBe('key')
    const actionCol = result.columns?.find((col) => 'type' in col && col.type === 'actions')
    if (!actionCol || !('actions' in actionCol)) throw new Error('expected an actions column')
    const download = actionCol.actions[0]?.action
    if (!download || !('type' in download) || download.type !== 'fetch') {
      throw new Error('expected a fetch action')
    }
    expect(download.mode).toBe('download')
    expect(download.url).toBe('/api/buckets/default/files/$record.key')
    expect(download.filename).toBe('$record.filename')
  })

  test('should accept the { systemSource } named-catalog shorthand', () => {
    // The shorthand binds the grid to an app.systemSources entry by name; it is
    // a third member of the discriminated dataSource union, alongside { table }
    // and inline { system }. The name→catalog resolution is cross-validated at
    // the AppSchema level (see app.test.ts), not here at the component level.
    const result = decode(DataTableSchema)({
      dataSource: { systemSource: 'runs' },
      columns: [{ field: 'automationName', label: 'Automatisation' }],
    })
    if (!result.dataSource || !('systemSource' in result.dataSource)) {
      throw new Error('expected systemSource data source')
    }
    expect(result.dataSource.systemSource).toBe('runs')
  })

  test('should reject a { systemSource } shorthand whose name violates the kebab pattern', () => {
    expect(() => decode(DataTableSchema)({ dataSource: { systemSource: 'Not Valid' } })).toThrow()
  })

  test('should accept fully configured data table', () => {
    const result = decode(DataTableSchema)({
      dataSource: { table: 'orders', view: 'active-orders' },
      columns: [
        { field: 'name', label: 'Customer', width: 200 },
        {
          field: 'status',
          cellStyle: [{ when: { eq: 'shipped' }, className: 'bg-green-50' }],
        },
        {
          type: 'actions',
          width: 80,
          actions: [
            {
              label: 'Edit',
              icon: 'pencil',
              action: { type: 'crud', operation: 'update', table: 'orders' },
            },
          ],
        },
      ],
      rowHeight: 'medium',
      striped: true,
      bordered: true,
      emptyMessage: 'No orders found',
      showRowNumbers: false,
      selection: { mode: 'multiple', showCheckboxes: true },
      pagination: { pageSize: 25, position: 'bottom' },
      summary: [
        { field: 'total', function: 'count', label: 'Total' },
        { field: 'amount', function: 'sum', label: 'Revenue' },
      ],
      bulkActions: [
        {
          label: 'Delete Selected',
          icon: 'trash',
          action: { type: 'crud', operation: 'delete', table: 'orders' },
          confirm: 'Delete {count} orders?',
        },
      ],
      onRowClick: { type: 'navigate', path: '/orders/$record.id' },
    })
    expect(result.columns).toHaveLength(3)
    expect(result.rowHeight).toBe('medium')
    expect(result.striped).toBe(true)
    expect(result.selection?.mode).toBe('multiple')
    expect(result.pagination?.pageSize).toBe(25)
    expect(result.summary).toHaveLength(2)
    expect(result.bulkActions).toHaveLength(1)
  })

  test('should accept all row heights', () => {
    for (const rowHeight of ['short', 'medium', 'tall'] as const) {
      const result = decode(DataTableSchema)({
        dataSource: { table: 'orders' },
        rowHeight,
      })
      expect(result.rowHeight).toBe(rowHeight)
    }
  })

  test('should reject empty columns array', () => {
    expect(() =>
      decode(DataTableSchema)({
        dataSource: { table: 'orders' },
        columns: [],
      })
    ).toThrow()
  })

  test('should accept a data table with no dataSource at all', () => {
    // `dataSource` is OPTIONAL in the decoded record, and the derived schema
    // says the same. `validateDataTableColumns` opens by checking
    // `typeof dataSource !== 'object'` and skipping, because a bare
    // `'table' in dataSource` would throw a TypeError on such configs.
    //
    // The schema is derived, so the type states what the decoder does.
    // A grid binding to nothing renders nothing; that is a runtime empty state,
    // not a decode failure.
    expect(decode(DataTableSchema)({})).toEqual({})
  })

  test('should reject missing dataSource.table', () => {
    expect(() => decode(DataTableSchema)({ dataSource: {} })).toThrow()
  })

  // onRowClick is narrowed to the two variants the row-click handler implements
  // (`navigate` / `openSheet`). Any other Action variant would decode and then
  // silently do nothing at runtime, so it is refused.
  test('should accept onRowClick with a navigate action', () => {
    const result = decode(DataTableSchema)({
      dataSource: { table: 'users' },
      onRowClick: { type: 'navigate', path: '/users/$record.id' },
    })
    expect(result.onRowClick).toEqual({ type: 'navigate', path: '/users/$record.id' })
  })

  test('should accept onRowClick with an openSheet action', () => {
    const result = decode(DataTableSchema)({
      dataSource: { table: 'users' },
      onRowClick: { action: 'openSheet', component: 'user-detail', props: { width: 620 } },
    })
    expect(result.onRowClick).toEqual({
      action: 'openSheet',
      component: 'user-detail',
      props: { width: 620 },
    })
  })

  test.each([
    ['auth', { type: 'auth', method: 'login', strategy: 'email' }],
    ['crud', { type: 'crud', operation: 'update', table: 'users' }],
    ['automation', { type: 'automation', name: 'notify-owner' }],
    ['filter', { type: 'filter', targetDataSource: 'orders-grid', field: 'status' }],
    ['toast', { type: 'toast', message: 'Clicked' }],
    ['fetch', { type: 'fetch', url: '/api/ping' }],
  ])('should reject onRowClick with an ignored %s action', (_variant, onRowClick) => {
    expect(() => decode(DataTableSchema)({ dataSource: { table: 'users' }, onRowClick })).toThrow()
  })

  test('should accept rowColorField naming the field whose option colours fill each row', () => {
    const result = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      rowColorField: 'order_status',
    })
    expect(result.rowColorField).toBe('order_status')
  })

  test('should leave rowColorField undefined when the author declares none', () => {
    // The opt-in half: a grid that never names a field must stay
    // indistinguishable from one written before the key existed, so the absent
    // case has to decode to `undefined` rather than to a default.
    const result = decode(DataTableSchema)({ dataSource: { table: 'orders' } })
    expect(result.rowColorField).toBeUndefined()
  })

  test('should accept rowColorField alongside striped, since suppression is a render-time rule', () => {
    // Both keys coexist in the schema on purpose. "A filled row is not striped"
    // is decided per ROW at render time (an empty-valued row in the same grid
    // still stripes), so it cannot be expressed as a config-level conflict —
    // rejecting the pair here would forbid the mixed grid the rule exists for.
    const result = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      striped: true,
      rowColorField: 'order_status',
    })
    expect(result.striped).toBe(true)
    expect(result.rowColorField).toBe('order_status')
  })

  test('should reject a non-string rowColorField', () => {
    expect(() =>
      decode(DataTableSchema)({
        dataSource: { table: 'orders' },
        rowColorField: { field: 'order_status' },
      })
    ).toThrow()
  })
})

// ---------------------------------------------------------------------------
// validateDataTableColumns
// ---------------------------------------------------------------------------

describe('validateDataTableColumns', () => {
  const tables: ReadonlyMap<string, readonly string[]> = new Map([
    ['orders', ['name', 'status', 'amount', 'total', 'createdAt']],
    ['users', ['name', 'email', 'role']],
  ])

  test('should pass for valid table with no columns', () => {
    const dt = decode(DataTableSchema)({ dataSource: { table: 'orders' } })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  test('should SKIP cross-validation for a system source (columns describe the endpoint, not a table)', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { system: { endpoint: '/api/admin/automations/runs', rowsKey: 'items' } },
      // Columns that are NOT fields of any declared table — must still pass.
      columns: [{ field: 'automationName' }, { field: 'status' }, { field: 'durationMs' }],
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  test('should SKIP cross-validation for the bucket file-browser system source (file-row columns are not table fields)', () => {
    // The composed file browser binds the grid to the admin file-list endpoint; its
    // filename/mimeType/size/createdAt columns describe that envelope, not a declared
    // table — so the cross-check must be skipped even with a declared `orders` table.
    const dt = decode(DataTableSchema)({
      dataSource: { system: { endpoint: '/api/admin/buckets/default/files', idKey: 'key' } },
      columns: [
        { field: 'filename' },
        { field: 'mimeType' },
        { field: 'size' },
        { field: 'createdAt' },
        {
          type: 'actions',
          actions: [
            {
              label: 'Télécharger',
              action: {
                type: 'fetch',
                mode: 'download',
                url: '/api/buckets/default/files/$record.key',
              },
            },
          ],
        },
      ],
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  test('should fail for unknown table', () => {
    const dt = decode(DataTableSchema)({ dataSource: { table: 'products' } })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(false)
    expect(result.errors[0]).toContain("Table 'products' not found")
  })

  test('should fail for invalid column field', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      columns: [{ field: 'nonexistent' }],
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(false)
    expect(result.errors[0]).toContain("field 'nonexistent'")
  })

  test('should pass for action columns (no field validation)', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      columns: [
        {
          type: 'actions',
          actions: [
            { label: 'Edit', action: { type: 'crud', operation: 'update', table: 'orders' } },
          ],
        },
      ],
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(true)
  })

  test('should validate summary fields', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      summary: [{ field: 'missing', function: 'sum' }],
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(false)
    expect(result.errors[0]).toContain('summary')
  })

  test('should accept rowExpand: true on a table-bound grid', () => {
    const dt = decode(DataTableSchema)({ dataSource: { table: 'orders' }, rowExpand: true })
    expect(validateDataTableColumns(dt, tables).valid).toBe(true)
  })

  test('should validate a rowExpand.fields entry, naming the position that is wrong', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      rowExpand: { fields: ['status', 'badExpand'] },
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(false)
    expect(result.errors[0]).toContain('rowExpand.fields[1]')
    expect(result.errors[0]).toContain('badExpand')
  })

  /**
   * Showing a field the row omits is the POINT of expanding, so `columns[]` must
   * not narrow what `rowExpand.fields` may name. Pinned so a later change cannot
   * quietly make the expand a subset of the grid.
   */
  test('should accept a rowExpand field that is not a visible column', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      columns: [{ field: 'name' }],
      rowExpand: { fields: ['total'] },
    })
    expect(validateDataTableColumns(dt, tables).valid).toBe(true)
  })

  test('should refuse rowExpand and onRowClick declared together', () => {
    // Both are individually valid, so this is refused on ambiguity rather than
    // on either one being wrong: a row has one click, and letting either win
    // silently would make half of what the author wrote do nothing.
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      rowExpand: true,
      onRowClick: { action: 'openSheet', component: 'record-detail' },
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(false)
    expect(result.errors.join(' ')).toContain('rowExpand and onRowClick cannot both be declared')
  })

  test('should accept onRowClick alone — the hand-wired form is unchanged', () => {
    // The backward-compatibility control for every shipped config: the refusal
    // above must be about the COMBINATION, not about `onRowClick` itself.
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      onRowClick: { action: 'openSheet', component: 'record-detail' },
    })
    expect(validateDataTableColumns(dt, tables).valid).toBe(true)
  })

  test('should accept rowExpand: false alongside onRowClick, since false means off', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      rowExpand: false,
      onRowClick: { action: 'openSheet', component: 'record-detail' },
    })
    expect(validateDataTableColumns(dt, tables).valid).toBe(true)
  })

  /**
   * A system read endpoint has no field schema to derive controls from, so a
   * derived expand there renders the drawer island's EMPTY field list — a panel
   * that fetches the record and shows nothing but a Save button. Refused, with
   * the escape hatch named in the message.
   */
  test('should refuse rowExpand on a system-source grid, naming the alternative', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { system: { endpoint: 'automation-runs' } },
      rowExpand: true,
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(false)
    expect(result.errors.join(' ')).toContain('not available on a system-source table')
    expect(result.errors.join(' ')).toContain('`sheet` with `dataSource.system`')

    // The control — the same binding without `rowExpand` validates cleanly, so
    // the assertion above measures the key and not the system source itself.
    const withoutExpand = decode(DataTableSchema)({
      dataSource: { system: { endpoint: 'automation-runs' } },
    })
    expect(validateDataTableColumns(withoutExpand, tables).valid).toBe(true)
  })

  test('should refuse rowExpand on a system-source grid even when fields are narrowed', () => {
    // `fields` carries names only; a system entry additionally needs its type,
    // so narrowing does not rescue the case.
    const dt = decode(DataTableSchema)({
      dataSource: { system: { endpoint: 'automation-runs' } },
      rowExpand: { fields: ['status'] },
    })
    expect(validateDataTableColumns(dt, tables).valid).toBe(false)
  })

  test('should validate dataSource.sort fields', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders', sort: [{ field: 'badSort', direction: 'asc' }] },
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(false)
    expect(result.errors[0]).toContain('dataSource.sort')
  })

  test('should validate dataSource.filter fields', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders', filter: [{ field: 'badFilter', operator: 'eq', value: 'x' }] },
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(false)
    expect(result.errors[0]).toContain('dataSource.filter')
  })

  test('should collect multiple errors', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      columns: [{ field: 'bad1' }],
      summary: [{ field: 'bad3', function: 'count' }],
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(false)
    expect(result.errors.length).toBe(2)
  })

  test('should pass with all valid references', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      columns: [{ field: 'name' }, { field: 'status' }],
      summary: [{ field: 'amount', function: 'sum' }],
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// DataTableSchema <-> tableFields agreement
// ---------------------------------------------------------------------------

/**
 * A data-table is defined ONCE: `DataTableSchema` (which drives the exported
 * `DataTable` TYPE and is what `validateDataTableColumns` reads) is BUILT FROM
 * `tableFields` (what `ComponentSchema` actually DECODES).
 *
 * Two unlinked definitions would let a key added to one and forgotten on the
 * other go silent in both directions, each failing differently:
 *
 *   - typed-but-not-decoded → REJECTED at `sovrium validate`
 *     (`onExcessProperty: 'error'`) while the type and the validator both
 *     claim to support it.
 *   - decoded-but-not-typed → invisible to anything typed as `DataTable`. It
 *     only "works" downstream because `Component` resolves to `any`.
 *
 * Derivation makes the divergence unrepresentable rather than merely detected. These tests assert that
 * derivation holds — if someone re-introduces a hand-written struct, the key
 * sets stop being identical and this fails.
 */
describe('DataTableSchema <-> tableFields', () => {
  test('the schema is derived from the decoded field record, key for key', async () => {
    const { tableFields } = await import('.')
    const schemaKeys = Object.keys(DataTableSchema.fields).sort()
    const decodedKeys = Object.keys(tableFields).sort()

    // Not "overlaps" — IDENTICAL.
    expect(schemaKeys).toEqual(decodedKeys)
  })

  test('the type carries the five keys the shared component modules bring', async () => {
    const { tableFields } = await import('.')
    const schemaKeys = Object.keys(DataTableSchema.fields)

    // Spread in from the shared component modules (core / responsive /
    // visibility / i18n / data-bound). `autoSave` is real, authorable and
    // honoured, so `keyof DataTable` has to carry it.
    for (const key of ['autoSave', 'i18n', 'props', 'responsive', 'visibility']) {
      expect(schemaKeys).toContain(key)
      expect(tableFields).toHaveProperty(key)
    }
  })

  test('re-exporting from ./index yields the same object, not a copy', async () => {
    const fromIndex = (await import('.')).tableFields
    const fromSchema = (await import('./schema')).tableFields

    // A copy would be a second source of truth wearing the same name.
    expect(fromIndex).toBe(fromSchema)
  })
})

// ---------------------------------------------------------------------------
// validateRowColorFields
// ---------------------------------------------------------------------------

/**
 * A raw config shaped the way `sovrium validate` holds it — a parsed object,
 * not a decoded `App`. The sweep reads `tables[].fields[].name` and every
 * `type: 'table'` component anywhere beneath `pages`.
 */
const rowColorConfig = (rowColorField: string | undefined, nested = false): unknown => {
  const dataTable = {
    type: 'table',
    dataSource: { table: 'tickets' },
    ...(rowColorField === undefined ? {} : { rowColorField }),
    columns: [{ field: 'subject' }],
  }
  return {
    name: 'app',
    tables: [
      {
        name: 'tickets',
        fields: [
          { name: 'subject', type: 'single-line-text' },
          { name: 'severity', type: 'status' },
        ],
      },
    ],
    pages: [
      {
        id: 'tickets',
        path: '/tickets',
        components: nested ? [{ type: 'container', children: [dataTable] }] : [dataTable],
      },
    ],
  }
}

describe('validateRowColorFields', () => {
  test('should accept a rowColorField naming a field that exists on the bound table', () => {
    expect(validateRowColorFields(rowColorConfig('severity'))).toEqual([])
  })

  test('should reject a rowColorField naming a field that does not exist', () => {
    const errors = validateRowColorFields(rowColorConfig('sevrity'))
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("rowColorField: field 'sevrity' not found in table 'tickets'")
    // The available list is what turns "wrong" into "did you mean" — a typo is
    // the whole failure mode this rule exists for.
    expect(errors[0]).toContain('subject, severity')
  })

  test('should reach a data-table nested inside a container', () => {
    // A shallow `pages[].components[]` sweep would silently exempt exactly the
    // nested surfaces an author is most likely to get wrong.
    expect(validateRowColorFields(rowColorConfig('sevrity', true))).toHaveLength(1)
  })

  test('should accept a config declaring no rowColorField at all', () => {
    expect(validateRowColorFields(rowColorConfig(undefined))).toEqual([])
  })

  test('should skip a system-source binding, which has no declared table to check', () => {
    const config = {
      tables: [{ name: 'tickets', fields: [{ name: 'subject' }] }],
      pages: [
        {
          components: [
            {
              type: 'table',
              dataSource: { system: { endpoint: '/api/admin/runs' } },
              rowColorField: 'status',
            },
          ],
        },
      ],
    }
    expect(validateRowColorFields(config)).toEqual([])
  })

  test('should stay silent about an unresolvable table — that is the table rule to report', () => {
    const config = {
      tables: [{ name: 'tickets', fields: [{ name: 'subject' }] }],
      pages: [
        {
          components: [
            {
              type: 'table',
              dataSource: { table: 'ticketz' },
              rowColorField: 'severity',
            },
          ],
        },
      ],
    }
    expect(validateRowColorFields(config)).toEqual([])
  })

  test('should tolerate a config with no tables and no pages', () => {
    expect(validateRowColorFields({})).toEqual([])
    expect(validateRowColorFields(null)).toEqual([])
    expect(validateRowColorFields(undefined)).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// System-field exemption + the raw-config entry point
// ---------------------------------------------------------------------------

describe('validateDataTableColumns — system fields', () => {
  // Deliberately a table whose declared fields contain NONE of the system
  // names, so every pass below is the exemption doing the work.
  const tables: ReadonlyMap<string, readonly string[]> = new Map([['orders', ['name', 'status']]])

  test('exempts the intrinsic DDL columns, which never appear in fields[]', () => {
    // `id` is the implicit auto-increment primary key, so a filter on it is a
    // filter on a real column.
    const dt = decode(DataTableSchema)({
      dataSource: {
        table: 'orders',
        filter: [{ field: 'id', operator: 'eq', value: '1' }],
        sort: [{ field: 'created_at', direction: 'desc' }],
      },
      columns: [{ field: 'id' }, { field: 'deleted_at' }, { field: 'updated_at' }],
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.errors).toEqual([])
    expect(result.valid).toBe(true)
  })

  test('exempts the camelCase spellings the record transformer promotes to the row', () => {
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      columns: [{ field: 'createdAt' }, { field: 'updatedAt' }, { field: 'createdBy' }],
    })
    expect(validateDataTableColumns(dt, tables).errors).toEqual([])
  })

  test('still rejects a near-miss typo of a system name', () => {
    // The exemption must not become a blanket amnesty: `createdat` is a typo,
    // not a column, and it renders empty exactly like any other bad reference.
    const dt = decode(DataTableSchema)({
      dataSource: { table: 'orders' },
      columns: [{ field: 'createdat' }],
    })
    const result = validateDataTableColumns(dt, tables)
    expect(result.valid).toBe(false)
    expect(result.errors[0]).toContain("field 'createdat' not found")
  })
})

describe('validateDataTableFieldReferences', () => {
  const config = {
    tables: [{ name: 'orders', fields: [{ name: 'name' }, { name: 'status' }] }],
    pages: [
      {
        components: [
          { type: 'table', dataSource: { table: 'orders' }, columns: [{ field: 'status' }] },
        ],
      },
    ],
  }

  test('reports nothing for a config whose references all resolve', () => {
    expect(validateDataTableFieldReferences(config)).toEqual([])
  })

  test('reports a column naming a field the bound table does not declare', () => {
    const broken = {
      ...config,
      pages: [
        {
          components: [
            {
              type: 'table',
              dataSource: { table: 'orders' },
              columns: [{ field: 'stauts' }],
            },
          ],
        },
      ],
    }
    const errors = validateDataTableFieldReferences(broken)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("columns: field 'stauts' not found in table 'orders'")
  })

  test('finds a data-table nested inside a container', () => {
    // The collector deep-walks on purpose: a shallow `pages[].components[]`
    // sweep would exempt exactly the nested surfaces authors get wrong most.
    const nested = {
      ...config,
      pages: [
        {
          components: [
            {
              type: 'container',
              children: [
                {
                  type: 'table',
                  dataSource: { table: 'orders' },
                  columns: [{ field: 'nope' }],
                },
              ],
            },
          ],
        },
      ],
    }
    expect(validateDataTableFieldReferences(nested)).toHaveLength(1)
  })

  test('does not throw on a data-table whose config is nested under `props`', () => {
    // A data-table may nest its entire config under `props`. Such a component binds to
    // nothing this rule can check, so it is skipped: a bare `'table' in dataSource` would
    // throw a TypeError on it and end the whole CLI with "Unexpected error".
    const propsNested = {
      ...config,
      pages: [
        {
          components: [{ type: 'table', props: { dataSource: { table: 'orders' } } }],
        },
      ],
    }
    expect(() => validateDataTableFieldReferences(propsNested)).not.toThrow()
    expect(validateDataTableFieldReferences(propsNested)).toEqual([])
  })

  test('tolerates a config with no tables and no pages', () => {
    expect(validateDataTableFieldReferences({})).toEqual([])
    expect(validateDataTableFieldReferences(null)).toEqual([])
    expect(validateDataTableFieldReferences(undefined)).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// Account lists and the phone layout
// ---------------------------------------------------------------------------

describe('tableFields — account lists and phone rows', () => {
  const decodeTable = Schema.decodeUnknownSync(Schema.Struct(tableFields))

  test('binds a table to the reader’s API keys', () => {
    expect(decodeTable({ dataSource: { auth: 'apiKeys' } }).dataSource).toEqual({ auth: 'apiKeys' })
  })

  test('decodes the three row layouts and refuses another', () => {
    expect(decodeTable({ phoneLayout: 'rows' }).phoneLayout).toBe('rows')
    expect(decodeTable({ phoneLayout: 'scroll' }).phoneLayout).toBe('scroll')
    expect(decodeTable({ phoneLayout: 'rows-always' }).phoneLayout).toBe('rows-always')
    expect(() => decodeTable({ phoneLayout: 'cards' })).toThrow('at ["phoneLayout"]')
  })

  test('places the view options in the bottom bar or the toolbar, and refuses another place', () => {
    expect(decodeTable({ viewOptions: 'toolbar' }).viewOptions).toBe('toolbar')
    expect(decodeTable({ viewOptions: 'bottom-bar' }).viewOptions).toBe('bottom-bar')
    expect(decodeTable({}).viewOptions).toBeUndefined()
    expect(() => decodeTable({ viewOptions: 'header' })).toThrow('at ["viewOptions"]')
  })

  test('may hide the Views switcher, and draws it unless told not to', () => {
    expect(decodeTable({ viewSwitcher: false }).viewSwitcher).toBe(false)
    expect(decodeTable({ viewSwitcher: true }).viewSwitcher).toBe(true)
    expect(decodeTable({}).viewSwitcher).toBeUndefined()
    expect(() => decodeTable({ viewSwitcher: 'hidden' })).toThrow('at ["viewSwitcher"]')
  })
})

describe('DataTableSchema.publishes — the selected rows on a channel', () => {
  const decode = Schema.decodeUnknownSync(DataTableSchema)

  test('a grid of projects publishes the selected project to the grid of its tasks', () => {
    const grid = decode({
      type: 'table',
      dataSource: { table: 'projects' },
      selection: { mode: 'multiple' },
      publishes: { bindTo: 'project', field: 'project', operator: 'in' },
    })
    expect(grid.publishes).toEqual({ bindTo: 'project', field: 'project', operator: 'in' })
  })
})
