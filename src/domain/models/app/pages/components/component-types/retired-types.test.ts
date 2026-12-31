/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  migrationHintForRetiredComponentType,
  RETIRED_COMPONENT_TYPE_ENTRIES,
} from './retired-types'
import { ComponentTypeSchema } from '.'

/** Every `type` value the component union still accepts. */
const acceptedTypes = (): ReadonlySet<string> => {
  const { ast } = ComponentTypeSchema
  const members = ast._tag === 'Union' ? ast.types : []
  return new Set(
    members.flatMap((member) =>
      member._tag === 'Literal' && typeof member.literal === 'string' ? [member.literal] : []
    )
  )
}

describe('retired component types', () => {
  test('every retired name has been REMOVED from the union', () => {
    // The whole value of this table is that it fires instead of the
    // accepted-values list. A name that is both retired and accepted would
    // advertise a migration nobody needs to make, and neither file shows it.
    const accepted = acceptedTypes()
    const stillAccepted = RETIRED_COMPONENT_TYPE_ENTRIES.map(([name]) => name).filter((name) =>
      accepted.has(name)
    )
    expect(stillAccepted).toEqual([])
  })

  test('the union is non-empty, so the assertion above is not vacuous', () => {
    // Guards the reverse failure: an AST walk that stops matching returns an
    // empty accepted set, which makes every retirement trivially "removed".
    expect(acceptedTypes().size).toBeGreaterThan(50)
  })

  test('a retired name is answered with its destination', () => {
    const hint = migrationHintForRetiredComponentType('responsive-grid')
    expect(hint).toContain('`grid`')
  })

  test('a live type gets no migration message', () => {
    expect(migrationHintForRetiredComponentType('grid')).toBeUndefined()
  })

  test('an unrelated typo gets no migration message', () => {
    // A typo must keep the accepted-values list and the near-miss suggestion;
    // only a name that genuinely moved earns the migration branch.
    expect(migrationHintForRetiredComponentType('gird')).toBeUndefined()
  })

  test('a named replacement is accepted by the union AND named in its message', () => {
    // A migration pointing at a name the union does not accept sends the author
    // from one invalid config to another; one the message never mentions is a
    // field nobody reads.
    const accepted = acceptedTypes()
    const broken = RETIRED_COMPONENT_TYPE_ENTRIES.filter(
      ([, entry]) =>
        entry.replacement !== undefined &&
        (!accepted.has(entry.replacement) || !entry.message.includes(`\`${entry.replacement}\``))
    ).map(([name]) => name)
    expect(broken).toEqual([])
  })

  test('a REMOVAL says so, and names no live type as its destination', () => {
    // The failure this guards is a removal whose prose was copied from a rename
    // and still tells the author to use something. Every removal message must
    // contain the word `removed`; none may claim a replacement.
    const badRemovals = RETIRED_COMPONENT_TYPE_ENTRIES.filter(
      ([, entry]) => entry.replacement === undefined && !entry.message.includes('removed')
    ).map(([name]) => name)
    expect(badRemovals).toEqual([])
  })

  test('an outright removal is answered without a replacement', () => {
    const hint = migrationHintForRetiredComponentType('schema-json-editor')
    expect(hint).toContain('nothing replaces it')
    expect(hint).toContain('configuration-as-code')
  })
})
