/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateTableNameReferences } from './table-name-references'

const contacts = { name: 'contacts', fields: [{ name: 'full_name' }] }

/** A one-page config carrying `components`, alongside the `contacts` table. */
const pageWith = (...components: readonly unknown[]) => ({
  name: 'app',
  tables: [contacts],
  pages: [{ path: '/p', name: 'P', components }],
})

describe('validateTableNameReferences', () => {
  test('accepts a config with no pages at all', () => {
    expect(validateTableNameReferences({ name: 'app' })).toEqual([])
  })

  test('accepts a binding naming a declared table', () => {
    const errors = validateTableNameReferences(
      pageWith({ type: 'kpi', dataSource: { table: 'contacts' } })
    )
    expect(errors).toEqual([])
  })

  test('names the surface, the offending name and the declared tables', () => {
    const errors = validateTableNameReferences(
      pageWith({ type: 'kpi', dataSource: { table: 'contatcs' } })
    )
    expect(errors).toEqual([
      "kpi.dataSource.table: Table 'contatcs' not found. Available: contacts",
    ])
  })

  /**
   * `(none)` rather than an empty tail. A config that declares no tables at all
   * is the likeliest way to reach this message — the author bound a component
   * before writing the table — and `Available: ` trailing into nothing reads
   * like a truncated report rather than an answer.
   */
  test('says so when the config declares no tables', () => {
    const errors = validateTableNameReferences({
      name: 'app',
      pages: [{ path: '/p', name: 'P', components: [{ type: 'kpi', dataSource: { table: 'x' } }] }],
    })
    expect(errors[0]).toContain('Available: (none)')
  })

  /**
   * EVERY offender, not the first: an author correcting one typo would
   * otherwise meet the next on the following run, and a dashboard is exactly
   * where several get written at once.
   */
  test('reports every offender in one run', () => {
    const errors = validateTableNameReferences(
      pageWith(
        { type: 'kpi', dataSource: { table: 'a_typo' } },
        { type: 'chart', dataSource: { table: 'b_typo' } }
      )
    )
    expect(errors).toHaveLength(2)
    expect(errors.join('\n')).toContain('a_typo')
    expect(errors.join('\n')).toContain('b_typo')
  })

  test('finds a binding nested inside a container', () => {
    const errors = validateTableNameReferences(
      pageWith({
        type: 'container',
        children: [{ type: 'gallery', dataSource: { table: 'nested_typo' } }],
      })
    )
    expect(errors).toEqual([
      "gallery.dataSource.table: Table 'nested_typo' not found. Available: contacts",
    ])
  })

  test('checks a crud action table, which rides on an action rather than a dataSource', () => {
    const errors = validateTableNameReferences(
      pageWith({
        type: 'button',
        content: 'New',
        action: { type: 'crud', operation: 'create', table: 'crud_typo' },
      })
    )
    expect(errors).toEqual(["crud.table: Table 'crud_typo' not found. Available: contacts"])
  })

  test('checks the table an openImport action writes to', () => {
    const errors = validateTableNameReferences(
      pageWith({
        type: 'button',
        content: 'Import',
        action: { action: 'openImport', table: 'leads' },
      })
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('(openImport).table')
    expect(errors[0]).toContain("Table 'leads' not found")
  })

  /**
   * A page, a collection and a sidebar section carry no `type`, which is
   * exactly why the component walks never reached them. They are named by the
   * path the author wrote them at instead.
   */
  test('names a page-level surface by its config path', () => {
    const errors = validateTableNameReferences({
      name: 'app',
      tables: [contacts],
      pages: [
        {
          path: '/d/:id',
          name: 'D',
          dataSource: { table: 'page_typo', mode: 'single', param: 'id' },
          components: [],
        },
        { path: '/c/:slug', name: 'C', collection: { table: 'coll_typo' }, components: [] },
        {
          path: '/n',
          name: 'N',
          layout: { sidebar: [{ dataSource: { table: 'side_typo' } }] },
          components: [],
        },
      ],
    })
    expect(errors).toEqual([
      "pages[0].dataSource.table: Table 'page_typo' not found. Available: contacts",
      "pages[1].collection.table: Table 'coll_typo' not found. Available: contacts",
      "pages[2].layout.sidebar[0].dataSource.table: Table 'side_typo' not found. Available: contacts",
    ])
  })

  /**
   * Which table `/records/:table` binds to is a fact about the REQUEST. A rule
   * keyed on "this name is not in `app.tables`" breaks the records-explorer
   * page by construction, so the exemption is pinned here rather than only in
   * the E2E control.
   */
  test('keeps accepting a $param route reference', () => {
    const errors = validateTableNameReferences(
      pageWith({ type: 'kpi', dataSource: { table: '$param.table' } })
    )
    expect(errors).toEqual([])
  })

  /** A reserved name is served by the platform without an `app.tables[]` entry. */
  test('accepts a reserved platform table name', () => {
    const errors = validateTableNameReferences(
      pageWith({ type: 'kpi', dataSource: { table: 'design_system_specimens' } })
    )
    expect(errors).toEqual([])
  })

  /**
   * A system-source binding carries no `table` key at all, so it is skipped by
   * construction rather than by an exemption that could fall out of step with
   * the schema.
   */
  test('ignores a system-source binding', () => {
    const errors = validateTableNameReferences(
      pageWith({ type: 'list', dataSource: { system: { endpoint: '/api/admin/runs' } } })
    )
    expect(errors).toEqual([])
  })

  /**
   * `table` and `select` are reported by name elsewhere. Repeating them here
   * would give one mistake two voices — and two different wordings.
   */
  test('leaves the two surfaces another rule already reports to that rule', () => {
    const errors = validateTableNameReferences(
      pageWith(
        { type: 'table', dataSource: { table: 'grid_typo' } },
        { type: 'select', dataSource: { table: 'select_typo', displayField: 'full_name' } }
      )
    )
    expect(errors).toEqual([])
  })

  /** Malformed raw config: the structural decode owns that verdict, not this rule. */
  test('ignores a non-string table name', () => {
    const errors = validateTableNameReferences(pageWith({ type: 'kpi', dataSource: { table: 42 } }))
    expect(errors).toEqual([])
  })
})

describe('validateTableNameReferences — an array is not a source struct', () => {
  test('a dataSource written as an array binds no table', () => {
    expect(
      validateTableNameReferences(pageWith({ type: 'kpi', dataSource: [{ table: 'ghost' }] }))
    ).toEqual([])
  })
})
