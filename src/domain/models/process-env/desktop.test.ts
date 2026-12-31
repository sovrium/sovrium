/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import * as path from 'node:path'
import { describe, test, expect, beforeEach, afterEach } from 'bun:test'
import {
  findProjectJailEscape,
  parseConfigFileName,
  parseProjectDir,
  parseProjectDirJail,
  resolveInProjectDir,
} from './desktop'

describe('desktop run contract', () => {
  const savedProjectDir: string | undefined = process.env.SOVRIUM_PROJECT_DIR
  const savedConfigFile: string | undefined = process.env.SOVRIUM_CONFIG_FILE

  beforeEach(() => {
    delete process.env.SOVRIUM_PROJECT_DIR
    delete process.env.SOVRIUM_CONFIG_FILE
  })

  afterEach(() => {
    if (savedProjectDir === undefined) delete process.env.SOVRIUM_PROJECT_DIR
    else process.env.SOVRIUM_PROJECT_DIR = savedProjectDir
    if (savedConfigFile === undefined) delete process.env.SOVRIUM_CONFIG_FILE
    else process.env.SOVRIUM_CONFIG_FILE = savedConfigFile
  })

  describe('parseProjectDir', () => {
    test('defaults to the process working directory', () => {
      expect(parseProjectDir(process.env)).toBe(path.resolve('.'))
    })

    test('SOVRIUM_PROJECT_DIR overrides it, resolved to an absolute path', () => {
      process.env.SOVRIUM_PROJECT_DIR = './some/project'
      expect(parseProjectDir(process.env)).toBe(path.resolve('./some/project'))
    })

    test('an absolute SOVRIUM_PROJECT_DIR is preserved', () => {
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(parseProjectDir(process.env)).toBe('/srv/apps/crm')
    })

    test('an empty SOVRIUM_PROJECT_DIR falls back to the working directory', () => {
      process.env.SOVRIUM_PROJECT_DIR = ''
      expect(parseProjectDir(process.env)).toBe(path.resolve('.'))
    })
  })

  describe('parseProjectDirJail', () => {
    test('is undefined when nothing declared a project root', () => {
      // The jail exists only where a supervisor opened it. Falling back to the
      // working directory here would refuse every config legitimately loaded
      // from outside it — `sovrium start ../other/app.yaml`, and every E2E
      // fixture living in a temp directory.
      expect(parseProjectDirJail(process.env)).toBeUndefined()
    })

    test('is the resolved root once SOVRIUM_PROJECT_DIR names one', () => {
      process.env.SOVRIUM_PROJECT_DIR = './some/project'
      expect(parseProjectDirJail(process.env)).toBe(path.resolve('./some/project'))
    })

    test('an empty SOVRIUM_PROJECT_DIR declares nothing', () => {
      process.env.SOVRIUM_PROJECT_DIR = ''
      expect(parseProjectDirJail(process.env)).toBeUndefined()
    })
  })

  describe('parseConfigFileName', () => {
    test('is undefined when unset, so the caller keeps its candidate probe', () => {
      expect(parseConfigFileName(process.env)).toBeUndefined()
    })

    test('is undefined when empty, for the same reason', () => {
      process.env.SOVRIUM_CONFIG_FILE = ''
      expect(parseConfigFileName(process.env)).toBeUndefined()
    })

    test('is the declared name when set', () => {
      process.env.SOVRIUM_CONFIG_FILE = 'staging.yaml'
      expect(parseConfigFileName(process.env)).toBe('staging.yaml')
    })
  })

  describe('resolveInProjectDir', () => {
    test('resolves a plain filename against the project directory', () => {
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(resolveInProjectDir('staging.yaml', process.env)).toBe('/srv/apps/crm/staging.yaml')
    })

    test('resolves a nested relative path that stays inside', () => {
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(resolveInProjectDir('config/staging.yaml', process.env)).toBe(
        '/srv/apps/crm/config/staging.yaml'
      )
    })

    test('refuses a traversing path with undefined', () => {
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(resolveInProjectDir('../escape.yaml', process.env)).toBeUndefined()
    })

    test('refuses a traversal that dips back inside a sibling of the root', () => {
      // `/srv/apps/crm-evil` shares a textual prefix with `/srv/apps/crm` and is
      // nonetheless a different directory. A `startsWith` containment check
      // accepts it; the `path.relative` rule does not.
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(resolveInProjectDir('../crm-evil/app.yaml', process.env)).toBeUndefined()
    })

    test('refuses an absolute path outside the root', () => {
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(resolveInProjectDir('/etc/passwd', process.env)).toBeUndefined()
    })

    test('accepts an absolute path already inside the root', () => {
      // The `$ref` jail hands over paths already resolved against their own
      // file's directory, so absolute input is the ordinary case rather than an
      // exception.
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(resolveInProjectDir('/srv/apps/crm/config/pages.yaml', process.env)).toBe(
        '/srv/apps/crm/config/pages.yaml'
      )
    })

    test('accepts the root itself', () => {
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(resolveInProjectDir('.', process.env)).toBe('/srv/apps/crm')
    })

    test('jails against the working directory when no root was declared', () => {
      // Unlike the `$ref` jail, a NAMED config file is always confined: the
      // variable means "a file in the project", and there is no invocation in
      // which a traversing value is the intent.
      expect(resolveInProjectDir('app.yaml', process.env)).toBe(path.resolve('app.yaml'))
      expect(resolveInProjectDir(path.join('..', 'escape.yaml'), process.env)).toBeUndefined()
    })
  })

  describe('findProjectJailEscape', () => {
    test('reports nothing when no project root was declared', () => {
      expect(findProjectJailEscape('/anywhere/at/all.yaml', process.env)).toBeUndefined()
    })

    test('reports nothing for a path inside the declared root', () => {
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(findProjectJailEscape('/srv/apps/crm/config/pages.yaml', process.env)).toBeUndefined()
    })

    test('names the root and the offending path for an escape', () => {
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(findProjectJailEscape('/srv/apps/outside/pages.yaml', process.env)).toEqual({
        root: '/srv/apps/crm',
        escaped: '/srv/apps/outside/pages.yaml',
      })
    })

    test('a prefix-sharing sibling directory is still an escape', () => {
      process.env.SOVRIUM_PROJECT_DIR = '/srv/apps/crm'
      expect(findProjectJailEscape('/srv/apps/crm-evil/pages.yaml', process.env)?.escaped).toBe(
        '/srv/apps/crm-evil/pages.yaml'
      )
    })
  })
})
