/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as Schema from 'effect/Schema'
import {
  evaluateBounds,
  findingsFor,
  handlerBoundProblems,
  runAnonymousRequestBounds,
  unboundedStrings,
  type HandlerBound,
  type SourceLines,
} from './check-anonymous-request-bounds'

describe('findingsFor', () => {
  test('names each unbounded field by pointer, through optional unions and arrays', () => {
    const schema = Schema.Struct({
      title: Schema.String,
      note: Schema.optional(Schema.String),
      tags: Schema.Array(Schema.String),
      kind: Schema.Literals(['a', 'b']),
      bounded: Schema.String.pipe(Schema.check(Schema.isMaxLength(5))),
    })
    expect(findingsFor('s', schema)).toEqual(['s#/title', 's#/note', 's#/tags/[]'])
  })

  test('a nested struct is walked', () => {
    const schema = Schema.Struct({ author: Schema.Struct({ name: Schema.String }) })
    expect(findingsFor('s', schema)).toEqual(['s#/author/name'])
  })
})

describe('unboundedStrings', () => {
  test('follows a $ref once and survives a cycle', () => {
    const definitions = {
      Node: {
        type: 'object',
        properties: { next: { $ref: '#/$defs/Node' }, label: { type: 'string' } },
      },
    }
    expect(unboundedStrings({ $ref: '#/$defs/Node' }, definitions)).toEqual(['/label'])
  })

  test('const and enum strings are bounded', () => {
    expect(unboundedStrings({ type: 'string', const: 'x' }, {})).toEqual([])
    expect(unboundedStrings({ type: 'string', enum: ['x'] }, {})).toEqual([])
  })
})

test('the tree passes against its committed baseline', () => {
  expect(runAnonymousRequestBounds().ok).toBe(true)
})

/** A reviewed entry for `turn#/message` citing one place. */
const vouch = (at: string, contains: string): HandlerBound => ({
  field: 'turn#/message',
  bound: '10,000 characters',
  reviewed: 'test',
  places: [{ at, contains }],
})

describe('fields bounded by the handler', () => {
  const turn = Schema.Struct({
    message: Schema.String,
    note: Schema.String.pipe(Schema.check(Schema.isMaxLength(5))),
  })
  const schemas = [{ name: 'turn', route: 'POST /api/turn', schema: turn }]
  const handler = [
    'const LIMIT = 10_000',
    'export const read = (text: string) =>',
    '  text.length > LIMIT ? refuse() : accept(text)',
  ]
  const tree: SourceLines = (path) => (path === 'src/turn.ts' ? handler : undefined)
  test('a field with neither a maxLength nor a reviewed entry fails, naming its route', () => {
    const outcome = evaluateBounds({ schemas, baseline: [], handlerBounds: [], sourceLines: tree })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('turn#/message  (POST /api/turn)')
  })

  test('a reviewed entry whose cited line holds its fragment admits the field', () => {
    const outcome = evaluateBounds({
      schemas,
      baseline: [],
      handlerBounds: [vouch('src/turn.ts:3', 'text.length > LIMIT')],
      sourceLines: tree,
    })
    expect(outcome).toMatchObject({ ok: true, open: 0 })
  })

  test('an entry fails once its line moved, and says where the fragment is now', () => {
    expect(handlerBoundProblems(vouch('src/turn.ts:2', 'text.length > LIMIT'), tree)).toEqual([
      'turn#/message: src/turn.ts:2 no longer contains "text.length > LIMIT" (it is at src/turn.ts:3 now; re-review the bound, then update the line)',
    ])
  })

  test('an entry fails once the bound is gone from the file, or the file is gone', () => {
    expect(handlerBoundProblems(vouch('src/turn.ts:3', 'text.length > 20'), tree)[0]).toContain(
      'the bound it cited is gone'
    )
    expect(handlerBoundProblems(vouch('src/gone.ts:3', 'x'), tree)).toEqual([
      'turn#/message: src/gone.ts does not exist',
    ])
    expect(handlerBoundProblems(vouch('src/turn.ts', 'x'), tree)[0]).toContain(
      'is not a path:line citation'
    )
    expect(handlerBoundProblems({ ...vouch('src/turn.ts:3', 'x'), places: [] }, tree)).toEqual([
      'turn#/message: cites no place in the handler',
    ])
  })

  test('a broken entry fails the gate even though it names a real finding', () => {
    const outcome = evaluateBounds({
      schemas,
      baseline: [],
      handlerBounds: [vouch('src/turn.ts:1', 'text.length > LIMIT')],
      sourceLines: tree,
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('no longer vouches for its field')
    expect(outcome.report).not.toContain('turn#/message  (POST /api/turn)')
  })

  test('an entry for a field the schema now bounds itself is stale', () => {
    const outcome = evaluateBounds({
      schemas,
      baseline: [],
      handlerBounds: [
        vouch('src/turn.ts:3', 'text.length > LIMIT'),
        { ...vouch('src/turn.ts:3', 'text.length > LIMIT'), field: 'turn#/note' },
      ],
      sourceLines: tree,
    })
    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('turn#/note: no longer an unbounded field')
  })

  test('the committed entries cite lines that still hold their fragments', () => {
    const outcome = runAnonymousRequestBounds()
    expect(outcome.report).not.toContain('no longer vouches')
  })
})
