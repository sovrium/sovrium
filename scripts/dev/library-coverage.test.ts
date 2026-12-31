/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import { templateUsage } from './library-coverage'

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-library-coverage-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** Write one template, by path from its folder. */
const plant = (slug: string, files: Readonly<Record<string, string>>): void => {
  for (const [path, text] of Object.entries(files)) {
    const target = join(scratch, slug, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, text)
  }
}

const unreachedNames = async (slug: string): Promise<readonly string[]> =>
  ((await templateUsage(slug, scratch))?.unreachedFiles ?? []).map((file) => basename(file))

describe('templateUsage', () => {
  test('reads every root file of a template, and still reports a file none of them reaches', async () => {
    plant('two-roots', {
      'app.yaml': 'name: demo\nenv:\n  $ref: ./config/env.yaml\n',
      'app.postgres.yaml': 'name: demo\nenv:\n  $ref: ./config/env-2.yaml\n',
      'config/env.yaml': 'A: {}\n',
      'config/env-2.yaml': 'B: {}\n',
      'config/orphan.yaml': 'name: orphan\n',
    })
    expect(await unreachedNames('two-roots')).toEqual(['orphan.yaml'])
  })

  test('a file that is not a root reaches nothing', async () => {
    plant('one-root', {
      'app.yaml': 'name: demo\n',
      'template.yaml': 'env:\n  $ref: ./config/env.yaml\n',
      'config/env.yaml': 'A: {}\n',
    })
    expect(await unreachedNames('one-root')).toEqual(['env.yaml'])
  })

  test('counts what only a second root file uses', async () => {
    plant('variant', {
      'app.yaml': 'name: demo\n',
      'app.postgres.yaml': [
        'name: demo',
        'automations:',
        '  - name: nightly',
        '    trigger: { type: cron }',
        '    actions: []',
        '',
      ].join('\n'),
    })
    expect([...((await templateUsage('variant', scratch))?.triggers ?? [])]).toEqual(['cron'])
  })

  test('a directory with no root file is not a template', async () => {
    plant('no-root', { 'config/env.yaml': 'A: {}\n' })
    expect(await templateUsage('no-root', scratch)).toBeUndefined()
  })

  test(
    'the shipped backend template, which has two root files, has no unreached config file',
    async () => {
      const usage = await templateUsage('backend')
      expect(usage?.loadError).toBeUndefined()
      expect(usage?.unreachedFiles).toEqual([])
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )
})
