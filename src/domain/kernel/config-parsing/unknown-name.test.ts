/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { optionalField } from './optional-field'
import { strictKeysAnnotation } from './strict-keys'
import { unknownNameIn } from './unknown-name'

const request = Schema.Struct({
  expiresIn: optionalField(Schema.Finite),
  scope: optionalField(
    Schema.NullOr(Schema.Struct({ access: optionalField(Schema.Literals(['read', 'full'])) }))
  ),
  files: optionalField(Schema.Array(Schema.Struct({ path: Schema.String }))),
  metadata: Schema.optional(Schema.Unknown),
})
  .annotate(strictKeysAnnotation('Request'))
  .check(Schema.makeFilter(() => undefined))

const unknownIn = unknownNameIn(request)

describe('unknownNameIn', () => {
  test('knows every declared name, and reads nothing inside a value it does not describe', () => {
    expect(unknownIn({})).toBeUndefined()
    expect(
      unknownIn({ expiresIn: 60, scope: { access: 'read' }, metadata: { anything: 1 } })
    ).toBeUndefined()
    expect(unknownIn({ scope: null })).toBeUndefined()
  })

  test('names the unknown one, and the near one it may stand for', () => {
    expect(unknownIn({ expires_in: 60 })).toEqual({
      path: 'expires_in',
      message: "This request does not take the name 'expires_in'. Did you mean 'expiresIn'?",
    })
    expect(unknownIn({ satisfaction: 5 })?.message).toBe(
      "This request does not take the name 'satisfaction'."
    )
  })

  test('says where the name stands, inside a member or an entry', () => {
    expect(unknownIn({ scope: { acess: 'read' } })?.path).toBe('scope.acess')
    expect(unknownIn({ files: [{ path: 'a' }, { path: 'b', expires: 1 }] })?.path).toBe(
      'files[1].expires'
    )
  })

  test('names it before judging any value', () => {
    expect(unknownIn({ expiresIn: 'soon', scope: { access: 'nope', acess: 'read' } })?.path).toBe(
      'scope.acess'
    )
  })

  test('a value that is only wrong has no unknown name', () => {
    expect(unknownIn({ expiresIn: 'soon' })).toBeUndefined()
    expect(unknownIn('text')).toBeUndefined()
    expect(unknownIn(undefined)).toBeUndefined()
  })

  test('sees the names an object prototype also has', () => {
    expect(unknownIn(JSON.parse('{"__proto__":{"access":"read"}}'))?.path).toBe('__proto__')
    expect(unknownIn({ constructor: 1 })?.path).toBe('constructor')
  })

  test('repeats a bounded part of a long name', () => {
    expect(unknownIn({ ['x'.repeat(5000)]: 1 })?.message.length).toBeLessThan(200)
  })

  test('in a choice of shapes, the shape that knows every name decides', () => {
    const either = Schema.Struct({
      target: Schema.Union([
        Schema.Struct({ email: Schema.String }),
        Schema.Struct({ group: Schema.String }),
      ]),
    }).annotate(strictKeysAnnotation())
    expect(unknownNameIn(either)({ target: { group: 4 } })).toBeUndefined()
    expect(unknownNameIn(either)({ target: { groupe: 'a' } })?.path).toBe('target.groupe')
  })

  test('a contract that is not strict takes any name', () => {
    expect(unknownNameIn(Schema.Struct({ a: Schema.String }))({ b: 1 })).toBeUndefined()
  })
})
