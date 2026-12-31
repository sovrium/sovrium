/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { classProvenanceEntrySchema } from './component-types-provenance'

describe('classProvenanceEntrySchema', () => {
  test('accepts each of the three resolver layers, and nothing else', () => {
    for (const layer of ['default', 'app', 'floor']) {
      expect(
        decodeSafe(classProvenanceEntrySchema)({ layer, classes: 'p-4', locked: false }).success
      ).toBe(true)
    }

    // `operator` is the word a reader might expect and is NOT the word the
    // resolver emits. Publishing a synonym would put two names on one concept.
    expect(
      decodeSafe(classProvenanceEntrySchema)({ layer: 'operator', classes: 'p-4', locked: false })
        .success
    ).toBe(false)

    // The author's own `className` is deliberately outside this vocabulary.
    expect(
      decodeSafe(classProvenanceEntrySchema)({ layer: 'author', classes: 'p-8', locked: false })
        .success
    ).toBe(false)
  })

  test('a locked layer may carry its reason and the decision it is anchored at', () => {
    expect(
      decodeSafe(classProvenanceEntrySchema)({
        layer: 'floor',
        classes: 'motion-reduce:transition-none',
        locked: true,
        reason: 'The accessibility floor is applied after your classes and cannot be overridden.',
        adr: 'ADR-024',
      }).success
    ).toBe(true)
  })

  test('refuses an entry with no lock verdict', () => {
    // `locked` is what the console draws a padlock from. Optional, it would
    // render as "unlocked" for every layer that forgot to say.
    expect(decodeSafe(classProvenanceEntrySchema)({ layer: 'floor', classes: 'x' }).success).toBe(
      false
    )
  })
})
