/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  assertDistinctFiles,
  consoleGroupOf,
  isRunId,
  runFolderOf,
  runIdOf,
  shotDirOf,
  shotFileName,
  shotLocationOf,
} from './shot-paths'
import type { ShotJob } from './matrix'

const job = (over: Partial<ShotJob>): ShotJob => ({
  id: 'x',
  host: 'crm',
  dataset: 'seeded',
  surface: 'console',
  scenario: 'users',
  route: '/users',
  state: 'default',
  viewport: 'desktop',
  scheme: 'light',
  role: 'admin',
  mode: 'full',
  ...over,
})

const shared = (host: string, dataset: 'empty' | 'seeded'): ShotJob =>
  job({ shared: 'account', surface: 'console', host, dataset, id: `${host}/${dataset}` })

describe('run ids', () => {
  test('accept the REVIEWS.md shapes and nothing else', () => {
    expect(isRunId('2026-10-13')).toBe(true)
    expect(isRunId('2026-10-13-09-05-00')).toBe(true)
    expect(isRunId('2026-10-13-p3')).toBe(false)
    expect(isRunId('2026-13-01')).toBe(false)
    expect(isRunId('2026-10-13-24-00-00')).toBe(false)
  })

  test('runIdOf is UTC, with or without the time', () => {
    const at = new Date('2026-10-13T09:05:07Z')
    expect(runIdOf(at)).toBe('2026-10-13')
    expect(runIdOf(at, true)).toBe('2026-10-13-09-05-07')
  })
})

describe('routing', () => {
  test('a console route goes to design-system or dashboard by its path', () => {
    expect(consoleGroupOf('/design-system')).toBe('design-system')
    expect(consoleGroupOf('/design-system/components/hero')).toBe('design-system')
    expect(consoleGroupOf('/design-systems')).toBe('dashboard')
    expect(consoleGroupOf('/login')).toBe('dashboard')
  })

  test('template app pages go to the template folder; the rest to a console group', () => {
    expect(runFolderOf(job({ surface: 'app', route: '/' }), 'template', '2026-10-13')).toBe(
      'docs/user-stories/template-apps/crm/reviews/2026-10-13'
    )
    expect(
      runFolderOf(job({ surface: 'app', host: 'kitchen-sink' }), 'synthetic', '2026-10-13')
    ).toBe('docs/user-stories/as-business-admin/admin/console/dashboard/reviews/2026-10-13')
    expect(runFolderOf(job({ route: '/design-system/brand' }), 'template', '2026-10-13')).toBe(
      'docs/user-stories/as-business-admin/admin/console/design-system/reviews/2026-10-13'
    )
    expect(runFolderOf(job({ surface: 'auth', route: '/login' }), 'template', 'r')).toContain(
      '/dashboard/reviews/r'
    )
  })
})

describe('captures layout', () => {
  test('each scope, sanitised', () => {
    expect(shotDirOf(job({ surface: 'app', item: 'home' }), 'template')).toBe(
      'captures/app/seeded/users/home/default'
    )
    expect(shotDirOf(job({}), 'template')).toBe('captures/crm/console/seeded/users/default')
    expect(shotDirOf(job({ host: 'kitchen-sink', surface: 'app' }), 'synthetic')).toBe(
      'captures/kitchen-sink/app/seeded/users/default'
    )
    expect(shotDirOf(job({ shared: 'auth', surface: 'auth' }), 'synthetic')).toBe(
      'captures/_shared/auth/crm/seeded/users/default'
    )
  })

  test('shared shots of two hosts and two datasets never share a file', () => {
    expect(() =>
      assertDistinctFiles(
        [
          { job: shared('kitchen-sink', 'empty'), hostKind: 'synthetic' },
          { job: shared('crm', 'empty'), hostKind: 'template' },
          { job: shared('crm', 'seeded'), hostKind: 'template' },
        ],
        'r'
      )
    ).not.toThrow()
  })

  test('file names carry the cell and the part', () => {
    expect(shotFileName(job({}))).toBe('desktop-light.png')
    expect(shotFileName(job({ viewport: 'mobile', scheme: 'dark' }), 2)).toBe('mobile-dark-p02.png')
    expect(shotLocationOf(job({}), 'template', 'r').record).toBe(
      'captures/crm/console/seeded/users/default/desktop-light.shot.json'
    )
  })

  test('two jobs on one file are refused', () => {
    expect(() =>
      assertDistinctFiles(
        [
          { job: job({ id: 'a', item: 'a-b' }), hostKind: 'template' },
          { job: job({ id: 'b', item: 'a_b' }), hostKind: 'template' },
        ],
        'r'
      )
    ).toThrow('a and b would both write')
    expect(() =>
      assertDistinctFiles(
        [
          { job: job({ id: 'a' }), hostKind: 'template' },
          { job: job({ id: 'b', scheme: 'dark' }), hostKind: 'template' },
        ],
        'r'
      )
    ).not.toThrow()
  })
})
