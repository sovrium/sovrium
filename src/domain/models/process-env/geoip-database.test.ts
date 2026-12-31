/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { closedCountryFormsWarning, readGeoipDatabasePath } from './geoip-database'

describe('readGeoipDatabasePath', () => {
  test('reads the path, and nothing for an unset or blank variable', () => {
    expect(readGeoipDatabasePath({ GEOIP_DATABASE: ' /srv/geo/country.mmdb ' })).toBe(
      '/srv/geo/country.mmdb'
    )
    expect(readGeoipDatabasePath({ GEOIP_DATABASE: '  ' })).toBeUndefined()
    expect(readGeoipDatabasePath({})).toBeUndefined()
  })
})

describe('closedCountryFormsWarning', () => {
  test('names the variable and every closed form', () => {
    const warning = closedCountryFormsWarning('/missing.mmdb', ['volunteers', 'tickets'])
    expect(warning).toContain('GEOIP_DATABASE')
    expect(warning).toContain('volunteers, tickets')
    expect(warning).not.toContain('/missing.mmdb')
  })
})
