/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { findRelationshipLinkOverflows } from './relationship-links-validation'

const capped = { name: 'tags', type: 'relationship', maxLinked: 2 }
const uncapped = { name: 'authors', type: 'relationship' }

describe('findRelationshipLinkOverflows', () => {
  test('reports a column linking more records than its cap', () => {
    expect(findRelationshipLinkOverflows([capped], { tags: ['1', '2', '3'] })).toEqual([
      { field: 'tags', maxLinked: 2, linked: 3 },
    ])
  })

  test('accepts a link count exactly AT the cap — the boundary is inclusive', () => {
    expect(findRelationshipLinkOverflows([capped], { tags: ['1', '2'] })).toEqual([])
  })

  test('accepts fewer links than the cap', () => {
    expect(findRelationshipLinkOverflows([capped], { tags: ['1'] })).toEqual([])
  })

  test('never reports a column that declares no maxLinked', () => {
    expect(
      findRelationshipLinkOverflows([uncapped], { authors: ['1', '2', '3', '4', '5'] })
    ).toEqual([])
  })

  test('ignores a column absent from the payload, so a partial update stays writable', () => {
    // The row may already hold three links from before the cap was declared;
    // writing an unrelated column must not resurrect that as a violation.
    expect(findRelationshipLinkOverflows([capped], { title: 'Grid interactions' })).toEqual([])
  })

  test('treats a cleared field as zero links rather than a violation', () => {
    // `null` is the value that CLEARS the link set on the wire, as distinct
    // from `undefined`, which means "leave this field alone".
    expect(findRelationshipLinkOverflows([capped], { tags: null })).toEqual([])
    expect(findRelationshipLinkOverflows([capped], { tags: [] })).toEqual([])
  })

  test('treats a scalar value as within any cap', () => {
    // A scalar foreign key is a single link by construction, and `maxLinked` is
    // schema-constrained above zero, so it can never overflow.
    expect(findRelationshipLinkOverflows([capped], { tags: '7' })).toEqual([])
  })

  test('never reports a non-relationship column that happens to carry maxLinked', () => {
    const notARelationship = { name: 'tags', type: 'multi-select', maxLinked: 1 }
    expect(findRelationshipLinkOverflows([notARelationship], { tags: ['a', 'b'] })).toEqual([])
  })

  test('reports every violating column, in table field-declaration order', () => {
    const fields = [
      { name: 'tags', type: 'relationship', maxLinked: 1 },
      { name: 'topics', type: 'relationship', maxLinked: 2 },
    ]
    expect(
      findRelationshipLinkOverflows(fields, { tags: ['1', '2'], topics: ['1', '2', '3'] })
    ).toEqual([
      { field: 'tags', maxLinked: 1, linked: 2 },
      { field: 'topics', maxLinked: 2, linked: 3 },
    ])
  })

  test('ignores a non-numeric maxLinked rather than coercing it', () => {
    const bogus = { name: 'tags', type: 'relationship', maxLinked: '2' }
    expect(findRelationshipLinkOverflows([bogus], { tags: ['1', '2', '3'] })).toEqual([])
  })
})
