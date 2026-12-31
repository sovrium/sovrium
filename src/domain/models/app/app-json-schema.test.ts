/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { Schema, SchemaAST } from 'effect'
import {
  appJsonSchemaReferencePolicy,
  generateAppJsonSchema,
  splitAppJsonSchema,
} from './app-json-schema'

/** Absolute path to `src/domain/models/app`, the root of the config schema tree. */
const APP_MODELS_ROOT = import.meta.dir

/** Every `.ts` file under `src/domain/models/app`, excluding co-located tests. */
const appModelSources = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) return appModelSources(full)
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) return []
    return [full]
  })

/** `identifier: 'Foo'` annotations, mapped to the files that declare them. */
const collectIdentifiers = (): ReadonlyMap<string, readonly string[]> =>
  appModelSources(APP_MODELS_ROOT).reduce<Map<string, string[]>>((acc, file) => {
    const matches = readFileSync(file, 'utf8').matchAll(/identifier: '([A-Za-z0-9_]+)'/g)
    return [...matches].reduce((inner, match) => {
      const id = match[1]!
      inner.set(id, [...(inner.get(id) ?? []), file.slice(APP_MODELS_ROOT.length + 1)])
      return inner
    }, acc)
  }, new Map())

describe('json-schema', () => {
  describe('generateAppJsonSchema', () => {
    // The published contract: draft-2020-12, with every `$ref` target under
    // `#/$defs/<name>`.
    test('returns a valid draft-2020-12 JSON Schema with metadata', () => {
      const schema = generateAppJsonSchema()

      expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema')
      expect(schema.$id).toBe('https://sovrium.com/schema/app.json')
      expect(schema.$defs).toBeDefined()
    })

    // The root is INLINED, not `$ref: "#/$defs/App"`: there is no `App`
    // definition, and an editor opening the published file sees these
    // properties directly.
    test('inlines the App shape at the document root', () => {
      const schema = generateAppJsonSchema()

      expect(schema.$defs).toBeDefined()
      expect((schema.$defs as Record<string, unknown>)['App']).toBeUndefined()

      expect(schema['type']).toBe('object')
      expect(schema['required']).toContain('name')
      const properties = schema['properties'] as Record<string, unknown>
      expect(properties['name']).toBeDefined()
      expect(properties['description']).toBeDefined()
      expect(properties['version']).toBeDefined()
    })
  })

  /**
   * Effect inlines every anonymous shape at each use by default, which would
   * multiply `app.json` roughly eightfold. The reference policy keeps a
   * repeated anonymous shape under one `$defs` entry.
   */
  describe('appJsonSchemaReferencePolicy', () => {
    const objects = Schema.Struct({ a: Schema.String }).ast
    const literals = Schema.Literals(['a', 'b']).ast

    test('an identified schema keeps its identifier', () => {
      expect(
        appJsonSchemaReferencePolicy({ ast: objects, occurrences: 1, identifier: 'Thing' })
      ).toBe('Thing')
    })

    test('a repeated anonymous structure is extracted under its AST tag', () => {
      expect(
        appJsonSchemaReferencePolicy({ ast: objects, occurrences: 2, identifier: undefined })
      ).toBe('Objects_')
    })

    test('an anonymous shape used once stays inline', () => {
      expect(
        appJsonSchemaReferencePolicy({ ast: objects, occurrences: 1, identifier: undefined })
      ).toBeUndefined()
    })

    test('a small leaf union is extracted only when repetition outweighs the reference', () => {
      expect(SchemaAST.isUnion(literals)).toBe(true)
      expect(
        appJsonSchemaReferencePolicy({ ast: literals, occurrences: 2, identifier: undefined })
      ).toBeUndefined()
      expect(
        appJsonSchemaReferencePolicy({ ast: literals, occurrences: 3, identifier: undefined })
      ).toBe('Union_')
    })

    test('a declaration is never extracted anonymously', () => {
      expect(
        appJsonSchemaReferencePolicy({
          ast: Schema.Date.ast,
          occurrences: 5,
          identifier: undefined,
        })
      ).toBeUndefined()
    })

    test('the published document shares anonymous shapes and leaves none unused', () => {
      const schema = generateAppJsonSchema()
      const defs = Object.keys(schema['$defs'] as Record<string, unknown>)
      const text = JSON.stringify(schema)
      const anonymous = defs.filter((name) => /^[A-Z][A-Za-z]*_\d*$/.test(name))
      expect(anonymous.length).toBeGreaterThan(100)
      const unused = defs.filter((name) => !text.includes(`"#/$defs/${name}"`))
      expect(unused).toEqual([])
    })

    test('objects are closed, matching the strict boot decode', () => {
      expect(generateAppJsonSchema()['additionalProperties']).toBe(false)
    })
  })

  /**
   * Effect keys JSON Schema `$defs` by the schema's `identifier` annotation.
   * Two schemas sharing one identifier therefore collapse into a SINGLE
   * `$def`: whichever Effect emits first is published, and the other is
   * silently erased from https://sovrium.com/schema/app.json — the schema
   * config authors are told to validate against.
   *
   * This is invisible after generation (the emitted document is well-formed and
   * the drift check passes), so the invariant has to be asserted against the
   * SOURCE annotations.
   */
  describe('identifier uniqueness (JSON Schema $defs keys)', () => {
    test('no two config schemas declare the same identifier', () => {
      const duplicates = [...collectIdentifiers().entries()]
        .filter(([, files]) => files.length > 1)
        .map(([id, files]) => `${id} -> ${files.join(', ')}`)

      expect(duplicates).toEqual([])
    })

    test('the scan actually sees identifiers (guards against a silent zero)', () => {
      const identifiers = collectIdentifiers()
      expect(identifiers.size).toBeGreaterThan(100)
      expect(identifiers.has('App')).toBe(true)
    })

    test('the two action unions and the two webhook-auth unions are published as distinct definitions', () => {
      const defs = generateAppJsonSchema().$defs as Record<string, Record<string, unknown>>

      // The automation-step union and the component-action union.
      expect(defs['AutomationAction']).toBeDefined()
      expect(defs['Action']).toBeDefined()
      // Incoming (automation trigger) vs outgoing (table webhook) auth.
      expect(defs['IncomingWebhookAuth']).toBeDefined()
      expect(defs['WebhookAuth']).toBeDefined()
    })
  })

  // There are no tests for empty `patternProperties` keys or constraint-pattern
  // titles because there are no post-processors for them: Effect emits neither
  // over the whole AppSchema. A test for such a shape would assert that
  // something which does not occur is handled — see the module header in
  // `app-json-schema.ts`.
})

