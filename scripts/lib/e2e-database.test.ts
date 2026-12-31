/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { domainFileFilter } from '../dev/e2e-domain'
import { e2eDatabaseRefusal, requestedE2eDatabase } from './e2e-database'

const FILE = 'specs/tables/views/grid-view.spec.ts'
const SQLITE = { E2E_DATABASE: 'sqlite' }

describe('requestedE2eDatabase', () => {
  test('unset or empty asks for nothing', () => {
    expect(requestedE2eDatabase({})).toBeUndefined()
    expect(requestedE2eDatabase({ E2E_DATABASE: '' })).toBeUndefined()
  })

  test('reads the accepted values', () => {
    expect(requestedE2eDatabase(SQLITE)).toBe('sqlite')
    expect(requestedE2eDatabase({ E2E_DATABASE: 'postgres' })).toBe('postgres')
  })

  test('an unknown value is refused, naming the accepted ones', () => {
    expect(() => requestedE2eDatabase({ E2E_DATABASE: 'mysql' })).toThrow(
      'E2E_DATABASE="mysql" is not a database. Accepted values: postgres, sqlite.'
    )
  })
})

describe('e2eDatabaseRefusal', () => {
  test('never speaks when the variable is unset', () => {
    expect(e2eDatabaseRefusal(['--grep', '@regression'], {})).toBeUndefined()
    expect(e2eDatabaseRefusal([], { SOVRIUM_FULL_REGRESSION: '1' })).toBeUndefined()
  })

  test('lets a run that names spec files through', () => {
    expect(e2eDatabaseRefusal([FILE, '--grep', 'X-001'], SQLITE)).toBeUndefined()
    expect(e2eDatabaseRefusal([`/abs/${FILE}:12`, FILE], SQLITE)).toBeUndefined()
  })

  test('refuses the full suite, authorised or not', () => {
    expect(e2eDatabaseRefusal(['--grep=@regression'], SQLITE)).toContain('refusing')
    expect(e2eDatabaseRefusal([FILE], { ...SQLITE, SOVRIUM_FULL_REGRESSION: '1' })).toContain(
      'refusing'
    )
  })

  test('refuses a domain sweep, as the runner expands it', () => {
    const args = [domainFileFilter('tables/views'), '--grep=@regression']
    expect(e2eDatabaseRefusal(args, SQLITE)).toContain('refusing')
    expect(e2eDatabaseRefusal(['specs/tables', FILE], SQLITE)).toContain('refusing')
  })

  test('refuses @perf and @packaging', () => {
    expect(e2eDatabaseRefusal(['--grep=@packaging'], SQLITE)).toContain('refusing')
    expect(e2eDatabaseRefusal(['specs/perf/pages.perf.ts'], SQLITE)).toContain('refusing')
  })

  test('refuses an unknown value before anything starts, and lets --list through', () => {
    expect(e2eDatabaseRefusal([FILE], { E2E_DATABASE: 'pg' })).toContain('postgres, sqlite')
    expect(e2eDatabaseRefusal(['--list'], SQLITE)).toBeUndefined()
  })
})
