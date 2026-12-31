/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Registry ↔ published-schema coverage.
 *
 * Sovrium is a configuration-as-code product: the JSON Schema published at
 * https://sovrium.com/schema/app.json IS the contract config authors point
 * their editor at. An automation action that is registered and implemented but
 * absent from that schema cannot be authored — the editor rejects valid config
 * and the CLI's `validate` command has nothing to check it against.
 *
 * Effect keys JSON Schema `$defs` by identifier, so two unions annotated with
 * the same `identifier` silently overwrite each other while the generated
 * document stays well-formed: the drift check cannot see it.
 *
 * This test holds the side that matters to a user: whatever the engine will
 * DISPATCH, the schema must be able to DECLARE.
 *
 * ── And the reverse ─────
 *
 * The forward assertion above says nothing about an action the schema CAN
 * declare but the engine cannot dispatch. Such a step FAILS at run time
 * (`missingActionHandler`); this assertion is what keeps that failure
 * unreachable from valid config.
 *
 * So the coverage is asserted in BOTH directions: what the engine dispatches,
 * the schema must declare; and what the schema declares, the engine must
 * dispatch.
 */

import { describe, expect, test } from 'bun:test'
import { generateAppJsonSchema } from '@/domain/models/app/app-json-schema'
import { defaultActionHandlers } from '.'

type JsonNode = Record<string, unknown>

/** Literal values a JSON Schema node accepts, whether spelled `enum` or `const`. */
const literalsOf = (node: unknown): readonly string[] => {
  if (node === null || typeof node !== 'object') return []
  const obj = node as JsonNode
  if (Array.isArray(obj['enum']))
    return obj['enum'].filter((v): v is string => typeof v === 'string')
  return typeof obj['const'] === 'string' ? [obj['const']] : []
}

/**
 * Walk the `AutomationAction` union and collect every `type/operator` pair it
 * can express, following `$ref`s and union branches. Cycles are cut by the
 * visited set (`ActionRef` is self-referential through `$vars`).
 */
const declarableActionKeys = (): ReadonlySet<string> => {
  const defs = generateAppJsonSchema()['$defs'] as Record<string, JsonNode>
  const visited = new Set<string>()
  const keys = new Set<string>()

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
    const types = literalsOf(properties['type'])
    const operators = literalsOf(properties['operator'])
    types.forEach((type) => {
      if (operators.length === 0) keys.add(type)
      else operators.forEach((operator) => keys.add(`${type}/${operator}`))
    })

    ;['anyOf', 'oneOf', 'allOf'].forEach((branch) => {
      const arm = obj[branch]
      if (Array.isArray(arm)) arm.forEach(walk)
    })
  }

  walk(defs['AutomationAction'])
  return keys
}

/**
 * Action types that are declarable but deliberately have NO handler.
 *
 * `ref` is a declaration-time indirection, not a runtime action: every `$ref`
 * is rewritten to its target template by `expandRefActions`
 * (`expand-action-refs.ts`) before the run loop dispatches anything, so the
 * registry never sees the key. It is the only such type today.
 *
 * Enumerated explicitly rather than derived from shape — a `key.includes('/')`
 * filter would exempt every future operator-less type automatically, which is
 * the exact silent-absorption failure this test exists to close. A new
 * operator-less type must be either registered or added here on purpose.
 */
const NEVER_DISPATCHED: ReadonlySet<string> = new Set(['ref'])

describe('automation action registry ↔ published JSON Schema', () => {
  test('every registered action handler is declarable in the published schema', () => {
    const declarable = declarableActionKeys()
    const missing = [...defaultActionHandlers.keys()].filter((key) => !declarable.has(key)).sort()

    expect(missing).toEqual([])
  })

  test('every action the published schema can declare has a registered handler', () => {
    const unregistered = [...declarableActionKeys()]
      .filter((key) => !NEVER_DISPATCHED.has(key))
      .filter((key) => !defaultActionHandlers.has(key))
      .sort()

    // A declarable action with no handler would only be found out at run time.
    // This assertion is what stands between a config author and an action that
    // validates and cannot run.
    expect(unregistered).toEqual([])
  })

  test('the walker actually resolves the union (guards against a silent zero)', () => {
    const declarable = declarableActionKeys()

    // If the `AutomationAction` `$def` is ever erased — by an identifier
    // collision or a rename — this collapses to 0 and BOTH assertions above
    // pass vacuously: the forward one against an empty declarable set, the
    // reverse one against an empty diff.
    expect(declarable.size).toBeGreaterThan(50)
    expect(declarable.has('file/upload')).toBe(true)
    expect(declarable.has('file/generatePdf')).toBe(false)
    expect(defaultActionHandlers.size).toBeGreaterThan(50)

    // Anchors for the reverse direction specifically: a key that is BOTH
    // declarable and registered, plus the one type legitimately exempt from it.
    expect(declarable.has('record/create')).toBe(true)
    expect(defaultActionHandlers.has('record/create')).toBe(true)
    expect(declarable.has('ref')).toBe(true)
  })
})
