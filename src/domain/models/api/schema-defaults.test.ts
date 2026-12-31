/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Schema } from 'effect'
import { OPTIONAL_UNDEFINED_MARKER } from '@/domain/kernel/config-parsing/optional-field'
import { withDefault } from './schema-defaults'

const jsonProps = (schema: Schema.Top): Record<string, Record<string, unknown>> => {
  const doc = Schema.toJsonSchemaDocument(schema)
  return (doc.schema as { properties: Record<string, Record<string, unknown>> }).properties
}

/**
 * The VALUE branch of a defaulted property's raw node.
 *
 * `withDefault` wraps the encoded side in `Schema.optional`, so every defaulted
 * property emits `anyOf: [...<the real schema>, { type: 'null' }]` — the LAST
 * member being how the emitter renders `undefined`. A union-valued schema
 * (`Schema.Number` is one) arrives flattened into that `anyOf` rather than
 * nested, so every member but the last is the value. The OpenAPI adapter
 * removes the last member and the marker beside it (`stripOptionalUndefined` in
 * `src/presentation/api/openapi/markers.ts`), so the SHIPPED node is the value
 * alone. These tests assert on it directly rather than reaching across into the
 * presentation layer.
 */
const valueBranch = (property: Record<string, unknown>): Record<string, unknown> => {
  const branches = property['anyOf'] as readonly Record<string, unknown>[]
  expect(branches?.at(-1)).toEqual({ type: 'null' })
  const members = branches.slice(0, -1)
  return members.length === 1 ? (members[0] as Record<string, unknown>) : { anyOf: members }
}

