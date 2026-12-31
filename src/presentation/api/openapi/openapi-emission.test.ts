/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { withDefault } from '@/domain/models/api/schema-defaults'
import { STRICT_KEYS_MARKER } from '@/presentation/api/openapi/markers'
import {
  collectRouteComponents,
  mergeComponents,
} from '@/presentation/api/openapi/merge-components'
import {
  effectJsonBody,
  effectJsonResponse,
  effectParameters,
  effectSchema,
} from '@/presentation/api/openapi/route-fragments'

/** A one-property component under `name`, whose shape varies with `field`. */
const clashing = (name: string, field: string) =>
  collectRouteComponents({
    responses: {
      200: effectJsonResponse(
        Schema.Struct({ [field]: Schema.String }).annotate({ identifier: name }),
        'r'
      ),
    },
  })

/** Read the `$ref` a converted fragment points at, or `undefined` if inlined. */
const refOf = (fragment: unknown): string | undefined => {
  const schema = (
    fragment as { content?: Record<string, { schema?: { $ref?: string } }> } | undefined
  )?.content?.['application/json']?.schema
  return schema?.$ref
}

describe('named components — hoisting', () => {
  test('an `identifier` annotation hoists to components/schemas and leaves a $ref', () => {
    const Named = Schema.Struct({ id: Schema.String }).annotate({ identifier: 'WidgetResponse' })
    const fragment = effectJsonResponse(Named, 'A widget')

    // The shape every consumer of the document reads a named schema in.
    expect(refOf(fragment)).toBe('#/components/schemas/WidgetResponse')
    expect(collectRouteComponents({ responses: { 200: fragment } })).toEqual({
      WidgetResponse: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    })
  })

  test('a schema WITHOUT an identifier stays inline', () => {
    const fragment = effectJsonResponse(Schema.Struct({ id: Schema.String }), 'Anonymous')

    expect(refOf(fragment)).toBeUndefined()
    expect(collectRouteComponents({ responses: { 200: fragment } })).toEqual({})
  })

  test('a nested identifier hoists while its parent stays inline', () => {
    const Inner = Schema.Struct({ code: Schema.String }).annotate({ identifier: 'InnerDetail' })
    const fragment = effectJsonResponse(Schema.Struct({ detail: Inner }), 'Nested')

    expect(refOf(fragment)).toBeUndefined()
    expect(Object.keys(collectRouteComponents({ responses: { 200: fragment } }))).toEqual([
      'InnerDetail',
    ])
  })

  test('a request body hoists through the same channel', () => {
    const Named = Schema.Struct({ q: Schema.String }).annotate({ identifier: 'SearchRequest' })
    const spec = { request: { body: effectJsonBody(Named) }, responses: {} }

    expect(Object.keys(collectRouteComponents(spec))).toEqual(['SearchRequest'])
  })
})

describe('named components — collision detection', () => {
  test('two DISTINCT schemas claiming one identifier throw', () => {
    // The failure being prevented: Effect keys $defs by `identifier`, so without
    // this check one of these silently wins and the other's subtree vanishes from
    // a document that still validates.
    const first = effectJsonResponse(
      Schema.Struct({ a: Schema.String }).annotate({ identifier: 'Clash' }),
      'first'
    )
    const second = effectJsonResponse(
      Schema.Struct({ b: Schema.Boolean }).annotate({ identifier: 'Clash' }),
      'second'
    )

    expect(() =>
      mergeComponents([
        collectRouteComponents({ responses: { 200: first } }),
        collectRouteComponents({ responses: { 200: second } }),
      ])
    ).toThrow(/component name collision: Clash/)
  })

  test('the SAME schema referenced twice is legal — several groups share ErrorResponse', () => {
    const Shared = Schema.Struct({ message: Schema.String }).annotate({
      identifier: 'ErrorResponse',
    })
    const one = collectRouteComponents({
      responses: { 404: effectJsonResponse(Shared, 'Not found') },
    })
    const two = collectRouteComponents({
      responses: { 401: effectJsonResponse(Shared, 'Unauthorized') },
    })

    expect(Object.keys(mergeComponents([one, two]))).toEqual(['ErrorResponse'])
  })

  test('the collision message names every clashing component, not just the first', () => {
    expect(() =>
      mergeComponents([
        { ...clashing('A', 'x'), ...clashing('B', 'x') },
        { ...clashing('A', 'y'), ...clashing('B', 'y') },
      ])
    ).toThrow(/collision: A, B/)
  })
})

