/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveJsonSchemaPath, type JsonSchemaNode } from './json-schema-path'

const FIELD: JsonSchemaNode = {
  type: 'object',
  properties: { name: { type: 'string' }, type: { type: 'string' } },
}

const ROOT: JsonSchemaNode = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    tables: { anyOf: [{ $ref: '#/$defs/Tables' }, { type: 'null' }] },
  },
  $defs: {
    Tables: { type: 'array', items: { $ref: '#/$defs/Table' } },
    Table: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        fields: { type: 'array', items: { $ref: '#/$defs/Field' } },
      },
    },
    Field: FIELD,
  },
}

describe('resolveJsonSchemaPath', () => {
  test('a blank or dot-only path names the root', () => {
    expect(resolveJsonSchemaPath(ROOT, undefined)).toEqual({ found: true, schema: ROOT })
    expect(resolveJsonSchemaPath(ROOT, '  ')).toEqual({ found: true, schema: ROOT })
    expect(resolveJsonSchemaPath(ROOT, '..')).toEqual({ found: true, schema: ROOT })
  })

  test('a root key behind a nullable union resolves to the dereferenced branch', () => {
    const result = resolveJsonSchemaPath(ROOT, 'tables')
    expect(result).toEqual({
      found: true,
      schema: { type: 'array', items: { $ref: '#/$defs/Table' } },
    })
  })

  test('a segment below an array reads the element, and the leaf is dereferenced', () => {
    expect(resolveJsonSchemaPath(ROOT, 'tables.fields')).toEqual({
      found: true,
      schema: { type: 'array', items: { $ref: '#/$defs/Field' } },
    })
    expect(resolveJsonSchemaPath(ROOT, ' tables . fields . name ')).toEqual({
      found: true,
      schema: { type: 'string' },
    })
  })

  test('an unknown segment reports what resolved before it and the keys available there', () => {
    expect(resolveJsonSchemaPath(ROOT, 'tables.colour')).toEqual({
      found: false,
      segment: 'colour',
      resolved: 'tables',
      availableKeys: ['name', 'fields'],
    })
    expect(resolveJsonSchemaPath(ROOT, 'nope')).toEqual({
      found: false,
      segment: 'nope',
      resolved: '',
      availableKeys: ['name', 'tables'],
    })
  })

  test('a segment below a scalar names nothing and offers no keys', () => {
    expect(resolveJsonSchemaPath(ROOT, 'name.first')).toMatchObject({
      found: false,
      resolved: 'name',
      availableKeys: [],
    })
  })

  test('a self-referencing $ref stops at the depth cap instead of looping', () => {
    const loop: JsonSchemaNode = {
      properties: { a: { $ref: '#/$defs/A' } },
      $defs: { A: { $ref: '#/$defs/A' } },
    }
    expect(resolveJsonSchemaPath(loop, 'a')).toEqual({ found: true, schema: { $ref: '#/$defs/A' } })
  })
})

describe('resolveJsonSchemaPath through a union of kinds', () => {
  const UNION_ROOT: JsonSchemaNode = {
    type: 'object',
    properties: { fields: { type: 'array', items: { $ref: '#/$defs/Field' } } },
    $defs: {
      Field: {
        anyOf: [
          {
            type: 'object',
            properties: { type: { enum: ['currency'] }, name: { type: 'string' }, precision: {} },
          },
          { type: 'object', properties: { type: { const: 'email' }, name: { type: 'string' } } },
        ],
      },
    },
  }

  test('a kind of the union is one more segment', () => {
    expect(resolveJsonSchemaPath(UNION_ROOT, 'fields.currency')).toMatchObject({
      found: true,
      schema: { properties: { precision: {} } },
    })
  })

  test('a key every kind holds still resolves through the first kind holding it', () => {
    expect(resolveJsonSchemaPath(UNION_ROOT, 'fields.name')).toEqual({
      found: true,
      schema: { type: 'string' },
    })
  })

  test('an unknown kind offers the kinds', () => {
    expect(resolveJsonSchemaPath(UNION_ROOT, 'fields.phone')).toMatchObject({
      found: false,
      availableKeys: ['currency', 'email'],
    })
  })
})
