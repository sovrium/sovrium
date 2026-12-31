/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { narrowToNode } from './organisation-graph-narrowing-service'
import type { NarrowableGraph } from './organisation-graph-narrowing-service'
import type {
  AdminOrganisationGraphEdge,
  AdminOrganisationGraphNode,
} from '@/domain/models/api/admin/organisation/graph'

const node = (
  id: string,
  kind: AdminOrganisationGraphNode['kind'],
  label: string
): AdminOrganisationGraphNode => ({ id, kind, label, inFinding: false })

const edge = (
  from: string,
  to: string,
  kind: AdminOrganisationGraphEdge['kind']
): AdminOrganisationGraphEdge => ({ id: `${kind}:${from}->${to}`, from, to, kind })

/**
 * Two disjoint access paths plus one automation lane.
 *
 * `invoices` is reached only through `engineer`, which only `person:1` stands
 * in; `companies` is reached only through the open rung. Nothing joins the two,
 * which is what makes "an unrelated resource is gone" a real assertion rather
 * than a property of a graph with one component.
 */
const graph: NarrowableGraph = {
  nodes: [
    node('person:1', 'person', 'Lea Fontaine'),
    node('person:2', 'person', 'Sam Diaz'),
    node('role:engineer', 'role', 'engineer'),
    node('open', 'open', 'Everyone'),
    node('table:invoices', 'table', 'invoices'),
    node('table:companies', 'table', 'companies'),
    node('automation:nightly', 'automation', 'nightly'),
    node('step:nightly:0', 'step', 'send'),
  ],
  edges: [
    edge('person:1', 'role:engineer', 'member'),
    edge('role:engineer', 'table:invoices', 'grant'),
    edge('open', 'table:companies', 'grant'),
    edge('automation:nightly', 'step:nightly:0', 'step'),
  ],
  exceptions: [
    {
      id: 'exception:field:invoices:read:amount',
      resourceNodeId: 'table:invoices',
      resource: 'invoices',
      scope: 'field',
      op: 'read',
      field: 'amount',
      detail: 'Only engineer may read amount.',
    },
    {
      id: 'exception:field:companies:read:siret',
      resourceNodeId: 'table:companies',
      resource: 'companies',
      scope: 'field',
      op: 'read',
      field: 'siret',
      detail: 'Only admin may read siret.',
    },
  ],
}

describe('narrowToNode', () => {
  test('When narrowing to a resource Then everything that reaches it survives', () => {
    const narrowed = narrowToNode(graph, 'table:invoices')

    expect(narrowed.nodes.map((n) => n.id).sort()).toEqual([
      'person:1',
      'role:engineer',
      'table:invoices',
    ])
  })

  test('When narrowing to a resource Then an unrelated one is gone', () => {
    const narrowed = narrowToNode(graph, 'table:invoices')

    expect(narrowed.nodes.map((n) => n.id)).not.toContain('table:companies')
    expect(narrowed.nodes.map((n) => n.id)).not.toContain('person:2')
  })

  test('When narrowing to a principal Then everything it reaches survives', () => {
    const narrowed = narrowToNode(graph, 'person:1')

    expect(narrowed.nodes.map((n) => n.id).sort()).toEqual([
      'person:1',
      'role:engineer',
      'table:invoices',
    ])
  })

  test('When nodes are filtered Then no edge is left pointing at a missing endpoint', () => {
    // Filtering nodes without filtering edges leaves a line to nowhere, which a
    // lens renders as a silently missing relationship rather than as an error.
    const narrowed = narrowToNode(graph, 'table:invoices')
    const kept = new Set(narrowed.nodes.map((n) => n.id))

    expect(narrowed.edges.filter((e) => !kept.has(e.from) || !kept.has(e.to))).toEqual([])
    expect(narrowed.edges.length).toBe(2)
  })

  test('When narrowing Then only the subject’s own exceptions survive', () => {
    const narrowed = narrowToNode(graph, 'table:invoices')

    expect(narrowed.exceptions.map((exception) => exception.resource)).toEqual(['invoices'])
  })

  test('When the id names nothing Then the graph is empty rather than whole', () => {
    // The gap at its starkest: an endpoint that ignored the parameter would
    // answer with every node, which renders as "this subject reaches everything".
    const narrowed = narrowToNode(graph, 'table:no-such-table')

    expect(narrowed.nodes).toEqual([])
    expect(narrowed.edges).toEqual([])
    expect(narrowed.exceptions).toEqual([])
  })

  test('When a node stands alone Then it survives its own narrowing', () => {
    const narrowed = narrowToNode(graph, 'person:2')

    expect(narrowed.nodes.map((n) => n.id)).toEqual(['person:2'])
  })

  test('When narrowing Then the surviving nodes are the very same objects', () => {
    // The narrowing is a VIEW: nothing a node carries — its label, its level,
    // its structural figures — changes because an operator selected something.
    const narrowed = narrowToNode(graph, 'person:1')

    expect(narrowed.nodes[0]).toBe(graph.nodes[0])
  })

  test('When the graph has a cycle Then the traversal terminates', () => {
    const cyclic: NarrowableGraph = {
      nodes: [node('a', 'role', 'a'), node('b', 'role', 'b')],
      edges: [edge('a', 'b', 'member'), edge('b', 'a', 'member')],
      exceptions: [],
    }

    expect(
      narrowToNode(cyclic, 'a')
        .nodes.map((n) => n.id)
        .sort()
    ).toEqual(['a', 'b'])
  })
})