describe('withDefault', () => {
  test('supplies the default when the key is absent', () => {
    const schema = Schema.Struct({
      name: Schema.String.pipe(withDefault('anon')),
      limit: Schema.Int.pipe(withDefault(20)),
      dryRun: Schema.Boolean.pipe(withDefault(false)),
      tags: Schema.Array(Schema.String).pipe(withDefault([])),
      order: Schema.Literals(['asc', 'desc']).pipe(withDefault('asc')),
    })

    expect(Schema.decodeSync(schema)({})).toEqual({
      name: 'anon',
      limit: 20,
      dryRun: false,
      tags: [],
      order: 'asc',
    })
  })

  // A default applies to an absent key AND to a present key holding
  // `undefined`. Routes build their query object as an explicit allow-list with
  // every key present (Hono drops an undeclared param silently), so an
  // unsupplied `?order=` arrives as a present `undefined` — which
  // `withDecodingDefaultKey` alone would answer with a 400.
  test('supplies the default when the key is PRESENT holding undefined', () => {
    const schema = Schema.Struct({
      name: Schema.String.pipe(withDefault('anon')),
      order: Schema.Literals(['asc', 'desc']).pipe(withDefault('asc')),
    })

    expect(Schema.decodeSync(schema)({ name: undefined, order: undefined })).toEqual({
      name: 'anon',
      order: 'asc',
    })
  })

  test('a present key of the WRONG type is still rejected', () => {
    // Leniency stops at `undefined`; a default is not a coercion.
    const schema = Schema.Struct({
      order: Schema.Literals(['asc', 'desc']).pipe(withDefault('asc')),
    })
    expect(Schema.decodeUnknownResult(schema)({ order: 'sideways' })._tag).toBe('Failure')
  })

  test('a supplied value wins over the default', () => {
    const schema = Schema.Struct({ name: Schema.String.pipe(withDefault('anon')) })
    expect(Schema.decodeSync(schema)({ name: 'zoe' })).toEqual({ name: 'zoe' })
  })

  test('the defaulted key is not required by the emitted document', () => {
    const schema = Schema.Struct({
      name: Schema.String.pipe(withDefault('anon')),
      id: Schema.String,
    })
    const doc = Schema.toJsonSchemaDocument(schema).schema as { required?: readonly string[] }
    expect(doc.required).toEqual(['id'])
  })

  // THE REASON THIS HELPER EXISTS.
  //
  // A default belongs in the OpenAPI document as `"default": x`. Effect's
  // `withDecodingDefaultKey` does NOT put it there — it only affects decoding.
  // Without the `annotate` this helper adds, the published API contract
  // silently loses the key while every decode test above still passes.
  test('the default reaches the emitted JSON Schema document', () => {
    const schema = Schema.Struct({ name: Schema.String.pipe(withDefault('anon')) })
    expect(valueBranch(jsonProps(schema)['name'] ?? {})).toEqual({
      type: 'string',
      title: OPTIONAL_UNDEFINED_MARKER,
      default: 'anon',
    })
  })

  // PINS THE ORDERING TRAP. `annotate` must precede `withDecodingDefaultKey`;
  // both wrong spellings below decode identically to the right one, so only an
  // assertion on the emitted document can tell them apart. If someone reverses
  // the two lines in `schema-defaults.ts`, the test above goes red — and these
  // two document WHY, by showing the failure is silent everywhere else.
  test('POSITIVE CONTROL: the key-level variant rejects a present undefined', () => {
    // Its own assertion, so a switch to `withDecodingDefaultKey` fails here and
    // not only in E2E.
    const keyLevel = Schema.Struct({
      name: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('anon'))),
    })

    expect(Schema.decodeSync(keyLevel)({})).toEqual({ name: 'anon' })
    // `decodeResult`, not `decodeUnknownResult`: `{ name: undefined }` IS
    // assignable to this schema's Encoded type — which is precisely the point.
    // The key-level variant type-checks the input and rejects it at RUNTIME, so
    // no compile-time gate sees it.
    expect(Schema.decodeResult(keyLevel)({ name: undefined })._tag).toBe('Failure')
  })

  test('POSITIVE CONTROL: the two wrong spellings emit no default at all', () => {
    const combinatorOnly = Schema.Struct({
      name: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed('anon'))),
    })
    const annotateAfter = Schema.Struct({
      name: Schema.String.pipe(
        Schema.withDecodingDefaultKey(Effect.succeed('anon')),
        Schema.annotate({ default: 'anon' })
      ),
    })

    // Both decode exactly like the correct spelling …
    expect(Schema.decodeSync(combinatorOnly)({})).toEqual({ name: 'anon' })
    expect(Schema.decodeSync(annotateAfter)({})).toEqual({ name: 'anon' })

    // … and both lose the key from the published contract.
    expect(jsonProps(combinatorOnly)['name']).not.toHaveProperty('default')
    expect(jsonProps(annotateAfter)['name']).not.toHaveProperty('default')
  })

  // The shape of the emitted node. Neither case is caused by this helper; both
  // decide what a defaulted schema publishes, so they are pinned.
  test('a refined node carries the default — and the marker — on the node itself', () => {
    // Effect compacts a check whose fragment does not collide with the node's
    // keywords, so both keys sit beside `type`. The adapter also reads them
    // inside an `allOf` refinement branch, where a colliding fragment leaves
    // them. `Schema.Int` publishes the safe-integer range as
    // `minimum`/`maximum`, beside the same keys.
    const schema = Schema.Struct({ limit: Schema.Int.pipe(withDefault(20)) })
    expect(valueBranch(jsonProps(schema)['limit'] ?? {})).toEqual({
      type: 'integer',
      minimum: Number.MIN_SAFE_INTEGER,
      maximum: Number.MAX_SAFE_INTEGER,
      default: 20,
      title: OPTIONAL_UNDEFINED_MARKER,
    })
  })

  test('CAVEAT: Schema.Number is an anyOf node and carries no default', () => {
    // `Schema.Number` IS the subject here — the diagnostic's advice (use
    // `Schema.Finite`) would destroy the case, since Finite is exactly the
    // refined node the sibling test covers.
    // @effect-diagnostics-next-line schemaNumber:off
    const schema = Schema.Struct({ n: Schema.Number.pipe(withDefault(1)) })
    expect(valueBranch(jsonProps(schema)['n'] ?? {})).not.toHaveProperty('default')
    expect(valueBranch(jsonProps(schema)['n'] ?? {})).toHaveProperty('anyOf')
  })
})
