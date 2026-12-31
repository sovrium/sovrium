/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@playwright/test'
import { captureCliCommand } from '@/specs/fixtures/cli'

/**
 * The published JSON Schema is draft-2020-12 with an INLINED ROOT (ADR-026).
 *
 * It is the native output of `Schema.toJsonSchemaDocument`:
 *
 *   - `$schema` is draft-2020-12, not draft-07;
 * - the root is inlined rather than `$ref: "#/$defs/App"`, and there is no `$defs.App`;
 *   - every named `#/$defs/<name>` deep-link still resolves. That is the property config authors'
 *     editors depend on, and the one this file pins hardest.
 *
 * A constraint may sit at the top level OR inside an `allOf` branch, so `readConstraint` below
 * reads both — pinning that the constraint is published, and not the place it is published at.
 */

type JsonSchemaNode = Record<string, unknown>

const DEFS_PREFIX = '#/$defs/'

/** Read a constraint from a node, whether emitted flat or nested in `allOf`. */
const readConstraint = (node: JsonSchemaNode | undefined, keyword: string): unknown => {
  if (!node) return undefined
  if (node[keyword] !== undefined) return node[keyword]
  const branches = node['allOf']
  if (!Array.isArray(branches)) return undefined
  const match = branches.find(
    (branch): branch is JsonSchemaNode =>
      typeof branch === 'object' &&
      branch !== null &&
      (branch as JsonSchemaNode)[keyword] !== undefined
  )
  return match ? match[keyword] : undefined
}

/** Every `#/$defs/<name>` pointer in the document. */
const collectNamedDefRefs = (root: unknown): readonly string[] => {
  const found: string[] = []
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk)
      return
    }
    if (node === null || typeof node !== 'object') return
    for (const [key, value] of Object.entries(node as JsonSchemaNode)) {
      if (key === '$ref') {
        if (typeof value === 'string' && value.startsWith(DEFS_PREFIX)) found.push(value)
      } else walk(value)
    }
  }
  walk(root)
  return found
}

/** Named deep-links whose target is missing from `$defs`. */
const findDanglingDefRefs = (schema: JsonSchemaNode): readonly string[] => {
  const defs = (schema['$defs'] ?? {}) as JsonSchemaNode
  return collectNamedDefRefs(schema).filter(
    (ref) => !(decodeURIComponent(ref.slice(DEFS_PREFIX.length)) in defs)
  )
}

