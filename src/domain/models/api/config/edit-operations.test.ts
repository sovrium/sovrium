/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { toJsonSchemaDocument } from '@/domain/kernel/config-parsing/json-schema-document'
import {
  BY_HAND_EDIT_OPERATIONS,
  BY_HAND_EDIT_OPERATION_NAMES,
  CORE_EDIT_OPERATIONS,
  CORE_EDIT_OPERATION_NAMES,
} from './edit-operations'

/** Every object node of a JSON Schema fragment, depth first. */
const objectNodes = (node: unknown): ReadonlyArray<Record<string, unknown>> => {
  if (Array.isArray(node)) return node.flatMap(objectNodes)
  if (typeof node !== 'object' || node === null) return []
  const record = node as Record<string, unknown>
  const own = record['type'] === 'object' ? [record] : []
  return [...own, ...Object.values(record).flatMap(objectNodes)]
}

const argumentsJsonSchema = (index: number): Record<string, unknown> => {
  const operation = CORE_EDIT_OPERATIONS[index]
  if (operation === undefined) throw new Error(`no operation at ${index}`)
  const document = toJsonSchemaDocument(operation.arguments, { onExcessProperty: 'error' })
  return { ...(document.schema as Record<string, unknown>), $defs: document.definitions }
}

describe('CORE_EDIT_OPERATIONS', () => {
  test('lists the operations, once each, in order', () => {
    expect(CORE_EDIT_OPERATIONS.map((operation) => operation.name)).toEqual([
      ...CORE_EDIT_OPERATION_NAMES,
    ])
  })

  test('only where_is is read-only', () => {
    const readOnly = CORE_EDIT_OPERATIONS.filter((operation) => operation.readOnly)
    expect(readOnly.map((operation) => operation.name)).toEqual(['where_is'])
  })

  test('every description is short enough for a small model to read them all', () => {
    for (const operation of CORE_EDIT_OPERATIONS) {
      expect(operation.description.length, operation.name).toBeLessThanOrEqual(200)
    }
  })

  test('every argument shape generates a JSON Schema whose every object is closed', () => {
    CORE_EDIT_OPERATIONS.forEach((operation, index) => {
      const nodes = objectNodes(argumentsJsonSchema(index))
      expect(nodes.length, operation.name).toBeGreaterThan(0)
      for (const node of nodes) {
        expect(node['additionalProperties'], operation.name).toBe(false)
      }
    })
  })
})

describe('BY_HAND_EDIT_OPERATIONS', () => {
  test('lists set_brand alone, a writing operation the served table does not hold', () => {
    expect(BY_HAND_EDIT_OPERATIONS.map((operation) => operation.name)).toEqual([
      ...BY_HAND_EDIT_OPERATION_NAMES,
    ])
    expect(BY_HAND_EDIT_OPERATIONS.every((operation) => !operation.readOnly)).toBe(true)
    const served = new Set<string>(CORE_EDIT_OPERATION_NAMES)
    expect(BY_HAND_EDIT_OPERATION_NAMES.some((name) => served.has(name))).toBe(false)
  })

  test('set_brand takes the display name only, judged by its own rule', () => {
    const [setBrand] = BY_HAND_EDIT_OPERATIONS
    expect(Object.keys(setBrand?.arguments.fields ?? {})).toEqual(['name'])
  })
})
