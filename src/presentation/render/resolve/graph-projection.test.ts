/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for `projectGraph`.
 *
 * The E2E specs in `specs/pages/data-components/data-graph/` already drive this
 * module end to end, so these cover only what a live instance cannot cheaply
 * produce: a node two columns both admit, a sort field only some nodes carry,
 * the band/sort composition rule, and an edge naming an endpoint that is not
 * there. Each of those is a real body an endpoint could emit and none of them
 * is expressible as an `app.ts` a test could boot.
 *
 * The sibling `matrix-projection.test.ts` covers its own ladder the same way.
 */

import { describe, expect, test } from 'bun:test'
import { projectGraph } from '@/presentation/render/resolve/graph-projection'
import type { GraphColumn } from '@/domain/models/app/pages/components/component-types/data/graph'
import type { GraphView } from '@/presentation/render/resolve/graph-view'

const column = (
  partial: Partial<GraphColumn> & { readonly kinds: readonly string[] }
): GraphColumn => ({ label: 'Column', ...partial }) as GraphColumn

/** Narrow to the drawing arm, failing loudly rather than returning undefined. */
const drawing = (view: GraphView): Extract<GraphView, { kind: 'drawing' }> => {
  if (view.kind !== 'drawing') throw new Error(`expected a drawing, got ${view.kind}`)
  return view
}

const labelsOf = (view: GraphView, index: number): readonly string[] =>
  drawing(view)
    .columns[index]!.bands.flatMap((band) => band.nodes)
    .map((node) => node.label)

