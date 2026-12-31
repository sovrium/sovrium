/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema, SchemaAST } from 'effect'
import {
  AST_TAG,
  annotation,
  arrayElement,
  astOf,
  discriminantOf,
  encodedSide,
  isTag,
  objectFields,
  propertyNamesByHolder,
  stringLiteral,
  unionDiscriminantValues,
  unionMemberTitles,
  unionMembers,
  unwrap,
  type SchemaNode,
} from './schema-ast'

const nodeOf = (schema: unknown): SchemaNode => {
  const node = astOf(schema)
  if (node === undefined) throw new Error('not a schema')
  return node
}

interface Tree {
  readonly leaf: string
  readonly branches?: readonly Tree[] | undefined
}

test('propertyNamesByHolder says which key holds each property, through a schema of itself', () => {
  const tree: Schema.Codec<Tree> = Schema.Struct({
    leaf: Schema.String,
    branches: Schema.optional(Schema.Array(Schema.suspend((): Schema.Codec<Tree> => tree))),
  })
  const either = Schema.Union([Schema.Struct({ left: tree }), Schema.Struct({ right: tree })])
  expect(propertyNamesByHolder(nodeOf(Schema.Struct({ either })))).toEqual(
    new Map([
      ['', new Set(['either'])],
      ['either', new Set(['left', 'right'])],
      ['left', new Set(['leaf', 'branches'])],
      ['right', new Set(['leaf', 'branches'])],
      ['branches', new Set(['leaf', 'branches'])],
    ])
  )
  expect(propertyNamesByHolder(nodeOf(Schema.String)).size).toBe(0)
})

/**
 * TRIPWIRE. Every spelling {@link AST_TAG} holds, asserted against the INSTALLED
 * Effect. A rename upstream fails here, by name, instead of a walker publishing a
 * flat level in silence.
 */
describe('tripwire: AST_TAG against the installed Effect', () => {
  test('a struct is `Objects` carrying `propertySignatures`', () => {
    const node = nodeOf(Schema.Struct({ a: Schema.String }))
    expect(node._tag).toBe(AST_TAG.objects)
    expect(SchemaAST.isObjects(node as SchemaAST.AST)).toBe(true)
    expect(node.propertySignatures?.map((p) => p.name)).toEqual(['a'])
  })

  test('an array is `Arrays` whose element is `rest[0]`, the node itself', () => {
    const node = nodeOf(Schema.Array(Schema.Finite))
    expect(node._tag).toBe(AST_TAG.arrays)
    expect(SchemaAST.isArrays(node as SchemaAST.AST)).toBe(true)
    expect(node.rest?.[0]?._tag).toBe('Number')
  })

  test('a union is `Union` with `types`; an optional is a union with `Undefined`', () => {
    const union = nodeOf(Schema.Union([Schema.String, Schema.Finite]))
    expect(union._tag).toBe(AST_TAG.union)
    expect(SchemaAST.isUnion(union as SchemaAST.AST)).toBe(true)
    const optional = nodeOf(Schema.Struct({ a: Schema.optional(Schema.String) }))
    const field = optional.propertySignatures?.[0]?.type
    expect(field?._tag).toBe(AST_TAG.union)
    expect(field?.types?.map((member) => member._tag)).toEqual([AST_TAG.string, AST_TAG.undefined])
  })

  test('a literal is `Literal` carrying `literal`; null is `Null`', () => {
    const node = nodeOf(Schema.Literal('x'))
    expect(node._tag).toBe(AST_TAG.literal)
    expect(SchemaAST.isLiteral(node as SchemaAST.AST)).toBe(true)
    expect(node.literal).toBe('x')
    expect(nodeOf(Schema.Null)._tag).toBe(AST_TAG.null)
  })

  test('a suspend is `Suspend` carrying a `thunk`', () => {
    const node = nodeOf(Schema.suspend(() => Schema.String))
    expect(node._tag).toBe(AST_TAG.suspend)
    expect(SchemaAST.isSuspend(node as SchemaAST.AST)).toBe(true)
    expect(typeof node.thunk).toBe('function')
  })

  test('a declared class is `Declaration`', () => {
    const node = nodeOf(Schema.Date)
    expect(node._tag).toBe(AST_TAG.declaration)
    expect(SchemaAST.isDeclaration(node as SchemaAST.AST)).toBe(true)
  })
})

