/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { headroomRaise, ISLAND_MOUNT_CEILINGS, mergeCeilingParts } from './island-mount-ceilings'
import { PRIMITIVE_ISLAND_CEILINGS } from './island-mount-ceilings-primitives'
import { RECORD_ISLAND_CEILINGS } from './island-mount-ceilings-records'
import { SHELL_ISLAND_CEILINGS } from './island-mount-ceilings-shell'
import { VIEW_ISLAND_CEILINGS } from './island-mount-ceilings-views'

describe('mergeCeilingParts', () => {
  test('merges disjoint parts into one table', () => {
    expect(mergeCeilingParts({ a: { x: [1] }, b: { y: [2, 3] } })).toEqual({ x: [1], y: [2, 3] })
  })

  test('REFUSES a key two parts both declare, naming the key and both parts', () => {
    // A spread would let the later part win and leave the earlier row as dead
    // text that still reads like a budget.
    expect(() => mergeCeilingParts({ records: { x: [1] }, shell: { x: [2] } })).toThrow(
      /`x` is declared in both the records part and the shell part/
    )
  })
})

describe('ISLAND_MOUNT_CEILINGS', () => {
  test('holds every row of every part, and nothing else', () => {
    const parts = [
      RECORD_ISLAND_CEILINGS,
      VIEW_ISLAND_CEILINGS,
      PRIMITIVE_ISLAND_CEILINGS,
      SHELL_ISLAND_CEILINGS,
    ]
    const keys = parts.flatMap((part) => Object.keys(part))
    expect(Object.keys(ISLAND_MOUNT_CEILINGS).sort()).toEqual([...keys].sort())
    for (const part of parts) {
      for (const [key, ceilings] of Object.entries(part)) {
        expect(ISLAND_MOUNT_CEILINGS[key]).toBe(ceilings)
      }
    }
  })

  test('every ceiling is a positive integer, and a group is sorted largest first', () => {
    for (const [key, ceilings] of Object.entries(ISLAND_MOUNT_CEILINGS)) {
      expect(ceilings.length, key).toBeGreaterThan(0)
      for (const ceiling of ceilings) {
        expect(Number.isInteger(ceiling) && ceiling > 0, key).toBe(true)
      }
      expect(
        [...ceilings].sort((a, b) => b - a),
        key
      ).toEqual([...ceilings])
    }
  })
})

describe('headroomRaise', () => {
  test('is measured + max(previous headroom, 256), rounded up to the step', () => {
    expect(headroomRaise(19_289, 9)).toBe(19_545)
    expect(headroomRaise(50_301, 199)).toBe(50_557)
    expect(headroomRaise(50_000, 400)).toBe(50_400)
    expect(headroomRaise(29_774, 81, 10)).toBe(30_030)
  })

  test('with no previous headroom it is the rule floor', () => {
    expect(headroomRaise(1000)).toBe(1256)
  })
})