describe('projectGraph', () => {
  test('places a node into the FIRST column that admits it, never both', () => {
    const view = projectGraph(
      { nodes: [{ id: 'a', kind: 'role', label: 'engineer' }], edges: [] },
      {
        columns: [
          column({ kinds: ['role'], label: 'Left' }),
          column({ kinds: ['role'], label: 'Right' }),
        ],
      }
    )
    expect(labelsOf(view, 0)).toEqual(['engineer'])
    // The ordered-partition rule: a node admitted twice would otherwise be
    // drawn in two places and connected to itself.
    expect(labelsOf(view, 1)).toEqual([])
  })

  test('renders one column per DECLARED entry, including one that admits nothing', () => {
    const view = projectGraph(
      { nodes: [{ id: 'a', kind: 'role', label: 'engineer' }], edges: [] },
      {
        columns: [
          column({ kinds: ['role'], label: 'Grant sources' }),
          column({ kinds: ['bucket'], label: 'Resources' }),
        ],
      }
    )
    // The DOM contract is one `[data-graph-column]` per declared entry, so an
    // instance with no bucket leaves an EMPTY column rather than an absent one.
    expect(drawing(view).columns).toHaveLength(2)
    expect(labelsOf(view, 1)).toEqual([])
  })

  test('orders by sortBy, putting nodes that do NOT carry the field last', () => {
    const view = projectGraph(
      {
        nodes: [
          { id: 'open', kind: 'open', label: 'Everyone' },
          { id: 'r1', kind: 'role', label: 'viewer', level: 10 },
          { id: 'r2', kind: 'role', label: 'owner', level: 90 },
        ],
        edges: [],
      },
      {
        columns: [column({ kinds: ['role', 'open'], sortBy: 'level', sortDirection: 'desc' })],
      }
    )
    // The open rung ranks on no ladder, so it can neither sort among the
    // levelled roles nor be dropped: it keeps source order, after those that do.
    expect(labelsOf(view, 0)).toEqual(['owner', 'viewer', 'Everyone'])
  })

  test('bands follow the SORT order, and each band is internally ranked', () => {
    const view = projectGraph(
      {
        nodes: [
          { id: 'p1', kind: 'page', label: 'low-page', family: 'pages', level: 1 },
          { id: 't1', kind: 'table', label: 'top-table', family: 'tables', level: 9 },
          { id: 't2', kind: 'table', label: 'mid-table', family: 'tables', level: 5 },
        ],
        edges: [],
      },
      {
        columns: [
          column({
            kinds: ['table', 'page'],
            groupBy: 'family',
            sortBy: 'level',
            sortDirection: 'desc',
          }),
        ],
      }
    )
    const bands = drawing(view).columns[0]!.bands
    // `tables` leads because its first member tops the sort — the schema's
    // composition rule: families, each internally ranked, NOT one flat ranking
    // with the family labels sprinkled through it.
    expect(bands.map((band) => band.value)).toEqual(['tables', 'pages'])
    expect(bands[0]!.nodes.map((node) => node.label)).toEqual(['top-table', 'mid-table'])
  })

  test('a node missing the groupBy field lands in a trailing UNNAMED band', () => {
    const view = projectGraph(
      {
        nodes: [
          { id: 'a', kind: 'table', label: 'homeless' },
          { id: 'b', kind: 'table', label: 'housed', family: 'tables' },
        ],
        edges: [],
      },
      { columns: [column({ kinds: ['table'], groupBy: 'family' })] }
    )
    expect(drawing(view).columns[0]!.bands.map((band) => band.value)).toEqual(['tables', undefined])
  })

  test('drops an edge whose endpoint the body does not carry, and keeps drawing', () => {
    const view = projectGraph(
      {
        nodes: [{ id: 'a', kind: 'role', label: 'engineer' }],
        edges: [
          { id: 'e1', from: 'a', to: 'ghost', kind: 'grant' },
          { id: 'e2', from: 'a', to: 'a', kind: 'grant' },
        ],
      },
      { columns: [column({ kinds: ['role'] })] }
    )
    // The wire's own schema calls a dangling endpoint a producer bug and says a
    // schema cannot express the cross-field reference that would catch it. A
    // map that crashed on one bad edge would tell the operator nothing about
    // the ninety good ones.
    expect(drawing(view).edges.map((edge) => edge.id)).toEqual(['e2'])
  })

  test('drops an edge to a node no column admitted — the only edge filter there is', () => {
    const view = projectGraph(
      {
        nodes: [
          { id: 'a', kind: 'role', label: 'engineer' },
          { id: 'b', kind: 'automation', label: 'sweep' },
        ],
        edges: [{ id: 'e1', from: 'a', to: 'b', kind: 'trigger' }],
      },
      { columns: [column({ kinds: ['role'] })] }
    )
    expect(drawing(view).edges).toHaveLength(0)
  })

  test('is EMPTY only when no column admits a single node', () => {
    const view = projectGraph(
      {
        nodes: [{ id: 'a', kind: 'automation', label: 'sweep' }],
        edges: [],
        degraded: ['principals'],
      },
      { columns: [column({ kinds: ['role'] })] }
    )
    expect(view.kind).toBe('empty')
    // Degraded travels WITH the empty read: an absence produced by an
    // unreadable source must stay distinguishable from an honest emptiness.
    expect(view.kind === 'empty' ? view.degraded : []).toEqual(['principals'])
  })

  test('nodes present and no edge between them is SPARSE, and still a drawing', () => {
    const view = projectGraph(
      { nodes: [{ id: 'a', kind: 'table', label: 'orphaned' }], edges: [] },
      { columns: [column({ kinds: ['table'] })] }
    )
    // A resource nobody has been granted is a FINDING, not a blank.
    expect(view.kind).toBe('drawing')
    expect(drawing(view).edges).toHaveLength(0)
  })

  test('assigns a shape per kind by first appearance, and keys the legend off what is DRAWN', () => {
    const view = projectGraph(
      {
        nodes: [
          { id: 'a', kind: 'table', label: 'invoices' },
          { id: 'b', kind: 'page', label: 'brochure' },
          { id: 'c', kind: 'table', label: 'orders' },
        ],
        edges: [],
      },
      // `bucket` is DECLARED and the instance has none: the key must not show a
      // shape the figure does not contain.
      { columns: [column({ kinds: ['table', 'page', 'bucket'] })] }
    )
    expect(drawing(view).shapes).toEqual({ table: 0, page: 1 })
    expect(drawing(view).legend.map((entry) => entry.kind)).toEqual(['table', 'page'])
  })

  test('twin rows name the column, the band and the nodes reached DIRECTLY', () => {
    const view = projectGraph(
      {
        nodes: [
          { id: 'r', kind: 'role', label: 'engineer' },
          { id: 't', kind: 'table', label: 'invoices', family: 'tables' },
        ],
        edges: [{ id: 'e1', from: 'r', to: 't', kind: 'grant' }],
      },
      {
        columns: [
          column({ kinds: ['role'], label: 'Grant sources' }),
          column({ kinds: ['table'], label: 'Resources', groupBy: 'family' }),
        ],
      }
    )
    const rows = drawing(view).twinRows
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      label: 'engineer',
      columnLabel: 'Grant sources',
      reaches: ['grant invoices'],
    })
    // The target reaches nothing: `reaches` is the edges as text, not the
    // transitive reach SET, which is the island's rendering decision.
    expect(rows[1]).toMatchObject({ columnLabel: 'Resources', band: 'tables', reaches: [] })
  })

  test('reads the declared nodesKey and edgesKey rather than the defaults', () => {
    const view = projectGraph(
      {
        vertices: [
          { id: 'a', kind: 'role', label: 'engineer' },
          { id: 'b', kind: 'role', label: 'viewer' },
        ],
        links: [{ id: 'e1', from: 'a', to: 'b', kind: 'grant' }],
      },
      { columns: [column({ kinds: ['role'] })], nodesKey: 'vertices', edgesKey: 'links' }
    )
    expect(labelsOf(view, 0)).toEqual(['engineer', 'viewer'])
    expect(drawing(view).edges).toHaveLength(1)
  })
})
