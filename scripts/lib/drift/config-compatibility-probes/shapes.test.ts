/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { assembleProbes } from '../config-compatibility-probes'
import {
  componentKey,
  nestedKey,
  probeApp,
  probeConfig,
  retiredValue,
  setAt,
  TABLE,
  topLevelKey,
} from './shapes'

describe('the one-line constructors', () => {
  test('componentKey adds the removed key to the component only on the refused side', () => {
    const probe = componentKey(TABLE, { sortable: true })
    expect(probe.valid).toEqual(TABLE)
    expect(probe.refused).toEqual({ ...TABLE, sortable: true })
    expect(probeConfig(probe, 'refused')).toEqual(probeApp({ ...TABLE, sortable: true }))
  })

  test('topLevelKey merges over the probe app', () => {
    const probe = topLevelKey({}, { analytics: { respectDoNotTrack: true } })
    const config = probeConfig(probe, 'refused')
    expect(config['analytics']).toEqual({ respectDoNotTrack: true })
    expect(config['tables']).toEqual(probeApp()['tables'])
  })

  test('nestedKey writes at a path without touching the siblings', () => {
    const base = { languages: { default: 'en', supported: ['en'] } }
    const probe = nestedKey('app', base, ['languages', 'persistSelection'], true)
    expect(probe.valid).toEqual(base)
    expect(probe.refused).toEqual({
      languages: { default: 'en', supported: ['en'], persistSelection: true },
    })
  })

  test('retiredValue holds the key and swaps the value', () => {
    const probe = retiredValue(TABLE, ['dataSource', 'searchEngine'], 'fts', 'trigram')
    expect(probe.valid).toEqual({ ...TABLE, dataSource: { table: 'deals', searchEngine: 'fts' } })
    expect(probe.refused).toEqual({
      ...TABLE,
      dataSource: { table: 'deals', searchEngine: 'trigram' },
    })
  })

  test('setAt creates the objects on the way', () => {
    expect(setAt({}, ['a', 'b', 'c'], 1)).toEqual({ a: { b: { c: 1 } } })
  })
})

describe('assembleProbes', () => {
  test('a left cell claimed by two areas fails at load', () => {
    const probe = componentKey(TABLE, { x: 1 })
    expect(() => assembleProbes([[['`x`', [probe]]], [['`x`', [probe]]]])).toThrow('two area')
    expect(assembleProbes([[['`x`', [probe]]], [['`y`', [probe]]]]).size).toBe(2)
  })
})
