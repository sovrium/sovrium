/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join, sep } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { summaryRows, topLevelEntries } from './init-summary'

describe('topLevelEntries', () => {
  const root = join(sep, 'work', 'harbour')

  test('keeps a root file as itself and folds anything deeper into its first folder, once', () => {
    expect(
      topLevelEntries(
        [
          join(root, 'app.yaml'),
          join(root, 'public', '.gitkeep'),
          join(root, 'public', 'README.md'),
          `${join(root, '.claude', 'skills')}${sep} (11 agent skills)`,
          join(root, '.claude', 'agents', 'sovrium-config-editor.md'),
          join(root, 'AGENTS.md'),
        ],
        root
      )
    ).toEqual([
      join(root, 'app.yaml'),
      `${join(root, 'public')}${sep}`,
      `${join(root, '.claude')}${sep}`,
      join(root, 'AGENTS.md'),
    ])
  })
})

describe('summaryRows', () => {
  const root = join(sep, 'work', 'harbour')
  const files = (count: number): readonly string[] =>
    Array.from({ length: count }, (_, at) => join(root, `file-${String(at + 1)}`))

  test('lists every file while ten rows hold them', () => {
    expect(summaryRows(files(10), root)).toEqual(files(10))
  })

  test('names the first nine entries and counts the rest beyond ten', () => {
    expect(summaryRows(files(12), root)).toEqual([...files(9), 'and 3 more'])
  })

  test('folds a folder into one row before it leaves any out', () => {
    const inConfig = ['auth', 'languages'].map((name) => join(root, 'config', `${name}.yaml`))
    expect(summaryRows([...inConfig, ...files(9)], root)).toEqual([
      `${join(root, 'config')}${sep}`,
      ...files(9),
    ])
  })
})