describe('splitAppJsonSchema', () => {
  const schema = {
    $id: 'https://example.test/app.json',
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      name: { type: 'string' },
      tables: { type: 'array', items: { $ref: '#/$defs/Table' } },
    },
    required: ['name'],
    additionalProperties: false,
    $defs: {
      Table: {
        type: 'object',
        properties: { id: { $ref: '#/$defs/Id' } },
        examples: [{ $ref: 'x' }],
      },
      Id: { type: 'integer' },
    },
  }
  const files = new Map(splitAppJsonSchema(schema, 'app').map((file) => [file.path, file.document]))

  test('writes an entry point, one file per top-level key, and one shared definitions file', () => {
    expect([...files.keys()]).toEqual([
      'app.index.json',
      'app/name.json',
      'app/tables.json',
      'app/_defs.json',
    ])
  })

  test('points each entry-point property at its file and keeps every other root keyword', () => {
    expect(files.get('app.index.json')).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: { name: { $ref: 'app/name.json' }, tables: { $ref: 'app/tables.json' } },
      required: ['name'],
      additionalProperties: false,
    })
  })

  test('sends a per-key file`s definitions to the shared file by relative path', () => {
    expect(files.get('app/tables.json')).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'array',
      items: { $ref: '_defs.json#/$defs/Table' },
    })
  })

  test('keeps references inside the shared file local, and data keywords untouched', () => {
    expect(files.get('app/_defs.json')).toEqual({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $defs: schema.$defs,
    })
  })

  test('declares no absolute $id in any split file', () => {
    expect([...files.values()].every((document) => !('$id' in document))).toBe(true)
  })
})
