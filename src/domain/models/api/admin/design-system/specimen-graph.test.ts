/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { specimenGraphResponseSchema } from './specimen-graph'

/** A small graph of every kind of node and edge the fixture carries. */
const GRAPH = {
  nodes: [
    {
      id: 'person-1',
      kind: 'person',
      label: 'Ada Lovelace',
      family: 'Discovery',
      detail: 'Analyst',
      state: 'active',
    },
    { id: 'team-discovery', kind: 'team', label: 'Discovery', family: 'Discovery', level: 3 },
    {
      id: 'project-intake',
      kind: 'project',
      label: 'Intake funnel',
      family: 'Discovery',
      state: 'paused',
    },
  ],
  edges: [
    { id: 'member-1', from: 'person-1', to: 'team-discovery', kind: 'member' },
    { id: 'owns-1', from: 'team-discovery', to: 'project-intake', kind: 'owns' },
    { id: 'access-1', from: 'person-1', to: 'project-intake', kind: 'access', ops: 'RCUD' },
  ],
} as const

describe('specimenGraphResponseSchema', () => {
  test('accepts a graph of people, teams and projects joined by the three edge kinds', () => {
    expect(decodeOrThrow(specimenGraphResponseSchema)(GRAPH)).toEqual(GRAPH)
  })

  test('accepts an empty graph', () => {
    expect(decodeOrThrow(specimenGraphResponseSchema)({ nodes: [], edges: [] })).toEqual({
      nodes: [],
      edges: [],
    })
  })

  test('refuses a node kind the fixture does not carry', () => {
    const graph = { ...GRAPH, nodes: [{ id: 'x', kind: 'table', label: 'invoices' }] }
    expect(decodeSafe(specimenGraphResponseSchema)(graph).success).toBe(false)
  })

  test('refuses ops letters outside the RCUDWAI alphabet', () => {
    const graph = {
      ...GRAPH,
      edges: [
        { id: 'access-1', from: 'person-1', to: 'project-intake', kind: 'access', ops: 'RX' },
      ],
    }
    expect(decodeSafe(specimenGraphResponseSchema)(graph).success).toBe(false)
  })

  test('refuses a key the contract does not name', () => {
    const graph = { ...GRAPH, findings: [] }
    expect(decodeSafe(specimenGraphResponseSchema)(graph).success).toBe(false)
  })
})
