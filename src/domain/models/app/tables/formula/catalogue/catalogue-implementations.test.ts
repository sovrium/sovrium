/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CATALOGUE_SIGNATURES } from './catalogue-entries'
import { CATALOGUE_IMPLEMENTATIONS } from './catalogue-implementations'

const signatureNames = new Set(CATALOGUE_SIGNATURES.map((signature) => signature.name))

describe('the catalogue’s reference implementations', () => {
  test('each names a catalogue entry', () => {
    expect(
      [...CATALOGUE_IMPLEMENTATIONS.keys()].filter((name) => !signatureNames.has(name))
    ).toEqual([])
  })

  test('each carries golden cases, a blank case among them where it takes an argument', () => {
    const missing = [...CATALOGUE_IMPLEMENTATIONS.values()].filter((entry) => {
      const takesArguments = entry.golden.some((each) => each.args.length > 0)
      const hasBlank = entry.golden.some((each) => each.args.some((arg) => arg.kind === 'blank'))
      return entry.golden.length === 0 || (takesArguments && !hasBlank)
    })
    expect(missing.map((entry) => entry.name)).toEqual([])
  })

  for (const entry of CATALOGUE_IMPLEMENTATIONS.values()) {
    test(`${entry.name} answers its golden cases`, () => {
      for (const each of entry.golden) {
        expect(entry.implement(each.args), JSON.stringify(each.args)).toEqual(each.expected)
      }
    })
  }
})