test.describe('US-APP-SCHEMA-JSON-SCHEMA-GENERATION: JSON Schema generation @spec', () => {
  test(
    'APP-JSONSCHEMA-001: should inline the root schema with all top-level AppSchema properties',
    { tag: ['@spec', '@domain:schema'] },
    async () => {
      // GIVEN: The CLI schema command is available
      const { stdout } = await captureCliCommand('schema')

      // WHEN: The generated JSON Schema is parsed
      const schema = JSON.parse(stdout)

      // THEN: The ROOT itself is the App object, not a $ref indirection
      expect(schema.type).toBe('object')
      expect(schema.$ref).toBeUndefined()
      expect(schema.required).toContain('name')
      expect(schema.properties).toBeDefined()
      expect(schema.properties.name).toBeDefined()

      // AND: `$defs.App` is deliberately absent — no alias is emitted (ADR-026)
      expect(schema.$defs?.App).toBeUndefined()

      // AND: The inlined root carries the full top-level surface
      expect(Object.keys(schema.properties)).toEqual(
        expect.arrayContaining(['name', 'version', 'design', 'tables', 'pages', 'auth'])
      )
    }
  )

  test(
    'APP-JSONSCHEMA-002: should define name property with string type and constraints',
    { tag: ['@spec', '@domain:schema'] },
    async () => {
      // GIVEN: The CLI schema command is available
      const { stdout } = await captureCliCommand('schema')

      // WHEN: The name property definition is extracted from the inlined root
      const schema = JSON.parse(stdout)
      const nameProp = schema.properties?.name

      // THEN: name is a string whose length constraint survives, whether it is
      // emitted flat or inside an `allOf` branch
      expect(nameProp).toBeDefined()
      expect(nameProp.type).toBe('string')
      expect(readConstraint(nameProp, 'minLength')).toBeGreaterThan(0)
    }
  )

  test(
    'APP-JSONSCHEMA-003: should define version as optional string',
    { tag: ['@spec', '@domain:schema'] },
    async () => {
      // GIVEN: The CLI schema command is available
      const { stdout } = await captureCliCommand('schema')

      // WHEN: The inlined root is read
      const schema = JSON.parse(stdout)

      // THEN: The version property exists but is not required
      expect(schema.properties?.version).toBeDefined()
      expect(schema.required).not.toContain('version')
    }
  )

  test(
    'APP-JSONSCHEMA-004: should define design as optional, and publish no removed token key',
    { tag: ['@spec', '@domain:schema'] },
    async () => {
      // GIVEN: The CLI schema command is available
      const { stdout } = await captureCliCommand('schema')

      // WHEN: The inlined root is read
      const schema = JSON.parse(stdout)

      // THEN: `design` is published and optional
      expect(schema.properties?.design).toBeDefined()
      expect(schema.required).not.toContain('design')

      // AND: no key the binary refuses is published. The public schema is what an author's editor
      // autocompletes from.
      expect(schema.properties?.theme).toBeUndefined()
    }
  )

  test(
    'APP-JSONSCHEMA-005: should define tables as optional array',
    { tag: ['@spec', '@domain:schema'] },
    async () => {
      // GIVEN: The CLI schema command is available
      const { stdout } = await captureCliCommand('schema')

      // WHEN: The inlined root is read
      const schema = JSON.parse(stdout)

      // THEN: The tables property exists but is not required
      expect(schema.properties?.tables).toBeDefined()
      expect(schema.required).not.toContain('tables')
    }
  )

  test(
    'APP-JSONSCHEMA-006: should use JSON Schema draft-2020-12 dialect with every named $defs deep-link resolvable',
    { tag: ['@spec', '@domain:schema'] },
    async () => {
      // GIVEN: The CLI schema command is available
      const { stdout } = await captureCliCommand('schema')

      // WHEN: The root schema is parsed
      const schema = JSON.parse(stdout)

      // THEN: The $schema declares draft-2020-12 (Effect 4 native output)
      expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')

      // AND: `$defs` is published
      expect(Object.keys(schema.$defs ?? {}).length).toBeGreaterThan(0)

      // AND: EVERY named deep-link resolves. Editors follow `#/$defs/<name>` to
      // render hovers and completions, so one dangling pointer degrades config
      // authoring. Presence of `$defs` is NOT the invariant — RESOLUTION is, so
      // this asserts each pointer's target actually exists.
      expect(collectNamedDefRefs(schema).length).toBeGreaterThan(0)
      expect(findDanglingDefRefs(schema)).toEqual([])
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying all JSON Schema generation features work together
  // Generated from 6 @spec tests
  // ============================================================================

  test(
    'APP-JSON-SCHEMA-REGRESSION: user can complete full JSON Schema generation workflow',
    { tag: ['@regression', '@domain:schema'] },
    async () => {
      // GIVEN: The CLI schema command is available — invoked ONCE and reused
      const { stdout } = await captureCliCommand('schema')
      const schema = JSON.parse(stdout)

      await test.step('APP-JSONSCHEMA-001: should inline the root schema with all top-level AppSchema properties', async () => {
        expect(schema.type).toBe('object')
        expect(schema.$ref).toBeUndefined()
        expect(schema.required).toContain('name')
        expect(schema.properties).toBeDefined()
        expect(schema.properties.name).toBeDefined()
        expect(schema.$defs?.App).toBeUndefined()
      })

      await test.step('APP-JSONSCHEMA-002: should define name property with string type and constraints', async () => {
        const nameProp = schema.properties?.name
        expect(nameProp).toBeDefined()
        expect(nameProp.type).toBe('string')
        expect(readConstraint(nameProp, 'minLength')).toBeGreaterThan(0)
      })

      await test.step('APP-JSONSCHEMA-003: should define version as optional string', async () => {
        expect(schema.properties?.version).toBeDefined()
        expect(schema.required).not.toContain('version')
      })

      await test.step('APP-JSONSCHEMA-004: should define design as optional, and publish no removed token key', async () => {
        expect(schema.properties?.design).toBeDefined()
        expect(schema.required).not.toContain('design')
        expect(schema.properties?.theme).toBeUndefined()
      })

      await test.step('APP-JSONSCHEMA-005: should define tables as optional array', async () => {
        expect(schema.properties?.tables).toBeDefined()
        expect(schema.required).not.toContain('tables')
      })

      await test.step('APP-JSONSCHEMA-006: should use JSON Schema draft-2020-12 dialect with every named $defs deep-link resolvable', async () => {
        expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
        expect(Object.keys(schema.$defs ?? {}).length).toBeGreaterThan(0)
        expect(collectNamedDefRefs(schema).length).toBeGreaterThan(0)
        expect(findDanglingDefRefs(schema)).toEqual([])
      })
    }
  )
})
