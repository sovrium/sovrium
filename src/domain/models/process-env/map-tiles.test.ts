/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseMapTilesEnvConfig } from './map-tiles'

describe('parseMapTilesEnvConfig', () => {
  test('has no tile provider when nothing is set', () => {
    expect(parseMapTilesEnvConfig({})).toEqual({ url: undefined, attribution: undefined })
  })

  test('treats an empty variable as unset', () => {
    expect(parseMapTilesEnvConfig({ MAP_TILES_URL: '  ' }).url).toBeUndefined()
  })

  test('reads an https template and its attribution', () => {
    expect(
      parseMapTilesEnvConfig({
        MAP_TILES_URL: 'https://tiles.example.com/{z}/{x}/{y}.png',
        MAP_TILES_ATTRIBUTION: '© OpenStreetMap contributors',
      })
    ).toEqual({
      url: 'https://tiles.example.com/{z}/{x}/{y}.png',
      attribution: '© OpenStreetMap contributors',
    })
  })

  test('refuses a plain-http address and a template missing a placeholder', () => {
    expect(() =>
      parseMapTilesEnvConfig({ MAP_TILES_URL: 'http://tiles.example.com/{z}/{x}/{y}.png' })
    ).toThrow('MAP_TILES_URL')
    expect(() =>
      parseMapTilesEnvConfig({ MAP_TILES_URL: 'https://tiles.example.com/{z}/{x}.png' })
    ).toThrow('MAP_TILES_URL')
  })
})