describe('emission shape — how one node is written', () => {
  test('refinements are folded out of allOf onto the node', () => {
    const schema = effectSchema(
      Schema.Struct({
        content: Schema.String.annotate({ description: 'Body' }).pipe(
          Schema.check(Schema.isMinLength(1), Schema.isMaxLength(10))
        ),
      })
    )

    expect((schema['properties'] as Record<string, unknown>)['content']).toEqual({
      type: 'string',
      description: 'Body',
      minLength: 1,
      maxLength: 10,
    })
  })

  test('additionalProperties:false is stripped — a decode does not reject an unknown key', () => {
    expect(effectSchema(Schema.Struct({ a: Schema.String }))).not.toHaveProperty(
      'additionalProperties'
    )
  })

  test('path parameters are always required, whatever the schema says', () => {
    const parameters = effectParameters(
      Schema.Struct({ id: Schema.optionalKey(Schema.String) }),
      'path'
    )

    expect(parameters).toEqual([
      { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
    ])
  })

  test('query parameters follow the schema’s own required list', () => {
    const parameters = effectParameters(
      Schema.Struct({ q: Schema.String, page: Schema.optionalKey(Schema.String) }),
      'query'
    )

    expect(parameters.map((p) => [p.name, p.required])).toEqual([
      ['q', true],
      ['page', false],
    ])
  })
})

describe('extends composition — a registered base keeps its $ref', () => {
  const Base = Schema.Struct({ id: Schema.String }).annotate({ identifier: 'BaseThing' })
  const Extended = Schema.Struct({ ...Base.fields, extra: Schema.String })
    .annotate({
      title: `${STRICT_KEYS_MARKER.replace('strict-keys', 'extends')}=BaseThing|own=extra`,
    })
    .annotate({ identifier: 'ExtendedThing' })

  test('emits allOf: [{ $ref: base }, { own fields }] rather than a flat object', () => {
    // The composition keeps the base visible BY NAME. Spreading `.fields` in
    // Effect gives an equivalent but FLAT object in which the reference has
    // disappeared: a structural change to a published contract, not a
    // re-spelling.
    const components = collectRouteComponents({
      responses: { 200: effectJsonResponse(Extended, 'x') },
    })
    const extended = components['ExtendedThing'] as {
      allOf?: readonly Record<string, unknown>[]
    }

    expect(extended.allOf?.[0]).toEqual({ $ref: '#/components/schemas/BaseThing' })
    expect(extended.allOf?.[1]).toEqual({
      properties: { extra: { type: 'string' } },
      required: ['extra'],
      type: 'object',
    })
  })

  test("the second branch carries ONLY the extension's own fields", () => {
    const components = collectRouteComponents({
      responses: { 200: effectJsonResponse(Extended, 'x') },
    })
    const branch = (components['ExtendedThing'] as { allOf: readonly Record<string, unknown>[] })
      .allOf[1] as { properties: Record<string, unknown> }

    // `id` belongs to the base and reaches the reader through the `$ref`.
    // Repeating it here would be harmless but wrong, and it is exactly what a
    // naive "everything minus nothing" implementation would emit.
    expect(Object.keys(branch.properties)).toEqual(['extra'])
  })

  test('the marker never survives into the emitted schema', () => {
    const components = collectRouteComponents({
      responses: { 200: effectJsonResponse(Extended, 'x') },
    })

    expect(JSON.stringify(components)).not.toContain('sovrium:')
  })
})

/** The emitted JSON Schema of one property of a struct. */
const propertyOf = (schema: Schema.Top, name: string) =>
  (effectSchema(schema)['properties'] as Record<string, Record<string, unknown>>)[name]

describe('optionalField publishes an optional key that does not accept null', () => {
  test('the `undefined` branch and its marker are both gone', () => {
    // `optionalField` is `optionalKey(UndefinedOr(S))`, and the emitter renders
    // the `Undefined` member as `{ type: 'null' }`. Left standing it would tell
    // every generated client the field accepts `null`, which it does not.
    const node = propertyOf(Schema.Struct({ a: optionalField(Schema.String) }), 'a')

    expect(node).toEqual({ type: 'string' })
  })

  test('a keyword on the inner schema survives the collapse', () => {
    const node = propertyOf(
      Schema.Struct({ a: optionalField(Schema.String.annotate({ description: 'why' })) }),
      'a'
    )

    expect(node).toEqual({ type: 'string', description: 'why' })
  })

  test('a GENUINELY nullable optional field keeps its own null branch', () => {
    // The one case a blanket "drop every null member" rule would break. Only
    // the LAST member is removed, and only when it is exactly `{ type: 'null' }`.
    // Since effect 4.0.6 the inner `NullOr` arrives FLATTENED into the outer
    // union (`[string, null, null]`), so the collapse must keep every member
    // but the last rather than expect exactly two.
    const node = propertyOf(Schema.Struct({ a: optionalField(Schema.NullOr(Schema.String)) }), 'a')

    expect(node).toEqual({ anyOf: [{ type: 'string' }, { type: 'null' }] })
  })

  test('a union-valued optional field loses ONLY its undefined branch', () => {
    // Same flattening, without a null of its own: `[string, boolean, null]`
    // must publish `[string, boolean]` — a leftover `null` would advertise a
    // value the field rejects.
    const node = propertyOf(
      Schema.Struct({ a: optionalField(Schema.Union([Schema.String, Schema.Boolean])) }),
      'a'
    )

    expect(node).toEqual({ anyOf: [{ type: 'string' }, { type: 'boolean' }] })
  })

  test('a nullable optional RESPONSE field publishes one null branch, not two', () => {
    // The response path (`effectJsonResponse`) renders the encoded side only, so
    // it sees the flattened `[string, null, null]` unchanged.
    const response = effectJsonResponse(
      Schema.Struct({ a: optionalField(Schema.NullOr(Schema.String)) }),
      'r'
    ) as { content: { 'application/json': { schema: { properties: { a: unknown } } } } }

    expect(response.content['application/json'].schema.properties.a).toEqual({
      anyOf: [{ type: 'string' }, { type: 'null' }],
    })
  })

  test('an UNCONSTRAINED optional field still renders as `{ nullable: true }`', () => {
    // `emptyToNullable` runs on the raw property node, which still has its
    // `anyOf` and reads as structured, so a second pass after the collapse is
    // what gives an `optionalField(Schema.Unknown)` its `{ nullable: true }`
    // rather than a bare `{}`.
    const node = propertyOf(Schema.Struct({ a: optionalField(Schema.Unknown) }), 'a')

    expect(node).toEqual({ nullable: true })
  })

  test('the key is absent from `required`', () => {
    const schema = effectSchema(
      Schema.Struct({ a: Schema.String, b: optionalField(Schema.String) })
    )

    expect(schema['required']).toEqual(['a'])
  })

  test('an optional query parameter is documented as not required', () => {
    const [parameter] = effectParameters(
      Schema.Struct({ cursor: optionalField(Schema.String.annotate({ description: 'Cursor' })) }),
      'query'
    )

    expect(parameter).toEqual({
      name: 'cursor',
      in: 'query',
      required: false,
      schema: { type: 'string', description: 'Cursor' },
      description: 'Cursor',
    })
  })

  test('the marker never survives into an emitted schema', () => {
    expect(
      JSON.stringify(effectSchema(Schema.Struct({ a: optionalField(Schema.String) })))
    ).not.toContain('sovrium:')
  })
})

describe('a defaulted field publishes its default', () => {
  test('a plain defaulted field keeps its default and loses the undefined branch', () => {
    // `withDefault` wraps the ENCODED side in `Schema.optional` so a present
    // `undefined` gets the default rather than a 400 — which drags the same
    // `{ type: 'null' }` member into the document. Its marker sits INSIDE the
    // first member, because an annotation on the `decodeTo` node that
    // `withDecodingDefault` returns never reaches JSON Schema at all.
    const node = propertyOf(
      Schema.Struct({ order: Schema.Literals(['asc', 'desc']).pipe(withDefault('asc')) }),
      'order'
    )

    expect(node).toEqual({ type: 'string', enum: ['asc', 'desc'], default: 'asc' })
  })

  test('a REFINED defaulted field carries its marker inside the refinement branch', () => {
    // The third marker position: a trailing `annotate` after a `check` lands on
    // the check, so the marker travels in `allOf` rather than on the member.
    // Detection reads all three; a final unconditional sweep in
    // `stripAdditionalProperties` catches whatever a fourth position would
    // produce.
    const node = propertyOf(
      Schema.Struct({
        page: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)), withDefault(1)),
      }),
      'page'
    )

    // `minimum: 1` is the check's own, tighter than the safe-integer floor
    // `Schema.Int` publishes since effect 4.0.4; the ceiling has no rival, so
    // `maximum` is the safe-integer bound.
    expect(node).toEqual({
      type: 'integer',
      minimum: 1,
      maximum: Number.MAX_SAFE_INTEGER,
      default: 1,
    })
  })

  test('a defaulted query parameter is documented as not required', () => {
    const [parameter] = effectParameters(
      Schema.Struct({ order: Schema.Literals(['asc', 'desc']).pipe(withDefault('asc')) }),
      'query'
    )

    expect(parameter).toEqual({
      name: 'order',
      in: 'query',
      required: false,
      schema: { type: 'string', enum: ['asc', 'desc'], default: 'asc' },
    })
  })

  test('the marker never survives into an emitted schema, in any position', () => {
    const emitted = JSON.stringify(
      effectSchema(
        Schema.Struct({
          a: optionalField(Schema.String),
          b: Schema.Literals(['asc', 'desc']).pipe(withDefault('asc')),
          c: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)), withDefault(1)),
        })
      )
    )

    expect(emitted).not.toContain('sovrium:')
  })
})