describe('astOf', () => {
  test('reads a callable schema and refuses everything else', () => {
    expect(astOf(Schema.String)?._tag).toBe('String')
    expect(astOf({})).toBeUndefined()
    expect(astOf(null)).toBeUndefined()
    expect(astOf('x')).toBeUndefined()
    expect(astOf({ ast: 1 })).toBeUndefined()
  })
})

describe('unwrap', () => {
  test('removes the optional wrapper and leaves anything else alone', () => {
    const struct = nodeOf(Schema.Struct({ a: Schema.optional(Schema.Finite) }))
    const field = struct.propertySignatures?.[0]?.type as SchemaNode
    expect(unwrap(field)._tag).toBe('Number')
    const union = nodeOf(Schema.Union([Schema.String, Schema.Finite]))
    expect(unwrap(union)).toBe(union)
    expect(unwrap(nodeOf(Schema.String))._tag).toBe('String')
  })
})

describe('objectFields / arrayElement / unionMembers / stringLiteral', () => {
  test('answer on their own node kind only', () => {
    const struct = nodeOf(Schema.Struct({ a: Schema.String, b: Schema.Finite }))
    const array = nodeOf(Schema.Array(Schema.String))
    const union = nodeOf(Schema.Union([Schema.Literal('a'), Schema.Literal('b')]))
    expect(objectFields(struct).map((p) => p.name)).toEqual(['a', 'b'])
    expect(objectFields(array)).toEqual([])
    expect(objectFields(undefined)).toEqual([])
    expect(arrayElement(array)?._tag).toBe('String')
    expect(arrayElement(struct)).toBeUndefined()
    expect(unionMembers(union)?.map(stringLiteral)).toEqual(['a', 'b'])
    expect(unionMembers(struct)).toBeUndefined()
    expect(stringLiteral(nodeOf(Schema.Literal(1)))).toBeUndefined()
    expect(isTag(struct, AST_TAG.objects)).toBe(true)
    expect(isTag(undefined, AST_TAG.objects)).toBe(false)
  })
})

describe('annotation', () => {
  test('reads a non-empty string annotation off the node itself', () => {
    const node = nodeOf(Schema.String.annotate({ title: 'T', description: '' }))
    expect(annotation(node, 'title')).toBe('T')
    expect(annotation(node, 'description')).toBeUndefined()
    expect(annotation(node, 'identifier')).toBeUndefined()
    expect(annotation(undefined, 'title')).toBeUndefined()
  })
})

describe('the decode reporter readers', () => {
  const Text = Schema.Struct({ type: Schema.Literal('text'), body: Schema.String })
  const Image = Schema.Struct({ kind: Schema.Literal('pic'), type: Schema.Literal('image') })
  const union = (members: readonly Schema.Top[]) =>
    Schema.Union(members as [Schema.Top, Schema.Top]).ast as SchemaAST.Union

  test('discriminantOf prefers a literal named `type`', () => {
    expect(discriminantOf(Image.ast as SchemaAST.Objects)).toEqual({
      name: 'type',
      literal: 'image',
    })
    expect(encodedSide(Text.ast)).toBe(Text.ast)
  })

  test('unionDiscriminantValues is all-or-nothing', () => {
    expect(unionDiscriminantValues(union([Text, Image]))).toEqual({
      name: 'type',
      values: ['text', 'image'],
    })
    expect(unionDiscriminantValues(union([Text, Schema.String]))).toBeUndefined()
  })

  test('unionMemberTitles answers only when every member is titled', () => {
    const titled = union([Text.annotate({ title: 'Text' }), Image.annotate({ title: 'Image' })])
    expect(unionMemberTitles(titled)).toEqual(['Text', 'Image'])
    expect(unionMemberTitles(union([Text.annotate({ title: 'Text' }), Image]))).toBeUndefined()
  })
})
