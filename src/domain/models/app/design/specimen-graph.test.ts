/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { specimenGraphResponseSchema } from '@/domain/models/api/admin/design-system/specimen-graph'
import { specimenRows } from './specimen-fixture'
import { specimenGraph } from './specimen-graph'

const graph = specimenGraph(specimenRows(new Date(Date.UTC(2026, 4, 15))))

describe('specimenGraph', () => {
  test('decodes through the wire schema', () => {
    // GIVEN: the fixture graph  WHEN: decoded  THEN: it is accepted
    expect(decodeSafe(specimenGraphResponseSchema)(graph).success).toBe(true)
  })

  test('holds every node kind, edge kind and node state', () => {
    // GIVEN: the fixture graph
    // WHEN: its kinds and states are collected
    // THEN: all three of each appear
    expect(new Set(graph.nodes.map((node) => node.kind))).toEqual(
      new Set(['person', 'team', 'project'])
    )
    expect(new Set(graph.edges.map((edge) => edge.kind))).toEqual(
      new Set(['member', 'owns', 'access'])
    )
    expect(new Set(graph.nodes.map((node) => node.state))).toEqual(
      new Set(['active', 'paused', 'disabled'])
    )
  })

  test('names two of its nodes on every edge, with unique ids', () => {
    // GIVEN: the fixture graph
    // WHEN: the edges are checked against the nodes
    // THEN: each end is a node, and no id repeats in either collection
    const ids = new Set(graph.nodes.map((node) => node.id))
    expect(ids.size).toBe(graph.nodes.length)
    expect(new Set(graph.edges.map((edge) => edge.id)).size).toBe(graph.edges.length)
    for (const edge of graph.edges) {
      expect(ids.has(edge.from)).toBe(true)
      expect(ids.has(edge.to)).toBe(true)
    }
  })

  test('gives every access edge its letters, and only access edges', () => {
    // GIVEN: the fixture graph  WHEN: ops are read  THEN: present exactly on access
    for (const edge of graph.edges) {
      if (edge.kind === 'access') expect(edge.ops ?? '').toMatch(/^[RCUDWAI]+$/)
      else expect(edge.ops).toBeUndefined()
    }
  })

  test('is the same whichever month the rows were built for', () => {
    // GIVEN: two fixture builds months apart  WHEN: graphed  THEN: equal
    expect(specimenGraph(specimenRows(new Date(Date.UTC(2031, 0, 2))))).toEqual(graph)
  })
})
