/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { generateAppJsonSchema } from '@/domain/models/app/app-json-schema'
import { STEP_REACH, stepReachOf } from './step-reach-service'

type JsonNode = Record<string, unknown>

const literalsOf = (node: unknown): readonly string[] => {
  if (node === null || typeof node !== 'object') return []
  const obj = node as JsonNode
  if (Array.isArray(obj['enum']))
    return obj['enum'].filter((value): value is string => typeof value === 'string')
  return typeof obj['const'] === 'string' ? [obj['const']] : []
}

/**
 * Every `type/operator` pair the action registry decodes, walked out of the
 * published JSON Schema (generated from the decoder's own union). Kept apart
 * from the parity test's walker on purpose: one bug must not make both pass.
 */
const registryPairs = (): ReadonlySet<string> => {
  const defs = generateAppJsonSchema()['$defs'] as Record<string, JsonNode>
  const visited = new Set<string>()
  const pairs = new Set<string>()
  const walk = (node: unknown): void => {
    if (node === null || typeof node !== 'object') return
    const obj = node as JsonNode
    const ref = obj['$ref']
    if (typeof ref === 'string') {
      const name = ref.split('/').pop() ?? ''
      if (visited.has(name)) return
      visited.add(name)
      return walk(defs[name])
    }
    const properties = (obj['properties'] ?? {}) as JsonNode
    const operators = literalsOf(properties['operator'])
    literalsOf(properties['type']).forEach((type) => {
      if (operators.length === 0) pairs.add(type)
      else operators.forEach((operator) => pairs.add(`${type}/${operator}`))
    })
    ;['anyOf', 'oneOf', 'allOf'].forEach((branch) => {
      const arm = obj[branch]
      if (Array.isArray(arm)) arm.forEach(walk)
    })
  }
  walk(defs['AutomationAction'])
  return pairs
}

describe('STEP_REACH', () => {
  const pairs = registryPairs()

  test('reads a registry of the size the engine has, so an empty walk cannot pass', () => {
    expect(pairs.size).toBeGreaterThan(150)
    expect(pairs.has('email/send')).toBe(true)
    expect(pairs.has('record/update')).toBe(true)
  })

  test('classifies every type and operator pair of the action registry', () => {
    const unclassified = [...pairs].filter((pair) => !STEP_REACH.has(pair))
    expect(unclassified).toEqual([])
  })

  test('classifies no pair the registry does not decode', () => {
    const stale = [...STEP_REACH.keys()].filter((pair) => !pairs.has(pair))
    expect(stale).toEqual([])
  })

  test('reads a step by its pair, never by its family alone', () => {
    expect(stepReachOf({ type: 'record', operator: 'update' })).toBe('inside')
    expect(stepReachOf({ type: 'notification', operator: 'create' })).toBe(
      'inside-unless-anyone-signs-up'
    )
    expect(stepReachOf({ type: 'notification', operator: 'sms' })).toBe('outside')
    expect(stepReachOf({ type: 'automation', operator: 'return' })).toBe('inside')
    expect(stepReachOf({ type: 'automation', operator: 'call' })).toBe('outside')
  })

  test('reads a pair nobody classified as going outside', () => {
    expect(stepReachOf({ type: 'record', operator: 'teleport' })).toBe('outside')
    expect(stepReachOf({ type: 'unknown' })).toBe('outside')
  })
})
