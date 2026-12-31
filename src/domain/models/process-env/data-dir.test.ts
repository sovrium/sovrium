/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import * as path from 'node:path'
import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import {
  DEFAULT_DATA_DIR,
  parseDataDir,
  defaultSqliteDbPath,
  defaultLockDir,
  defaultUploadsDir,
  defaultPrecompiledCssPath,
  searchIndexDir,
  searchIndexRoot,
} from './data-dir'

describe('data-dir', () => {
  const saved: string | undefined = process.env.SOVRIUM_DATA_DIR

  beforeEach(() => {
    delete process.env.SOVRIUM_DATA_DIR
  })

  afterEach(() => {
    if (saved === undefined) delete process.env.SOVRIUM_DATA_DIR
    else process.env.SOVRIUM_DATA_DIR = saved
  })

  describe('parseDataDir', () => {
    test('defaults to ./.sovrium resolved to an absolute path', () => {
      expect(parseDataDir(process.env)).toBe(path.resolve(DEFAULT_DATA_DIR))
      expect(parseDataDir(process.env).endsWith('/.sovrium')).toBe(true)
    })

    test('SOVRIUM_DATA_DIR overrides the default (resolved to absolute)', () => {
      process.env.SOVRIUM_DATA_DIR = './mydata'
      expect(parseDataDir(process.env)).toBe(path.resolve('./mydata'))
    })

    test('an empty SOVRIUM_DATA_DIR falls back to the default', () => {
      process.env.SOVRIUM_DATA_DIR = ''
      expect(parseDataDir(process.env)).toBe(path.resolve(DEFAULT_DATA_DIR))
    })

    test('an absolute SOVRIUM_DATA_DIR is preserved', () => {
      process.env.SOVRIUM_DATA_DIR = '/var/lib/sovrium'
      expect(parseDataDir(process.env)).toBe('/var/lib/sovrium')
    })
  })

  describe('derived defaults', () => {
    test('nest under the data dir', () => {
      const base = parseDataDir(process.env)
      expect(defaultSqliteDbPath(process.env)).toBe(path.join(base, 'database.db'))
      expect(defaultLockDir(process.env)).toBe(base)
      expect(defaultUploadsDir(process.env)).toBe(path.join(base, 'storage'))
      expect(defaultPrecompiledCssPath(process.env)).toBe(path.join(base, 'output.css'))
    })

    test('track a SOVRIUM_DATA_DIR override', () => {
      process.env.SOVRIUM_DATA_DIR = '/srv/app-data'
      expect(defaultSqliteDbPath(process.env)).toBe('/srv/app-data/database.db')
      expect(defaultLockDir(process.env)).toBe('/srv/app-data')
      expect(defaultUploadsDir(process.env)).toBe('/srv/app-data/storage')
      // The stylesheet `sovrium build` writes follows the database into the
      // moved directory, rather than staying behind under the working directory.
      expect(defaultPrecompiledCssPath(process.env)).toBe('/srv/app-data/output.css')
    })
  })

  describe('searchIndexDir', () => {
    test('sits under the data dir, never beside the app', () => {
      process.env.SOVRIUM_DATA_DIR = '/srv/app/.sovrium'
      expect(searchIndexRoot(process.env)).toBe('/srv/app/.sovrium/search-index')
      expect(searchIndexDir(process.env, 42)).toBe('/srv/app/.sovrium/search-index/42')
    })

    test('defaults to the current process', () => {
      expect(searchIndexDir(process.env, process.pid)).toBe(
        path.join(searchIndexRoot(process.env), String(process.pid))
      )
    })
  })
})
