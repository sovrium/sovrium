/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  withEndpointLabels,
  withFindingMembership,
  withPrincipalFigures,
} from './organisation-graph-denormalisation-service'
import type { ProjectedNode } from './organisation-graph-denormalisation-service'
import type {
  AdminOrganisationGraphEdge,
  AdminOrganisationGraphNode,
} from '@/domain/models/api/admin/organisation/graph'

const node = (
  id: string,
  kind: AdminOrganisationGraphNode['kind'],
  label: string
): ProjectedNode => ({ id, kind, label })

const edge = (
  from: string,
  to: string,
  kind: AdminOrganisationGraphEdge['kind'],
  ops?: string
): AdminOrganisationGraphEdge => ({
  id: `${kind}:${from}->${to}`,
  from,
  to,
  kind,
  ...(ops === undefined ? {} : { ops }),
})

describe('withEndpointLabels', () => {
  test('When both endpoints resolve Then the edge carries their display names', () => {
    const nodes = [node('person:1', 'person', 'Lea Fontaine'), node('role:admin', 'role', 'admin')]

    const [labelled] = withEndpointLabels([edge('person:1', 'role:admin', 'member')], nodes)

    expect(labelled?.fromLabel).toBe('Lea Fontaine')
    expect(labelled?.toLabel).toBe('admin')
  })

  test('When an endpoint does not resolve Then the key is absent rather than the id', () => {
    // Printing the id under a key whose contract says "a NAME" would hide the
    // dangling reference behind the very cell the labels exist to fix.
    const [labelled] = withEndpointLabels(
      [edge('person:ghost', 'role:admin', 'member')],
      [node('role:admin', 'role', 'admin')]
    )

    expect(labelled?.fromLabel).toBeUndefined()
    expect(labelled?.toLabel).toBe('admin')
  })

  test('When an edge carries `ops` Then labelling preserves every other key', () => {
    const [labelled] = withEndpointLabels(
      [edge('role:admin', 'table:invoices', 'grant', 'RCUD')],
      [node('role:admin', 'role', 'admin'), node('table:invoices', 'table', 'invoices')]
    )

    expect(labelled?.ops).toBe('RCUD')
    expect(labelled?.kind).toBe('grant')
  })
})

describe('withPrincipalFigures', () => {
  /**
   * One principal holding two sources that both reach `invoices`, one of which
   * also reaches a read-only `companies`.
   *
   * Chosen so all four figures differ from each other: a fixture where they
   * coincide would pass against three wrong implementations.
   */
  const nodes = [
    node('person:1', 'person', 'Lea Fontaine'),
    node('role:engineer', 'role', 'engineer'),
    node('team:sales', 'team', 'sales'),
    node('table:invoices', 'table', 'invoices'),
    node('table:companies', 'table', 'companies'),
  ]

  const edges = [
    edge('person:1', 'role:engineer', 'member'),
    edge('person:1', 'team:sales', 'member'),
    edge('role:engineer', 'table:invoices', 'grant', 'RCUD'),
    edge('team:sales', 'table:invoices', 'grant', 'R'),
    edge('role:engineer', 'table:companies', 'grant', 'R'),
  ]

  test('When a principal holds two sources Then the four figures describe its position', () => {
    const [principal] = withPrincipalFigures(nodes, edges)

    expect({
      holds: principal?.holds,
      reaches: principal?.reaches,
      writes: principal?.writes,
      duplicateRoutes: principal?.duplicateRoutes,
    }).toEqual({ holds: 2, reaches: 2, writes: 1, duplicateRoutes: 1 })
  })

  test('When a node is not a principal Then the figures are absent, never zero', () => {
    const decorated = withPrincipalFigures(nodes, edges)
    const table = decorated.find((candidate) => candidate.id === 'table:invoices')

    expect(table?.holds).toBeUndefined()
    expect(table?.reaches).toBeUndefined()
    expect(table?.writes).toBeUndefined()
    expect(table?.duplicateRoutes).toBeUndefined()
  })

  test('When a principal holds nothing Then it carries four zeroes rather than no keys', () => {
    // A principal genuinely holding nothing must stay distinguishable from a
    // resource, which has no such fact at all.
    const [lonely] = withPrincipalFigures([node('agent:triage', 'agent', 'triage')], [])

    expect(lonely?.holds).toBe(0)
    expect(lonely?.reaches).toBe(0)
  })

  test('When a grant is read-only or AI Then it is not counted as a write', () => {
    // `R` is not a write and neither is `AI`: folding an AI-access grant in
    // would report a principal as a writer on the strength of a tool permission.
    const [principal] = withPrincipalFigures(
      [node('agent:triage', 'agent', 'triage'), node('role:bot', 'role', 'bot')],
      [
        edge('agent:triage', 'role:bot', 'member'),
        edge('role:bot', 'agent-resource:helper', 'grant', 'AI'),
        edge('role:bot', 'table:companies', 'grant', 'R'),
      ]
    )

    expect(principal?.reaches).toBe(2)
    expect(principal?.writes).toBe(0)
  })

  test('When another principal holds a source Then its grants do not leak into this one', () => {
    const [first] = withPrincipalFigures(
      [node('person:1', 'person', 'A'), node('person:2', 'person', 'B')],
      [
        edge('person:1', 'role:engineer', 'member'),
        edge('person:2', 'team:sales', 'member'),
        edge('team:sales', 'table:invoices', 'grant', 'RCUD'),
      ]
    )

    expect(first?.holds).toBe(1)
    expect(first?.reaches).toBe(0)
  })
})

describe('withFindingMembership', () => {
  test('When a finding names a node Then only that node is in a finding, and every node says so', () => {
    const nodes = [node('person:1', 'person', 'A'), node('table:invoices', 'table', 'invoices')]
    const finding = {
      kind: 'open-write',
      severity: 'critical',
      title: 'invoices is writable by anyone',
      nodes: ['table:invoices'],
    } as unknown as Parameters<typeof withFindingMembership>[1][number]

    const [person, table] = withFindingMembership(nodes, [finding])

    expect(person?.inFinding).toBe(false)
    expect(table?.inFinding).toBe(true)
  })

  test('When there are no findings Then every node carries false, never an absent key', () => {
    const [only] = withFindingMembership([node('role:admin', 'role', 'admin')], [])

    expect(only).toHaveProperty('inFinding', false)
  })
})
