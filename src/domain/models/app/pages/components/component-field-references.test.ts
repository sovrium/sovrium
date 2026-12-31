/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  COMPONENT_FIELD_REFERENCE_PATHS,
  collectComponents,
  collectComponentsOfType,
  validateComponentFieldReferences,
} from './component-field-references'

/** One table, two declared fields, so every pass below is doing real work. */
const withComponents = (...components: readonly unknown[]) => ({
  tables: [{ name: 'deals', fields: [{ name: 'stage' }, { name: 'priority' }] }],
  pages: [{ components }],
})

describe('collectComponents', () => {
  test('finds components nested inside containers', () => {
    const config = withComponents({
      type: 'container',
      children: [{ type: 'kanban' }],
    })
    expect(collectComponents(config).map((c) => c['type'])).toEqual(['container', 'kanban'])
  })

  test('filters by type', () => {
    const config = withComponents({ type: 'kanban' }, { type: 'event-calendar' })
    expect(collectComponentsOfType(config, 'event-calendar')).toHaveLength(1)
  })

  test('tolerates an empty or absent config', () => {
    expect(collectComponents({})).toEqual([])
    expect(collectComponents(null)).toEqual([])
    expect(collectComponents(undefined)).toEqual([])
  })
})

describe('validateComponentFieldReferences', () => {
  test('accepts references to declared fields', () => {
    const config = withComponents({
      type: 'kanban',
      dataSource: { table: 'deals' },
      kanbanGroupBy: { field: 'stage' },
      colorField: 'priority',
    })
    expect(validateComponentFieldReferences(config)).toEqual([])
  })

  test('rejects a kanban colorField naming nothing', () => {
    const config = withComponents({
      type: 'kanban',
      dataSource: { table: 'deals' },
      colorField: 'prioirty',
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("kanban.colorField: field 'prioirty' not found in table 'deals'")
  })

  test('rejects a nested `card.colorField` — the key that motivated this module', () => {
    // A typo here fails as loudly as the identical typo on a table's
    // `kanbanGroupBy`.
    const config = withComponents({
      type: 'kanban',
      dataSource: { table: 'deals' },
      card: { colorField: 'nope' },
    })
    expect(validateComponentFieldReferences(config)[0]).toContain('kanban.card.colorField')
  })

  test('rejects a swimlanes.field naming nothing — the lane axis is checked like the column axis', () => {
    // The second grouping axis names a table field in exactly the grammar the
    // first one does, so it earns exactly the same check. Unchecked, a lane
    // board would silently draw one lane per record.
    const config = withComponents({
      type: 'kanban',
      dataSource: { table: 'deals' },
      kanbanGroupBy: { field: 'stage' },
      swimlanes: { field: 'teem' },
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("kanban.swimlanes.field: field 'teem' not found in table 'deals'")
  })

  test('rejects a column figure over a field naming nothing', () => {
    const config = withComponents({
      type: 'kanban',
      dataSource: { table: 'deals' },
      kanbanGroupBy: { field: 'stage', aggregate: { field: 'amont', function: 'sum' } },
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('kanban.kanbanGroupBy.aggregate.field')
  })

  test('accepts a two-axis board whose lane field is declared', () => {
    const config = withComponents({
      type: 'kanban',
      dataSource: { table: 'deals' },
      kanbanGroupBy: { field: 'stage' },
      swimlanes: { field: 'priority' },
    })
    expect(validateComponentFieldReferences(config)).toEqual([])
  })

  test('rejects every bad calendar binding, and only the bad ones', () => {
    const config = withComponents({
      type: 'event-calendar',
      dataSource: { table: 'deals' },
      dateField: 'stage',
      endDateField: 'nope1',
      labelField: 'priority',
      colorField: 'nope2',
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(2)
    expect(errors.join('\n')).toContain('calendar.endDateField')
    expect(errors.join('\n')).toContain('calendar.colorField')
  })

  test('reads a record-bound timeline’s bindings from `props`, where its builder reads them', () => {
    const config = withComponents({
      type: 'timeline',
      dataSource: { table: 'deals' },
      props: { startField: 'stage', endField: 'nope' },
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('timeline.props.endField')
  })

  test('exempts system columns, which never appear in fields[]', () => {
    const config = withComponents({
      type: 'event-calendar',
      dataSource: { table: 'deals' },
      dateField: 'created_at',
      labelField: 'createdBy',
    })
    expect(validateComponentFieldReferences(config)).toEqual([])
  })

  test('skips a system-source binding, which describes an endpoint not a table', () => {
    const config = withComponents({
      type: 'kanban',
      dataSource: { system: { endpoint: '/api/admin/x' } },
      colorField: 'whatever',
    })
    expect(validateComponentFieldReferences(config)).toEqual([])
  })

  test('skips an unresolvable table name — that is the table rule to report', () => {
    // Reporting it here too would say the same thing twice in two voices.
    const config = withComponents({
      type: 'kanban',
      dataSource: { table: 'ghosts' },
      colorField: 'whatever',
    })
    expect(validateComponentFieldReferences(config)).toEqual([])
  })

  test('does not throw on malformed raw config', () => {
    expect(() =>
      validateComponentFieldReferences(
        withComponents(
          { type: 'kanban', dataSource: 'not-an-object', colorField: 'x' },
          { type: 'event-calendar', dataSource: { table: 'deals' }, dateField: 42 },
          { type: 'kanban' }
        )
      )
    ).not.toThrow()
    expect(
      validateComponentFieldReferences(
        withComponents({ type: 'event-calendar', dataSource: { table: 'deals' }, dateField: 42 })
      )
    ).toEqual([])
  })

  test('finds a kanban nested inside a container', () => {
    const config = withComponents({
      type: 'container',
      children: [{ type: 'kanban', dataSource: { table: 'deals' }, colorField: 'nope' }],
    })
    expect(validateComponentFieldReferences(config)).toHaveLength(1)
  })

  test('leaves table to its own richer validator (no double-reporting)', () => {
    // `validateDataTableColumns` already covers columns/groupBy/summary/sort/
    // filter; registering table here would report each error twice.
    expect(COMPONENT_FIELD_REFERENCE_PATHS['table']).toBeUndefined()
    const config = withComponents({
      type: 'table',
      dataSource: { table: 'deals' },
      columns: [{ field: 'nope' }],
    })
    expect(validateComponentFieldReferences(config)).toEqual([])
  })
})

describe('validateComponentFieldReferences — array-valued paths', () => {
  test('names the ARRAY INDEX, not just the field', () => {
    // A form carrying twenty inputs is not searchable by field name alone, so
    // the index is the part that makes the report actionable.
    const config = withComponents({
      type: 'form',
      dataSource: { table: 'deals' },
      fields: [{ field: 'stage' }, { field: 'prioirty' }],
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("form.fields[1].field: field 'prioirty' not found in table 'deals'")
  })

  test('reports each bad element at its own position', () => {
    const config = withComponents({
      type: 'form',
      dataSource: { table: 'deals' },
      fields: [{ field: 'nope1' }, { field: 'stage' }, { field: 'nope2' }],
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(2)
    expect(errors[0]).toContain('form.fields[0].field')
    expect(errors[1]).toContain('form.fields[2].field')
  })

  test('the one `form` key covers a table-bound form, and no second key shadows it', () => {
    // There is one `form` literal, so there must be no `data-form` key: the
    // registry would advertise a type the union refuses and leave a reader
    // looking for the difference.
    expect(COMPONENT_FIELD_REFERENCE_PATHS['data-form']).toBeUndefined()

    // AND a form with a `dataSource` is validated under the `form` key.
    const config = withComponents({
      type: 'form',
      dataSource: { table: 'deals' },
      fields: [{ field: 'nope' }],
    })
    expect(validateComponentFieldReferences(config)[0]).toContain('form.fields[0].field')
  })

  test('walks an array nested under object hops (`card.footer[]`)', () => {
    const config = withComponents({
      type: 'kanban',
      dataSource: { table: 'deals' },
      card: { footer: [{ field: 'stage' }, { field: 'nope' }] },
    })
    expect(validateComponentFieldReferences(config)[0]).toContain('kanban.card.footer[1].field')
  })

  test('honours a terminal key that is not `field` (`recordFields[].name`)', () => {
    // The same rule with a different spelling.
    const config = withComponents({
      type: 'sheet',
      dataSource: { table: 'deals' },
      recordFields: [{ name: 'nope', type: 'email' }],
    })
    expect(validateComponentFieldReferences(config)[0]).toContain('sheet.recordFields[0].name')
  })

  test("checks a sheet entry's and a footer action's `visibleWhen.field`", () => {
    // A condition on a field that does not exist would hide its target on
    // every record, silently: it is refused like the entry's own `name`.
    const config = withComponents({
      type: 'sheet',
      dataSource: { table: 'deals' },
      recordFields: [
        { name: 'stage', type: 'single-line-text' },
        { name: 'priority', type: 'single-line-text', visibleWhen: { field: 'state', eq: 'won' } },
      ],
      actions: [
        { label: 'Win', visibleWhen: { field: 'stage', neq: 'won' }, action: { type: 'fetch' } },
        { label: 'Lose', visibleWhen: { field: 'phase', neq: 'lost' }, action: { type: 'fetch' } },
      ],
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(2)
    expect(errors[0]).toContain(
      "sheet.recordFields[1].visibleWhen.field: field 'state' not found in table 'deals'"
    )
    expect(errors[1]).toContain(
      "sheet.actions[1].visibleWhen.field: field 'phase' not found in table 'deals'"
    )
  })

  test('checks bare-string elements, including an array nested in an array', () => {
    const config = withComponents({
      type: 'form',
      dataSource: { table: 'deals' },
      fieldGroups: [
        { label: 'A', fields: ['stage'] },
        { label: 'B', fields: ['priority', 'nope'] },
      ],
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("form.fieldGroups[1].fields[1]: field 'nope'")
  })

  test('checks scalar aggregate bindings on chart and kpi', () => {
    const config = withComponents(
      {
        type: 'chart',
        dataSource: { table: 'deals' },
        series: [{ field: 'nope1' }],
        chartAggregate: { function: 'sum', field: 'nope2', groupBy: 'nope3' },
      },
      { type: 'kpi', dataSource: { table: 'deals' }, kpiAggregate: { function: 'sum', field: 'x' } }
    )
    const joined = validateComponentFieldReferences(config).join('\n')
    expect(joined).toContain('chart.series[0].field')
    expect(joined).toContain('chart.chartAggregate.field')
    expect(joined).toContain('chart.chartAggregate.groupBy')
    expect(joined).toContain('kpi.kpiAggregate.field')
  })

  test('checks the shared dataSource paths on components other than table', () => {
    // The rule follows the DATA, not the component type: the identical
    // three-line filter must fail under a KPI tile exactly as it does under a
    // grid, not pass in silence.
    const config = withComponents(
      {
        type: 'kpi',
        dataSource: { table: 'deals', filter: [{ field: 'nope', operator: 'eq', value: 1 }] },
      },
      {
        type: 'kanban',
        dataSource: { table: 'deals', sort: [{ field: 'nope', direction: 'asc' }] },
      }
    )
    const joined = validateComponentFieldReferences(config).join('\n')
    expect(joined).toContain('kpi.dataSource.filter[0].field')
    expect(joined).toContain('kanban.dataSource.sort[0].field')
  })

  test('checks `dataSource.fields[]` on a table, and only that', () => {
    // The projection is the one shared path the table validator never
    // reads, so it is the one shared path NOT subtracted for that type —
    // `filter`/`sort` stay its to report, exactly once.
    const config = withComponents({
      type: 'table',
      dataSource: {
        table: 'deals',
        fields: ['stage', 'nope'],
        filter: [{ field: 'alsoNope', operator: 'eq', value: 1 }],
        sort: [{ field: 'stillNope', direction: 'asc' }],
      },
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('table.dataSource.fields[1]')
  })

  test('exempts system columns in array positions exactly as in scalar ones', () => {
    // Resolved through the shared derived namespace — a seventh hand-written
    // copy of that set is what this pins against.
    const config = withComponents({
      type: 'form',
      dataSource: { table: 'deals' },
      fields: [{ field: 'id' }, { field: 'created_at' }, { field: 'createdAt' }],
    })
    expect(validateComponentFieldReferences(config)).toEqual([])
  })

  test('skips an endpoint-bound form, which names JSON body keys not columns', () => {
    // Decidable because it declares no `dataSource` at all — the same
    // precondition that skips a system-source binding.
    const config = withComponents({
      type: 'form',
      endpoint: { url: '/api/subscribe', method: 'POST' },
      fields: [{ field: 'emailAddress' }],
    })
    expect(validateComponentFieldReferences(config)).toEqual([])
  })

  test('tolerates an absent array, an empty one, and a non-array under `[]`', () => {
    // A component that declares no `fieldGroups` has made no mistake; a
    // non-array there is malformed raw config the structural decode owns.
    const config = withComponents(
      { type: 'form', dataSource: { table: 'deals' } },
      { type: 'form', dataSource: { table: 'deals' }, fields: [] },
      { type: 'form', dataSource: { table: 'deals' }, fields: 'not-an-array' },
      { type: 'form', dataSource: { table: 'deals' }, fields: [{ field: 42 }, null, 'bare'] }
    )
    expect(validateComponentFieldReferences(config)).toEqual([])
  })
})

// ============================================================================
// Lenient resolution — the validator must reach the SAME verdict as the
// renderer that will draw the config.
//
// `crud-form-field-resolver.ts` folds `firstName` onto a `first_name` column.
// Comparing exactly here would refuse, at boot, configs the renderer renders.
// ============================================================================
const withSnakeCaseTable = (...components: readonly unknown[]) => ({
  tables: [{ name: 'contacts', fields: [{ name: 'first_name' }, { name: 'last_name' }] }],
  pages: [{ components }],
})

describe('validateComponentFieldReferences — folding matches the renderer', () => {
  test('accepts a camelCase `fields[].field` against a snake_case column', () => {
    const config = withSnakeCaseTable({
      type: 'form',
      dataSource: { table: 'contacts' },
      fields: [{ field: 'firstName' }, { field: 'lastName' }],
    })
    expect(validateComponentFieldReferences(config)).toEqual([])
  })

  // The folding is a convention bridge, not an excuse: a real typo must still
  // be reported, or the validator stops earning its keep.
  test('still reports a name no column matches under either convention', () => {
    const config = withSnakeCaseTable({
      type: 'form',
      dataSource: { table: 'contacts' },
      fields: [{ field: 'firstNam' }],
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("field 'firstNam' not found in table 'contacts'")
  })

  // The lenient set is deliberately one entry. `fieldGroups[].fields[]` sits on
  // the SAME component but its renderer keys a Map on the exact name
  // (`crud-form/layout.tsx`), so folding it here would accept a name the form
  // then silently drops — the failure this validator exists to end.
  test('does NOT fold `fieldGroups[].fields[]`, whose renderer matches exactly', () => {
    const config = withSnakeCaseTable({
      type: 'form',
      dataSource: { table: 'contacts' },
      fieldGroups: [{ label: 'Identity', fields: ['firstName'] }],
    })
    const errors = validateComponentFieldReferences(config)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('form.fieldGroups[0].fields[0]')
  })

  test('does NOT fold another component whose renderer matches exactly', () => {
    const config = withSnakeCaseTable({
      type: 'event-calendar',
      dataSource: { table: 'contacts' },
      colorField: 'firstName',
    })
    expect(validateComponentFieldReferences(config)).toHaveLength(1)
  })
})

describe('validateComponentFieldReferences — an array is not a data source', () => {
  test('a dataSource written as an array binds no table, so no field is checked', () => {
    expect(
      validateComponentFieldReferences(
        withComponents({ type: 'kanban', dataSource: [{ table: 'deals' }], groupBy: 'ghost' })
      )
    ).toEqual([])
  })
})
