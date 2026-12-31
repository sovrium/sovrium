/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { unusedPostgresSettingsLine } from './unused-postgres-settings'

describe('unusedPostgresSettingsLine', () => {
  test('is one line that names each setting, and nothing without one', () => {
    expect(unusedPostgresSettingsLine('restore', { PGHOSTADDR: '10.0.0.9' })).toBe(
      'PGHOSTADDR is not used: sovrium restore works on the server DATABASE_URL names.'
    )
    expect(unusedPostgresSettingsLine('backup', { PGHOSTADDR: '10.0.0.9', PGSERVICE: 'x' })).toBe(
      'PGHOSTADDR and PGSERVICE are not used: sovrium backup works on the server DATABASE_URL names.'
    )
    expect(
      unusedPostgresSettingsLine('backup', {
        PGHOSTADDR: '10.0.0.9',
        PGSERVICE: 'x',
        PGTARGETSESSIONATTRS: 'any',
      })
    ).toStartWith('PGHOSTADDR, PGSERVICE and PGTARGETSESSIONATTRS are not used: ')
    expect(unusedPostgresSettingsLine('restore', { PGDATABASE: 'desk' })).toBeUndefined()
  })
})
