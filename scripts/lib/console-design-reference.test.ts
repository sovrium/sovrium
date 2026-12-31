/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { parsePlatformSso } from '@/domain/models/process-env/platform-sso'
import {
  CONSOLE_DESIGN_EXPORT_CLOCK,
  ConsoleDesignReferenceError,
  GENERATED_FOLDERS,
  SYNCED_FOLDERS,
  adapterShapeProblem,
  committedFolder,
  diffTrees,
  exportCommand,
  CONSOLE_DESIGN_PLATFORM_SSO,
  exportEnv,
  hashTree,
  isEmptyDiff,
  publishedDesignSystem,
} from './console-design-reference'
import { isConsoleDesignReference } from './drift/walk'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-console-design-reference-test-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('the export command', () => {
  test('exports the console config as a bundle with its pages', () => {
    expect(exportCommand('/tmp/out')).toEqual([
      'bun',
      'run',
      '--define=__SOVRIUM_VERSION__="0.0.0"',
      'src/cli/index.ts',
      'design-system',
      'src/admin/app.ts',
      '--format',
      'bundle',
      '--pages',
      '--output',
      '/tmp/out',
    ])
  })

  test('pins the clock, and drops a production NODE_ENV the engine would refuse it under', () => {
    expect(exportEnv({ PATH: '/bin', NODE_ENV: 'production' })).toEqual({
      PATH: '/bin',
      SOVRIUM_DEV_CLOCK: CONSOLE_DESIGN_EXPORT_CLOCK,
      ...CONSOLE_DESIGN_PLATFORM_SSO,
    })
    expect(exportEnv({ NODE_ENV: 'test', SOVRIUM_DEV_CLOCK: '2030-01-01' })).toEqual({
      NODE_ENV: 'test',
      SOVRIUM_DEV_CLOCK: CONSOLE_DESIGN_EXPORT_CLOCK,
      ...CONSOLE_DESIGN_PLATFORM_SSO,
    })
  })

  test('draws the Cloud-hosted console whatever platform sign-in the shell holds', () => {
    const env = exportEnv({
      PATH: '/bin',
      SOVRIUM_PLATFORM_SSO_ISSUER: 'https://elsewhere.invalid',
      SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT: 'someone',
    })
    expect(env).toEqual({
      PATH: '/bin',
      SOVRIUM_DEV_CLOCK: CONSOLE_DESIGN_EXPORT_CLOCK,
      ...CONSOLE_DESIGN_PLATFORM_SSO,
    })
    expect(parsePlatformSso(env)?.issuer).toBe('https://cloud.sovrium.invalid')
  })
})

describe('the synced folders', () => {
  test('are the three data folders, two of them copied from the adapter', () => {
    expect(GENERATED_FOLDERS).toEqual(['design-system', 'canvas', 'prototype'])
    expect(SYNCED_FOLDERS.map((folder) => folder.target)).toEqual(['design-system', 'canvas'])
    for (const folder of GENERATED_FOLDERS) {
      expect(isConsoleDesignReference(`src/admin/design/${folder}/x`)).toBe(true)
    }
    expect(committedFolder('canvas', '/repo')).toBe('/repo/src/admin/design/canvas')
  })

  test('the committed prototype names no published copy of its design system', () => {
    expect(publishedDesignSystem()).toEqual({ artifact: null, version: null })
  })

  test('the adapter must hold exactly their sources and no loose file', () => {
    expect(adapterShapeProblem(['project', 'canvas'], [])).toBeUndefined()
    expect(adapterShapeProblem(['canvas'], [])).toContain('{canvas}')
    expect(adapterShapeProblem(['canvas', 'project', 'video'], [])).toContain('video')
    expect(adapterShapeProblem(['canvas', 'project'], ['README.md'])).toContain('README.md')
  })
})

describe('diffTrees', () => {
  test('names added, removed and changed files, sorted', () => {
    const committed = new Map([
      ['a.json', '1'],
      ['b/old.html', '2'],
      ['c.css', '3'],
    ])
    const fresh = new Map([
      ['c.css', '9'],
      ['a.json', '1'],
      ['b/new.html', '4'],
    ])
    expect(diffTrees(committed, fresh)).toEqual({
      added: ['b/new.html'],
      removed: ['b/old.html'],
      changed: ['c.css'],
    })
    expect(isEmptyDiff(diffTrees(committed, committed))).toBe(true)
  })
})

describe('hashTree', () => {
  test('keys every file by its POSIX path under the root, and reads an absent root as empty', () => {
    const root = join(scratch, 'tree')
    mkdirSync(join(root, 'ds', 'fonts'), { recursive: true })
    writeFileSync(join(root, 'canvas.json'), '{}')
    writeFileSync(join(root, 'ds', 'fonts', 'geist.woff2'), new Uint8Array([0, 1, 2]))
    const hashes = hashTree(root)
    expect([...hashes.keys()]).toEqual(['canvas.json', 'ds/fonts/geist.woff2'])
    expect(hashes.get('canvas.json')).toMatch(/^[0-9a-f]{64}$/)
    expect(hashTree(join(scratch, 'missing')).size).toBe(0)
  })
})

describe('ConsoleDesignReferenceError', () => {
  test('is tagged, carries the printed sentence, and keeps the original as its cause', () => {
    const cause = new Error('boom')
    const error = new ConsoleDesignReferenceError({ message: 'the export could not run', cause })
    expect(error._tag).toBe('ConsoleDesignReferenceError')
    expect(error.message).toBe('the export could not run')
    expect(error.cause).toBe(cause)
    expect(error).toBeInstanceOf(Error)
  })
})
