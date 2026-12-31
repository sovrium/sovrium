/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyPartElementVariant,
  partElementVariantCandidates,
} from './part-element-variant-service'

describe('applyPartElementVariant', () => {
  test('a command group label rides on the group, behind the heading variant', () => {
    expect(applyPartElementVariant('command', 'groupLabel', 'uppercase tracking-wide')).toBe(
      '**:[[cmdk-group-heading]]:uppercase **:[[cmdk-group-heading]]:tracking-wide'
    )
  })

  test('a part that reaches its own element is returned as it came', () => {
    expect(applyPartElementVariant('command', 'item', 'min-h-11')).toBe('min-h-11')
    expect(applyPartElementVariant('button', 'root', ' px-4  ')).toBe('px-4')
  })

  test('no classes yield an empty list', () => {
    expect(applyPartElementVariant('command', 'groupLabel', undefined)).toBe('')
  })
})

describe('partElementVariantCandidates', () => {
  test('offers the prefixed classes of the part, its variants and its states', () => {
    const candidates = partElementVariantCandidates({
      command: {
        parts: { groupLabel: 'uppercase', item: 'min-h-11' },
        variants: { compact: { groupLabel: 'text-[11px]' } },
        states: { hover: { groupLabel: 'underline' }, bogus: { groupLabel: 'italic' } },
      },
    })
    expect(candidates).toEqual([
      '**:[[cmdk-group-heading]]:uppercase',
      '**:[[cmdk-group-heading]]:text-[11px]',
      '**:[[cmdk-group-heading]]:hover:underline',
    ])
  })

  test('an app with no command entry offers nothing', () => {
    expect(partElementVariantCandidates(undefined)).toEqual([])
    expect(partElementVariantCandidates({ button: { parts: { root: 'px-4' } } })).toEqual([])
  })
})
